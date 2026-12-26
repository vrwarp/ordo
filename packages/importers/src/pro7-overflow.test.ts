import { newId, type TextObject } from '@ordo/domain';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { importPro7 } from './index.ts';
import { cutNote, probablyCut, trimBar } from './pro7-overflow.ts';
import { textWidthEm } from './text-width.ts';

/** A text of 100 px letters in lines of 120 px, in the middle of a box 1000 px wide. */
const BOX = { x: 0, y: 200, w: 1000, h: 130 };
const text = (body: string, style: object = {}, box: object = {}): TextObject =>
  ({
    id: newId(),
    type: 'text',
    box: { ...BOX, ...box },
    text: body,
    opacity: 1,
    style: {
      fontFamily: 'Helvetica',
      fontSizePx: 100,
      fontWeight: 400,
      italic: false,
      underline: false,
      align: 'center',
      valign: 'middle',
      lineHeight: 1.2,
      letterSpacing: 0,
      transform: 'none',
      insets: { t: 0, r: 0, b: 0, l: 0 },
      ...style,
    },
  }) as unknown as TextObject;
const cut = (o: TextObject, grows = false) => probablyCut(o, o.box, grows, 120);

describe('text ProPresenter probably cuts', () => {
  it('is more lines than the box is high', () => {
    expect(cut(text('one'))).toBe(false);
    expect(cut(text('one\ntwo'))).toBe(true);
    expect(cut(text('one\ntwo', {}, { h: 250 }))).toBe(false);
  });

  it('counts the lines a long one wraps into', () => {
    expect(cut(text('Everything that has breath praise the Lord'))).toBe(true);
    expect(cut(text('Everything that has breath', { fontSizePx: 50 }))).toBe(false);
    expect(cut(text('everything that has it', {}))).toBe(false);
    expect(cut(text('everything that has it', { transform: 'uppercase' }))).toBe(true);
    expect(cut(text('everything that has it', { letterSpacing: 10 }))).toBe(true);
  });

  it('wraps text without spaces: between Chinese, Japanese and Korean characters, else anywhere', () => {
    const tall = { h: 300 };
    for (const c of ['\u4e3b', '\u3042', '\ud55c', '\u{20000}']) {
      expect(cut(text(c.repeat(20), {}, tall))).toBe(false);
      expect(cut(text(c.repeat(60), {}, tall))).toBe(true);
    }
    expect(cut(text('\u0e01'.repeat(100), {}, tall))).toBe(true);
    // Eleven to a line, and what may not begin one hangs with the character before it: 11 and 1, 10 and 2.
    const spare = { h: 240 };
    expect(cut(text('\u4e3b'.repeat(22), {}, { h: 250 }))).toBe(true);
    expect(cut(text('\u4e3b'.repeat(20), {}, { h: 250 }))).toBe(false);
    expect(cut(text(`${'\u4e3b'.repeat(10)}\u3002`, {}, spare))).toBe(false);
  });

  it('breaks a word wider than the box, on lines of its own', () => {
    expect(cut(text('a'.repeat(15), {}, { h: 130 }))).toBe(false);
    expect(cut(text('a'.repeat(40), {}, { h: 250 }))).toBe(true);
    expect(cut(text('a'.repeat(30), {}, { h: 250 }))).toBe(false);
    expect(cut(text(`one ${'a'.repeat(30)}`, {}, { h: 250 }))).toBe(true);
  });

  it('is not one whose spare line height alone is outside', () => {
    expect(cut(text('one', {}, { h: 100 }))).toBe(false);
    expect(cut(text('one', {}, { h: 60 }))).toBe(true);
  });

  it('is not one that shrinks, scrolls, is blank or cannot be seen', () => {
    const tall = 'one\ntwo\nthree';
    expect(cut(text(tall, { autofit: 'shrink' }))).toBe(false);
    expect(cut(text(tall, { overflow: 'clip' }))).toBe(false);
    expect(cut({ ...text(tall), opacity: 0 })).toBe(false);
  });

  it('in a box as tall as its text, is one with lines so tight that the first stands above it', () => {
    expect(cut(text('one\ntwo\nthree'), true)).toBe(false);
    expect(cut(text('one', { lineHeight: 0.12 }), true)).toBe(false);
    // The paragraph spacing holds the lines apart; the import has it below the last line too.
    const spaced = text('one\ntwo', { lineHeight: 0.12, insets: { t: 0, r: 0, b: 100, l: 0 } });
    spaced.paras = [{ spaceAfterPx: 100 }, { spaceAfterPx: 100 }];
    expect(cut(spaced, true)).toBe(true);
  });

  it('looks at a bounded part of a very long text', () => {
    const t0 = performance.now();
    expect(cut(text('word '.repeat(400_000)))).toBe(true);
    expect(performance.now() - t0).toBeLessThan(500);
  });
});

describe('textWidthEm', () => {
  it('is about what the letters take', () => {
    expect(textWidthEm('Hello', 'Helvetica', 400)).toBeCloseTo(2.278, 3);
    expect(textWidthEm('Hello', 'Helvetica', 700)).toBeGreaterThan(2.278);
    expect(textWidthEm('Hello', 'Bebas Neue', 400)).toBeLessThan(2);
    expect(textWidthEm('\u00e9', 'Helvetica', 400)).toBe(textWidthEm('e', 'Helvetica', 400));
    // A syllable is one square, however it is written.
    expect(textWidthEm('\ud55c', 'Any', 400)).toBeCloseTo(0.95, 5);
  });
});

describe('the note', () => {
  it('names the slides, and the control with its choice', () => {
    expect(cutNote([16])).toBe(
      'Text on slide 16 is probably too big for its box (an estimate). ProPresenter would clip it at the box; it is ' +
        'imported whole. To clip it here too, select the text box in the editor and set "Text overflow" to "Clip to box".',
    );
    expect(cutNote([16, 22])).toMatch(/^Text on slides 16 and 22 is /);
    expect(cutNote([1, 2, 3])).toMatch(/^Text on slides 1, 2 and 3 is /);
  });

  it('counts the slides past the twentieth', () => {
    const many = Array.from({ length: 300 }, (_, i) => i + 1);
    expect(cutNote(many)).toMatch(/^Text on slides 1, 2, .*, 19, 20 and 280 more is /);
    expect(cutNote(many.slice(0, 20))).toMatch(/19 and 20 is /);
  });
});

/** The bar as the renderer places it (text/paint.ts) behind the one line of `o`, set in the middle of its box. */
const bar = (o: TextObject) => {
  const m = o.style.lineMask!;
  const h = 1.2 * o.style.fontSizePx + (m.heightOffsetPx ?? 0);
  const ins = o.style.insets!;
  const middle = o.box.y + (o.box.h + ins.t - ins.b) / 2 + (m.vOffsetPx ?? 0);
  return { top: middle - h / 2, bottom: middle + h / 2 };
};

describe('the bar behind a single line', () => {
  const masked = (body: string, mask: object, style: object = {}, box: object = {}) =>
    text(body, { lineMask: { style: 'lineWidth', ...mask }, ...style }, box);
  const trimmed = (o: TextObject, grows = false) => {
    trimBar(o, o.box, grows, 120);
    return bar(o);
  };

  it('is cut to the box, or to one line of an element as tall as its text', () => {
    // The box is 130 px from 200, the line 120 px in its middle.
    expect(trimmed(masked('one', { heightOffsetPx: 40 }))).toEqual({ top: 200, bottom: 330 });
    expect(trimmed(masked('one', { heightOffsetPx: 40 }), true)).toEqual({ top: 205, bottom: 325 });
    // Only the side that sticks out.
    const low = trimmed(masked('one', { vOffsetPx: 20 }), true);
    expect(low.top).toBeCloseTo(225, 1);
    expect(low.bottom).toBeCloseTo(325, 1);
  });

  it('keeps a bar that fits, or that lies behind words shown whole on purpose', () => {
    for (const o of [
      masked('one', { heightOffsetPx: -30, vOffsetPx: 5 }),
      masked('one\ntwo', { heightOffsetPx: 40 }),
      masked('Everything that has breath praise the Lord', { heightOffsetPx: 40 }),
      masked('one', { heightOffsetPx: 40 }, {}, { h: 60 }),
      masked('one', { heightOffsetPx: 40 }, { autofit: 'shrink' }),
      masked('one', { heightOffsetPx: 40 }, { wrap: false, overflow: 'clip' }),
    ]) {
      const before = structuredClone(o);
      trimmed(o);
      expect(o).toEqual(before);
    }
    const none = text('one');
    expect(() => trimBar(none, none.box, true, 120)).not.toThrow();
    expect(none.style.lineMask).toBeUndefined();
  });
});

const REF = join(import.meta.dirname, '../../../reference/propresenter/files');
describe.skipIf(!existsSync(REF))('on ProPresenter files with pictures to compare', () => {
  const notes = (file: string) =>
    importPro7(new Map([['a.pro', new Uint8Array(readFileSync(join(REF, file)))]]))
      .log.map((l) => l.message)
      .filter((m) => m.includes('Clip to box'));

  it('names the slides the pictures show cut, once for the presentation', () => {
    const [note, ...more] = notes('grace-bible/Montage (with slides).pro');
    expect(more).toEqual([]);
    expect(note).toMatch(/\b16\b.*\b22\b.* probably too big/);
    const songs = 'tochyjoe/DCHQ Songs v2 work/out/';
    expect(notes(`${songs}batch-2/A Whole New World.pro`)).toHaveLength(1);
    expect(notes(`${songs}batch-17/I've Climbed the Mountains (Oluwatosin).pro`)).toHaveLength(1);
  });

  it('says nothing of an ordinary song', () => {
    expect(notes("grace-bible/Firm Foundation (He Won't).pro")).toEqual([]);
    expect(notes('grace-bible/Psalm 66 (You Are Great).pro')).toEqual([]);
    expect(notes('j-omega/Libraries/Songs/In Christ Alone.pro')).toEqual([]);
  });

  it('trims the bar of a one-line lyric as the picture shows it, and leaves two lines theirs', () => {
    const file = "tochyjoe/DCHQ Songs v2 work/out/batch-10/Here's My Victory Dance (Pantocrato).pro";
    const { presentations } = importPro7(
      new Map([['a.pro', new Uint8Array(readFileSync(join(REF, file)))]]),
      { exportCompat: true },
    );
    const texts = presentations[0]!.sections
      .flatMap((s) => s.slides)
      .flatMap((s) => s.objects) as TextObject[];
    const lyric = (words: RegExp) => texts.find((o) => o.type === 'text' && words.test(o.text))!;
    // Slide 27: the picture has the bar from 211 to 250.
    const one = bar(lyric(/^He's my victory$/));
    expect(one.top).toBeCloseTo(211, 0);
    expect(Math.abs(one.bottom - 249.5)).toBeLessThan(1);
    // Slide 5: each bar as tall as the file has it, 58 px.
    const two = lyric(/^Here's my victory shout\n/i).style;
    expect(1.2 * two.fontSizePx + two.lineMask!.heightOffsetPx!).toBeGreaterThan(57);
  });
});
