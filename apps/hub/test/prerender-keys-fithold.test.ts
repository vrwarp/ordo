/**
 * 0.16.0 N4, N8 and the fit floor (`STORED_FIT_HOLD_ON`, `INSET_ANCHOR_ON`, `FIT_LINE_FLOOR_ON`, all on) join the key
 * row's sig and the pool's key task as GLOW_AROUND_OUTLINE_ON does (default on, so they join while off): a slide with a
 * text they draw otherwise carries the `fitHold`, `insetAnchor` or `fitFloor` mark while on, and the pool's key task
 * computes the key `drawnPart` gives with the switches it is given. Injected, never edited.
 */
import type { Slide, TextObject, TextStyle } from '@ordo/domain';
import { DEFAULT_LYRIC_STYLE } from '@ordo/domain';
import { pictureSource, prerenderKey } from '@ordo/domain/prerender.ts';
import { FIT_HOLD_SUBSTITUTES_ON } from '@ordo/domain/pptxWeb016.ts';
import { afterEach, describe, expect, it } from 'vitest';
import { cpuPool } from '../src/pool.ts';
import { PrerenderKeys, sigMarks } from '../src/prerenderkeys.ts';
import { prerenderKeysTask } from '../src/slidetasks.ts';
import { startHub, type TestHub } from './helpers.ts';
import { bigSlide, presentationOf } from './prerender-helpers.ts';

let hub: TestHub | undefined;
afterEach(async () => {
  await hub?.cleanup();
  hub = undefined;
});

const text = (style: Partial<TextStyle>, extra: Partial<TextObject> = {}): TextObject => ({
  id: 't',
  type: 'text',
  box: { x: 100, y: 100, w: 600, h: 200, rotation: 0 },
  text: 'Grace and peace',
  style: { ...DEFAULT_LYRIC_STYLE, ...style },
  opacity: 1,
  ...extra,
});
const slide = (id: string, o: TextObject): Slide => ({ id, objects: [o] }) as unknown as Slide;
const heldText = text({ autofit: 'shrink', lineModel: 'office', fitHold: true }, { id: 'held' });
const held = slide('h', heldText);
const tight = slide('i', text({ valign: 'middle', insets: { l: 0, t: 150, r: 0, b: 150 } }));
const floored = slide(
  'f',
  text({ autofit: 'shrink', lineModel: 'office' }, { paras: [{ lineSpacing: 0.8 }] }),
);
const OFF = { fitHold: false, insetAnchor: false, fitFloor: false, fitHoldSubstitutes: false } as const;

describe('the key row and the 0.16.0 fit switches (N4, N8, fit floor)', () => {
  it('a slide with such a text carries its mark only while the switch is on', () => {
    expect(sigMarks(held, {}).drawn).toContain('fitHold');
    expect(sigMarks(held, { fitHoldSubstitutes: true }).drawn).toContain('fitHoldFace');
    expect(sigMarks(held, { fitHoldSubstitutes: false }).drawn).not.toContain('fitHoldFace');
    expect(sigMarks(held, { fitHoldSubstitutes: false }).drawn).toContain('fitHold');
    expect(sigMarks(tight, {}).drawn).toContain('insetAnchor');
    expect(sigMarks(floored, {}).drawn).toContain('fitFloor');
    for (const s of [held, tight, floored]) {
      const drawn = sigMarks(s, OFF).drawn ?? [];
      for (const m of ['fitHold', 'fitHoldFace', 'insetAnchor', 'fitFloor']) expect(drawn).not.toContain(m);
    }
    expect(sigMarks(slide('p', text({})), {}).drawn ?? []).toEqual([]);
  });

  it("the pool's key task keys with the switches it is given", () => {
    for (const s of [held, tight, floored]) {
      const run = (o: {
        fitHold?: false;
        insetAnchor?: false;
        fitFloor?: false;
        fitHoldSubstitutes?: true;
      }) =>
        prerenderKeysTask({ slides: [{ slideId: s.id, standIn: s, media: {} }], fonts: [], ...o }).keys[0];
      const key = (sw: {
        fitHold: boolean;
        insetAnchor: boolean;
        fitFloor: boolean;
        fitHoldSubstitutes: boolean;
      }) => prerenderKey(pictureSource(s, [], { mediaFile: () => undefined, fonts: [], ...sw }));
      const on = { fitHold: true, insetAnchor: true, fitFloor: true, fitHoldSubstitutes: true };
      expect(run({ fitHoldSubstitutes: true })).toMatchObject({ key: key(on) });
      expect(run({})).toMatchObject({ key: key({ ...on, fitHoldSubstitutes: false }) });
      const { fitHoldSubstitutes: _s, ...offTask } = OFF;
      expect(run(offTask)).toMatchObject({ key: key(OFF) });
      expect(key(on)).not.toBe(key(OFF));
    }
    // owner answer "Keep stored scale": only this switch keys a held slide otherwise; owner answer "Turn it off": the
    // task keys it off unless it is given on.
    const run = (o: { fitHoldSubstitutes?: true }) =>
      prerenderKeysTask({
        slides: [{ slideId: held.id, standIn: held, media: {} }],
        fonts: [],
        ...o,
      }).keys[0];
    const key = (fitHoldSubstitutes: boolean) =>
      prerenderKey(pictureSource(held, [], { mediaFile: () => undefined, fonts: [], fitHoldSubstitutes }));
    expect(run({})).toMatchObject({ key: key(false) });
    expect(run({ fitHoldSubstitutes: true })).toMatchObject({ key: key(true) });
    expect(key(true)).not.toBe(key(false));
  });

  it('owner answer "Turn it off": FIT_HOLD_SUBSTITUTES_ON ships off, so a held slide keeps the sig of 0bd4be3b', async () => {
    expect(FIT_HOLD_SUBSTITUTES_ON).toBe(false);
    // No fitHoldFace mark by default: the marks are the ones of before the switch.
    expect(sigMarks(held, {}).drawn).toEqual(['fitHold']);
    // The sig has no term for the switch while it is off (as WARP_OUTLINE_ON, default off: in the sig while on).
    hub = await startHub();
    const s = {
      ...bigSlide('hs', 4, 'hs'),
      prerender: { why: ['chosen'], live: ['lyric'] },
      draw: 'picture',
    } as Slide;
    s.objects.push(heldText);
    const p = hub.lib.savePresentation({ ...presentationOf([s]), rev: 1 }, { create: true });
    const sigOf = async (o: { fitHoldSubstitutes?: boolean }) => {
      const pk = new PrerenderKeys(hub!.lib, hub!.store, () => cpuPool(), {
        live: () => 'idle',
        log: hub!.log,
        startDelayMs: 60_000,
        ...o,
      });
      return (await pk.keysFor(p)).map((r) => [r.slideId, r.sig, r.key]);
    };
    const byDefault = await sigOf({});
    expect(byDefault).toEqual(await sigOf({ fitHoldSubstitutes: false }));
    const on = await sigOf({ fitHoldSubstitutes: true });
    expect(on[0]![1]).not.toBe(byDefault[0]![1]);
    expect(on[0]![2]).not.toBe(byDefault[0]![2]);
  });
});
