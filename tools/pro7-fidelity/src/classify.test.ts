import { describe, expect, it } from 'vitest';
import {
  applyMask,
  buildMask,
  insideQuad,
  LINK_COLOUR,
  type SlideFacts,
  slideFacts,
  staticExclusion,
  strayLinkPixels,
} from './classify.ts';
import type { RgbaImage, SlideDiagnosticSource } from './types.ts';

const W = 1920;
const H = 1080;
const blank = (): RgbaImage => ({ width: W, height: H, data: new Uint8Array(W * H * 4) });
const at = (img: RgbaImage, x: number, y: number) => [
  ...img.data.subarray((y * W + x) * 4, (y * W + x) * 4 + 4),
];

function frame(img: RgbaImage, x: number, y: number, w: number, h: number): RgbaImage {
  for (let v = y - 1; v <= y + h; v++)
    for (let u = x - 1; u <= x + w; u++) {
      const edge = u <= x || u >= x + w - 1 || v <= y || v >= y + h - 1;
      if (edge && u >= 0 && v >= 0 && u < W && v < H) img.data.set([...LINK_COLOUR, 255], (v * W + u) * 4);
    }
  return img;
}

type El = Record<string, unknown>;
const el = (x: number, y: number, w: number, h: number, more: El = {}): El => ({
  bounds: { origin: { x, y }, size: { width: w, height: h } },
  ...more,
});
const source = (elements: El[], more: El = {}, mediaActions: unknown[] = []): SlideDiagnosticSource => ({
  slideNumber: 1,
  features: [],
  pro7SlideJson: { baseSlide: { elements, ...more }, mediaActions },
});
const media = (drawing: El = {}) => ({
  fill: { enable: true, media: { url: { absoluteString: 'file:///a/b.jpg' }, image: { drawing } } },
});
const facts = (more: Partial<SlideFacts>): SlideFacts => ({
  backgroundMedia: false,
  namelessMedia: false,
  liveInput: false,
  fullMedia: [],
  partMedia: [],
  live: [],
  linked: [],
  effects: [],
  drawsBackgroundColor: false,
  ...more,
});

describe('slideFacts', () => {
  it('tells full-slide media from cropped, turned and small ones, and skips hidden elements', () => {
    const f = slideFacts(
      source([
        { element: el(0, 0, W, H, media()) },
        { element: el(0, 0, W, H, media({ cropInsets: { left: 0.2 } })) },
        { element: el(10, 10, 200, 100, media()) },
        { element: el(0, 0, W, H, { ...media(), rotation: 5 }) },
        { element: el(0, 0, W, H, { ...media(), hidden: true }) },
      ]),
    );
    expect(f.fullMedia).toHaveLength(1);
    expect(f.partMedia).toHaveLength(3);
  });
  it('counts timers as live, and links the document settles only as linked', () => {
    const f = slideFacts(
      source([
        {
          element: el(0, 0, 10, 10),
          dataLinks: [{ PropertyType: 'timerText' }, { PropertyType: 'visibilityLink' }],
        },
        { element: el(20, 0, 10, 10), dataLinks: [{ PropertyType: 'alternateText' }] },
        { element: el(40, 0, 10, 10), dataLinks: [{ PropertyType: 'clockText' }] },
        { element: el(60, 0, 10, 10) },
      ]),
    );
    expect(f.live.map((q) => q.x)).toEqual([0, 40]);
    expect(f.linked.map((q) => q.x)).toEqual([0, 20, 40]);
  });
});

describe('staticExclusion', () => {
  it('excludes missing media without a placeholder, and always when masks would take most of the slide', () => {
    expect(staticExclusion(facts({ backgroundMedia: true }), false)).toBe('missing-media');
    expect(staticExclusion(facts({ backgroundMedia: true }), true)).toBeUndefined();
    expect(staticExclusion(facts({ liveInput: true }), true)).toBe('live-input');
    expect(staticExclusion(slideFacts(source([], {}, [{ media: { element: { url: {} } } }])), true)).toBe(
      'missing-media',
    );
    const big = { x: 0, y: 0, w: W, h: 800, rotation: 0 };
    expect(staticExclusion(facts({ partMedia: [big] }), true)).toBe('missing-media');
    expect(staticExclusion(facts({ partMedia: [{ ...big, h: 200 }] }), true)).toBeUndefined();
  });
});

describe('buildMask', () => {
  const box = { x: 300, y: 200, w: 600, h: 100, rotation: 0 };

  it('takes the olive outline of a linked element out, and nothing beside it', () => {
    const img = frame(blank(), box.x, box.y, box.w, box.h);
    img.data.set([255, 255, 255, 255], (250 * W + 400) * 4);
    const m = buildMask(img, facts({ linked: [box] }));
    const out = applyMask(img, m);
    expect(strayLinkPixels(img, m)).toBe(0);
    expect(at(out, 300, 250)[3]).toBe(0);
    expect(at(out, 400, 250)).toEqual([255, 255, 255, 255]);
    expect(m.pixels['link-frame']).toBeGreaterThan(2000);
    expect(m.pixels['effect-hatch']).toBe(0);
  });
  it('leaves an outline no link explains, and reports it', () => {
    const img = frame(blank(), box.x, box.y, box.w, box.h);
    const m = buildMask(img, facts({}));
    expect(applyMask(img, m)).toBe(img);
    expect(strayLinkPixels(img, m)).toBeGreaterThan(2000);
  });
  it('masks nothing on a linked element without an outline', () => {
    const m = buildMask(blank(), facts({ linked: [box] }));
    expect(m.mask.some((v) => v === 1)).toBe(false);
  });
  it('masks an element with a background effect whole', () => {
    const f = slideFacts(
      source([{ element: el(300, 200, 600, 100, { fill: { enable: true, backgroundEffect: {} } }) }]),
    );
    expect(buildMask(blank(), f).pixels['effect-hatch']).toBeGreaterThanOrEqual(600 * 100);
  });
  it('masks only the rim of a placeholder that fills the slide', () => {
    const m = buildMask(blank(), facts({ fullMedia: [{ x: 0, y: 0, w: W - 1, h: H, rotation: 0 }] }));
    expect(m.mask[500 * W + 1917]).toBe(1);
    expect(m.mask[500 * W + 1900]).toBe(0);
  });
  it('masks the box of live text and of a missing picture, turned with the element', () => {
    const turned = { x: 900, y: 400, w: 400, h: 40, rotation: 90 };
    const m = buildMask(blank(), facts({ live: [box], partMedia: [turned] }));
    expect(m.mask[250 * W + 500]).toBe(1);
    expect(m.mask[250 * W + 1100]).toBe(1);
    expect(m.mask[420 * W + 950]).toBe(0);
  });
});

describe('insideQuad', () => {
  it('turns counter-clockwise, as ProPresenter does', () => {
    const q = { x: 0, y: 490, w: 1000, h: 20, rotation: 45 };
    // The right end of the bar goes up.
    expect(insideQuad(q, 500 + 300, 500 - 300)).toBe(true);
    expect(insideQuad(q, 500 + 300, 500 + 300)).toBe(false);
  });
});
