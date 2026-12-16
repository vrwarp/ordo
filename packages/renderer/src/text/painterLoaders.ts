/*
 * Glyph painters loaded per kind (B3 WordArt, the bundle budget): the warp painter (`text/warp.ts`, with the 40-preset
 * geometry table) is fetched the first time a slide holds a warped text, so pages and workers that never meet one never
 * load its code. An app's drawing entry that bends WordArt registers its loader (`text/warpLoader.ts`
 * `registerWordArtLoader`: the outputs' asset worker, the editor canvas, the bake, the operator's desktop thumbnail
 * worker) while WordArt is on;
 * `loadShapeDrawers` (`shape.ts`), which every drawing path awaits before it draws, loads it too. Until it is loaded a
 * warped text draws plain (what an older build draws); the bake refuses a slide meanwhile.
 *
 * This module imports nothing, so the shape drawers' loader (in every first load) does not pull the text engine in:
 * the painters' registry (`paint.ts` `registerGlyphPainter`) tells it what is registered (`notePainter`).
 */

/** The painter kinds that can be registered. */
export type PainterKind = 'upright' | 'warp';

/** Imports the module that registers a kind's painter. */
export type GlyphPainterLoader = () => Promise<unknown>;

let generation = 0;
const registered = new Set<PainterKind>();
const loaders = new Map<'warp', GlyphPainterLoader>();
const loading = new Map<'warp', Promise<boolean>>();

/** Called by `paint.ts` when a painter of `kind` is registered (true) or unregistered (false). */
export function notePainter(kind: PainterKind, on: boolean): void {
  if (on) registered.add(kind);
  else registered.delete(kind);
  generation++;
}

/**
 * A number that changes whenever a glyph painter is registered or unregistered: the effect units and the ratings key
 * on it (`units.ts`, `geombudget.ts`), so nothing drawn plain before the warp painter loaded is reused after it.
 */
export function glyphPaintersGeneration(): number {
  return generation;
}

/** Whether a painter of `kind` is registered now (a warped text drawn while it is not is drawn plain). */
export function glyphPainterRegistered(kind: PainterKind): boolean {
  return registered.has(kind);
}

/** Register how a kind's painter is loaded (the last one registered wins); returns its unregistration. */
export function registerGlyphPainterLoader(kind: 'warp', load: GlyphPainterLoader): () => void {
  loaders.set(kind, load);
  return () => {
    if (loaders.get(kind) === load) loaders.delete(kind);
  };
}

/**
 * The painter kinds the objects need that are not registered but have a loader: 'warp' for a text object with a
 * `warp`. Reads only whether the field is there (a damaged value costs nothing here).
 */
export function glyphPaintersWanted(objects: readonly unknown[]): 'warp'[] {
  if (registered.has('warp') || !loaders.has('warp')) return [];
  for (const o of objects)
    if (
      o &&
      typeof o === 'object' &&
      (o as { type?: unknown }).type === 'text' &&
      (o as { warp?: unknown }).warp !== undefined
    )
      return ['warp'];
  return [];
}

/**
 * Load the painters the objects need (`glyphPaintersWanted`), each module once: resolves true when one was registered
 * by this call (the caller draws again), false when there was nothing to load. A load that fails (offline, a stale
 * chunk) resolves false and is tried again next time; the text keeps its plain look.
 *
 * `waitMs` bounds the wait (an output's slide job: a chunk fetch that stalls must never hold its lane, and the slides
 * after it, back): past that long since the load began, this resolves false and the text draws plain, while the load
 * goes on; a later call waits only for what is left of it, so a stalled load costs one wait, not one a job. Once it
 * lands the painter is registered and the next draw bends the text (the generation keys say so).
 */
export async function loadGlyphPainters(objects: readonly unknown[], waitMs?: number): Promise<boolean> {
  const kinds = glyphPaintersWanted(objects);
  if (!kinds.length) return false;
  const loads = kinds.map((kind) => {
    let p = loading.get(kind);
    if (!p) {
      const load = loaders.get(kind)!;
      started.set(kind, now());
      p = Promise.resolve()
        .then(load)
        .then(
          () => {
            loading.delete(kind);
            return registered.has(kind);
          },
          () => {
            loading.delete(kind);
            return false;
          },
        );
      loading.set(kind, p);
    }
    if (waitMs === undefined || !Number.isFinite(waitMs)) return p;
    const left = (started.get(kind) ?? now()) + Math.max(0, waitMs) - now();
    if (!(left > 0)) return Promise.resolve(false);
    let timer: ReturnType<typeof setTimeout> | undefined;
    return Promise.race([
      p,
      new Promise<boolean>((r) => {
        timer = setTimeout(() => r(false), left);
      }),
    ]).finally(() => clearTimeout(timer));
  });
  return (await Promise.all(loads)).some(Boolean);
}

/** When each load in progress began (ms, `performance.now`), for `waitMs`. */
const started = new Map<'warp', number>();
const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());
