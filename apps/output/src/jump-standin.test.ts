import { type Slide, standInSlide } from '@ordo/domain';
import { clampSlide } from '@ordo/renderer';
import { splitFrame } from '@ordo/renderer/frame.ts';
import { effectsSlide } from '@ordo/renderer/units.effects.test-util.ts';
import { describe, expect, it } from 'vitest';
import { REFRESH_FADE_MS } from './late.ts';
import { JUMP_STANDIN_ON, jumpFullCopy, jumpStandIn, jumpStandInSlide } from './jump-standin.ts';
import { outputSwitches } from './switches.ts';

/*
 * d/svc item 4b (0.16.0 SS, `JUMP_STANDIN_ON`): a GO to a cue that is neither armed nor warmed (a jump: the live
 * job of a cold slide) sends a text-and-colours stand-in first, then its full copy as a refresh that fades in over
 * it (design/14 "Late units"). Off, or `?jump=whole`: the live job draws once, whole (0.15.0). 0.16.0 ships it off
 * (owner "wait"); `?jump=standin` in test mode is the on path its tests and specs use.
 */
const base = { kind: 'slide' as const, refresh: false, composite: false, fallback: false };

describe('jump stand-in (JUMP_STANDIN_ON)', () => {
  it('is off in 0.16.0 (owner 2026-12-20T05:52Z "wait": the full slide, as 0.15.0); the code stays', () => {
    expect(JUMP_STANDIN_ON).toBe(false);
  });

  it('close-016: a test window turns it on with ?jump=standin (test mode only), so its specs keep running', () => {
    // The default (off): no stand-in; the test-only on path: a stand-in, as the switch on did.
    expect(jumpStandIn({ ...base, role: 'live', cold: true }, {})).toBe(false);
    expect(jumpStandIn({ ...base, role: 'live', cold: true }, { jump: 'standin' })).toBe(true);
    expect(jumpStandIn({ ...base, role: 'live', cold: true }, { jump: 'standin' }, false)).toBe(true);
    // The other rules hold on that path too: only a cold live slide's first draw.
    expect(jumpStandIn({ ...base, role: 'live', cold: false }, { jump: 'standin' })).toBe(false);
    expect(jumpStandIn({ ...base, role: 'armed', cold: true }, { jump: 'standin' })).toBe(false);
    expect(jumpStandIn({ ...base, role: 'live', cold: true, refresh: true }, { jump: 'standin' })).toBe(
      false,
    );
    const q = (s: string) => new URLSearchParams(s);
    expect(outputSwitches(q('jump=standin'), true)).toMatchObject({
      drawing: { jump: 'standin' },
      refused: [],
    });
    // Outside test mode a venue window never takes it.
    const venue = outputSwitches(q('jump=standin&late=next'), false);
    expect(venue.drawing).toEqual({ late: 'next' });
    expect(venue.refused).toEqual(['jump']);
    // ?standinHoldMs (test mode) still reaches the worker beside it (chaos-output's held stand-in).
    expect(outputSwitches(q('jump=standin&standinHoldMs=4000'), true).drawing).toEqual({
      jump: 'standin',
      standinHoldMs: 4000,
    });
  });

  it('a cold live slide job sends a stand-in first; with the switch off, ?jump=whole, warm or not live, it does not', () => {
    expect(jumpStandIn({ ...base, role: 'live', cold: true }, {}, true)).toBe(true);
    expect(jumpStandIn({ ...base, role: 'live', cold: true }, {}, false)).toBe(false);
    expect(jumpStandIn({ ...base, role: 'live', cold: true }, { jump: 'whole' }, true)).toBe(false);
    expect(jumpStandIn({ ...base, role: 'live', cold: false }, {}, true)).toBe(false);
    expect(jumpStandIn({ ...base, role: 'armed', cold: true }, {}, true)).toBe(false);
    expect(jumpStandIn({ ...base, role: undefined, cold: true }, {}, true)).toBe(false);
    expect(jumpStandIn({ ...base, role: 'late', cold: true }, {}, true)).toBe(false);
    // A re-draw, a composite or a B1 fallback is drawn as it is.
    expect(jumpStandIn({ ...base, role: 'live', cold: true, refresh: true }, {}, true)).toBe(false);
    expect(jumpStandIn({ ...base, role: 'live', cold: true, composite: true }, {}, true)).toBe(false);
    expect(jumpStandIn({ ...base, role: 'live', cold: true, fallback: true }, {}, true)).toBe(false);
    expect(jumpStandIn({ ...base, kind: 'image', role: 'live', cold: true }, {}, true)).toBe(false);
  });

  it('the full copy after a stand-in is a refresh that fades in (the late parts fade)', () => {
    const job = { key: 'k', refresh: undefined as boolean | undefined };
    expect(jumpFullCopy(job)).toEqual({ key: 'k', refresh: true, refreshFadeMs: REFRESH_FADE_MS });
    // The job itself is not changed (its late job and its key bookkeeping read it).
    expect(job.refresh).toBeUndefined();
  });

  it('?jump=whole is carried to the asset worker; any other value is refused and named', () => {
    const q = (s: string) => new URLSearchParams(s);
    expect(outputSwitches(q('jump=whole'), false).drawing).toEqual({ jump: 'whole' });
    const bad = outputSwitches(q('jump=split'), false);
    expect(bad.drawing).toEqual({});
    expect(bad.refusedValues).toEqual(['jump=split']);
  });
});

describe('jump stand-in of a slide past the counts (d/svc deepen 2, stand-in 3b)', () => {
  // 240 squares under a text box: the live clamp keeps the BOTTOM 200 objects (the squares), the split's direct
  // part the TOP ones (the text and the squares just under it), and the rest is the underlay frame (not made: cold).
  const white = { r: 255, g: 255, b: 255, a: 1 };
  const box = (x: number, y: number, w: number, h: number) => ({ x, y, w, h, rotation: 0 });
  const full = {
    id: 'crowded',
    objects: [
      ...Array.from({ length: 240 }, (_, i) => ({
        id: `s${i}`,
        type: 'shape',
        shape: 'rect',
        box: box(20 + (i % 20) * 90, 20 + Math.floor(i / 20) * 60, 80, 50),
        fill: { r: 40, g: 60, b: 90, a: 1 },
        opacity: 1,
        radius: 0,
      })),
      {
        id: 't',
        type: 'text',
        box: box(100, 800, 1720, 200),
        text: 'Jump here',
        style: { fontFamily: 'Inter', fontSizePx: 72, color: white },
        opacity: 1,
      },
    ],
  } as unknown as Slide;
  const cut = clampSlide(full);

  it("is made of the part drawn at once (the split's direct part, the slide's top objects), not the live clamp's cut", () => {
    const split = splitFrame(full, 1);
    expect(split, 'the slide has an underlay frame').toBeDefined();
    // The live clamp's cut alone holds no text: its stand-in would be empty (no stand-in sent).
    expect(standInSlide(cut).empty).toBe(true);
    const s = standInSlide(jumpStandInSlide(cut, (area) => splitFrame(full, 1, { area })));
    expect(s.empty).toBe(false);
    expect(s.slide.objects.some((o) => o.type === 'text' && o.text === 'Jump here')).toBe(true);
  });

  it('a slide within the counts (no frame) is its own stand-in source', () => {
    const small = { ...full, objects: full.objects.slice(200) } as Slide;
    expect(jumpStandInSlide(small, (area) => splitFrame(small, 1, { area }))).toBe(small);
  });

  it('a slide within the counts but past one frame of area keeps every word: the split the live draw makes, rule (e) left out', () => {
    // The title at the bottom of the z-order, under a soft-edged full-frame shape and 12 shadowed panels: within every
    // count, so the live draw (`area` false) has no frame and draws it whole at once, title included; rule (e) alone
    // would cut it to the top run of panels and drop the title.
    const fx = effectsSlide({ w: 1100, h: 700 });
    const title = {
      id: 'title',
      type: 'text',
      box: { x: 100, y: 800, w: 1720, h: 200, rotation: 0 },
      text: 'TITLE BELOW',
      style: { fontFamily: 'Inter', fontSizePx: 72, color: white },
      opacity: 1,
    };
    const slide = { ...fx, objects: [title, ...fx.objects] } as unknown as Slide;
    expect(splitFrame(slide, 1), 'rule (e) splits it').toBeDefined();
    expect(splitFrame(slide, 1, { area: false }), 'the live draw has no frame').toBeUndefined();
    const s = standInSlide(jumpStandInSlide(slide, (area) => splitFrame(slide, 1, { area })));
    expect(s.empty).toBe(false);
    expect(s.slide.objects.some((o) => o.type === 'text' && o.text === 'TITLE BELOW')).toBe(true);
  });
});
