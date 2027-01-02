import { ApiFailure, api, DEMO, isLocalTransport } from '@ordo/client';
import { type Font, scaleField, visibleFonts } from '@ordo/domain';
import { thumbKey, type ThumbSource } from '@ordo/domain/thumbs.ts';
import { accessTo, mayEdit } from '../lib/access.ts';
import { capabilities } from '../lib/capabilities.ts';
import { thisIsPhone } from '../lib/layout.ts';
import { useLibrary } from '../state/library.ts';
import { useLive } from '../state/live.ts';
import { capOf, useSession } from '../state/session.ts';
import { useUnsaved } from '../state/unsaved.ts';
import type { ThumbJob } from '../workers/thumb.worker.ts';
import type { ThumbKeeper } from './thumbs.ts';

/**
 * Where thumbnails come from and go to (design/52 §5): kept on this computer, else on the hub, else drawn here and given to
 * both. Nothing here fails: a thumbnail that cannot be had is drawn.
 */
export const THUMB_CACHE = 'ordo-thumbs';
/** At some 30 KB each, about 150 MB. */
const KEPT_MOST = 5000;
const LOOK_EVERY = 200;
/** How long the hub may take: in a service a slide is drawn here sooner. */
const WAIT_MS = 3000;
const WAIT_LIVE_MS = 300;
/** A changed slide is given once its deck is saved; looked at this often. */
const GIVE_MS = 3000;
const GIVE_MOST = 60;
/** After the hub refused one. */
const REST_MS = 120_000;

let fontsOf: readonly Font[] | undefined;
let keyFonts: ThumbSource['fonts'] = [];
/** The library's fonts as a key takes them. */
function fontsNow(): ThumbSource['fonts'] {
  const { fonts } = useLibrary.getState().data;
  if (fonts !== fontsOf) {
    fontsOf = fonts;
    keyFonts = visibleFonts(fonts).map((f) => ({
      family: f.family,
      file: { hash: f.file.hash },
      ...(f.scope ? { scope: f.scope } : {}),
      ...scaleField(f),
    }));
  }
  return keyFonts;
}

export const keyOfJob = (job: ThumbJob): string =>
  thumbKey({
    slide: job.slide,
    isSong: job.isSong,
    bg: job.bg,
    images: job.images,
    fonts: fontsNow(),
    scope: job.of,
  });

const path = (key: string) => `/__ordo_thumb/${key}`;
export const thumbUrl = (of: string, key: string): string =>
  `/presentations/${encodeURIComponent(of)}/thumbs/${key}`;

/** A service runs here or on the hub. */
export function serviceOn(): boolean {
  const l = useLive.getState();
  return l.state.mode === 'live' || l.held || l.authority === 'fallback';
}

/** Whether this computer's drawings are for everyone: a desktop, signed in without limits, that may edit the deck. */
export function mayGive(of: string): boolean {
  const { data } = useLibrary.getState();
  return (
    !thisIsPhone() &&
    !capabilities().coarsePointer &&
    capOf(useSession.getState().me) === 'full' &&
    data.presentations.some((p) => p.id === of) &&
    mayEdit(accessTo(data, 'presentations', of))
  );
}

const here = () => (typeof caches === 'undefined' ? undefined : caches.open(THUMB_CACHE));
let puts = 0;
export async function keepHere(key: string, blob: Blob): Promise<void> {
  try {
    const c = await here();
    await c?.put(path(key), new Response(blob, { headers: { 'content-type': 'image/jpeg' } }));
    if (!c || ++puts % LOOK_EVERY) return;
    // The first that came go first.
    const all = await c.keys();
    for (const r of all.slice(0, Math.max(0, all.length - KEPT_MOST))) await c.delete(r);
  } catch {
    /* no room: it is asked for again */
  }
}
export async function isHere(key: string): Promise<boolean> {
  return !!(await (await here())?.match(path(key)).catch(() => undefined));
}

export async function give(of: string, key: string, blob: Blob): Promise<void> {
  await api(thumbUrl(of, key), { method: 'PUT', body: blob, headers: { 'content-type': 'image/jpeg' } });
}

export function createThumbStore(): ThumbKeeper {
  /** The newest drawing of each slide that the hub has not got, by slide and background. */
  const waiting = new Map<string, { of: string; key: string; blob: Blob }>();
  /** What was looked for, and is not on the hub either. */
  const lacks = new Set<string>();
  const asked = new WeakMap<ThumbJob, string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let restUntil = 0;
  const away = () => DEMO || isLocalTransport();

  const later = () => {
    if (!timer && waiting.size) timer = setTimeout(() => void giveThem(), GIVE_MS);
  };
  async function giveThem(): Promise<void> {
    const unsaved = useUnsaved.getState().items;
    for (const [slot, w] of waiting) {
      if (serviceOn() || !useLive.getState().hubConnected || Date.now() < restUntil) break;
      // What is not saved is nobody else's yet, and may never be.
      if (unsaved[`pres:${w.of}`]) continue;
      waiting.delete(slot);
      if (!mayGive(w.of)) continue;
      try {
        await give(w.of, w.key, w.blob);
      } catch {
        restUntil = Date.now() + REST_MS;
      }
    }
    timer = undefined;
    later();
  }

  return {
    async read(job) {
      const of = job.of!;
      let key: string;
      try {
        key = keyOfJob(job);
        asked.set(job, key);
        const kept = await (await here())?.match(path(key)).catch(() => undefined);
        if (kept) return await kept.blob();
      } catch {
        return undefined;
      }
      // A deck the hub may not have yet is not asked about.
      if (away() || !useLibrary.getState().data.presentations.some((p) => p.id === of)) return undefined;
      if (!useLive.getState().hubConnected) return undefined;
      const stop = new AbortController();
      const t = setTimeout(() => stop.abort(), serviceOn() ? WAIT_LIVE_MS : WAIT_MS);
      try {
        const blob = await api<Blob | undefined>(thumbUrl(of, key), { signal: stop.signal });
        if (blob instanceof Blob && blob.size) {
          void keepHere(key, blob);
          return blob;
        }
        lacks.add(key);
      } catch (e) {
        // An older hub, or a deck that has gone: drawn here.
        if (!(e instanceof ApiFailure)) return undefined;
      } finally {
        clearTimeout(t);
      }
      return undefined;
    },
    drew(job, blob) {
      let key: string;
      try {
        key = keyOfJob(job);
      } catch {
        return;
      }
      // The fonts changed while it was drawn: which of them it has, nobody knows.
      if (asked.get(job) !== key) return;
      void keepHere(key, blob);
      if (away() || !lacks.delete(key)) return;
      const slot = `${job.of}:${job.slide.id}:${job.bg ?? ''}`;
      waiting.delete(slot);
      waiting.set(slot, { of: job.of!, key, blob });
      if (waiting.size > GIVE_MOST) waiting.delete(waiting.keys().next().value!);
      later();
    },
  };
}
