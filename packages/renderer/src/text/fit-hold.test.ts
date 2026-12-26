import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_LYRIC_STYLE, releaseFitHold, type TextObject, type TextStyle } from '@ordo/domain';
import { FIT_HOLD_SUBSTITUTES_ON } from '@ordo/domain/pptxWeb016.ts';
import { fitSwitches, setFitSwitches } from './fitSwitches.ts';
import { FontResolver, LEGACY_FONT_ENV } from './fonts.ts';
import { officeLine } from './office.ts';
import { caretPosition, selectionRects } from './cursor.ts';
import { measurerFor } from './measure.ts';
import { clampTextObject, layoutRich, storedFitHolds } from './rich.ts';
import { recordingCtx, testMeasurer } from './test-util.ts';
import type { ParaStyle, RichLayout } from './types.ts';

/*
 * 0.16.0 N4, N8 and the fit floor (`@ordo/domain` pptxWeb016.ts), with the deterministic measurer: every character
 * 0.5 em. Each switch is injected (`setFitSwitches`), never edited; each layout is of a fresh object (layouts are
 * memoised by identity).
 */

let restore: (() => void) | undefined;
afterEach(() => {
  restore?.();
  restore = undefined;
});
const flip = (v: Parameters<typeof setFitSwitches>[0]) => {
  restore?.();
  restore = setFitSwitches(v);
};

const m = () => testMeasurer({ em: 0.5 });

function obj(text: string, style: Partial<TextStyle> = {}, extra: Partial<TextObject> = {}): TextObject {
  return clampTextObject({
    id: 't',
    type: 'text',
    box: { x: 0, y: 0, w: 200, h: 60, rotation: 0 },
    text,
    style: {
      ...DEFAULT_LYRIC_STYLE,
      padding: 0,
      fontSizePx: 20,
      lineHeight: 1.2,
      align: 'left',
      valign: 'top',
      lang: 'en',
      lineModel: 'office',
      ...style,
    },
    opacity: 1,
    ...extra,
  });
}

const para = (p: Partial<ParaStyle> = {}): ParaStyle => ({
  align: 'left',
  level: 0,
  indentPx: 0,
  firstLinePx: 0,
  spaceBeforePx: 0,
  spaceAfterPx: 0,
  lineSpacing: null,
  lineSpacingPx: null,
  bullet: undefined,
  dir: 'auto',
  hidden: false,
  ...p,
});

// Four 24 px lines at full size (four 4-letter words a 200 px line at 20 px): 96 px in a 60 px box. PowerPoint stored
// 80 % font and 90 % spacing, four lines of 17.28 px (69 px) here, which still overflows (a file saved where the face
// was narrower).
const LONG = 'aaaa bbbb cccc dddd eeee ffff gggg hhhh iiii jjjj kkkk llll mmmm nnnn oooo pppp';
const STORED = { font: 0.8, spacing: 0.9 };
const shrink = (extra: Partial<TextStyle> = {}) => ({
  autofit: 'shrink' as const,
  fitScale: STORED,
  ...extra,
});
const sizes = (l: RichLayout) => [...new Set(l.lines.flatMap((line) => line.segs.map((s) => s.sizePx)))];

describe('N4: an imported box nobody has edited is drawn at the stored scale, overflowing or not', () => {
  it('keeps the stored scale where the text overflows at it (on, the default)', () => {
    const l = layoutRich(m(), obj(LONG, shrink({ fitHold: true })), LEGACY_FONT_ENV);
    expect([l.fontScale, l.spacingScale]).toEqual([0.8, 0.9]);
    expect(l.overflow).toBe(true);
    expect(sizes(l)).toEqual([16]);
  });

  it('a box storing no scale is drawn at full size', () => {
    const l = layoutRich(m(), obj(LONG, { autofit: 'shrink', fitHold: true }), LEGACY_FONT_ENV);
    expect([l.fontScale, l.spacingScale, l.overflow]).toEqual([1, 1, true]);
  });

  it('the editor path: once an edit drops the mark, the box is fitted again, smaller and fitting', () => {
    const imported = obj(LONG, shrink({ fitHold: true }));
    const edited = releaseFitHold(imported, { ...imported, text: `${LONG} qqqq` });
    expect(edited.style.fitHold).toBeUndefined();
    const l = layoutRich(m(), clampTextObject(edited), LEGACY_FONT_ENV);
    expect(l.fontScale).toBeLessThan(0.8);
    expect(l.overflow).toBe(false);
    // A move keeps the mark, and with it the stored scale.
    const moved = releaseFitHold(imported, { ...imported, box: { ...imported.box, x: 40 } });
    expect(layoutRich(m(), clampTextObject(moved), LEGACY_FONT_ENV).fontScale).toBe(0.8);
  });

  it('off: the mark is ignored, the box is fitted as 0.16.0 fitted it before N4', () => {
    const before = layoutRich(m(), obj(LONG, shrink()), LEGACY_FONT_ENV);
    flip({ fitHold: false });
    const l = layoutRich(m(), obj(LONG, shrink({ fitHold: true })), LEGACY_FONT_ENV);
    expect(l).toEqual(before);
    expect(l.fontScale).toBeLessThan(0.8);
  });

  it('off (FIT_HOLD_SUBSTITUTES_ON): a box drawn with another face than PowerPoint fitted it with is fitted from full size', () => {
    flip({ fitHoldSubstitutes: false });
    const env = new FontResolver();
    // Aptos not loaded: ordo's default face draws it, so neither its stored scale nor the mark holds.
    const held = obj(LONG, shrink({ fontFamily: 'Aptos', fitHold: true }));
    const plain = obj(LONG, shrink({ fontFamily: 'Aptos' }));
    expect(storedFitHolds(held, env)).toBe(false);
    const l = layoutRich(m(), held, env);
    expect(l).toEqual(layoutRich(m(), plain, env));
    expect(l.overflow).toBe(false);
    // So is a marked box with no stored scale (before N4 such a box held nothing, and was searched).
    const bare = obj(LONG, { autofit: 'shrink', fontFamily: 'Aptos', fitHold: true });
    expect(storedFitHolds(bare, env)).toBe(false);
    expect(layoutRich(m(), bare, env).overflow).toBe(false);
    // With N4 off the mark counts for nothing.
    flip({ fitHold: false, fitHoldSubstitutes: false });
    expect(storedFitHolds(obj(LONG, { autofit: 'shrink', fontFamily: 'Aptos', fitHold: true }), env)).toBe(
      true,
    );
  });
});

describe('owner answer "Keep stored scale": a marked box keeps its stored scale whatever face draws it', () => {
  // Aptos not loaded (ordo's default face draws it); Corbel drawn with a stand-in registered under its name.
  const env = () => {
    const e = new FontResolver();
    e.loaded({ family: 'Corbel', internal: 'o000cccc', substitute: true });
    return e;
  };

  it('a marked box with a substituted face is drawn at the stored scale, overflowing (on, injected)', () => {
    flip({ fitHoldSubstitutes: true });
    const e = env();
    for (const family of ['Aptos', 'Corbel']) {
      const held = obj(LONG, shrink({ fontFamily: family, fitHold: true }));
      expect(storedFitHolds(held, e)).toBe(true);
      const l = layoutRich(m(), held, e);
      expect([l.fontScale, l.spacingScale]).toEqual([0.8, 0.9]);
      expect(l.overflow).toBe(true);
      expect(sizes(l)).toEqual([16]);
      // A marked box storing no scale is drawn at full size.
      const bare = layoutRich(m(), obj(LONG, { autofit: 'shrink', fontFamily: family, fitHold: true }), e);
      expect([bare.fontScale, bare.spacingScale, bare.overflow]).toEqual([1, 1, true]);
    }
  });

  it('an unmarked box with a stored scale (an older import, or an edited box) is still fitted again', () => {
    const e = env();
    const plain = obj(LONG, shrink({ fontFamily: 'Aptos' }));
    expect(storedFitHolds(plain, e)).toBe(false);
    const l = layoutRich(m(), plain, e);
    expect(l.fontScale).toBeLessThan(0.8);
    expect(l.overflow).toBe(false);
    // The edit path: once the mark is dropped the box is fitted again, its face substituted or not.
    const imported = obj(LONG, shrink({ fontFamily: 'Aptos', fitHold: true }));
    const edited = clampTextObject(releaseFitHold(imported, { ...imported, text: `${LONG} qqqq` }));
    expect(layoutRich(m(), edited, e).overflow).toBe(false);
  });

  it('off: the layout is the one of before, the box fitted from full size as an unmarked box', () => {
    const e = env();
    const before = layoutRich(m(), obj(LONG, shrink({ fontFamily: 'Aptos' })), e);
    flip({ fitHoldSubstitutes: false });
    const l = layoutRich(m(), obj(LONG, shrink({ fontFamily: 'Aptos', fitHold: true })), e);
    expect(l).toEqual(before);
    // N4 off ignores the mark whatever this switch says.
    flip({ fitHold: false });
    expect(layoutRich(m(), obj(LONG, shrink({ fontFamily: 'Aptos', fitHold: true })), e)).toEqual(before);
  });

  it('the editor caret and selection follow the drawn lines at the stored scale; off, the re-fitted ones', () => {
    const e = env();
    const check = (o: TextObject) => {
      const ctx = recordingCtx();
      const l = layoutRich(measurerFor(ctx), o, e);
      const last = l.lines.length - 1;
      const at = o.text.lastIndexOf(' ') + 1;
      const caret = caretPosition(ctx, o, at, false, e);
      expect(caret.line).toBe(last);
      expect([caret.y, caret.height]).toEqual([l.lines[last]!.top, l.lines[last]!.height]);
      const rects = selectionRects(ctx, o, 0, o.text.length, e);
      expect(rects.map((r) => r.y)).toEqual(l.lines.map((line) => line.top));
      return l;
    };
    flip({ fitHoldSubstitutes: true });
    const on = check(obj(LONG, shrink({ fontFamily: 'Aptos', fitHold: true })));
    expect(on.fontScale).toBe(0.8);
    flip({ fitHoldSubstitutes: false });
    const off = check(obj(LONG, shrink({ fontFamily: 'Aptos', fitHold: true })));
    expect(off.fontScale).toBeLessThan(0.8);
  });

  it('a metric-matched face is drawn at the stored scale either way', () => {
    const e = env();
    e.loaded({ family: 'Aptos', internal: 'o000aaaa' });
    flip({ fitHoldSubstitutes: true });
    const on = layoutRich(m(), obj(LONG, shrink({ fontFamily: 'Aptos', fitHold: true })), e);
    flip({ fitHoldSubstitutes: false });
    expect(layoutRich(m(), obj(LONG, shrink({ fontFamily: 'Aptos', fitHold: true })), e)).toEqual(on);
    expect(on.fontScale).toBe(0.8);
  });
});

describe('owner answer "Turn it off": FIT_HOLD_SUBSTITUTES_ON ships off in 0.16.0', () => {
  it('by default a marked box with a substituted face is fitted again from full size, as at 0bd4be3b', () => {
    expect(FIT_HOLD_SUBSTITUTES_ON).toBe(false);
    expect(fitSwitches().fitHoldSubstitutes).toBe(false);
    // Aptos not loaded (ordo's default face draws it); Corbel drawn with a stand-in registered under its name.
    const e = new FontResolver();
    e.loaded({ family: 'Corbel', internal: 'o000cccc', substitute: true });
    for (const family of ['Aptos', 'Corbel']) {
      const held = obj(LONG, shrink({ fontFamily: family, fitHold: true }));
      expect(storedFitHolds(held, e)).toBe(false);
      const l = layoutRich(m(), held, e);
      expect(l.fontScale).toBeLessThan(0.8);
      expect(l.overflow).toBe(false);
      // The layout of an unmarked box: the mark and the stored scale count for nothing on a stand-in.
      expect(l).toEqual(layoutRich(m(), obj(LONG, shrink({ fontFamily: family })), e));
      const bare = obj(LONG, { autofit: 'shrink', fontFamily: family, fitHold: true });
      expect(storedFitHolds(bare, e)).toBe(false);
      expect(layoutRich(m(), bare, e).overflow).toBe(false);
    }
    // The box's own face keeps N4's hold: the stored scale, overflowing.
    e.loaded({ family: 'Aptos', internal: 'o000aaaa' });
    const own = layoutRich(m(), obj(LONG, shrink({ fontFamily: 'Aptos', fitHold: true })), e);
    expect([own.fontScale, own.spacingScale, own.overflow]).toEqual([0.8, 0.9, true]);
  });
});

describe('the fit floor: ordo’s spacing scale keeps a line at or above min(single, its own spacing)', () => {
  it('an 80 % paragraph stays 80 % under k 0.8, a 150 % one comes down to single at most', () => {
    expect(officeLine(40, para({ lineSpacing: 0.8 }), 0.8).height).toBeCloseTo(48 * 0.8, 9);
    expect(officeLine(40, para({ lineSpacing: 1.5 }), 0.5).height).toBeCloseTo(48, 9);
    expect(officeLine(40, para({ lineSpacing: 1.5 }), 0.8).height).toBeCloseTo(48 * 1.2, 9);
    // Single spacing, exact spacing and PowerPoint's stored reduction are as before.
    expect(officeLine(40, para(), 0.8).height).toBe(48);
    expect(officeLine(40, para({ lineSpacingPx: 60 }), 0.8).height).toBeCloseTo(48, 9);
    expect(officeLine(40, para({ lineSpacing: 0.8 }), 0.8, 1.2, 0.2).height).toBeCloseTo(48 * 0.6, 9);
  });

  it("off: LibreOffice's k on every proportional spacing (80 % x 80 % = 64 %)", () => {
    flip({ fitFloor: false });
    expect(officeLine(40, para({ lineSpacing: 0.8 }), 0.8).height).toBeCloseTo(48 * 0.64, 9);
    expect(officeLine(40, para({ lineSpacing: 1.5 }), 0.5).height).toBeCloseTo(48 * 0.75, 9);
  });

  it('a searched box with 80 % paragraphs never draws its lines closer than 80 %', () => {
    const paras = Array.from({ length: 16 }, () => ({ lineSpacing: 0.8 }));
    const text = LONG.split(' ').join('\n');
    const o = () => obj(text, { autofit: 'shrink' }, { paras });
    const l = layoutRich(m(), o(), LEGACY_FONT_ENV);
    const F = l.lines[0]!.segs[0]!.sizePx;
    for (const line of l.lines) expect(line.height).toBeGreaterThanOrEqual(1.2 * F * 0.8 - 1e-9);
    flip({ fitFloor: false });
    const off = layoutRich(m(), o(), LEGACY_FONT_ENV);
    const G = off.lines[0]!.segs[0]!.sizePx;
    expect(off.lines[0]!.height).toBeCloseTo(1.2 * G * 0.8 * off.spacingScale, 9);
  });
});

describe('N8: text in a box shorter than its insets overflows from the box’s own anchor', () => {
  // A zero-height box with 100 px insets above and below (a spAutoFit box stored with cy="0": edge-cases#96/1).
  const tight = (valign: TextStyle['valign']) =>
    obj(
      'aaaa\nbbbb\ncccc',
      { valign, insets: { l: 0, t: 100, r: 0, b: 100 } },
      {
        box: { x: 0, y: 300, w: 200, h: 0, rotation: 0 },
      },
    );
  const span = (l: RichLayout) => {
    const first = l.lines[0]!;
    const last = l.lines[l.lines.length - 1]!;
    return { top: first.top, bottom: last.top + last.height };
  };

  it('a centred text is centred on the box (on, the default)', () => {
    const s = span(layoutRich(m(), tight('middle'), LEGACY_FONT_ENV));
    expect((s.top + s.bottom) / 2).toBeCloseTo(300, 9);
  });

  it('a bottom-anchored text ends at the box less its bottom inset; a top-anchored one is as before', () => {
    expect(span(layoutRich(m(), tight('bottom'), LEGACY_FONT_ENV)).bottom).toBeCloseTo(200, 9);
    expect(span(layoutRich(m(), tight('top'), LEGACY_FONT_ENV)).top).toBeCloseTo(400, 9);
  });

  it('off: the inner height is at least 1 px, as before (the text sits half its insets lower)', () => {
    flip({ insetAnchor: false });
    const s = span(layoutRich(m(), tight('middle'), LEGACY_FONT_ENV));
    expect((s.top + s.bottom) / 2).toBeCloseTo(400.5, 9);
    expect(span(layoutRich(m(), tight('top'), LEGACY_FONT_ENV)).top).toBeCloseTo(400, 9);
  });

  it('a box taller than its insets is placed as before', () => {
    const o = () => obj('aaaa', { valign: 'middle', insets: { l: 0, t: 10, r: 0, b: 10 } });
    const on = span(layoutRich(m(), o(), LEGACY_FONT_ENV));
    flip({ insetAnchor: false });
    expect(span(layoutRich(m(), o(), LEGACY_FONT_ENV))).toEqual(on);
  });
});

describe("PowerPoint's stored scale in a font match (`nearHold`)", () => {
  // Corbel drawn in a font match: other widths than its own, though near them.
  const env = () => {
    const e = new FontResolver();
    e.loaded({ family: 'Corbel', internal: 'o000cccc', substitute: true, standIn: true });
    return e;
  };
  const style = (extra: Partial<TextStyle> = {}) =>
    shrink({ fontFamily: 'Corbel', fitHold: true, pptText: true, ...extra });
  const full = layoutRich(m(), obj(LONG, style()), LEGACY_FONT_ENV).lines;
  const height = full.reduce((h, l) => h + l.height, 0);
  const inBox = (h: number, extra: Partial<TextStyle> = {}, family = 'Corbel') => {
    const o = obj(LONG, style({ ...extra, fontFamily: family }));
    return layoutRich(m(), clampTextObject({ ...o, box: { ...o.box, h } }), env());
  };

  it('holds while the text runs over its box by less than half a line', () => {
    const l = inBox(height - 0.4 * full[0]!.height);
    expect([l.fontScale, l.spacingScale]).toEqual([0.8, 0.9]);
  });

  it('is brought down only until the text fits when the match breaks a line more', () => {
    const h = height - full[0]!.height;
    const l = inBox(h);
    expect(l.fontScale).toBeLessThan(0.8);
    expect(l.spacingScale).toBe(0.9);
    const over = 0.5 * 1.2 * 20 * 0.8;
    const at = (n: number) => l.lines.reduce((sum, x) => sum + x.height, 0) <= n;
    expect(at(h + over)).toBe(true);
    // A step more and it would not fit; and it is no smaller than a fit from full size.
    const { fontScale } = inBox(h, { fitScale: undefined, fitHold: undefined });
    expect(l.fontScale).toBeGreaterThanOrEqual(fontScale);
  });

  it('starts from full size in a box that stores no scale, and stops at the smallest size', () => {
    expect(inBox(2000, { fitScale: undefined }).fontScale).toBe(1);
    const l = inBox(height, { fitScale: undefined });
    expect(l.fontScale).toBeLessThan(1);
    expect(inBox(1).fontScale).toBeGreaterThan(0);
  });

  it('is not taken in any other stand-in, nor by a slide stored before', () => {
    const h = height - 0.4 * full[0]!.height;
    expect(inBox(h, {}, 'Aptos').overflow).toBe(false);
    expect(inBox(h, { pptText: undefined }).overflow).toBe(false);
  });
});
