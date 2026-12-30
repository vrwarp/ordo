import { api, ApiFailure } from '@ordo/client';
import type { GeneratedSpec, Media } from '@ordo/domain';
import { CAST_LOOP_MAX, type CastPass, HEADER_CAST } from '@ordo/protocol/cast.ts';
import { MOTION_LOOP } from '@ordo/renderer/motion/size.ts';
import { bakeEngine } from '../lib/capabilities.ts';
import type { LoopReq, LoopRes } from '../workers/loop.worker.ts';
import { log } from './log.ts';
import { useLaunch } from './outputs.ts';
import { setTvLoops, useStillBackgrounds, venueMoves } from './show.ts';

/**
 * The generated backgrounds of a show on a TV as videos (design/46 §8): the TV cannot draw them, so this page makes each
 * one while the show runs, one after the other, and leaves it at the hub, which keeps it for a day. Until one is there
 * the TV shows its still, as it does wherever none can be made.
 */

/** A worker that has not answered by then never will. */
const TOO_LONG_MS = 5 * 60_000;

const keyOf = (spec: GeneratedSpec) => JSON.stringify([MOTION_LOOP.v, spec]);
const url = (p: CastPass, name: string) => `/casting/${encodeURIComponent(p.id)}/loops/${name}`;

/** What they are called at the hub, by recipe: only those that this show's TV may have. */
let ready = new Map<string, string>();
/** Recipes that no video comes of. */
const refused = new Set<string>();
/** Those that the TV failed on once, with this pass. */
const doubted = new Set<string>();
/** Those made in this show, for a hub that was started again. */
const made = new Map<string, Blob>();
/** This browser makes none at all. */
let unable = false;
let of: string | undefined;
let wanted: GeneratedSpec[] = [];
let running: AbortController | undefined;

/** May this computer make them, and does anyone want them to move? A phone has better things to do in a show. */
function may(): boolean {
  return (
    !unable &&
    venueMoves() &&
    !useStillBackgrounds.getState().on &&
    typeof VideoEncoder !== 'undefined' &&
    bakeEngine({ navigator, window } as unknown as Parameters<typeof bakeEngine>[0]) &&
    // Never beside the venue's own screens on this computer.
    !Object.values(useLaunch.getState().open).some(Boolean)
  );
}

/** The video at the hub for a generated background; undefined: the still. */
export function loopOf(m: Media): string | undefined {
  if (!m.generated || !venueMoves() || useStillBackgrounds.getState().on) return undefined;
  return ready.get(keyOf(m.generated));
}

/** The TV could not play one. Once may be a hub that was started again and lost it: it is seen to there first. */
export function loopFailed(name: string): void {
  for (const [k, n] of ready)
    if (n === name) {
      ready.delete(k);
      (doubted.has(k) ? refused : doubted).add(k);
    }
}

export function dropLoops(): void {
  running?.abort();
  running = undefined;
  ready = new Map();
  made.clear();
  refused.clear();
  doubted.clear();
  of = undefined;
  wanted = [];
  setTvLoops(0);
}

/** Sees to it that the TV gets a video of each, the first ones first. `there`: one more is. `gone`: the hub does not know the pass. */
export function keepLoops(p: CastPass, all: readonly Media[], there: () => void, gone: () => void): void {
  if (of !== p.id) {
    // Another pass, or a hub that knows nothing any more: it is asked anew.
    running?.abort();
    running = undefined;
    ready = new Map();
    doubted.clear();
    of = p.id;
  }
  wanted = all.flatMap((m) => (m.generated ? [m.generated] : []));
  if (running || !next()) return;
  const mine = new AbortController();
  running = mine;
  void run(p, mine.signal, there)
    .catch((e: unknown) => {
      if (mine.signal.aborted) return;
      if (e instanceof ApiFailure && e.status === 404) {
        gone();
        return;
      }
      // The next slide tries again.
      log('warn', `a loop for the TV failed: ${String(e)}`);
    })
    .finally(() => {
      if (running !== mine) return;
      running = undefined;
      setTvLoops(0);
    });
}

const left = () => {
  const keys = new Set(wanted.map(keyOf));
  return [...keys].filter((k) => !ready.has(k) && !refused.has(k)).length;
};
const next = () => (may() ? wanted.find((s) => !ready.has(keyOf(s)) && !refused.has(keyOf(s))) : undefined);

async function run(p: CastPass, stop: AbortSignal, there: () => void): Promise<void> {
  const headers = { [HEADER_CAST]: p.key };
  for (let spec = next(); spec && !stop.aborted; spec = next()) {
    const key = keyOf(spec);
    const name = await digest(key);
    const { have } = await api<{ have: boolean }>(url(p, name), { headers });
    if (stop.aborted) return;
    if (!have) {
      setTvLoops(left());
      const mp4 = made.get(key) ?? (await make(spec, stop));
      if (stop.aborted) return;
      if (!mp4) {
        refused.add(key);
        continue;
      }
      made.set(key, mp4);
      await api(url(p, name), {
        method: 'PUT',
        headers: { ...headers, 'content-type': 'video/mp4' },
        body: mp4,
      });
      if (stop.aborted) return;
    }
    ready.set(key, name);
    there();
  }
}

async function digest(s: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
  return [...d].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function make(spec: GeneratedSpec, stop: AbortSignal): Promise<Blob | undefined> {
  const worker = new Worker(new URL('../workers/loop.worker.ts', import.meta.url), {
    type: 'module',
    name: 'ordo-loop',
  });
  let late: ReturnType<typeof setTimeout> | undefined;
  return new Promise<Blob | undefined>((done) => {
    const failed = (why: Extract<LoopRes, { t: 'failed' }>['why'], detail = '') => {
      if (why !== 'recipe') unable = true;
      log('warn', `no loop for the TV: ${why} ${detail}`);
      done(undefined);
    };
    stop.addEventListener('abort', () => done(undefined), { once: true });
    late = setTimeout(() => failed('error', 'no answer'), TOO_LONG_MS);
    worker.addEventListener('error', (ev) => failed('error', ev.message));
    worker.addEventListener('message', (ev: MessageEvent<LoopRes>) => {
      const m = ev.data;
      if (m.t === 'failed') failed(m.why, m.detail);
      else if (m.mp4.byteLength > CAST_LOOP_MAX) failed('recipe', 'too large');
      else done(new Blob([m.mp4], { type: 'video/mp4' }));
    });
    worker.postMessage({ spec } satisfies LoopReq);
  }).finally(() => {
    clearTimeout(late);
    worker.terminate();
  });
}
