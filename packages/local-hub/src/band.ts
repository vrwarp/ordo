/**
 * What the band's page asks of the library (design/44 §3), in the demo: one visitor who is everybody, on tabs of one browser.
 * Codes and other people's devices are the real hub's.
 */
import {
  type BandBundle,
  type BandDoc,
  type BandPut,
  type BandRecord,
  bandPlan,
  bandSong,
  changedBand,
  goodData,
  type LastPlayed,
  mayPut,
  newId,
  type Playlist,
  putDoc,
} from '@ordo/domain';
import { type BandLeft, BandPlanBody, type BandPlayedRow, type LibrarySnapshot } from '@ordo/protocol';

export type BandStore = {
  library(): Promise<LibrarySnapshot>;
  save(next: LibrarySnapshot): Promise<void>;
  getDoc<T>(key: string): Promise<T | undefined>;
  putDoc(key: string, value: unknown): Promise<void>;
};
type Kept = {
  docs: BandDoc[];
  left: BandLeft[];
  played: BandPlayedRow[];
};
const KEY = 'band';
const YEAR = 365 * 86_400_000;
const ME = 'person:demo';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const done = () => new Response(null, { status: 204 });

/** Undefined: not of the band. */
export async function bandAnswer(
  s: BandStore,
  m: string,
  seg: readonly string[],
  req: Request,
): Promise<Response | undefined> {
  if (seg[0] !== 'band') return undefined;
  const kept = (await s.getDoc<Kept>(KEY)) ?? { docs: [], left: [], played: [] };
  const keep = (k: Partial<Kept>) => s.putDoc(KEY, { ...kept, ...k });
  const at = `${m} ${seg[1]}`;
  if (at === 'POST sync') {
    const b = (await req.json()) as { songs?: Record<string, number>; put?: BandPut[] };
    const l = await s.library();
    const docs = new Map(kept.docs.map((d) => [`${d.kind}:${d.id}`, d]));
    for (const p of b.put ?? []) {
      if (!mayPut(p, { guest: false }) || !goodData(p)) continue;
      const next = putDoc(docs.get(`${p.kind}:${p.id}`), p, { at: Date.now(), by: 'You', freeId: newId });
      if (next) docs.set(`${next.kind}:${next.id}`, next);
    }
    if (b.put?.length) await keep({ docs: [...docs.values()] });
    const songs = l.presentations.filter((p) => p.kind === 'song' && !p.archived).map(bandSong);
    const title = (it: Playlist['items'][number]) => {
      if (it.kind === 'presentation') {
        const p = l.presentations.find((x) => x.id === it.presentationId);
        return p?.kind === 'song' ? null : (p?.title ?? '');
      }
      return 'title' in it && typeof it.title === 'string' ? it.title : '';
    };
    return json({
      at: Date.now(),
      me: { id: ME, name: 'You' },
      songs: songs.filter((x) => b.songs?.[x.id] !== x.rev),
      has: songs.map((x) => x.id),
      plans: l.playlists.map((p) => bandPlan(p, title)),
      docs: [...docs.values()],
      played: last(kept.played),
    } satisfies BandBundle);
  }
  if (at === 'POST plan') {
    const { plan, changes } = BandPlanBody.parse(await req.json());
    const l = await s.library();
    const cur = l.playlists.find((p) => p.id === plan);
    if (!cur) return json({ error: { code: 'not_found', message: 'No such set' } }, 404);
    const by = new Map(changes.map((c) => [c.item, c]));
    const items = cur.items.map((it) => {
      const c = by.get(it.id);
      if (!c || it.kind !== 'presentation') return it;
      const { item: _i, sections, skipped, ...said } = c;
      const { band: was, sections: order, skipped: out, ...rest } = it;
      const now = changedBand(was, said);
      const next = sections === undefined ? order : (sections ?? undefined);
      return {
        ...rest,
        ...(now ? { band: now } : {}),
        ...(next ? { sections: next } : {}),
        ...((skipped ?? out) ? { skipped: true } : {}),
      };
    });
    const saved = { ...cur, items, rev: cur.rev + 1 } as Playlist;
    await s.save({ ...l, playlists: l.playlists.map((p) => (p.id === plan ? saved : p)) });
    return json({ rev: saved.rev });
  }
  if (at === 'GET records') return json(kept.left);
  if (at === 'POST records') {
    const { plan, record } = (await req.json()) as { plan: string; record: BandRecord };
    const name = (await s.library()).playlists.find((p) => p.id === plan)?.name ?? '';
    const id = `led:${newId()}`;
    const row: BandLeft = {
      id,
      plan,
      name,
      at: Date.now(),
      rehearsal: !!record.rehearsal,
      played: record.played,
      tried: record.tried,
      ...(record.skips ? { skips: record.skips } : {}),
      settled: [],
    };
    await keep({
      left: [row, ...kept.left].slice(0, 50),
      played: [
        ...kept.played,
        ...(record.rehearsal ? [] : record.played.map((p) => ({ ...p, service: id }) as BandPlayedRow)),
      ],
    });
    return json({ id }, 201);
  }
  if (at === 'PUT records') {
    const b = (await req.json()) as { settled?: string[]; rehearsal?: boolean };
    await keep({ left: kept.left.map((r) => (r.id === seg[2] ? { ...r, ...b } : r)) });
    return done();
  }
  if (at === 'GET played') {
    const q = new URL(req.url).searchParams;
    const from = Date.parse(q.get('from') ?? '') || 0;
    const to = (Date.parse(q.get('to') ?? '') || Date.now()) + 86_400_000;
    return json(kept.played.filter((r) => r.at >= from && r.at < to));
  }
  if (at === 'POST played') {
    const b = (await req.json()) as
      | { gone: true; service: string; item: string }
      | { song: string; at: number; key?: string };
    if ('gone' in b) {
      await keep({ played: kept.played.filter((r) => r.service !== b.service || r.item !== b.item) });
      return done();
    }
    const p = (await s.library()).presentations.find((x) => x.id === b.song);
    const key = b.key ?? p?.meta.key;
    await keep({
      played: [
        ...kept.played,
        {
          service: `hand:${newId()}`,
          item: newId(),
          song: b.song,
          title: p?.title ?? '',
          at: b.at,
          ...(key ? { key } : {}),
        } as BandPlayedRow,
      ],
    });
    return done();
  }
  if (m === 'GET' && (seg[1] === 'devices' || seg[1] === 'codes')) return json([]);
  return undefined;
}

function last(rows: readonly BandPlayedRow[]): Record<string, LastPlayed> {
  const out: Record<string, LastPlayed> = {};
  for (const r of [...rows].sort((a, b) => a.at - b.at)) {
    const year = (out[r.song]?.year ?? 0) + (r.at > Date.now() - YEAR ? 1 : 0);
    out[r.song] = { last: r.at, ...(r.key ? { key: r.key } : {}), year };
  }
  return out;
}
