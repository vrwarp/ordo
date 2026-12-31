import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { genericRgb } from './generic-rgb.ts';
import { backdropColorOf, colorOf, gradientFrom, middleColor, outlineFrom, shadowOf } from './pro7-paint.ts';
import { LinkSources, sourceOf, transformed, transformOf, withWordsOf } from './pro7-textsource.ts';
import { parseRtf } from './rtf.ts';
import { coversLowerCase, overlayRuns, unionOf } from './text-runs.ts';

const enc = new TextEncoder();
const doc = (body: string) => String.raw`{\rtf1\ansi\cocoartf2639{\fonttbl\f0 Helvetica;}\f0\fs80 ${body}}`;

describe('paint', () => {
  it('moves shadows by whole pixels, clockwise from the right', () => {
    const at = (angle: number) => {
      const s = shadowOf(
        { enable: true, angle, offset: 5, radius: 8, opacity: 0.75, color: { alpha: 1 } },
        1,
      )!;
      return [s.dx, s.dy];
    };
    expect(at(0)).toEqual([5, 0]);
    expect(at(90)).toEqual([0, 5]);
    expect(at(315)).toEqual([4, -4]);
    expect(at(180)).toEqual([-5, 0]);
  });

  it('draws no shadow that is off, clear or without an opacity', () => {
    const on = { enable: true, offset: 5, opacity: 1, color: { alpha: 1 } };
    expect(shadowOf(on, 1)).toMatchObject({ dx: 5, dy: 0, blur: 0 });
    expect(shadowOf({ ...on, enable: false }, 1)).toBeUndefined();
    expect(shadowOf({ ...on, color: {} }, 1)).toBeUndefined();
    expect(shadowOf({ enable: true, offset: 5, color: { alpha: 1 } }, 1)).toBeUndefined();
  });

  it('measures outlines in percent of the size, on each side of the edge', () => {
    expect(outlineFrom(-5, 84, undefined)).toEqual({
      width: 4.2,
      color: { r: 0, g: 0, b: 0, a: 1 },
      join: 'miter',
      cast: true,
    });
    expect(outlineFrom(1, 70, undefined)?.width).toBe(0.7);
    expect(outlineFrom(0, 84, undefined)).toBeUndefined();
  });

  it('reads a colour without an alpha as clear, a backdrop too', () => {
    expect(colorOf({ red: 1, green: 1, blue: 1 })?.a).toBe(0);
    expect(backdropColorOf({ red: 1, green: 1, blue: 1 })).toEqual({ r: 255, g: 255, b: 255, a: 0 });
    expect(backdropColorOf({ red: 1, alpha: 0 }).a).toBe(0);
    expect(backdropColorOf({ red: 1, alpha: 1 }).a).toBe(1);
    expect(backdropColorOf(undefined)).toEqual({ r: 0, g: 0, b: 0, a: 1 });
  });

  it('takes the middle of a gradient between its stops', () => {
    const g = gradientFrom({
      stops: [
        { color: { red: 1, alpha: 1 }, position: 0 },
        { color: { blue: 1, alpha: 1 }, position: 1 },
      ],
    })!;
    expect(middleColor(g)).toEqual({ r: 128, g: 0, b: 128, a: 1 });
  });

  it("converts Generic RGB as measured on ProPresenter's slides", () => {
    expect(genericRgb(30 / 255, 44 / 255, 49 / 255)).toEqual({ r: 39, g: 58, b: 64 });
    expect(genericRgb(1, 1, 102 / 255)).toEqual({ r: 255, g: 252, b: 120 });
    expect(genericRgb(0, 0, 0)).toEqual({ r: 0, g: 0, b: 0 });
    expect(genericRgb(1, 1, 1)).toEqual({ r: 255, g: 255, b: 255 });
    expect(genericRgb(-5, 9, 0.5)).toEqual(genericRgb(0, 1, 0.5));
  });
});

describe('runs', () => {
  it('joins ranges and drops empty ones', () => {
    expect(
      unionOf([
        { start: 5, end: 9 },
        { start: 0, end: 3 },
        { start: 3, end: 4 },
        { start: 7, end: 6 },
      ]),
    ).toEqual([
      { start: 0, end: 4 },
      { start: 5, end: 9 },
    ]);
  });

  it('sees capitals over everything that has a lower case', () => {
    expect(coversLowerCase('ab 12', [{ start: 0, end: 2 }])).toBe(true);
    expect(coversLowerCase('ab cd', [{ start: 0, end: 2 }])).toBe(false);
  });

  it('splits runs at the edges of a patch and fills the bare text between them', () => {
    expect(
      overlayRuns([{ start: 2, end: 6, underline: true }], [{ start: 0, end: 4 }], { caps: 'all' }),
    ).toEqual([
      { start: 0, end: 2, caps: 'all' },
      { start: 2, end: 4, underline: true, caps: 'all' },
      { start: 4, end: 6, underline: true },
    ]);
  });

  it('keeps every unit of the text in the run it was in', () => {
    const pieces = fc.array(fc.tuple(fc.nat({ max: 4 }), fc.nat({ max: 4 })), { maxLength: 6 });
    fc.assert(
      fc.property(pieces, pieces, (a, b) => {
        const lay = (p: [number, number][]) => {
          let at = 0;
          return p
            .map(([gap, len]) => ({ start: (at += gap), end: (at += len) }))
            .filter((r) => r.end > r.start);
        };
        const runs = lay(a).map((r, i) => ({ ...r, sizeScale: i + 2 }));
        const ranges = unionOf(lay(b));
        const out = overlayRuns(runs, ranges, { underline: true });
        const at = <T extends { start: number; end: number }>(l: T[], i: number) =>
          l.find((r) => r.start <= i && i < r.end);
        for (let i = 0; i < 50; i++) {
          expect(at(out, i)?.sizeScale).toBe(at(runs, i)?.sizeScale);
          expect(!!at(out, i)?.underline).toBe(!!at(ranges, i));
        }
        for (let i = 1; i < out.length; i++) expect(out[i]!.start).toBeGreaterThanOrEqual(out[i - 1]!.end);
      }),
    );
  });
});

describe('the words of a box', () => {
  it('breaks lines by transform and moves styles and ranges with them', () => {
    const src = sourceOf(
      parseRtf(
        doc(String.raw`one \b two\b0\
three`),
      ),
    );
    const words = transformed(src, transformOf('TRANSFORM_ONE_WORD_PER_LINE'));
    expect(words.text).toBe('one\ntwo\nthree');
    expect(transformed(src, transformOf('TRANSFORM_SINGLE_LINE')).text).toBe('one two three');
    const chars = transformed(src, transformOf('TRANSFORM_ONE_CHARACTER_PER_LINE'));
    expect(chars.text).toBe('o\nn\ne\n \nt\nw\no\nt\nh\nr\ne\ne');
    const bold = chars.spans.find((s) => s.bold)!;
    expect(chars.text.slice(bold.start, bold.end)).toBe('t\nw\no');
    expect(chars.text[chars.offset(4)]).toBe('t');
  });

  it('keeps letters and their marks together', () => {
    const src = { ...sourceOf(parseRtf('')), text: 'e\u0301👨‍👩‍👧' };
    expect(transformed(src, 'characterPerLine').text).toBe('e\u0301\n👨‍👩‍👧');
  });

  it('leaves the text alone for transforms it does not know', () => {
    expect(transformOf('TRANSFORM_NONE')).toBeUndefined();
    expect(transformOf('constructor')).toBeUndefined();
    expect(transformOf(3)).toBeUndefined();
  });

  it('finds the linked element by its id, then by its name, and stops there', () => {
    const el = (id: string, name: string, words: string) => ({
      element: { uuid: { string: id }, name, text: { rtfData: enc.encode(doc(words)) } },
    });
    const all = new LinkSources([
      el('A', 'Lyrics', 'first'),
      el('B', 'Other', 'second'),
      {},
      { element: {} },
    ]);
    const words = (l: Record<string, unknown>) => all.resolve(l)?.source.text;
    expect(words({ otherElementUuid: { string: 'b' }, otherElementName: 'Lyrics' })).toBe('second');
    expect(words({ otherElementUuid: { string: 'gone' }, otherElementName: 'Lyrics' })).toBe('first');
    expect(all.resolve({ otherElementUuid: { string: 'gone' } })).toBeNull();
    expect(all.resolve({})).toBeNull();
    const own = sourceOf(parseRtf(doc(String.raw`\qc own`)));
    const shown = withWordsOf(own, all.resolve({ otherElementName: 'Other' })!.source);
    expect([shown.text, shown.spans]).toEqual(['second', []]);
  });
});

describe('RTF as Cocoa and ProPresenter for Windows write it', () => {
  it('takes the size to a thousandth, after the rounded one', () => {
    expect(parseRtf(String.raw`{\rtf1\ansi\fs102\fsmilli51250 a}`).fontSizePt).toBe(51.25);
    expect(parseRtf(String.raw`{\rtf1\ansi\fs102 a}`).fontSizePt).toBe(51);
  });

  it('tells "no tracking" and "no stroke" from silence', () => {
    const silent = parseRtf(doc('a'));
    expect([silent.letterSpacingPt, silent.strokeWidth]).toEqual([undefined, undefined]);
    const none = parseRtf(doc(String.raw`\expnd0\expndtw0\strokewidth0 a`));
    expect([none.letterSpacingPt, none.strokeWidth]).toEqual([0, 0]);
    expect(parseRtf(doc(String.raw`\expnd4\expndtw20 a`)).letterSpacingPt).toBe(1);
    expect(parseRtf(doc(String.raw`\expndtw20\expnd3 a`)).letterSpacingPt).toBe(1);
  });

  it('maps the offsets of the attributed string past list markers', () => {
    const r = parseRtf(
      String.raw`{\rtf1\ansi\cocoartf2639\pard {\listtext	\'95	}one\
{\listtext	\'95	}two}`,
    );
    expect(r.text).toBe('one\ntwo');
    // "\t•\tone\n\t•\ttwo"
    expect(r.text.slice(r.textOffset!(3), r.textOffset!(6))).toBe('one');
    expect(r.text.slice(r.textOffset!(10), r.textOffset!(13))).toBe('two');
    for (const n of [-5, Number.NaN, 1e12, Number.POSITIVE_INFINITY]) {
      const at = r.textOffset!(n);
      expect(at >= 0 && at <= r.text.length).toBe(true);
    }
  });

  it('reads an explicit direction', () => {
    expect(parseRtf(String.raw`{\rtf1\ansi\pard\rtlpar a}`).paras?.[0]?.rtl).toBe(true);
    expect(parseRtf(String.raw`{\rtf1\ansi\pard a}`).paras?.[0]?.rtl).toBeUndefined();
  });
});
