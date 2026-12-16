import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { DEFAULT_LYRIC_STYLE } from './defaults.ts';
import { planRecord } from './prerender.ts';
import type { Slide } from './schemas.ts';

/*
 * B2 deepen (plan §6 "rollback test"): a hub rolled back to 0.13.0 keeps every record B2 wrote. 0.13.0's `planRecord`
 * (its import, re-import and editor save) passes a record through only when `recordIsOurs` says so; a record with a
 * live set is "ours" there only with its gate on, and 0.13.0 ships `PRERENDER_ANCHORED = false`, so it returns the
 * slide untouched (the same object). `recordIsOurs013` below is 0.13.0's function verbatim (7913d5b,
 * packages/domain/src/prerender.ts :372), frozen here so a later change of this release's copy cannot hide a
 * change of the stored shape it reads. Run once against 0.13.0's own module too (deepen notes, 2026-12-16): every B2
 * record below came back as the same object.
 */
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
function recordIsOurs013(pre: unknown, gateOn: boolean): boolean {
  if (pre === undefined) return true;
  if (!isObj(pre) || !Array.isArray(pre.why) || !Array.isArray(pre.live)) return false;
  if (pre.file !== undefined || pre.uses !== undefined) return false;
  return pre.why.every((w) => w === 'bytes' || w === 'count') && (pre.live.length === 0 || gateOn);
}
/** 0.13.0's gate: `PRERENDER_ANCHORED = false` (every 0.13.0 caller left `anchored` unset). */
const GATE_013 = false;

const box = (x: number, y: number, w: number, h: number) => ({ x, y, w, h, rotation: 0 });
const rect = (id: string, b: ReturnType<typeof box>) => ({
  id,
  type: 'shape' as const,
  box: b,
  shape: 'rect' as const,
  fill: { r: 200, g: 0, b: 0, a: 1 },
  opacity: 1,
  radius: 0,
});
const grid = (n: number) =>
  Array.from({ length: n }, (_, i) => rect(`r${i}`, box((i % 40) * 40, Math.floor(i / 40) * 40, 30, 30)));
const steps = (id: string, b: ReturnType<typeof box>) => ({
  id,
  type: 'text' as const,
  box: b,
  text: 'one\ntwo',
  paras: [{}, { hidden: true }],
  style: { ...DEFAULT_LYRIC_STYLE },
  opacity: 1,
});
const clip = (id: string, b: ReturnType<typeof box>) => ({
  id,
  type: 'image' as const,
  box: b,
  mediaId: 'poster',
  play: { mediaId: 'vid' },
  fit: 'contain' as const,
  opacity: 1,
  radius: 0,
});

describe('rollback to 0.13.0: a live-set record B2 wrote is left alone', () => {
  const arbExtra = fc.array(
    fc.tuple(
      fc.constantFrom('steps', 'clip', 'rect'),
      fc.integer({ min: 0, max: 1800 }),
      fc.integer({ min: 0, max: 1000 }),
      fc.integer({ min: 1, max: 600 }),
      fc.integer({ min: 1, max: 300 }),
    ),
    { minLength: 1, maxLength: 6 },
  );
  it('0.13.0 reads it as not its own (untouched), and this release off returns the same object', () => {
    let seen = 0;
    fc.assert(
      fc.property(fc.integer({ min: 201, max: 400 }), arbExtra, fc.boolean(), (n, extra, song) => {
        const objects: Slide['objects'] = [
          ...grid(n),
          ...extra.map(([k, x, y, w, h], i) =>
            k === 'steps'
              ? steps(`x${i}`, box(x, y, w, h))
              : k === 'clip'
                ? clip(`x${i}`, box(x, y, w, h))
                : rect(`x${i}`, box(x, y, w, h)),
          ),
        ] as Slide['objects'];
        const kind = song ? ('song' as const) : ('slides' as const);
        const b2 = planRecord({ id: 's', objects } as Slide, { anchored: true, kind });
        const pre = b2.prerender;
        if (!pre?.live.length) return;
        seen++;
        // Nothing but the fields 0.13.0 knows: no new stored field.
        expect(Object.keys(pre).sort()).toEqual(['live', 'why']);
        expect(recordIsOurs013(pre, GATE_013), '0.13.0 passes it through untouched').toBe(false);
        // This release with the switch off is 0.13.0's writer: the same object back.
        expect(planRecord(b2, { anchored: false, kind })).toBe(b2);
      }),
      { numRuns: 200 },
    );
    expect(seen, 'the property met live-set records').toBeGreaterThan(20);
  });

  it('a B1 record (live []) is 0.13.0 own record, re-planned there as before', () => {
    const b1 = planRecord({ id: 's', objects: grid(300) } as Slide, { anchored: true });
    expect(b1.prerender).toEqual({ why: ['count'], live: [] });
    expect(recordIsOurs013(b1.prerender, GATE_013)).toBe(true);
    expect(planRecord(b1, { anchored: false })).toBe(b1);
  });
});
