/**
 * B2 moving slides, perf round 2 (plan §6 "B2 moving (P)", deepen2-P notes): the CPU cost of the pieces a moving
 * slide adds, on synthetic slides only (no deck is read):
 *
 * - `liveSetHolds` (the keys job's live-set check, in the hub's pool) on a 1000-object inline slide and a
 *   20,000-object slide-file sized one, with 200 live objects at the bottom: `away` (the other objects lie away from
 *   the live set, the usual case) and `between` (each one inside the live set's bounding box but over none of them,
 *   the worst case), beside the pool's whole key task for the same slide (`prerenderKeysTask`);
 * - the output link's per-apply work for a composite cue (`picturedForm` then the live clamp), and a `liveDigest`
 *   miss (SHA-256 of the live objects' canonical JSON; a hit is a WeakMap lookup).
 *
 * Usage (from the repo root): taskset -c 0,1 apps/hub/node_modules/.bin/tsx tools/b2/moving-bench.ts [--runs 20]
 * Prints one JSON line per case (mean ms over the runs after a warm-up).
 */
import { prerenderKeysTask } from '../../apps/hub/src/slidetasks.ts';
import { picturedForm } from '../../packages/domain/src/content.ts';
import { canonicalJson } from '../../packages/domain/src/palette.ts';
import { liveSetHolds } from '../../packages/domain/src/prerender.ts';
import { sha256Text } from '../../packages/domain/src/sha256.ts';
import type { Slide } from '../../packages/domain/src/types.ts';
import { clampSlide } from '../../packages/renderer/src/clamp.ts';

const i = process.argv.indexOf('--runs');
const RUNS = i > 0 ? Number(process.argv[i + 1]) : 20;

const rect = (id: string, x: number, y: number, w = 4, h = 4) => ({
  id,
  type: 'shape',
  box: { x, y, w, h, rotation: 0 },
  shape: 'rect',
  fill: { r: 0, g: 0, b: 255, a: 1 },
  opacity: 1,
  radius: 0,
});
const steps = (id: string, x: number, y: number) => ({
  id,
  type: 'text',
  box: { x, y, w: 4, h: 4, rotation: 0 },
  text: 'First step\nSecond step',
  paras: [{}, { hidden: true }],
  style: { fontFamily: 'Inter', fontSizePx: 48, color: { r: 0, g: 0, b: 0, a: 1 } },
  opacity: 1,
});

/**
 * `n` objects, the first `live` of them the live set (a step box, then rects in a column at x 0, 10 px apart, each
 * 4 px with a pixel of reach). `away`: the rest at x >= 1000. `between`: the rest in the gaps of that column (inside
 * the live set's bounding box, over none of its objects).
 */
function slide(n: number, live: number, where: 'away' | 'between'): { s: Slide; ids: string[] } {
  const objects: Record<string, unknown>[] = [steps('o0', 0, 0)];
  for (let k = 1; k < live; k++) objects.push(rect(`o${k}`, 0, k * 10));
  for (let k = live; k < n; k++)
    objects.push(
      where === 'away'
        ? rect(`o${k}`, 1000 + (k % 100) * 8, Math.floor(k / 100) * 8)
        : rect(`o${k}`, 0, ((k % (live - 1)) + 1) * 10 - 4, 2, 1),
    );
  const ids = objects.slice(0, live).map((o) => o.id as string);
  return { s: { id: 's', objects, prerender: { why: ['count'], live: ids } } as unknown as Slide, ids };
}

function mean(f: () => unknown, runs = RUNS): number {
  for (let k = 0; k < 3; k++) f();
  const t0 = performance.now();
  for (let k = 0; k < runs; k++) f();
  return +((performance.now() - t0) / runs).toFixed(3);
}

for (const n of [1000, 20_000])
  for (const where of ['away', 'between'] as const) {
    const { s, ids } = slide(n, 200, where);
    const holds = liveSetHolds(s, ids);
    const holdsMs = mean(() => liveSetHolds(s, ids));
    const keyMs = mean(
      () => prerenderKeysTask({ slides: [{ slideId: 's', standIn: s, media: {} }], fonts: [] }),
      Math.max(3, Math.floor(RUNS / 4)),
    );
    console.log(
      JSON.stringify({ case: 'liveSetHolds', objects: n, live: 200, where, holds, holdsMs, keyMs }),
    );
  }

for (const [n, live] of [
  [252, 2],
  [1000, 200],
] as const) {
  const { s, ids } = slide(n, live, 'away');
  const full = clampSlide(s, 'bake');
  const formMs = mean(() => clampSlide(picturedForm(full, ids, 'pic:abc')), RUNS * 10);
  const objects = s.objects.slice(0, live);
  const digestMissMs = mean(() => sha256Text(canonicalJson({ live: ids, objects })).slice(0, 32));
  console.log(JSON.stringify({ case: 'composite per apply', objects: n, live, formMs, digestMissMs }));
}
