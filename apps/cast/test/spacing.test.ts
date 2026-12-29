import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fillInSpacing } from '../src/spacing.ts';

/** A canvas without `letterSpacing`: every letter is 10 wide, "AV" 2 closer, and "fi" one letter of 15. */
class Canvas {
  #w = 100;
  get width() {
    return this.#w;
  }
  set width(w: number) {
    this.#w = w;
  }
}
type Drawn = [string, number, string];
const paper = () => {
  class Context {
    canvas = new Canvas();
    textAlign = 'left';
    direction = 'ltr';
    drawn: Drawn[] = [];
    save() {}
    restore() {}
    measureText(t: string) {
      const n = [...t.normalize('NFC').replaceAll('\u200c', '')].length;
      const closer = /A\u200c?V/.test(t) ? 2 : 0;
      const width = n * 10 - closer - (t.includes('fi') ? 5 : 0);
      return {
        width,
        actualBoundingBoxLeft: -1,
        actualBoundingBoxRight: width - 1,
        actualBoundingBoxAscent: 7,
      };
    }
    fillText(t: string, x: number) {
      this.drawn.push([t, x, this.textAlign]);
    }
    strokeText(t: string, x: number) {
      this.drawn.push([t, x, this.textAlign]);
    }
  }
  return Context;
};
type Any = InstanceType<ReturnType<typeof paper>> & { letterSpacing: string };

let c: Any;
beforeEach(() => {
  const Context = paper();
  vi.stubGlobal('CanvasRenderingContext2D', Context);
  vi.stubGlobal('HTMLCanvasElement', Canvas);
  expect(fillInSpacing()).toBe(true);
  c = new Context() as Any;
});
afterEach(() => void vi.unstubAllGlobals());

describe('letter spacing where the browser has none', () => {
  it('leaves text without it as it is', () => {
    c.fillText('fi', 5);
    expect(c.drawn).toEqual([['fi', 5, 'left']]);
    expect(c.measureText('fi').width).toBe(15);
    expect(c.letterSpacing).toBe('0px');
  });

  it('puts the space after every letter, the last one too, and keeps the kerning', () => {
    c.letterSpacing = '3px';
    expect(c.measureText('AVE').width).toBe(28 + 9);
    c.fillText('AVE', 100);
    expect(c.drawn.map((d) => d.slice(0, 2))).toEqual([
      ['A', 100],
      ['V', 111],
      ['E', 124],
    ]);
    const m = c.measureText('AVE');
    expect([m.actualBoundingBoxLeft, m.actualBoundingBoxRight, m.actualBoundingBoxAscent]).toEqual([
      -1, 33, 7,
    ]);
  });

  it('keeps marks with their letter and draws nothing for a space', () => {
    c.letterSpacing = '3px';
    c.fillText('e\u0301 a', 0);
    expect(c.drawn.map((d) => d.slice(0, 2))).toEqual([
      ['e\u0301', 0],
      ['a', 26],
    ]);
  });

  it('aligns by the whole width and leaves the alignment as it was', () => {
    c.letterSpacing = '5px';
    c.textAlign = 'center';
    c.fillText('ab', 100);
    c.textAlign = 'right';
    c.fillText('ab', 100);
    expect(c.drawn).toEqual([
      ['a', 85, 'left'],
      ['b', 100, 'left'],
      ['a', 70, 'left'],
      ['b', 85, 'left'],
    ]);
    expect(c.textAlign).toBe('right');
    expect(c.measureText('ab').actualBoundingBoxLeft).toBe(29);
  });

  it('only keeps letters from joining where it is too small to see', () => {
    c.letterSpacing = '0.00001px';
    expect(c.measureText('fi').width).toBe(20);
    c.fillText('fi', 5);
    expect(c.drawn).toEqual([['f\u200ci', 5, 'left']]);
  });

  it('is part of what is saved, and gone when the canvas is given a size', () => {
    c.letterSpacing = '5px';
    c.save();
    c.letterSpacing = '9px';
    c.restore();
    expect(c.letterSpacing).toBe('5px');
    c.canvas.width = 50;
    expect(c.letterSpacing).toBe('0px');
    expect(c.canvas.width).toBe(50);
  });

  it('is not filled in twice, nor where the browser has it', () => {
    expect(fillInSpacing()).toBe(false);
  });
});
