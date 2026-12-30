/** Imports, and their jobs. */
import {
  type Font,
  type Playlist,
  type Presentation,
  Presentation as PresentationSchema,
} from '@ordo/domain';
import {
  importPro7,
  parseSongFile,
  PRO7_MEDIA_PREFIX,
  readZip,
  remapMediaIds,
  type Pro7Existing,
} from '@ordo/importers';
import { importAgain, NOTHING_KEPT, type Pro7Kept } from './pro7.ts';
import { pro7FontReport } from './pro7Fonts.ts';
import type { Job } from '@ordo/protocol';
import { keepRevision } from './answerDecks.ts';
import {
  env,
  fail,
  getDoc,
  job,
  json,
  library,
  notInDemo,
  nowIso,
  putDoc,
  save,
  saveJob,
  type LibraryAsk,
  type Res,
  upsert,
} from './env.ts';
import { importDocumentUpload, stripPlaceholders } from './importDocument.ts';
import { mediaFromBlob } from './mediaFiles.ts';

/** ProPresenter 7 import in the browser: a .pro, a .probundle, a .proPlaylist or a zip of a library. */
async function importPro7Upload(file: File, existing: Pro7Existing): Promise<Job> {
  const log: string[] = [`reading ${file.name}`];
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
    const files = isZip ? await readZip(bytes) : new Map([[file.name, bytes]]);
    const r = importPro7(files);
    for (const l of r.log) log.push(`[${l.level}] ${l.item ? `${l.item}: ` : ''}${l.message}`);
    const map = new Map<string, string>();
    let l = await library();
    // As the hub's job reports them; no Google families, as the demo cannot add fonts.
    const fonts = pro7FontReport({
      fonts: r.fonts,
      presentations: r.presentations,
      library: (l.fonts as Font[]).filter((f) => !f.scope).map((f) => f.family),
    });
    for (const x of fonts.log) log.push(`[${x.level}] ${x.message}`);
    let media = l.media;
    for (const m of r.media) {
      const data = files.get(m.path);
      if (!data || data.length === 0) {
        log.push(`[warn] media ${m.path}: file not in the import`);
        continue;
      }
      try {
        const item = await mediaFromBlob(
          new Blob([data as Uint8Array<ArrayBuffer>]),
          m.path.split('/').pop() ?? m.path,
          {
            isBackground: m.background === true,
            tags: ['pro7'],
          },
        );
        const existing = media.find((x) => x.original.hash === item.original.hash);
        map.set(m.key, existing?.id ?? item.id);
        if (!existing) media = [...media, item];
      } catch (e) {
        log.push(`[warn] media ${m.path}: ${(e as Error).message}`);
      }
    }
    const done = importAgain(
      l,
      (await getDoc<Pro7Kept>('pro7')) ?? NOTHING_KEPT,
      {
        presentations: r.presentations.map((raw) => {
          const p = remapMediaIds(raw, map) as Presentation;
          stripPlaceholders(p);
          return p;
        }),
        playlists: r.playlists.map((raw) => {
          const p = remapMediaIds(raw, map) as Playlist;
          return {
            ...p,
            ...(env.away ? { folderId: undefined } : {}),
            items: p.items.filter((it) => it.kind !== 'media' || !it.mediaId.startsWith(PRO7_MEDIA_PREFIX)),
          };
        }),
        // Folders are made on the hub; without it the playlists come unfiled.
        playlistFolders: env.away ? [] : r.playlistFolders,
      },
      existing,
      nowIso(),
    );
    log.push(...done.log);
    for (const was of done.before) {
      const now = done.presentations.find((p) => p.id === was.id)!;
      await keepRevision(was, now);
    }
    await putDoc('pro7', done.kept);
    const { presentations, playlists, playlistFolders } = done;
    l = { ...l, media, presentations, playlists, playlistFolders };
    await save(l);
    log.push(
      `imported ${r.presentations.length} presentation(s), ${r.playlists.length} playlist(s), ${map.size} media file(s)`,
    );
    return saveJob(
      job(
        'pro7-import',
        {
          presentations: r.presentations.length,
          playlists: r.playlists.length,
          media: map.size,
          presentationIds: done.ids,
          again: done.again,
          log: r.log,
          missingFonts: fonts.missingFonts,
          missingFontsMore: fonts.missingFontsMore,
          googleFonts: fonts.googleFonts,
        },
        log,
      ),
    );
  } catch (e) {
    log.push(`[error] ${(e as Error).message}`);
    return saveJob(job('pro7-import', undefined, log, (e as Error).message));
  }
}

/** Imports, and their jobs. */
export async function answerImports({ m, path, seg, req, l }: LibraryAsk): Promise<Res | undefined> {
  if (path === '/import/songselect' && m === 'POST') {
    let text = '';
    let title: string | undefined;
    if ((req.headers.get('content-type') ?? '').includes('multipart/form-data')) {
      const form = await req.formData();
      const f = form.get('file');
      if (f instanceof File) text = await f.text();
      title = (form.get('title') as string | null) ?? undefined;
    } else {
      const b = (await req.json()) as { text?: string; title?: string };
      text = b.text ?? '';
      title = b.title;
    }
    if (!text.trim()) return fail(400, 'bad_request', 'No lyrics text');
    const p = parseSongFile(text, { title, linesPerSlide: l.settings.general.defaultLinesPerSlide });
    if (!p.sections.length) return fail(400, 'bad_request', 'No lyric sections found');
    const saved = PresentationSchema.parse({ ...p, rev: 1, createdAt: nowIso(), updatedAt: nowIso() });
    await save({ ...l, presentations: upsert(l.presentations, saved) });
    return json(saved, 201);
  }
  if (path === '/import/pro7' && m === 'POST') {
    if (!(req.headers.get('content-type') ?? '').includes('multipart/form-data'))
      return notInDemo('Importing from a folder on the NAS');
    const form = await req.formData();
    const f = form.get('file');
    if (!(f instanceof File)) return fail(400, 'bad_request', 'No file');
    const existing = form.get('existing') ?? 'keep';
    if (existing !== 'keep' && existing !== 'overwrite')
      return fail(400, 'bad_request', 'existing: keep or overwrite');
    return json(await importPro7Upload(f, existing), 202);
  }
  if (path === '/import/document' && m === 'POST') {
    const form = await req.formData();
    const f = form.get('file');
    if (!(f instanceof File)) return fail(400, 'bad_request', 'No file');
    return json(await importDocumentUpload(f, form), 202);
  }

  if (seg[0] === 'jobs') {
    const jobs = (await getDoc<Job[]>('jobs')) ?? [];
    if (!seg[1]) return json(jobs);
    const j = jobs.find((x) => x.id === seg[1]);
    return j ? json(j) : fail(404, 'not_found', 'No such job');
  }
  return undefined;
}
