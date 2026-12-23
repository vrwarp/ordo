import { matchFor, type TextObject, textOverflowOf, withTextOverflow } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { importPro7 } from './index.ts';
import { pro7Type } from './proto.ts';

/** The text rules measured on ProPresenter's own exports, on documents made for them. */

type Msg = Record<string, unknown>;
const enc = new TextEncoder();
const uuid = (s: string) => ({ string: s });

const cocoa = (body: string, font = 'Helvetica') =>
  enc.encode(
    String.raw`{\rtf1\ansi\cocoartf2639{\fonttbl\f0 ${font};}{\colortbl;\red255\green255\blue255;}\pard\f0 ${body}}`,
  );
const windows = (body: string, font = 'Helvetica') =>
  enc.encode(
    String.raw`{\rtf0\ansi{\fonttbl\f0 ${font};}{\colortbl;\red255\green255\blue255;}\pard\f0 ${body}}`,
  );

type El = { name?: string; w?: number; h?: number; text?: Msg; slide?: Msg } & Msg;

/** One slide with these elements, front to back. */
function run(els: El[], doc: Msg = {}) {
  const elements = els.map(({ name, w, h, text, slide, ...el }, i) => ({
    ...slide,
    element: {
      uuid: uuid(`E${i}`),
      name: name ?? `E${i}`,
      opacity: 1,
      bounds: { origin: { x: 100, y: 100 }, size: { width: w ?? 1000, height: h ?? 400 } },
      text,
      ...el,
    },
  }));
  const T = pro7Type('rv.data.Presentation');
  const bytes = T.encode(
    T.fromObject({
      uuid: uuid('P'),
      name: 'P',
      ...doc,
      cues: [
        {
          uuid: uuid('C'),
          isEnabled: true,
          actions: [
            {
              type: 'ACTION_TYPE_PRESENTATION_SLIDE',
              isEnabled: true,
              slide: { presentation: { baseSlide: { size: { width: 1920, height: 1080 }, elements } } },
            },
          ],
        },
      ],
    }),
  ).finish();
  const r = importPro7(new Map([['P.pro', bytes]]));
  const objects = r.presentations[0]!.sections[0]!.slides[0]!.objects;
  return {
    result: r,
    objects,
    texts: objects.filter((o): o is TextObject => o.type === 'text').reverse(),
    notes: r.log.map((l) => l.message).join('\n'),
  };
}
const one = (el: El) => run([el]).texts[0]!;
const MIDDLE = 'VERTICAL_ALIGNMENT_MIDDLE';
const DOWN = 'SCALE_BEHAVIOR_SCALE_FONT_DOWN';

describe('size of text ProPresenter shrank', () => {
  const shrunk = (stored: number, authored: number, h: number, font: string, body = 'Words') =>
    one({
      h,
      text: {
        rtfData: cocoa(String.raw`\fs${Math.floor(stored * 2)}\fsmilli${stored * 1000} ${body}`, font),
        verticalAlignment: MIDDLE,
        scaleBehavior: DOWN,
        attributes: {
          font: { size: stored },
          customAttributes: [{ range: { end: 5 }, originalFontSize: authored }],
        },
      },
    }).style.fontSizePx;

  it('is the authored one where that fits the height of the box', () => {
    expect(shrunk(51.25, 65, 386, 'Avenir-Book')).toBe(65);
  });

  it('is the stored one where the authored one is too tall', () => {
    expect(shrunk(544.5, 650, 750, 'Avenir-Heavy')).toBe(544.5);
    expect(shrunk(425.5, 450, 584, 'Avenir-Heavy')).toBe(425.5);
    // Four lines of 65 px are 355 px high.
    expect(shrunk(51.25, 65, 400, 'Avenir-Book', '1\\\n2\\\n3\\\n4')).toBe(65);
    expect(shrunk(51.25, 65, 350, 'Avenir-Book', '1\\\n2\\\n3\\\n4')).toBe(51.25);
  });

  it('comes from the attributes when no range has it, and scales the runs alike', () => {
    const t = one({
      h: 400,
      text: {
        rtfData: cocoa(String.raw`\fs80 big \fs40 small`),
        scaleBehavior: DOWN,
        attributes: { font: { size: 60 } },
      },
    });
    expect(t.style.fontSizePx).toBe(60);
    expect(t.runs?.map((r) => r.sizeScale)).toEqual([0.5]);
  });

  it('is left alone in a box that does not shrink its text', () => {
    const t = one({ text: { rtfData: cocoa(String.raw`\fs80 a`), attributes: { font: { size: 60 } } } });
    expect(t.style.fontSizePx).toBe(40);
    expect(t.style.autofit).toBeUndefined();
  });

  it.each(['TOP', 'MIDDLE', 'BOTTOM'])('is fitted between the margins (%s)', (side) => {
    // Avenir sits low in its line (its shift is positive), Times high; a turned box may lose height, never gain it.
    for (const font of ['Avenir-Book', 'TimesNewRomanPSMT'])
      for (const rotation of [0, 90]) {
        const t = one({
          h: 386,
          rotation,
          text: {
            rtfData: cocoa(String.raw`\fs130 a`, font),
            margins: { top: 20, bottom: 30 },
            verticalAlignment: `VERTICAL_ALIGNMENT_${side}`,
            scaleBehavior: DOWN,
          },
        });
        const room = t.box.h - t.style.insets!.t - t.style.insets!.b;
        if (rotation) expect(room).toBeLessThanOrEqual(336.01);
        else expect(room).toBeCloseTo(336, 1);
      }
  });

  it('grows to the height of the box only where the box says up and down', () => {
    const at = (scaleBehavior: string) =>
      one({
        h: 321.97,
        text: { rtfData: cocoa(String.raw`\fs80 Short`, 'TimesNewRomanPS-BoldMT'), scaleBehavior },
      }).style;
    expect(at('SCALE_BEHAVIOR_SCALE_FONT_UP_DOWN').fontSizePx).toBeCloseTo(280.2, 0);
    expect(at('SCALE_BEHAVIOR_SCALE_FONT_UP_DOWN').autofit).toBe('shrink');
    expect(at(DOWN).fontSizePx).toBe(40);
  });

  const UP_DOWN = 'SCALE_BEHAVIOR_SCALE_FONT_UP_DOWN';

  it('grows the tracking of the RTF with the text, on the box and not again on a run', () => {
    const t = one({
      text: { rtfData: cocoa(String.raw`\fs80\expnd8\expndtw40 Words`), scaleBehavior: UP_DOWN },
    });
    expect(t.style.fontSizePx).toBeCloseTo(333.33, 1);
    expect(t.style.letterSpacing).toBeCloseTo((2 * 333.33) / 40, 1);
    expect(t.runs).toBeUndefined();
    const mixed = one({
      text: { rtfData: cocoa(String.raw`\fs80\expndtw40 Wide \expndtw20 less`), scaleBehavior: UP_DOWN },
    });
    expect(mixed.runs?.[0]?.letterSpacing).toBeCloseTo(mixed.style.letterSpacing! / 2, 1);
  });

  it('grows the largest text of each line to fit, and keeps the ratio of the sizes', () => {
    const size = (body: string, h = 1000) => {
      const t = one({ w: 1800, h, text: { rtfData: cocoa(body), scaleBehavior: UP_DOWN } });
      return [t.style.fontSizePx, t.runs?.[0]?.sizeScale];
    };
    const tall = 1000 / 1.2;
    expect(size(String.raw`\fs80 Small \fs160 Big`)).toEqual([expect.closeTo(tall / 2, 0), 2]);
    expect(size(String.raw`\fs160 Big \fs80 small`)).toEqual([expect.closeTo(tall, 0), 0.5]);
    expect(size('\\fs80 Small\\\n\\fs160 Big')).toEqual([expect.closeTo(tall / 3, 0), 2]);
    // No text passes the size limit, which would cost it its ratio.
    const [box, ratio] = size(String.raw`\fs80 Small \fs160 Big`, 5000);
    expect([box, ratio]).toEqual([500, 2]);
  });

  it('is the authored one of the range the text begins in, blank lines before it aside', () => {
    const at = (body: string, customAttributes: Msg[], size: number) => {
      const t = one({
        text: { rtfData: cocoa(body), scaleBehavior: DOWN, attributes: { customAttributes, font: { size } } },
      });
      return [t.style.fontSizePx, t.runs?.[0]?.sizeScale];
    };
    const range = (start: number, end: number, originalFontSize: number) => ({
      range: { start, end },
      originalFontSize,
    });
    expect(at('\\fs200 \\\n\\fs100 Words', [range(0, 1, 100), range(1, 6, 60)], 60)).toEqual([60, undefined]);
    // A range over a later part says nothing of the beginning.
    expect(at(String.raw`\fs60 Small \fs160 Big`, [range(6, 9, 100)], 40)).toEqual([40, 2.667]);
    expect(at(String.raw`\fs100 Words`, [range(0, 5, 60)], 50)).toEqual([60, undefined]);
  });
});

describe('text fills ordo does not draw', () => {
  it.each([
    ['cutOutFill', 'text cut out of its background'],
    ['mediaFill', 'text filled with media'],
    ['backgroundEffect', 'text filled with a background effect'],
  ])('are noted, on the box and on a range (%s)', (kind, note) => {
    const notes = (attributes: Msg) => run([{ text: { rtfData: cocoa('Words'), attributes } }]).notes;
    expect(notes({})).not.toContain(note);
    expect(notes({ [kind]: {} })).toContain(note);
    expect(notes({ customAttributes: [{ range: { start: 0, end: 5 }, [kind]: {} }] })).toContain(note);
  });
});

describe('line pitch', () => {
  const pitch = (rtfData: Uint8Array, paragraphStyle: Msg = {}) => {
    const { style } = one({ text: { rtfData, attributes: { paragraphStyle } } });
    return Math.round(style.fontSizePx * style.lineHeight * 10) / 10;
  };

  it("is the face's own, in whole pixels", () => {
    expect(pitch(cocoa(String.raw`\fs140 a`, 'TimesNewRomanPSMT'))).toBe(80);
    expect(pitch(cocoa(String.raw`\fs120 a`))).toBe(72);
    expect(pitch(cocoa(String.raw`\fs130 a`, 'Avenir-Book'))).toBe(89);
  });

  it('is scaled by the multiple and widened by the leading', () => {
    expect(pitch(cocoa(String.raw`\sl240\slmult1\fs120 a`))).toBe(72);
    expect(pitch(cocoa(String.raw`\sl120\slmult1\fs120 a`))).toBe(36);
    expect(pitch(cocoa(String.raw`\sl120\slmult1\slleading200\fs120 a`))).toBe(46);
    // Windows writes `\sl20\slmult0`, which is no multiple.
    expect(pitch(windows(String.raw`\sl20\slmult0\fs120 a`))).toBe(72);
  });

  it('comes from the attributes where the RTF does not say', () => {
    expect(pitch(cocoa(String.raw`\fs120 a`), { lineHeightMultiple: 0.5 })).toBe(36);
    expect(pitch(cocoa(String.raw`\sl480\slmult1\fs120 a`), { lineHeightMultiple: 0.5 })).toBe(144);
  });
});

describe('tracking after the last letter', () => {
  const insets = (align: string, twips: number, body = 'abc') => {
    const { l, r } = one({
      text: { rtfData: cocoa(String.raw`${'\\'}${align}\expndtw${twips}\fs80 ${body}`) },
    }).style.insets!;
    return [l, r];
  };

  it('moves centred text by half of it and right-aligned text by all of it', () => {
    expect(insets('qc', 160)).toEqual([0, 8]);
    expect(insets('qr', 160)).toEqual([0, 8]);
    expect(insets('ql', 160)).toEqual([0, 0]);
  });

  it('moves the other way when negative', () => {
    expect(insets('qc', -160)).toEqual([8, 0]);
    // An inset cannot be negative.
    expect(insets('qr', -160)).toEqual([0, 0]);
  });

  it('leaves right-to-left text alone', () => {
    expect(insets('qc', 160, String.raw`\uc0\u1513 \u1500 `)).toEqual([0, 0]);
  });
});

describe('capitals', () => {
  const caps = (attributes: Msg, body = 'Build Item') => {
    const t = one({ text: { rtfData: cocoa(String.raw`\fs80 ${body}`), attributes } });
    return [t.style.transform, t.runs?.map((r) => [r.start, r.end, r.caps])];
  };
  const ALL = 'CAPITALIZATION_ALL_CAPS';

  it('lie over their ranges; the word on the box alone draws nothing', () => {
    expect(caps({ capitalization: ALL })).toEqual(['none', undefined]);
    expect(caps({ customAttributes: [{ range: { end: 4 }, capitalization: ALL }] })).toEqual([
      'none',
      [[0, 4, 'all']],
    ]);
    expect(caps({ customAttributes: [{ range: { end: 10 }, capitalization: ALL }] })).toEqual([
      'uppercase',
      undefined,
    ]);
  });
});

describe('linked text', () => {
  const link = (to: Msg, own = 'own words'): El => ({
    text: { rtfData: cocoa(String.raw`\qr\fs100 ${own}`) },
    slide: { dataLinks: [{ alternateText: to }] },
  });
  const words = (body: string): El => ({ text: { rtfData: cocoa(String.raw`\fs80 ${body}`) } });

  it("shows the other element's words in the box's own style", () => {
    const { texts, notes } = run([words('Amazing grace'), link({ otherElementUuid: uuid('E0') })]);
    expect(texts.map((t) => t.text)).toEqual(['Amazing grace', 'Amazing grace']);
    expect(texts[1]!.style).toMatchObject({ fontSizePx: 50, align: 'right' });
    expect(notes).toMatch(/text linked to another element imported as a copy/);
  });

  it('breaks the words as the link says', () => {
    const { texts } = run([
      words('a b'),
      link({ otherElementName: 'E0', textTransform: 'TEXT_TRANSFORM_OPTION_ONE_WORD_PER_LINE' }),
    ]);
    expect(texts[1]!.text).toBe('a\nb');
  });

  it('is empty when its source is', () => {
    const { texts } = run([words(''), link({ otherElementUuid: uuid('E0') })]);
    expect(texts).toEqual([]);
  });

  it('ends at once when elements show themselves or each other', () => {
    const self = run([link({ otherElementUuid: uuid('E0') }, 'mine')]);
    expect(self.texts.map((t) => t.text)).toEqual(['mine']);
    const pair = run([
      link({ otherElementUuid: uuid('E1') }, 'first'),
      link({ otherElementUuid: uuid('E0') }, 'second'),
    ]);
    expect(pair.texts.map((t) => t.text)).toEqual(['second', 'first']);
  });
});

describe('scrolling text', () => {
  const scroll = (scrollingDirection?: string) =>
    run([
      {
        text: { rtfData: cocoa(String.raw`\fs80 one long line`) },
        slide: { textScroller: { shouldScroll: true, scrollRate: 0.5, scrollingDirection } },
      },
    ]);

  it('stands still, on one line cut at the box, when it runs sideways', () => {
    const { texts, notes } = scroll('DIRECTION_RIGHT');
    expect(texts[0]!.style).toMatchObject({ wrap: false, overflow: 'clip' });
    expect(notes).toMatch(/scrolling text shown still/);
  });

  it('is "Clip to box" in the editor, whatever the box does with text that is not scrolling', () => {
    for (const mode of [
      'SCALE_FONT_DOWN',
      'SCALE_FONT_UP_DOWN',
      'SCALE_FONT_UP',
      'ADJUST_CONTAINER_HEIGHT',
    ]) {
      const { style } = one({
        text: { rtfData: cocoa(String.raw`\fs80 one long line`), scaleBehavior: `SCALE_BEHAVIOR_${mode}` },
        slide: { textScroller: { shouldScroll: true } },
      });
      expect(textOverflowOf(style), mode).toBe('clip');
      expect(style, mode).not.toHaveProperty('autofit');
      expect(style.fontSizePx, mode).toBe(40);
      // Shown whole again it is still one readable line, that 'Wrap lines' folds.
      const shown = withTextOverflow(style, 'show');
      expect(shown, mode).not.toHaveProperty('overflow');
      expect(shown, mode).toMatchObject({ wrap: false, fontSizePx: 40 });
    }
  });

  it('wraps as any other when it runs up', () => {
    const { texts, notes } = scroll('DIRECTION_UP');
    expect(texts[0]!.style.overflow).toBeUndefined();
    expect(texts[0]!.style.wrap).toBeUndefined();
    expect(notes).toMatch(/scrolling text shown still/);
  });

  it('nothing else is ever cut', () => {
    const t = one({
      h: 20,
      text: {
        rtfData: cocoa(String.raw`\fs200 far\
too\
tall`),
      },
    });
    expect(t.style.overflow).toBeUndefined();
  });
});

describe('an element without an opacity', () => {
  const el: El = { opacity: undefined, text: { rtfData: cocoa(String.raw`\fs80 a`) } };

  it('is invisible in a document of ProPresenter, which writes every other one', () => {
    const { objects, notes } = run([el], { applicationInfo: { application: 'APPLICATION_PROPRESENTER' } });
    expect(objects.map((o) => o.opacity)).toEqual([0]);
    expect(notes).toMatch(/without an opacity/);
  });

  it('is opaque in a document of another program', () => {
    expect(run([el]).objects.map((o) => o.opacity)).toEqual([1]);
  });
});

describe('fonts of an import', () => {
  it('lists what the text asks for', () => {
    const { result } = run([
      { text: { rtfData: cocoa(String.raw`\fs80 a`, 'Avenir-Book') } },
      { text: { rtfData: cocoa(String.raw`\fs80 a`, 'Avenir-Heavy') } },
      { text: { rtfData: cocoa('', 'Bison') } },
    ]);
    expect(result.fonts).toEqual([
      { family: 'Avenir', names: ['Avenir-Book', 'Avenir-Heavy'], elements: 2, presentations: 1 },
    ]);
  });

  it('BebasNeueBook in the RTF beside the stored family Bebas Neue, bold: Bebas Neue 700, which has no match', () => {
    const font = { name: 'BebasNeueBold', family: 'Bebas Neue', bold: true, size: 80 };
    const { result, objects } = run([
      { text: { rtfData: cocoa(String.raw`\b\fs160 GIVING`, 'BebasNeueBook'), attributes: { font } } },
    ]);
    expect((objects[0] as TextObject).style).toMatchObject({ fontFamily: 'Bebas Neue', fontWeight: 700 });
    expect(result.fonts).toEqual([
      { family: 'Bebas Neue', names: ['BebasNeueBook'], elements: 1, presentations: 1 },
    ]);
    expect(matchFor(result.fonts![0]!.family)).toBeUndefined();
    // only text without that family is Bebas Neue Book, whose match comes with ordo
    const alone = run([{ text: { rtfData: cocoa(String.raw`\b\fs160 GIVING`, 'BebasNeueBook') } }]);
    expect(alone.result.fonts![0]!.family).toBe('Bebas Neue Book');
    expect(matchFor('Bebas Neue Book')).toBeDefined();
  });
});
