import { fileUrl } from '@ordo/client';
import { CacheApiStore, fillCache } from '@ordo/cache';
import {
  drawnMediaIds,
  type ManifestFile,
  type Playlist,
  referencedFontFamilies,
  stillFile,
  visibleFonts,
  decksOf,
  entriesOf,
} from '@ordo/domain';
import { create } from 'zustand';
import type { LibraryData } from '../lib/libraryData.ts';
import { venueToday } from '../lib/planWords.ts';
import { sortPlaylistsUpcoming } from '../lib/playlists.ts';
import { useVenueLive } from '../lib/venueLive.ts';
import { KEPT_KEY } from '../state/copies.ts';
import { useLibrary } from '../state/library.ts';

/**
 * A plan kept on a phone for where there is no network (design/28 §3.10). Its words are in the library copy already; this
 * adds what its slides are drawn with, the pictures and the fonts, to the store where the thumbnail worker looks first.
 * Videos stay away, their stills come along. All of it goes with the library copy (state/copies.ts).
 */
type Kept = { auto?: boolean; plans: Record<string, { hashes: string[]; bytes: number }> };

/** At most this much, or a tenth of what the browser allows. */
const MOST_BYTES = 150 * 1024 ** 2;

function read(): Kept {
  try {
    const v = JSON.parse(localStorage.getItem(KEPT_KEY) ?? '{}') as Partial<Kept>;
    return { auto: v.auto === true, plans: v.plans && typeof v.plans === 'object' ? v.plans : {} };
  } catch {
    return { plans: {} };
  }
}
export const useKept = create<Kept & { busy?: string; error?: string }>(() => read());

function write(k: Kept): void {
  useKept.setState({ auto: k.auto, plans: k.plans });
  try {
    localStorage.setItem(KEPT_KEY, JSON.stringify({ auto: k.auto, plans: k.plans }));
  } catch {
    /* nothing can be written down: the files are found all the same */
  }
}

/** The pictures and fonts a plan's slides are drawn with, each once. */
export function planFiles(
  plan: Pick<Playlist, 'items'>,
  lib: Pick<LibraryData, 'presentations' | 'media' | 'fonts'>,
): ManifestFile[] {
  const media = new Map(lib.media.map((m) => [m.id, m]));
  const decks = new Map(lib.presentations.map((p) => [p.id, p]));
  const out = new Map<string, ManifestFile>();
  const still = (id: string | undefined) => {
    const m = id ? media.get(id) : undefined;
    const f = m && stillFile(m);
    if (f) out.set(f.hash, { hash: f.hash, bytes: f.bytes, mime: f.mime });
  };
  const fonts = visibleFonts(lib.fonts);
  for (const it of plan.items) {
    if (it.kind === 'media' || it.kind === 'timer') still(it.mediaId);
    for (const e of entriesOf(it)) if (e.kind === 'media') still(e.mediaId);
    for (const use of decksOf(it)) {
      const p = decks.get(use.presentationId);
      if (!p) continue;
      still(use.backgroundMediaId);
      still(p.backgroundMediaId);
      for (const s of p.sections.flatMap((sec) => sec.slides)) {
        still(s.backgroundMediaId);
        for (const id of drawnMediaIds(s)) still(id);
      }
      const names = new Set([...referencedFontFamilies([p], [])].map((f) => f.toLowerCase()));
      for (const f of fonts)
        if (names.has(f.family.toLowerCase()) && (!f.scope || f.scope === p.id))
          out.set(f.file.hash, { hash: f.file.hash, bytes: f.file.bytes, mime: f.file.mime });
    }
  }
  return [...out.values()];
}

export const bytesOf = (files: readonly ManifestFile[]): number =>
  files.reduce((n, f) => n + (f.bytes || 0), 0);

async function mostBytes(): Promise<number> {
  const quota = (await navigator.storage?.estimate?.().catch(() => undefined))?.quota;
  return quota ? Math.min(MOST_BYTES, quota / 10) : MOST_BYTES;
}

/** Take a kept plan's files away, but not those another kept plan needs. */
async function drop(ids: readonly string[]): Promise<void> {
  const was = read();
  const plans = Object.fromEntries(Object.entries(was.plans).filter(([id]) => !ids.includes(id)));
  const needed = new Set(Object.values(plans).flatMap((p) => p.hashes));
  const gone = ids.flatMap((id) => was.plans[id]?.hashes ?? []).filter((h) => !needed.has(h));
  write({ ...was, plans });
  if (!gone.length) return;
  const c = await caches.open('ordo-files');
  for (const h of gone) await c.delete(`/__ordo_cache/${h}`);
}
export const forgetPlan = (id: string): Promise<void> => drop([id]);

/** Fetch what is missing of a plan, and let go of those that are over. */
export async function keepPlan(plan: Playlist): Promise<void> {
  if (useKept.getState().busy) return;
  useKept.setState({ busy: plan.id, error: undefined });
  try {
    const { data } = useLibrary.getState();
    const today = venueToday(data.settings.general.timeZone);
    const over = Object.keys(read().plans).filter((id) => {
      const p = data.playlists.find((x) => x.id === id);
      return id !== plan.id && (!p || (!!p.serviceDate && p.serviceDate < today));
    });
    if (over.length) await drop(over);
    const files = planFiles(plan, data);
    if (bytesOf(files) > (await mostBytes())) {
      useKept.setState({ error: 'This plan is too large to keep on this device.' });
      return;
    }
    // Asked, not needed: a browser that says no may throw the files away when it runs out of space.
    void navigator.storage?.persist?.().catch(() => false);
    // Written down first: what a closed page leaves behind is still known, and goes with the plan.
    const before = read();
    const had = before.plans[plan.id]?.hashes ?? [];
    const now = files.map((f) => f.hash);
    write({
      ...before,
      plans: { ...before.plans, [plan.id]: { hashes: [...new Set([...had, ...now])], bytes: 0 } },
    });
    const store = new CacheApiStore('ordo-files');
    const r = await fillCache(store, files, async (hash) => {
      const res = await fetch(fileUrl(hash), { credentials: 'same-origin' });
      if (!res.ok) throw new Error(`${res.status}`);
      return res.blob();
    });
    if (r.failed.length) {
      useKept.setState({
        error: 'Not everything could be kept. This device may be out of space, or ordo out of reach.',
      });
      return;
    }
    // What the plan no longer shows goes.
    const mine = new Set(now);
    const others = new Set(
      Object.entries(read().plans).flatMap(([id, p]) => (id === plan.id ? [] : p.hashes)),
    );
    const c = await caches.open('ordo-files');
    for (const h of had) if (!mine.has(h) && !others.has(h)) await c.delete(`/__ordo_cache/${h}`);
    write({ ...read(), plans: { ...read().plans, [plan.id]: { hashes: now, bytes: bytesOf(files) } } });
  } catch {
    useKept.setState({ error: 'This device could not keep the plan.' });
  } finally {
    useKept.setState({ busy: undefined });
  }
}

/** Whether all a plan needs is kept: undefined when it is not kept at all. */
export function keptWhole(plan: Playlist, files: readonly ManifestFile[], kept: Kept): boolean | undefined {
  const k = kept.plans[plan.id];
  if (!k) return undefined;
  const have = new Set(k.hashes);
  return k.bytes === bytesOf(files) && files.every((f) => have.has(f.hash));
}

/** By itself, for the next plan, where somebody has asked for that; never while a service is on. */
export function keepNext(): void {
  const kept = read();
  const { data, source } = useLibrary.getState();
  if (!kept.auto || source !== 'hub' || useVenueLive.getState().live || document.hidden) return;
  const today = venueToday(data.settings.general.timeZone);
  const next = sortPlaylistsUpcoming(data.playlists, today)[0];
  if (!next?.serviceDate || next.serviceDate < today) return;
  if (!keptWhole(next, planFiles(next, data), kept)) void keepPlan(next);
}

export function setAuto(auto: boolean): void {
  write({ ...read(), auto });
  if (auto) keepNext();
}
