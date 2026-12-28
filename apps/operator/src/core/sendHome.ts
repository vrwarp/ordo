import { api, ApiFailure, appHeaders } from '@ordo/client';
import type { Font, Media, Playlist, PlaylistItem, Presentation } from '@ordo/domain';
import { API_PREFIX, HEADER_CHANGE, HEADER_ROOM, type ServiceFixesRes } from '@ordo/protocol';
import { same } from '../lib/jsonEqual.ts';
import type { Clash } from './clash.ts';
import {
  type FixesChange,
  isSave,
  openSave,
  type RecordChange,
  type SaveChange,
  type SavedHere,
  type Waiting,
  type WaitingList,
} from './waiting.ts';

/*
 * What waits goes to the hub (design/40 §5) while no service runs here: media with their files, then decks and songs with
 * theirs, playlists, and what was fixed in a service, so that nothing names what the hub does not have yet. Each keeps its
 * place in the list until the hub has said that it has it, so what is cut off is sent again, and the hub takes it once.
 */

export type SendDeps = {
  list: WaitingList;
  /** Whether the hub is there and no service runs here. Asked before each one. */
  may(): boolean;
  now(): number;
  log(level: 'info' | 'warn', text: string): void;
  toast(text: string, kind: 'warn' | 'error'): void;
  /** A file of this computer. */
  file(hash: string): Promise<Blob | undefined>;
  /** What people call an item of a playlist. */
  row(it: PlaylistItem): string;
  /** The hub has it now, as this: the copy here is told before the change leaves the top of it. */
  took(s: SavedHere): void;
};

const said = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const status = (e: unknown): number => (e instanceof ApiFailure ? e.status : 0);

/** The hub will never take it as it is. */
const never = (e: unknown): boolean => [400, 403, 413, 415, 422].includes(status(e));

/** Not sent now: no answer, or a service began. It keeps its place. */
class Stopped extends Error {}

const ORDER = { media: 0, font: 0, presentation: 1, playlist: 2 } as const;
const rank = (w: Waiting): number =>
  isSave(w) ? (w.what === 'font' && w.entity.scope ? 5 : ORDER[w.what]) : w.kind === 'record' ? 3 : 4;

export async function sendWaiting(d: SendDeps): Promise<void> {
  const tried = new Set<string>();
  for (;;) {
    if (!d.may()) return;
    const next = d.list.list
      .filter(
        (w): w is FixesChange | RecordChange | SaveChange =>
          w.kind !== 'ended' && w.state === 'waiting' && !tried.has(w.id),
      )
      .sort((a, b) => rank(a) - rank(b))[0];
    if (!next) return;
    tried.add(next.id);
    try {
      if (isSave(next)) {
        await sendSave(d, next);
        continue;
      }
      if (next.kind === 'record') {
        await api('/services', {
          method: 'POST',
          json: next.record,
          ...(next.room ? { headers: { [HEADER_ROOM]: next.room } } : {}),
        });
        const { copy: _copy, ...record } = next.record;
        await settle(d, next.id, { state: 'confirmed', record });
        continue;
      }
      const done = await sendFixes(next);
      await settle(d, next.id, done);
      if (done.state === 'left-out')
        d.toast(
          `Somebody else changed “${next.title}” while this computer was away. Their words stay; look at yours in Changes for the hub.`,
          'warn',
        );
    } catch (e) {
      if (!never(e)) {
        if (!(e instanceof Stopped)) d.log('warn', `changes made here wait for the hub: ${said(e)}`);
        return;
      }
      d.log('warn', `the hub cannot take a change made here: ${said(e)}`);
      if (isSave(next)) {
        // Somebody's work: it stays here, and says why.
        await settle(d, next.id, { state: 'left-out', why: 'refused', said: [said(e)] });
        d.toast(
          `The hub did not take “${next.title}”: ${said(e)} It is kept in Changes for the hub.`,
          'error',
        );
        continue;
      }
      if (next.kind === 'record') {
        await settle(d, next.id, { state: 'confirmed' });
        continue;
      }
      d.toast(`The changes made live could not be saved: ${said(e)}`, 'error');
      await settle(d, next.id, { state: 'confirmed' });
    }
  }
}

async function sendFixes(w: FixesChange): Promise<Partial<FixesChange>> {
  const r = await api<ServiceFixesRes | undefined>('/service-fixes', { method: 'POST', json: w.fixes });
  const left = (r?.left ?? []).filter((x) => x.why === 'changed' && x.texts.length);
  return left.length ? { state: 'left-out', left } : { state: 'confirmed' };
}

const settle = (
  d: SendDeps,
  id: string,
  done: Partial<FixesChange> | Partial<SaveChange> | Partial<RecordChange>,
): Promise<void> =>
  d.list.update((l) => l.map((w) => (w.id === id ? ({ ...w, ...done, at: d.now() } as Waiting) : w)));

// ---- one deck, playlist or media item

async function sendSave(d: SendDeps, w: SaveChange): Promise<void> {
  if (isFont(w)) return sendFont(d, w);
  if (!isDoc(w)) return;
  const r = w.what === 'media' ? await sendMedia(d, w) : await sendAfterGiven(d, w);
  if ('why' in r) {
    await settle(d, w.id, { state: 'left-out', why: r.why });
    d.toast(
      `“${w.title}” was deleted at church while this computer was away. Yours is in Changes for the hub.`,
      'warn',
    );
    return;
  }
  d.took({ what: w.what, entity: r.saved } as SavedHere);
  const { clashes } = r;
  if (clashes?.length)
    d.toast(
      `Somebody at church changed the same in “${w.title}”. Theirs is there now; look at yours in Changes for the hub.`,
      'warn',
    );
  const { mergeTheirs } = await import('./clash.ts');
  await d.list.update((l, id) =>
    l.map((x) => {
      if (x.id === w.id)
        return {
          ...x,
          ...(clashes?.length ? { state: 'left-out', why: 'changed', clashes } : { state: 'confirmed' }),
          at: d.now(),
        } as Waiting;
      // Saved here again while this one was on its way: made from what the hub has now.
      if (x !== openSave(l, w.what, w.entity.id)) return x;
      const m = mergeTheirs(w.what, w.entity, x.entity as Any, r.saved);
      return (
        m.clashes.length
          ? // What clashes is found, and asked, when it is sent: no version of the hub's is this one.
            { ...x, id: id(), base: { ...w.entity, rev: 0 } }
          : { ...x, id: id(), base: r.saved, entity: m.merged, given: undefined }
      ) as Waiting;
    }),
  );
}

type Any = Presentation | Playlist | Media;
type Doc = Extract<SaveChange, { what: 'presentation' | 'playlist' | 'media' }>;
type OwnFont = Extract<SaveChange, { what: 'font' }>;
const isFont = (w: SaveChange): w is OwnFont => w.what === 'font';
const isDoc = (w: SaveChange): w is Doc => !isFont(w);

/** One that came in a PowerPoint the hub reads there itself; it stays here until the deck has gone. */
async function sendFont(d: SendDeps, w: OwnFont): Promise<void> {
  const f = w.entity;
  if (f.scope) {
    const stays = d.list.list.some(
      (x) => isSave(x) && x.what === 'presentation' && x.entity.id === f.scope && x.state !== 'confirmed',
    );
    if (!stays) await settle(d, w.id, { state: 'confirmed' });
    return;
  }
  const file = await d.file(f.file.hash);
  if (!file) {
    d.log('warn', `the font ${f.family} is not on this computer any more`);
    await settle(d, w.id, { state: 'confirmed' });
    return;
  }
  const form = new FormData();
  form.append('family', f.family);
  form.append('weight', String(f.weight));
  form.append('style', f.style);
  form.append('file', file, `${f.family}.${f.file.mime.replace('font/', '')}`);
  // Sent twice it is the same font once: the hub has one of each family, weight and style.
  const [saved] = await api<Font[]>('/fonts/upload', { method: 'POST', body: form });
  if (saved) d.took({ what: 'font', entity: saved });
  await settle(d, w.id, { state: 'confirmed' });
}
/** `clashes`: the hub has everything but these. */
type Sent = { saved: Any; clashes?: Clash[] } | { why: 'gone' };

/** Two versions with the same in them, whoever saved them and when. */
export function sameContent(a: Any, b: Any): boolean {
  const content = ({ rev: _r, updatedAt: _u, createdAt: _c, ...x }: Any & { createdAt?: string }) => x;
  return same(content(a), content(b));
}

/** Another laptop may have sent the version it was given (step 6): that one goes first, and the hub takes it once. */
async function sendAfterGiven(d: SendDeps, w: Doc): Promise<Sent> {
  const { given, ...own } = w;
  if (!given) return sendEntity(d, w);
  const first = await sendEntity(d, { ...own, id: given.id, entity: given.entity } as Doc);
  if ('why' in first) return first;
  const { mergeTheirs } = await import('./clash.ts');
  const m = mergeTheirs(w.what, given.entity, w.entity, first.saved, d.row);
  // What clashed in the earlier one is not asked: this one was made on top of it.
  if (sameContent(m.merged, first.saved)) return { saved: first.saved, clashes: m.clashes };
  const r = await sendEntity(d, { ...own, entity: m.merged, base: first.saved } as Doc);
  return 'why' in r ? r : { ...r, clashes: [...m.clashes, ...(r.clashes ?? [])] };
}

const MAX_MERGES = 5;

async function sendEntity(d: SendDeps, w: Doc): Promise<Sent> {
  const at = w.what === 'presentation' ? '/presentations' : '/playlists';
  const { id } = w.entity;
  if (w.what === 'presentation') await sendFiles(d, w);
  const headers = { [HEADER_CHANGE]: w.id };
  let { base } = w;
  let ours: Any = w.entity;
  const clashes: Clash[] = [];
  for (let n = 0; n < MAX_MERGES; n++) {
    if (!d.may()) throw new Stopped();
    try {
      // No lower than the version it has here, so the page that shows it goes on from it.
      const atLeast = w.entity.rev + (n ? 1 : 0);
      return {
        saved: base
          ? await api<Any>(`${at}/${id}?atLeast=${atLeast}`, {
              method: 'PUT',
              headers,
              json: { ...ours, rev: base.rev },
            })
          : await api<Any>(`${at}?atLeast=${atLeast}`, { method: 'POST', headers, json: ours }),
        clashes,
      };
    } catch (e) {
      if (status(e) === 404) return { why: 'gone' };
      if (status(e) !== 409) throw e;
      const theirs = await api<Any>(`${at}/${id}`);
      if (sameContent(theirs, ours)) return { saved: theirs, clashes };
      const { allOf, mergeTheirs } = await import('./clash.ts');
      if (!base)
        return { saved: theirs, clashes: [allOf(ours, theirs, 'The hub has another version of it', d.row)] };
      const m = mergeTheirs(w.what, base, ours, theirs, d.row);
      clashes.push(...m.clashes);
      if (sameContent(theirs, m.merged)) return { saved: theirs, clashes };
      ours = m.merged;
      base = theirs as typeof base;
    }
  }
  throw new Error('it changes at church all the time');
}

// ---- files

/** What goes in one request; anything larger goes in pieces, and goes on where it stopped. */
const ONE_REQUEST = 16 * 1024 * 1024;
const PIECE = 8 * 1024 * 1024;

/** The uploads that were cut off, by change and file. */
const begun = new Map<string, string>();

async function inPieces<T>(
  d: SendDeps,
  key: string,
  file: Blob,
  make: { name: string } & Record<string, unknown>,
  change: string,
): Promise<T> {
  const headers = { [HEADER_CHANGE]: change };
  let id = begun.get(key);
  let offset = 0;
  if (id)
    try {
      offset = (await api<{ offset: number }>(`/media/uploads/${id}`)).offset;
    } catch (e) {
      if (status(e) !== 404) throw e;
      id = undefined;
    }
  if (!id) {
    id = (
      await api<{ id: string }>('/media/uploads', {
        method: 'POST',
        headers,
        json: { ...make, size: file.size },
      })
    ).id;
    begun.set(key, id);
  }
  for (;;) {
    if (!d.may()) throw new Stopped();
    const res = await fetch(`${API_PREFIX}/media/uploads/${id}`, {
      method: 'PATCH',
      credentials: 'same-origin',
      headers: {
        ...appHeaders(),
        ...headers,
        'upload-offset': String(offset),
        'content-type': 'application/offset+octet-stream',
      },
      body: file.slice(offset, offset + PIECE),
    });
    const at = Number(res.headers.get('upload-offset'));
    if (res.status === 201) {
      begun.delete(key);
      return (await res.json()) as T;
    }
    if (res.status === 204 || (res.status === 409 && Number.isFinite(at))) {
      offset = at;
      continue;
    }
    begun.delete(key);
    const err = (await res.json().catch(() => undefined)) as
      | { error?: { code: string; message: string } }
      | undefined;
    throw new ApiFailure(
      res.status,
      err?.error?.code ?? 'upload_failed',
      err?.error?.message ?? res.statusText,
    );
  }
}

const hashesIn = (x: unknown): Set<string> =>
  new Set(JSON.stringify(x).match(/(?<=")[0-9a-f]{64}(?=")/g) ?? []);

/** The deck's own files that the hub has not: its PowerPoint, and the outlines of its shapes. */
async function sendFiles(d: SendDeps, w: SaveChange): Promise<void> {
  const known = w.base ? hashesIn(w.base) : new Set<string>();
  const hashes = [...hashesIn(w.entity)].filter((h) => !known.has(h));
  if (!hashes.length) return;
  const { have } = await api<{ have: string[] }>('/files/have', { method: 'POST', json: { hashes } });
  const there = new Set(have);
  let form = new FormData();
  let n = 0;
  let bytes = 0;
  const flush = async () => {
    if (!n) return;
    await api('/files/kept', { method: 'POST', body: form });
    form = new FormData();
    n = 0;
    bytes = 0;
  };
  for (const h of hashes) {
    if (there.has(h)) continue;
    const file = await d.file(h);
    if (!file) continue;
    if (file.size > ONE_REQUEST) {
      await inPieces(d, `${w.id} ${h}`, file, { name: h, kept: true }, w.id);
      continue;
    }
    if (n >= 40 || bytes + file.size > ONE_REQUEST) await flush();
    if (!d.may()) throw new Stopped();
    form.append('file', file, h);
    n++;
    bytes += file.size;
  }
  await flush();
}

/** The sound as people set it: how loud it is by itself the hub measures, and that is no change of theirs. */
const soundOf = (m: Media | undefined) => ({ gainDb: m?.audio?.gainDb ?? 0, pairId: m?.audio?.pairId });

/** What people set on a media item and `from` has not. Empty: there is nothing to save. */
export function setOn(from: Media | undefined, m: Media): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of ['name', 'tags', 'loop', 'isBackground'] as const)
    if (!same(m[k], from?.[k])) out[k] = m[k];
  if (!same(m.midi, from?.midi)) out.midi = m.midi ?? null;
  if (!same(soundOf(m), soundOf(from))) out.audio = soundOf(m);
  return out;
}

async function sendMedia(d: SendDeps, w: SaveChange & { what: 'media' }): Promise<Sent> {
  const m = w.entity;
  let saved = w.base;
  try {
    if (!saved) saved = await newMedia(d, m, w.id);
    const patch = setOn(saved, m);
    return {
      saved: Object.keys(patch).length
        ? await api<Media>(`/media/${m.id}`, { method: 'PUT', json: patch })
        : await api<Media>(`/media/${m.id}`),
    };
  } catch (e) {
    if (status(e) === 404) return { why: 'gone' };
    throw e;
  }
}

async function newMedia(d: SendDeps, m: Media, change: string): Promise<Media> {
  const file = await d.file(m.original.hash);
  if (!file) throw new ApiFailure(422, 'no_file', 'Its file is not on this computer any more.');
  const still = m.delivery && m.delivery.hash !== m.original.hash ? await d.file(m.delivery.hash) : undefined;
  try {
    if (file.size > ONE_REQUEST && !still)
      return await inPieces<Media>(
        d,
        change,
        file,
        { name: m.name, isBackground: m.isBackground, tags: m.tags, loop: m.loop, id: m.id },
        change,
      );
    const form = new FormData();
    form.append('id', m.id);
    form.append('name', m.name);
    form.append('isBackground', String(m.isBackground));
    form.append('loop', String(m.loop));
    form.append('tags', m.tags.join(','));
    if (m.generated) form.append('generated', JSON.stringify(m.generated));
    if (m.countdown) form.append('countdown', JSON.stringify(m.countdown));
    form.append('file', file, m.name);
    if (still) form.append('raster', still, `${m.name}.png`);
    return await api<Media>('/media', { method: 'POST', headers: { [HEADER_CHANGE]: change }, body: form });
  } catch (e) {
    // It is there: the answer to the first time was lost with the connection.
    if (status(e) !== 409) throw e;
    return await api<Media>(`/media/${m.id}`);
  }
}
