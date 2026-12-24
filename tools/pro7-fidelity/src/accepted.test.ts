import { describe, expect, it } from 'vitest';
import { type AcceptedFacts, acceptedFacts, acceptedReasons, baseDirectionShows, isCut } from './accepted.ts';
import { slideFacts } from './classify.ts';
import { type Plate, reduce } from './ink.ts';
import type { RgbaImage, SlideDiagnosticSource } from './types.ts';

const W = 1920;
const H = 1080;

type Msg = Record<string, unknown>;
const rtf = (body: string) =>
  new TextEncoder().encode(
    `{\\rtf1\\ansi\\ansicpg1252{\\fonttbl\\f0\\fnil Arial;}{\\colortbl;\\red255\\green255\\blue255;}\\pard\\qc\\f0\\fs120 ${[
      ...body,
    ]
      .map((c) => (c === '\n' ? '\\\n' : c > '\x7f' ? `\\uc0\\u${c.charCodeAt(0)} ` : c))
      .join('')}}`,
  );
const element = (box: number[], body: string, text: Msg = {}, more: Msg = {}, slide: Msg = {}): Msg => ({
  element: {
    bounds: { origin: { x: box[0], y: box[1] }, size: { width: box[2], height: box[3] } },
    text: { rtfData: rtf(body), ...text },
    ...more,
  },
  ...slide,
});
const read = (...elements: Msg[]): AcceptedFacts => {
  const baseSlide = { elements };
  const source: SlideDiagnosticSource = {
    slideNumber: 1,
    features: [],
    pro7SlideJson: { baseSlide },
    baseSlide,
  };
  return acceptedFacts(source, slideFacts(source));
};
const BOX = [100, 100, 600, 80];

describe('baseDirectionShows', () => {
  it('asks for a line with right-to-left letters and something the direction moves', () => {
    expect(baseDirectionShows('سلام.')).toBe(true);
    expect(baseDirectionShows('سلام، سلام')).toBe(true);
    expect(baseDirectionShows('יוחנן 3')).toBe(true);
    expect(baseDirectionShows('سَلام سلام')).toBe(false);
    expect(baseDirectionShows('سلام\nPeace.')).toBe(false);
    expect(baseDirectionShows('Peace.')).toBe(false);
  });
});

describe('acceptedFacts', () => {
  it('accepts right-to-left text only without \\rtlpar', () => {
    expect(read(element(BOX, 'سلام.')).reasons).toEqual(['rtl-base']);
    const marked = element(BOX, 'سلام.');
    const text = (marked.element as { text: { rtfData: Uint8Array } }).text;
    text.rtfData = new TextEncoder().encode(
      new TextDecoder().decode(text.rtfData).replace('\\pard', '\\pard\\rtlpar'),
    );
    expect(read(marked).reasons).toEqual([]);
  });
  it('accepts chords only where they are switched on and there are some', () => {
    const chord = { attributes: { customAttributes: [{ chord: 'G' }] } };
    expect(read(element(BOX, 'a', { ...chord, chordPro: { enabled: true } })).reasons).toEqual(['chords']);
    expect(read(element(BOX, 'a', { ...chord, chordPro: {} })).reasons).toEqual([]);
    expect(read(element(BOX, 'a', { chordPro: { enabled: true } })).reasons).toEqual([]);
  });
  it('does not take a hidden, empty, scrolling or live text for one that may be cut', () => {
    expect(read(element(BOX, 'a')).cuts).toHaveLength(1);
    expect(read(element(BOX, 'a', {}, { hidden: true })).cuts).toHaveLength(0);
    expect(read(element(BOX, ' ')).cuts).toHaveLength(0);
    const scroll = (scrollingDirection?: string) =>
      read(element(BOX, 'a', {}, {}, { textScroller: { shouldScroll: true, scrollingDirection } })).cuts
        .length;
    expect(scroll()).toBe(0);
    expect(scroll('DIRECTION_UP')).toBe(1);
    expect(read(element(BOX, 'a', {}, {}, { dataLinks: [{ PropertyType: 'timerText' }] })).cuts).toEqual([]);
  });
  it('a box that grows with its text is cut only where the lines overlap', () => {
    const grow = (body: string, multiple: number) =>
      read(
        element(BOX, body, {
          scaleBehavior: 'SCALE_BEHAVIOR_ADJUST_CONTAINER_HEIGHT',
          attributes: { paragraphStyle: { lineHeightMultiple: multiple } },
        }),
      ).cuts;
    expect(grow('a\nb', 1)).toEqual([]);
    expect(grow('a', 0.1)).toEqual([]);
    // Two lines of 60: one natural line and a tenth of another, about the middle of the box.
    const [view] = grow('a\nb', 0.1);
    expect(view!.h).toBeCloseTo(79.2);
    expect(view!.y + view!.h / 2).toBeCloseTo(140);
  });
});

/** Letters as upright bars, `top` to `bottom`, drawn only inside `clip`. */
function bars(o: { top: number; bottom: number; clip?: [number, number]; ground?: number }): Plate {
  const img: RgbaImage = { width: W, height: H, data: new Uint8Array(W * H * 4) };
  if (o.ground !== undefined)
    for (let i = 0; i < img.data.length; i += 4) img.data.set([o.ground, o.ground, o.ground, 255], i);
  const [from, to] = o.clip ?? [0, H];
  for (let y = Math.max(o.top, from); y < Math.min(o.bottom, to); y++)
    for (let k = 0; k < 8; k++)
      for (let x = 0; x < 20; x++) img.data.set([255, 255, 255, 255], (y * W + 200 + k * 50 + x) * 4);
  return reduce(img);
}

describe('isCut', () => {
  const box = { x: 100, y: 100, w: 600, h: 80, rotation: 0 };
  const full = bars({ top: 60, bottom: 160 });

  it('sees a text the reference cuts at the edge and ordo draws in full', () => {
    expect(isCut(box, [], bars({ top: 60, bottom: 160, clip: [100, 180] }), full)).toBe(true);
    const ground = { ground: 40 };
    expect(
      isCut(
        box,
        [],
        bars({ top: 60, bottom: 160, clip: [100, 180], ...ground }),
        bars({ top: 60, bottom: 160, ...ground }),
      ),
    ).toBe(true);
  });
  it('is not fooled by an import that draws too large, too high, or the same', () => {
    expect(isCut(box, [], bars({ top: 115, bottom: 160 }), full)).toBe(false);
    expect(isCut(box, [], full, full)).toBe(false);
    expect(isCut(box, [], bars({ top: 50, bottom: 150 }), bars({ top: 0, bottom: 100 }))).toBe(false);
  });
  it('leaves out what belongs to another text', () => {
    const cut = bars({ top: 60, bottom: 160, clip: [100, 180] });
    expect(isCut(box, [{ x: 100, y: 20, w: 600, h: 400, rotation: 0 }], cut, full)).toBe(false);
    // One that ends above and has no text of its own there hides nothing.
    expect(isCut(box, [{ x: 100, y: 20, w: 600, h: 80, rotation: 0 }], cut, full)).toBe(true);
  });
  it('turns with the box', () => {
    const turned = { x: 350, y: -160, w: 80, h: 600, rotation: 90 };
    expect(isCut(turned, [], bars({ top: 60, bottom: 160, clip: [100, 180] }), full)).toBe(true);
  });
  it('is reported after what the document says', () => {
    const f = { reasons: ['chords' as const], cuts: [{ ...box, own: 0 }], boxes: [box] };
    const cut = bars({ top: 60, bottom: 160, clip: [100, 180] });
    expect(acceptedReasons(f, cut, full)).toEqual(['overflow-cut', 'chords']);
    expect(acceptedReasons(f, full, full)).toEqual(['chords']);
  });
});
