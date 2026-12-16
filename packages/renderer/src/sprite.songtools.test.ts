import {
  DEFAULT_LYRIC_STYLE,
  LOOK_LOWER_THIRD,
  LOOK_STAGE,
  LOOK_STREAM,
  type Look,
  type Slide,
  type TextObject,
  type TextPara,
  revealGroups,
  withRevealStep,
} from '@ordo/domain';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { slideVisible } from './plan.ts';
import { type Reach, slideReach } from './sprite.ts';
import { lyricTextFor, type Ctx2D } from './text2d.ts';

/*
 * B4 song tools (plan §6 "B4 songs (S)" deepen, correctness; spec-b4-songs §5.2): the planner's `slideVisible`
 * (whether a look draws anything on the slide layer) and the sprite's `slideReach` (where it draws) agree for the
 * band of a reveal step and of a bilingual slide, on every lyric-only look and presentation kind. A slide the
 * planner calls empty must reach nothing, and one it draws must reach something, or the output either keeps a
 * stale band up or cuts the new one off. `slideReach` clamps the slide first; `slideVisible` reads it as given.
 */

/** A 2D context that measures every glyph 10 px wide (as sprite.test.ts). */
function fakeCtx(): Ctx2D {
  const state: Record<string | symbol, unknown> = { font: '10px x', letterSpacing: '0px', direction: 'ltr' };
  return new Proxy(state, {
    get(t, k) {
      if (k === 'measureText') return (s: string) => ({ width: s.length * 10 });
      if (k in t) return t[k];
      return () => undefined;
    },
    set(t, k, v) {
      t[k] = v;
      return true;
    },
  }) as unknown as Ctx2D;
}
const ctx = fakeCtx();

const box = (x: number, y: number) => ({ x, y, w: 800, h: 300, rotation: 0 });
const text = (id: string, t: string, extra: Partial<TextObject> = {}): TextObject => ({
  id,
  type: 'text',
  box: box(0, 0),
  text: t,
  style: { ...DEFAULT_LYRIC_STYLE },
  opacity: 1,
  ...extra,
});

const reaches = (r: Reach) => r === null || (r.w > 0 && r.h > 0);
// The lyric-only looks: B4 changes their band only. (An authored look calls a slide of blank boxes visible and
// reaches nothing in it: a safe over-estimate that B4 does not touch.)
const LOOKS: Look[] = [LOOK_LOWER_THIRD, LOOK_STREAM, LOOK_STAGE];
const KINDS = ['song', 'slides'] as const;

function agree(slide: Slide, next?: Slide) {
  for (const look of LOOKS)
    for (const kind of KINDS) {
      const visible = slideVisible(look, slide, kind, next);
      const r = slideReach(ctx, slide, { scale: 1, look, presentationKind: kind, nextSlide: next });
      expect({ look: look.id, kind, visible, reach: reaches(r) }).toEqual({
        look: look.id,
        kind,
        visible,
        reach: visible,
      });
    }
}

const words = text('l', 'Amazing grace\nHow sweet the sound\nThat saved a wretch');
const groups = revealGroups(words);
const step = (k: number): Slide => ({
  id: `s${k}`,
  objects: [withRevealStep(words, groups, k)],
  lyricObjectId: 'l',
});
const ko = (t: string, extra: Partial<TextObject> = {}) =>
  text('ko', t, { box: box(900, 0), origin: { src: 'pptx', role: 'translation' }, ...extra });

describe('slideVisible and slideReach agree on the B4 band', () => {
  it('every step of a reveal', () => {
    for (let k = 0; k < groups.length; k++) agree(step(k), step(k + 1));
  });

  it('a bilingual slide, with and without hidden lines in either box', () => {
    agree({ id: 'b', objects: [text('l', 'Amazing grace'), ko('나 같은 죄인')], lyricObjectId: 'l' });
    agree({ id: 'b', objects: [step(0).objects[0]!, ko('나 같은 죄인\n살리신 주')], lyricObjectId: 'l' });
    const krStep = withRevealStep(ko('나 같은 죄인\n살리신 주'), [[0], [1]], 0);
    agree({ id: 'b', objects: [text('l', 'Amazing grace'), krStep], lyricObjectId: 'l' });
  });

  it('a lyric whose every line is hidden, alone and with a translation', () => {
    const all = text('l', 'One\nTwo', { paras: [{ hidden: true }, { hidden: true }] });
    agree({ id: 'h', objects: [all], lyricObjectId: 'l' });
    expect(
      lyricTextFor({ id: 'h', objects: [all], lyricObjectId: 'l' }, LOOK_LOWER_THIRD, 'song'),
    ).toBeNull();
    agree({ id: 'h', objects: [all, ko('둘')], lyricObjectId: 'l' });
  });

  it('a translation box with no words and a lyric of blanks', () => {
    agree({ id: 'e', objects: [text('l', ' \n '), ko('   ')], lyricObjectId: 'l' });
    agree({ id: 'e', objects: [text('l', 'Words'), ko('')], lyricObjectId: 'l' });
  });

  it('random reveal steps and translation boxes, malformed paragraph styles included (fuzz)', () => {
    const line = fc.constantFrom('', ' ', 'Grace', 'Amazing grace how sweet', '나 같은 죄인');
    const lines = fc.array(line, { minLength: 1, maxLength: 6 }).map((l) => l.join('\n'));
    const para: fc.Arbitrary<TextPara | null> = fc.oneof(
      fc.constant(null),
      fc.record({ hidden: fc.boolean(), soft: fc.boolean() }, { requiredKeys: [] }) as fc.Arbitrary<TextPara>,
    );
    const paras = fc.option(fc.array(para, { maxLength: 8 }), { nil: undefined });
    const obj = fc.record({ t: lines, paras });
    fc.assert(
      fc.property(obj, fc.option(obj, { nil: undefined }), fc.boolean(), (l, tr, strap) => {
        const objects: TextObject[] = [text('l', l.t, l.paras ? { paras: l.paras } : {})];
        if (tr) objects.push(ko(tr.t, tr.paras ? { paras: tr.paras } : {}));
        const slide: Slide = {
          id: 'f',
          objects,
          lyricObjectId: 'l',
          ...(strap ? { bottomThirdText: 'Strap' } : {}),
        };
        agree(slide);
      }),
      { numRuns: 150 },
    );
  });
});
