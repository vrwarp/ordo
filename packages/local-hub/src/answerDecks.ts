/** Decks: their versions, comments and Bible passages. */
import {
  type Media,
  newId,
  type Presentation,
  Presentation as PresentationSchema,
  readTypedRef,
  typedRefText,
  WEB_PROTESTANT,
  WEB_PROTESTANT_NAME,
  type WebProtestantText,
  webProtestantVerses,
  isTemplate,
  mapDecks,
  withOrigin,
  withTemplateOf,
  showsDeck,
} from '@ordo/domain';
import { importedObject } from '@ordo/domain/objectOrigin.ts';
import {
  env,
  fail,
  getDoc,
  job,
  json,
  noContent,
  notInDemo,
  nowIso,
  putDoc,
  save,
  saveJob,
  type Lib,
  type LibraryAsk,
  type Res,
  upsert,
} from './env.ts';
import { mediaFromBlob } from './mediaFiles.ts';

/** Keeps a presentation as saved, and what it was before when that is not kept yet. */
export async function keepRevision(prev: Presentation | undefined, p: Presentation): Promise<void> {
  type StoredRevision = { rev: number; savedAt: string; savedBy?: string; title: string; json: string };
  const revs = (await getDoc<StoredRevision[]>(`revs:${p.id}`)) ?? [];
  if (prev && !revs.some((r) => r.rev === prev.rev)) {
    revs.unshift({
      rev: prev.rev,
      savedAt: prev.updatedAt ?? prev.createdAt ?? nowIso(),
      savedBy: 'operator',
      title: prev.title,
      json: JSON.stringify(prev),
    });
  }
  revs.unshift({
    rev: p.rev,
    savedAt: p.updatedAt ?? nowIso(),
    savedBy: 'operator',
    title: p.title,
    json: JSON.stringify(p),
  });
  await putDoc(`revs:${p.id}`, revs.slice(0, 50));
}

/**
 * The demo's placeholder page where a hub would show LibreOffice's picture of a slide ('Pictures (LibreOffice)',
 * 'Show original', a picture-class slide). What ordo cannot draw on a native slide is listed on it instead
 * (`Slide.pptx.missing`), as on a hub without LibreOffice.
 */
export async function ensureDemoFallbackMedia(l: Lib): Promise<{ full: Media; nextLib: Lib }> {
  const name = env.away ? 'Drawn by the hub' : 'Demo Fallback Slide';
  const [title, why, also] = env.away
    ? [
        'This slide is drawn once the hub is back',
        'It has more pictures than this computer can lay out by itself.',
        'Show it in PowerPoint until then.',
      ]
    : [
        'Rendering Not Available in Browser Demo',
        'This element or slide picture requires LibreOffice on the Ordo Hub server.',
        'Native editable slides remain fully supported and editable in this demo.',
      ];
  let full = l.media.find((m) => m.name === name);
  let mediaList = l.media;

  if (!full) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080" width="1920" height="1080">
  <rect width="1920" height="1080" fill="#0f172a"/>
  <rect x="40" y="40" width="1840" height="1000" rx="24" fill="#1e293b" stroke="#334155" stroke-width="4" stroke-dasharray="16 12"/>
  <g transform="translate(960, 420)">
    <path d="M-40 -70 L10 -70 L40 -40 L40 70 L-40 70 Z" fill="#334155" stroke="#94a3b8" stroke-width="6" stroke-linejoin="round"/>
    <path d="M10 -70 L10 -40 L40 -40" fill="none" stroke="#94a3b8" stroke-width="6" stroke-linejoin="round"/>
    <line x1="-20" y1="-15" x2="20" y2="-15" stroke="#64748b" stroke-width="5" stroke-linecap="round"/>
    <line x1="-20" y1="15" x2="20" y2="15" stroke="#64748b" stroke-width="5" stroke-linecap="round"/>
    <line x1="-20" y1="40" x2="10" y2="40" stroke="#64748b" stroke-width="5" stroke-linecap="round"/>
  </g>
  <text x="960" y="580" text-anchor="middle" fill="#f8fafc" font-family="system-ui, -apple-system, sans-serif" font-size="44" font-weight="600">${title}</text>
  <text x="960" y="640" text-anchor="middle" fill="#94a3b8" font-family="system-ui, -apple-system, sans-serif" font-size="28">${why}</text>
  <text x="960" y="690" text-anchor="middle" fill="#64748b" font-family="system-ui, -apple-system, sans-serif" font-size="22">${also}</text>
</svg>`;
    const blob = new Blob([svg], { type: 'image/svg+xml' });
    full = await mediaFromBlob(blob, `${name}.svg`, {
      isBackground: true,
      tags: [env.away ? 'pptx' : 'demo-fallback'],
    });
    full.width ??= 1920;
    full.height ??= 1080;
    mediaList = [...mediaList, full];
  }

  return { full, nextLib: { ...l, media: mediaList } };
}

let bibleText: Promise<WebProtestantText> | undefined;
/** A passage of the Bible that comes with ordo, from the site's copy of the hub's file (design/33 §6). */
async function biblePassage(url: URL): Promise<Res> {
  const ref = readTypedRef(url.searchParams.get('ref') ?? '');
  if (!ref)
    return fail(400, 'bad_request', 'That is not a passage ordo can read. Write it like “John 3:16-18”.');
  if (url.searchParams.get('translation') !== WEB_PROTESTANT) return notInDemo('Another translation');
  bibleText ??= (env.bible?.() ?? fetch(env.site('demo/web-protestant.json')))
    .then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json() as Promise<WebProtestantText>;
    })
    .catch((e) => {
      bibleText = undefined;
      throw e;
    });
  const verses = webProtestantVerses(await bibleText, ref.parts);
  const reference = typedRefText(ref.parts);
  if (!verses.length) return fail(404, 'bible_none', `${reference} was not found.`);
  if (verses.length > 200)
    return fail(400, 'bible_long', `That is ${verses.length} verses. At most 200 at a time.`);
  return json({ translation: WEB_PROTESTANT, reference, verses, copyright: '', provider: 'ordo' });
}

type DeckComment = {
  id: string;
  slideId: string;
  replyTo?: string;
  name: string;
  text: string;
  at: string;
  resolvedBy?: string;
};

/** A deck's comments, as the hub answers them: every write answers the whole list. */
async function deckComments(req: Request, deck: string, id?: string): Promise<Res> {
  const key = `comments:${deck}`;
  let list = (await getDoc<DeckComment[]>(key)) ?? [];
  if (req.method === 'GET') return json(list);
  if (req.method === 'DELETE') list = list.filter((c) => c.id !== id && c.replyTo !== id);
  else {
    const b = (await req.json()) as Partial<DeckComment> & { resolved?: boolean };
    const name = b.name || 'You';
    if (req.method === 'POST')
      list = [
        ...list,
        {
          id: crypto.randomUUID(),
          slideId: String(b.slideId),
          ...(b.replyTo ? { replyTo: b.replyTo } : {}),
          name,
          text: String(b.text ?? ''),
          at: new Date().toISOString(),
        },
      ];
    else
      list = list.map((c) => {
        if (c.id !== id) return c;
        const { resolvedBy: _r, ...open } = c;
        return b.resolved ? { ...open, resolvedBy: name } : open;
      });
  }
  await putDoc(key, list);
  return json(list);
}

/** Decks (design/31): one visitor, so a slide is always theirs; comments are kept; links need a server. */
export async function answerDecks({ m, path, seg, req, url, l }: LibraryAsk): Promise<Res | undefined> {
  if (path === '/bible')
    return json({
      configured: { esv: false, apiBible: false },
      translations: [{ id: WEB_PROTESTANT, name: WEB_PROTESTANT_NAME, by: 'ordo' }],
    });
  if (path === '/bible/credits') return json({ credits: [] });
  if (path === '/bible/passage') return biblePassage(url);
  if (seg[0] === 'bible') return notInDemo('A Bible key');
  if (seg[0] === 'shared') return notInDemo('A link to a deck');
  if (seg[0] === 'presentations' && seg[2] === 'editing') {
    const b = m === 'POST' ? ((await req.json()) as { holds?: string | null; ask?: string }) : {};
    return json({ holds: b.ask ?? b.holds ?? null, others: [], asks: [] });
  }
  if (seg[0] === 'presentations' && seg[2] === 'links')
    return m === 'GET' ? json([]) : notInDemo('A link to a deck');
  if (seg[0] === 'presentations' && seg[1] && seg[2] === 'comments') return deckComments(req, seg[1], seg[3]);

  if (path === '/templates') return json(l.presentations.filter((p) => isTemplate(p) && !p.archived));
  if (seg[0] === 'presentations') {
    if (m === 'GET' && !seg[1]) return json(l.presentations);
    if (m === 'GET' && seg[2] === 'revisions') {
      const p = l.presentations.find((x) => x.id === seg[1]);
      if (!p) return fail(404, 'not_found', 'No such presentation');
      type StoredRevision = { rev: number; savedAt: string; savedBy?: string; title: string; json: string };
      let revs = (await getDoc<StoredRevision[]>(`revs:${seg[1]}`)) ?? [];
      if (revs.length === 0) {
        const baseSavedAt = p.createdAt ?? nowIso();
        const curSavedAt = p.updatedAt ?? baseSavedAt;
        revs = [
          {
            rev: p.rev ?? 1,
            savedAt: curSavedAt,
            savedBy: 'operator',
            title: p.title,
            json: JSON.stringify(p),
          },
        ];
        if ((p.rev ?? 1) > 1) {
          for (let r = (p.rev ?? 1) - 1; r >= 1; r--) {
            revs.push({
              rev: r,
              savedAt: baseSavedAt,
              savedBy: 'sample',
              title: `${p.title} (rev ${r})`,
              json: JSON.stringify({ ...p, rev: r }),
            });
          }
        }
        await putDoc(`revs:${seg[1]}`, revs);
      }
      if (seg[3]) {
        const targetRev = Number(seg[3]);
        const found = revs.find((r) => r.rev === targetRev);
        if (!found) return fail(404, 'not_found', 'This version no longer exists. Reload the page.');
        return json(JSON.parse(found.json) as Presentation);
      }
      return json(revs.map(({ rev, savedAt, savedBy, title }) => ({ rev, savedAt, savedBy, title })));
    }
    if (m === 'GET') {
      const p = l.presentations.find((x) => x.id === seg[1]);
      return p ? json(p) : fail(404, 'not_found', 'No such presentation');
    }
    if (m === 'POST' && !seg[1]) {
      const body = (await req.json()) as Presentation;
      const from = url.searchParams.get('copyOf');
      const p = withOrigin(
        PresentationSchema.parse({
          ...body,
          id: body.id || newId(),
          rev: 1,
          createdAt: nowIso(),
          updatedAt: nowIso(),
        }),
        from ? l.presentations.find((x) => x.id === from) : undefined,
      );
      if (l.presentations.some((x) => x.id === p.id))
        return fail(409, 'conflict', 'This presentation already exists');
      await save({ ...l, presentations: upsert(l.presentations, p) });
      return json(p, 201);
    }
    if (m === 'PUT' && seg[1]) {
      const body = (await req.json()) as Presentation;
      const prev = l.presentations.find((x) => x.id === seg[1]);
      if (prev && typeof body.rev === 'number' && body.rev !== prev.rev)
        return fail(409, 'conflict', 'Someone else changed this after you opened it');
      const nextRev = (prev?.rev ?? 0) + 1;
      const p = withTemplateOf(
        prev,
        PresentationSchema.parse({ ...body, id: seg[1], rev: nextRev, updatedAt: nowIso() }),
      );
      await keepRevision(prev, p);
      await save({ ...l, presentations: upsert(l.presentations, p) });
      return json(p);
    }
    if (m === 'DELETE' && seg[1]) {
      const id = seg[1];
      if (!l.presentations.some((x) => x.id === id)) return fail(404, 'not_found', 'No such presentation');
      // Playlist items that showed it go with it.
      const playlists = l.playlists.map((pl) =>
        showsDeck(pl, id)
          ? {
              ...pl,
              items: pl.items.flatMap(
                (it) => mapDecks(it, (d) => (d.presentationId === id ? undefined : d)) ?? [],
              ),
              rev: pl.rev + 1,
              updatedAt: nowIso(),
            }
          : pl,
      );
      await save({ ...l, presentations: l.presentations.filter((x) => x.id !== id), playlists });
      return noContent();
    }
    // Left as it was made (design/50 §4.1). There is no trash here, so it is gone.
    if (m === 'POST' && seg[1] && seg[2] === 'discard') {
      const id = seg[1];
      const p = l.presentations.find((x) => x.id === id);
      if (!p) return fail(404, 'not_found', 'No such presentation');
      const said = (await getDoc<DeckComment[]>(`comments:${id}`))?.length;
      if (p.rev !== 1 || isTemplate(p) || said || l.playlists.some((pl) => showsDeck(pl, id)))
        return json({ kept: true });
      await save({ ...l, presentations: l.presentations.filter((x) => x.id !== id) });
      return json({ kept: false });
    }
    if (m === 'POST' && seg[2] === 'restore') {
      const id = seg[1];
      const targetRev = Number(seg[3]);
      const cur = l.presentations.find((x) => x.id === id);
      if (!cur) return fail(404, 'not_found', 'No such presentation');
      type StoredRevision = { rev: number; savedAt: string; savedBy?: string; title: string; json: string };
      const revs = (await getDoc<StoredRevision[]>(`revs:${id}`)) ?? [];
      const old = revs.find((r) => r.rev === targetRev);
      if (!old) return fail(404, 'not_found', 'This version no longer exists. Reload the page.');
      const restored = JSON.parse(old.json) as Presentation;
      const nextRev = (cur.rev ?? 0) + 1;
      const p = withTemplateOf(
        cur,
        PresentationSchema.parse({ ...restored, id, rev: nextRev, updatedAt: nowIso() }),
      );
      revs.unshift({
        rev: p.rev,
        savedAt: p.updatedAt ?? nowIso(),
        savedBy: 'operator (restored)',
        title: p.title,
        json: JSON.stringify(p),
      });
      await putDoc(`revs:${id}`, revs.slice(0, 50));
      await save({ ...l, presentations: upsert(l.presentations, p) });
      return json(p);
    }
    if (m === 'POST' && seg[4] === 'make-editable') return notInDemo('Making an imported slide editable');
    if (seg[2] === 'pptx-reference' && m === 'POST') {
      const p = l.presentations.find((x) => x.id === seg[1]);
      if (!p) return fail(404, 'not_found', 'No such presentation');
      const fallbacks = await ensureDemoFallbackMedia(l);
      const body = (await req.json().catch(() => ({}))) as { showPicture?: string[] };
      for (const sec of p.sections) {
        for (const sl of sec.slides) {
          if (!sl.pptx) continue;
          sl.pptx.refMediaId = fallbacks.full.id;
          if (body.showPicture && (body.showPicture.length === 0 || body.showPicture.includes(sl.id))) {
            sl.pptx.show = 'picture';
          }
        }
      }
      p.rev = (p.rev ?? 0) + 1;
      p.updatedAt = nowIso();
      await save({ ...fallbacks.nextLib, presentations: upsert(fallbacks.nextLib.presentations, p) });
      return json(
        await saveJob(job('pptx-reference', { presentationId: p.id }, ['Show original in demo'])),
        202,
      );
    }
    if (seg[2] === 'pptx-reimport') {
      const p = l.presentations.find((x) => x.id === seg[1]);
      if (!p) return fail(404, 'not_found', 'No such presentation');
      if (m === 'GET') {
        return json({
          presentationId: p.id,
          fileId: p.source?.fileId ?? '',
          slides: p.sections.flatMap((s) =>
            s.slides.map((sl, i) => ({
              slideId: sl.id,
              number: i + 1,
              kind: sl.pptx ? 'native' : 'other',
              action: 'regenerate',
              userObjects: sl.objects.filter((o) => !importedObject(o)).length,
            })),
          ),
        });
      }
      if (m === 'POST') {
        return json(
          await saveJob(job('pptx-reimport', { presentationId: p.id, rev: p.rev }, ['Re-import in demo'])),
          202,
        );
      }
    }
  }
  return undefined;
}
