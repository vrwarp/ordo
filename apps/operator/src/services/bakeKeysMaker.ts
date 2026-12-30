/**
 * The keys worker as the bake service (bake.ts) uses it: it works out the keys of heavy slides away from the main thread,
 * and ends when nothing asked for a while. What it could not key, the plan works out itself.
 */
import { drawnMediaIds, type Slide } from '@ordo/domain';
import { BAKE_KEYS_DEADLINE_MS, BAKE_KEYS_IDLE_MS, BAKE_KEYS_MIN_OBJECTS } from './bakeConsts.ts';
import { type PlanCache, type PlanInput, cachedSlides, recordSlides, slideInputs } from './bakePlan.ts';
import type { BakeServiceDeps, KeysWorkerLike } from './bakeTypes.ts';

export type KeysMaker = {
  heavyKeys(input: PlanInput, cache: PlanCache): Promise<Map<Slide, string> | undefined>;
  stop(): void;
  /** Keys worked out in this page's life. */
  made(): number;
};

export function createKeysMaker(deps: {
  createWorker: BakeServiceDeps['createKeysWorker'];
  /** The service's own timers, so that its count of the armed ones has these too. */
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(t: unknown): void;
}): KeysMaker {
  let keysWorker: KeysWorkerLike | undefined;
  let keysIdle: unknown;
  let keysSeq = 0;
  let keysByWorker = 0;
  const keysPending = new Map<number, (keys: (string | null)[] | undefined) => void>();

  /** The keys worker ends (a hold, a stop, its idle time): every question it had is answered "nothing", so the sweep goes on. */
  function killKeys(): void {
    if (keysIdle !== undefined) deps.clearTimer(keysIdle);
    keysIdle = undefined;
    const k = keysWorker;
    keysWorker = undefined;
    if (k) {
      k.onmessage = null;
      k.onerror = null;
      k.terminate();
    }
    for (const [id, done] of [...keysPending]) {
      keysPending.delete(id);
      done(undefined);
    }
  }

  function ensureKeysWorker(): KeysWorkerLike | undefined {
    if (keysIdle !== undefined) deps.clearTimer(keysIdle);
    keysIdle = undefined;
    if (keysWorker) return keysWorker;
    const k = deps.createWorker?.();
    if (!k) return undefined;
    keysWorker = k;
    k.onmessage = (ev) => {
      const m = ev?.data;
      if (m?.t !== 'keys') return;
      const done = keysPending.get(m.id);
      if (!done) return;
      keysPending.delete(m.id);
      done(Array.isArray(m.keys) ? m.keys : undefined);
    };
    // a worker that broke is the key maker's fault: the main thread does the keys, and nothing is posted to the hub
    k.onerror = () => killKeys();
    return k;
  }

  /**
   * The keys of the record slides this sweep would work out and that are heavy (`BAKE_KEYS_MIN_OBJECTS` objects or
   * more, no slide file), worked out by the keys worker with the plan's own function. A slide the worker could not key
   * (a worker that is absent, broke, answered null or did not answer within `BAKE_KEYS_DEADLINE_MS`) is not in the map:
   * the plan then works it out on the main thread, as it always could.
   */
  async function heavyKeys(input: PlanInput, cache: PlanCache): Promise<Map<Slide, string> | undefined> {
    if (!deps.createWorker) return undefined;
    const lib = input.library;
    const wanted: { slide: Slide; scope: string }[] = [];
    const inputs = slideInputs(lib);
    for (const p of input.presentations) {
      if (!p || typeof p !== 'object' || recordSlides(p).length === 0) continue;
      const known = cachedSlides(cache, p, lib);
      for (const slide of recordSlides(p)) {
        if (known.has(slide.id) || slide.prerender?.file) continue;
        if (!Array.isArray(slide.objects) || slide.objects.length < BAKE_KEYS_MIN_OBJECTS) continue;
        wanted.push({ slide, scope: p.id });
      }
    }
    if (wanted.length === 0) return undefined;
    const k = ensureKeysWorker();
    if (!k) return undefined;
    const id = ++keysSeq;
    const answer = new Promise<(string | null)[] | undefined>((resolve) => {
      keysPending.set(id, resolve);
    });
    const give = deps.setTimer(() => killKeys(), BAKE_KEYS_DEADLINE_MS);
    try {
      k.postMessage({
        t: 'keys',
        id,
        slides: wanted.map(({ slide, scope }) => ({
          slide,
          scope,
          files: Object.fromEntries(
            drawnMediaIds(slide)
              .map((m) => [m, inputs.mediaFile(m)] as const)
              .filter((e): e is [string, string] => typeof e[1] === 'string'),
          ),
        })),
        fonts: inputs.fonts.map((f) => ({
          family: f.family,
          file: { hash: f.file.hash },
          ...(f.scope ? { scope: f.scope } : {}),
          ...(f.scale ? { scale: f.scale } : {}),
        })),
      });
    } catch {
      killKeys();
    }
    const keys = await answer;
    deps.clearTimer(give);
    if (keysWorker === k && keys) {
      keysIdle = deps.setTimer(() => {
        keysIdle = undefined;
        killKeys();
      }, BAKE_KEYS_IDLE_MS);
    }
    if (!keys || keys.length !== wanted.length) return undefined;
    const out = new Map<Slide, string>();
    keys.forEach((key, i) => {
      if (typeof key === 'string') {
        out.set(wanted[i]!.slide, key);
        keysByWorker++;
      }
    });
    return out;
  }

  return { heavyKeys, stop: killKeys, made: () => keysByWorker };
}
