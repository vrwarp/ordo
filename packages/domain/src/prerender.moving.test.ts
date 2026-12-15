import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { PICTURE_MEDIA_PREFIX, picturedForm } from './content.ts';
import { DEFAULT_LYRIC_STYLE } from './defaults.ts';
import { canonicalJson } from './palette.ts';
import {
  easyPlan,
  LIVE_ANCHORS_MAX,
  liveAnchors,
  livePlan,
  liveSet,
  liveSetHolds,
  type PictureInputs,
  pictureSource,
  planRecord,
  prerenderKey,
} from './prerender.ts';
import type { ImageObject, ShapeObject, Slide, TextObject } from './schemas.ts';

/*
 * B2 "moving slides get pictures" (Q24.a, ADR 0018): the live set a record carries under the gate, the check every
 * key site makes before it keys a live-set record (`liveSetHolds`), and the form an output draws over the picture
 * (`picturedForm`). The gate is passed as `anchored`, never by editing `PRERENDER_ANCHORED`.
 */

const box = (x: number, y: number, w: number, h: number) => ({ x, y, w, h, rotation: 0 });
function rect(id: string, b = box(0, 0, 10, 10), extra: Partial<ShapeObject> = {}): ShapeObject {
  return {
    id,
    type: 'shape',
    box: b,
    shape: 'rect',
    fill: { r: 200, g: 0, b: 0, a: 1 },
    opacity: 1,
    radius: 0,
    ...extra,
  } as ShapeObject;
}
function text(id: string, t: string, b = box(0, 0, 400, 100), extra: Partial<TextObject> = {}): TextObject {
  return { id, type: 'text', box: b, text: t, style: { ...DEFAULT_LYRIC_STYLE }, opacity: 1, ...extra };
}
function picture(id: string, mediaId: string, b = box(0, 0, 100, 100), extra: Partial<ImageObject> = {}) {
  return {
    id,
    type: 'image',
    box: b,
    mediaId,
    fit: 'contain',
    opacity: 1,
    radius: 0,
    ...extra,
  } as ImageObject;
}
/** `n` rects at distinct boxes on a 40-wide grid of 40 px cells. */
const many = (n: number, from = 0) =>
  Array.from({ length: n }, (_, i) =>
    rect(`r${from + i}`, box(((from + i) % 40) * 40, Math.floor((from + i) / 40) * 40, 30, 30)),
  );
const slideOf = (objects: Slide['objects'], extra: Partial<Slide> = {}): Slide => ({
  id: 's',
  objects,
  ...extra,
});
/** A step text box in a clear area (below the grid rows of `many(300)`). */
const steps = (id = 'steps', b = box(100, 900, 600, 100)) =>
  text(id, 'one\ntwo', b, { paras: [null, { hidden: true }] } as Partial<TextObject>);
const video = (id = 'video', b = box(100, 900, 400, 100)) =>
  picture(id, 'poster', b, { play: { mediaId: 'clip' } });
function deepFreeze<T>(v: T): T {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const k of Object.keys(v)) deepFreeze((v as Record<string, unknown>)[k]);
  }
  return v;
}
const inputs = (): PictureInputs => ({ mediaFile: (id) => `${id}-file`, fonts: [] });
const keyOf = (s: Slide, live: string[]) => prerenderKey(pictureSource(s, live, inputs()));

describe('liveAnchors: the lyric option (Q25.a)', () => {
  it('lists the lyric box by default and leaves it out with lyric: false', () => {
    const s = slideOf([text('lyric', 'Amazing grace'), steps()], { lyricObjectId: 'lyric' });
    expect(liveAnchors(s)).toEqual(['lyric', 'steps']);
    expect(liveAnchors(s, { lyric: true })).toEqual(['lyric', 'steps']);
    expect(liveAnchors(s, { lyric: false })).toEqual(['steps']);
    expect(liveSet(s, undefined, { lyric: false })).toEqual(['steps']);
  });
});

describe('livePlan: the live set a record may carry (no tier demotion)', () => {
  it('a step box with the objects above it that overlap it; ok', () => {
    const s = slideOf([
      ...many(300),
      steps(),
      rect('over', box(150, 950, 20, 20)),
      rect('away', box(1800, 0, 9, 9)),
    ]);
    expect(livePlan(s)).toEqual({ live: ['steps', 'over'], ok: true });
  });

  it('own background only, or no anchor: live [] and ok', () => {
    expect(livePlan(slideOf(many(300), { backgroundMediaId: 'm' }))).toEqual({ live: [], ok: true });
    expect(livePlan(slideOf(many(300)))).toEqual({ live: [], ok: true });
  });

  it('the lyric box is live only in a song (or lyric: any)', () => {
    const s = slideOf([...many(300), text('lyric', 'Grace', box(100, 900, 600, 100))], {
      lyricObjectId: 'lyric',
    });
    expect(livePlan(s).live).toEqual([]);
    expect(livePlan(s, { kind: 'slides' }).live).toEqual([]);
    expect(livePlan(s, { kind: 'song' }).live).toEqual(['lyric']);
    expect(livePlan(s, { lyric: 'any' }).live).toEqual(['lyric']);
  });

  it('refuses what one live draw cannot hold: over 200 live objects, over 16 live pictures, too many anchors', () => {
    // A step box under 300 rects that all overlap it: 301 live objects.
    const big = slideOf([steps('steps', box(0, 0, 1600, 400)), ...many(300)]);
    expect(livePlan(big)).toMatchObject({ ok: false, why: 'objects' });
    // A step box under 17 distinct pictures that overlap it.
    const pics = slideOf([
      steps('steps', box(0, 0, 1600, 400)),
      ...Array.from({ length: 17 }, (_, i) => picture(`p${i}`, `m${i}`, box(i * 50, 0, 40, 40))),
    ]);
    expect(livePlan(pics)).toMatchObject({ ok: false, why: 'pictures' });
    // 16 distinct pictures fit.
    const sixteen = slideOf([
      steps('steps', box(0, 0, 1600, 400)),
      ...Array.from({ length: 16 }, (_, i) => picture(`p${i}`, `m${i}`, box(i * 50, 0, 40, 40))),
    ]);
    expect(livePlan(sixteen).ok).toBe(true);
    // More anchors than a live set keeps: the steps would show from their first step (a demotion).
    const anchors = slideOf(
      Array.from({ length: LIVE_ANCHORS_MAX + 1 }, (_, i) => steps(`s${i}`, box((i % 40) * 40, 0, 30, 30))),
    );
    expect(livePlan(anchors)).toMatchObject({ ok: false, why: 'demoted' });
    // 17 playing pictures: one would show its still in the picture.
    const playing = slideOf(Array.from({ length: 17 }, (_, i) => video(`v${i}`, box(i * 100, 0, 50, 50))));
    expect(livePlan(playing)).toMatchObject({ ok: false, why: 'demoted' });
  });

  it('never throws on junk', () => {
    fc.assert(
      fc.property(fc.anything(), fc.anything(), (a, b) => {
        expect(() => livePlan(a as Slide, b as never)).not.toThrow();
      }),
      { numRuns: 200 },
    );
  });
});

describe('easyPlan and planRecord under the gate (anchored, injected)', () => {
  const stepped = () => slideOf([...many(300), steps(), rect('over', box(150, 950, 20, 20))]);

  it('gate on: a heavy step slide is eligible and its record carries the live set; gate off: no record', () => {
    const s = stepped();
    expect(easyPlan(s, { anchored: true })).toMatchObject({
      eligible: true,
      record: true,
      live: ['steps', 'over'],
    });
    expect(planRecord(s, { anchored: true }).prerender).toEqual({ why: ['count'], live: ['steps', 'over'] });
    expect(easyPlan(s, { anchored: false })).toMatchObject({ eligible: false, record: false });
    expect(planRecord(s, { anchored: false })).toBe(s);
  });

  it('gate on: a heavy slide the live draw cannot hold gets no record (today)', () => {
    const big = slideOf([steps('steps', box(0, 0, 1600, 400)), ...many(300)]);
    expect(easyPlan(big, { anchored: true })).toMatchObject({ eligible: false, record: false });
    expect(planRecord(big, { anchored: true })).toBe(big);
  });

  it('own background only: eligible with live [] whichever the gate', () => {
    const s = slideOf(many(300), { backgroundMediaId: 'm' });
    expect(planRecord(s, { anchored: true, isMotion: () => true }).prerender).toEqual({
      why: ['count'],
      live: [],
    });
    expect(planRecord(s, { anchored: false, isMotion: () => true })).toBe(s);
  });

  it('a non-song PowerPoint slide with a lyric box keeps live [] and its B1 key with the gate on', () => {
    const s = slideOf([...many(300), text('lyric', 'Grace', box(100, 900, 600, 100))], {
      lyricObjectId: 'lyric',
    });
    const off = planRecord(s, { kind: 'slides' });
    const on = planRecord(s, { kind: 'slides', anchored: true });
    expect(on.prerender).toEqual({ why: ['count'], live: [] });
    expect(on.prerender).toEqual(off.prerender);
    expect(keyOf(on, on.prerender?.live ?? [])).toBe(keyOf(off, off.prerender?.live ?? []));
    // In a song it is live.
    expect(planRecord(s, { kind: 'song', anchored: true }).prerender?.live).toEqual(['lyric']);
  });

  it('idempotent with the gate on, and a frozen input is not mutated', () => {
    const s = deepFreeze(stepped());
    const once = planRecord(s, { anchored: true });
    expect(planRecord(once, { anchored: true })).toBe(once);
    // With the gate off, the live-set record is left alone (data kept).
    expect(planRecord(once, { anchored: false })).toBe(once);
  });

  it('the key covers the still part only: live text changes leave it, a non-live change moves it', () => {
    const s = planRecord(stepped(), { anchored: true });
    const live = s.prerender?.live ?? [];
    const k = keyOf(s, live);
    const liveEdit = {
      ...s,
      objects: s.objects.map((o) => (o.id === 'steps' ? { ...o, text: 'other\nwords' } : o)),
    };
    expect(keyOf(liveEdit as Slide, live)).toBe(k);
    const stillEdit = { ...s, objects: s.objects.map((o) => (o.id === 'r0' ? { ...o, opacity: 0.5 } : o)) };
    expect(keyOf(stillEdit as Slide, live)).not.toBe(k);
  });
});

describe('liveSetHolds: the check before a live-set record is keyed', () => {
  const fresh = () =>
    planRecord(slideOf([...many(300), steps(), rect('over', box(150, 950, 20, 20))]), { anchored: true });

  it('true for a fresh plan, and for live [] with no anchor', () => {
    const s = fresh();
    expect(liveSetHolds(s, s.prerender?.live ?? [])).toBe(true);
    expect(liveSetHolds(slideOf(many(10)), [])).toBe(true);
  });

  it('false once an edit leaves the set stale', () => {
    const s = fresh();
    const live = s.prerender?.live ?? [];
    // A non-live object above a live one moved over it.
    const withAway = { ...s, objects: [...s.objects, rect('away', box(1800, 0, 9, 9))] };
    expect(liveSetHolds(withAway, live)).toBe(true);
    const moved = {
      ...withAway,
      objects: withAway.objects.map((o) => (o.id === 'away' ? { ...o, box: box(120, 920, 50, 50) } : o)),
    };
    expect(liveSetHolds(moved as Slide, live)).toBe(false);
    // A new step box.
    expect(
      liveSetHolds({ ...s, objects: [...s.objects, steps('steps2', box(1000, 900, 100, 50))] }, live),
    ).toBe(false);
    // A live id deleted.
    expect(liveSetHolds({ ...s, objects: s.objects.filter((o) => o.id !== 'over') }, live)).toBe(false);
    // A live id that is not there, a duplicate, an anchor missing from the list.
    expect(liveSetHolds(s, [...live, 'nope'])).toBe(false);
    expect(liveSetHolds(s, [...live, 'steps'])).toBe(false);
    expect(liveSetHolds(s, ['over'])).toBe(false);
    // live [] on a slide that has an anchor.
    expect(liveSetHolds(s, [])).toBe(false);
  });

  it('a non-live object BELOW a live one may overlap it (it is in the picture, under the live draw)', () => {
    const s = slideOf([rect('under', box(100, 900, 600, 100)), steps()]);
    expect(liveSetHolds(s, ['steps'])).toBe(true);
  });

  it('the lyric rule follows kind', () => {
    const s = slideOf(
      [text('lyric', 'Grace', box(100, 900, 600, 100)), steps('steps', box(900, 900, 100, 50))],
      {
        lyricObjectId: 'lyric',
      },
    );
    expect(liveSetHolds(s, ['steps'])).toBe(true);
    expect(liveSetHolds(s, ['steps'], { kind: 'song' })).toBe(false);
    expect(liveSetHolds(s, ['lyric', 'steps'], { kind: 'song' })).toBe(true);
  });

  it('refuses oversize lists and slides past the file bound without walking them', () => {
    const s = fresh();
    expect(
      liveSetHolds(
        s,
        Array.from({ length: 1001 }, (_, i) => `x${i}`),
      ),
    ).toBe(false);
    const huge = { id: 's', objects: many(20_001) } as Slide;
    expect(liveSetHolds(huge, [])).toBe(false);
  });

  it('never throws on junk', () => {
    fc.assert(
      fc.property(fc.anything(), fc.anything(), fc.anything(), (a, b, c) => {
        expect(() => liveSetHolds(a as Slide, b as string[], c as never)).not.toThrow();
      }),
      { numRuns: 200 },
    );
  });
});

describe('picturedForm: the live set over the picture, for the output composite', () => {
  it('only live objects in z order, the picture as the page, no record, no PowerPoint picture switch', () => {
    const s: Slide = {
      ...slideOf([rect('a'), steps(), rect('b'), rect('over', box(150, 950, 20, 20))], {
        lyricObjectId: 'a',
        backgroundMediaId: 'bgm',
        prerender: { why: ['count'], live: ['over', 'steps'] },
      }),
    };
    const frozen = deepFreeze(structuredClone(s));
    const before = canonicalJson(frozen);
    const out = picturedForm(frozen, ['over', 'steps'], `${PICTURE_MEDIA_PREFIX}abc`);
    expect(out.objects.map((o) => o.id)).toEqual(['steps', 'over']);
    expect(out.imported?.imageMediaId).toBe('pic:abc');
    expect(out.prerender).toBeUndefined();
    expect(out.lyricObjectId).toBeUndefined();
    expect(out.backgroundMediaId).toBe('bgm');
    expect(canonicalJson(frozen)).toBe(before);
    expect(picturedForm(frozen, ['a'], 'pic:x').lyricObjectId).toBe('a');
  });

  it('a reference-picture slide keeps only the operator objects, and draws no reference picture', () => {
    const s: Slide = slideOf(
      [
        rect('imp', box(0, 0, 10, 10), { origin: { src: 'pptx', role: 'shape' } } as Partial<ShapeObject>),
        steps('mine'),
      ],
      {
        pptx: { fileId: 'f', index: 0, class: 'native', version: 3, refMediaId: 'ref', show: 'picture' },
      },
    );
    const out = picturedForm(s, ['imp', 'mine'], 'pic:h');
    expect(out.objects.map((o) => o.id)).toEqual(['mine']);
    expect(out.pptx?.show).toBeUndefined();
    expect(out.pptx?.refMediaId).toBe('ref');
    expect(out.imported?.imageMediaId).toBe('pic:h');
  });
});
