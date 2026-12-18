import type { ImageObject, Slide, SlideObject } from '@ordo/domain';
import { pictureEffectWarmers } from './effect-warm.ts';
import { clearEffectCache, effectWork } from './effects.ts';
import { type PictureTarget, preparePicture } from './picture.ts';
import { drawSlide2D, type ImageLookup } from './text2d.ts';

/**
 * Browser side of effect-warm.browser.test.ts (d2-MEM item 3): pictures with effects made ahead by
 * `pictureEffectWarmers`, one a step, then the slide drawn as the outputs draw it (prepared pictures, on a canvas of
 * the target's size, under the sprite's translation). Each case checks that the draw then makes no effect layer (no
 * px of `effectWork`), that its pixels are those of the same draw without the steps, and that with the switch off no
 * step is made.
 */

export type Check = { what: string; ok: boolean; detail: string };
export type CaseResult = { name: string; checks: Check[] };

const BLACK = (a: number) => ({ r: 0, g: 0, b: 0, a });
const SHADOW = { dx: 12, dy: 12, blur: 24, color: BLACK(0.6) };
const REFL = { dist: 0, blur: 0.67, stA: 0.5, stPos: 0, endA: 0.003, endPos: 0.9 };
const INNER = { dx: 0, dy: 8, blur: 16, color: BLACK(0.6) };

function image(id: string, b: [number, number, number, number], extra: Partial<ImageObject>): SlideObject {
  return {
    id,
    type: 'image',
    box: { x: b[0], y: b[1], w: b[2], h: b[3], rotation: 0 },
    mediaId: 'photo',
    fit: 'cover',
    opacity: 1,
    radius: 0,
    ...extra,
  } as SlideObject;
}

function photo(): OffscreenCanvas {
  const c = new OffscreenCanvas(1600, 900);
  const x = c.getContext('2d')!;
  const g = x.createLinearGradient(0, 0, 1600, 900);
  g.addColorStop(0, '#2a5d9f');
  g.addColorStop(0.5, '#e0a040');
  g.addColorStop(1, '#3a8040');
  x.fillStyle = g;
  x.fillRect(0, 0, 1600, 900);
  x.fillStyle = '#fff';
  for (let i = 0; i < 40; i++) x.fillRect((i * 97) % 1500, (i * 53) % 800, 60, 40);
  return c;
}

const CASES: [string, Slide, { x: number; y: number; w: number; h: number } | null][] = [
  ['a shadowed picture', { id: 'a', objects: [image('p', [200, 150, 900, 500], { shadow: SHADOW })] }, null],
  [
    'shadow and reflection, two pictures',
    {
      id: 'b',
      objects: [
        image('p', [100, 80, 800, 420], { shadow: SHADOW, reflection: REFL }),
        image('q', [1000, 80, 800, 420], { reflection: REFL, innerShadow: INNER, softEdge: 10 }),
      ],
    },
    null,
  ],
  [
    'flipped and turned, round corners, translucent',
    {
      id: 'c',
      objects: [
        image('p', [300, 200, 900, 500], {
          shadow: SHADOW,
          flipH: true,
          radius: 30,
          opacity: 0.7,
          box: { x: 300, y: 200, w: 900, h: 500, rotation: 12 },
        } as never),
      ],
    },
    null,
  ],
  [
    'a tight sprite under its translation',
    { id: 'd', objects: [image('p', [400, 300, 600, 300], { shadow: SHADOW })] },
    { x: 700, y: 500, w: 1500, h: 900 },
  ],
  [
    'a full-width picture with every effect',
    {
      id: 'e',
      objects: [image('p', [0, 40, 1920, 640], { shadow: SHADOW, reflection: REFL, innerShadow: INNER })],
    },
    null,
  ],
];

function draw(
  slide: Slide,
  scale: number,
  lookup: ImageLookup,
  rect: { x: number; y: number; w: number; h: number },
): { px: Uint8ClampedArray; made: number } {
  const c = new OffscreenCanvas(rect.w, rect.h);
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.translate(-rect.x, -rect.y);
  const w0 = effectWork();
  drawSlide2D(ctx, slide, { scale, images: lookup, isSong: false });
  const px = ctx.getImageData(0, 0, rect.w, rect.h).data;
  const w1 = effectWork();
  return { px, made: w1.full - w0.full + (w1.reduced - w0.reduced) };
}

export function run(): CaseResult[] {
  const src = photo();
  const out: CaseResult[] = [];
  for (const scale of [1, 2]) {
    const made = new Map<string, ImageBitmap>();
    const lookup: ImageLookup = (_id, t?: PictureTarget) => {
      if (!t) return src;
      let b = made.get(t.key);
      if (!b) {
        b = preparePicture(src, t);
        if (b) made.set(t.key, b);
      }
      return b ?? src;
    };
    for (const [name, slide, tight] of CASES) {
      const checks: Check[] = [];
      const rect = tight
        ? { x: tight.x * scale, y: tight.y * scale, w: tight.w * scale, h: tight.h * scale }
        : { x: 0, y: 0, w: 1920 * scale, h: 1080 * scale };
      // The draw as before: the layers made in it.
      clearEffectCache();
      const before = draw(slide, scale, lookup, rect);
      checks.push({ what: 'a cold draw makes layers', ok: before.made > 0, detail: `${before.made} px` });
      // Off: no step.
      const off = pictureEffectWarmers(slide, undefined, scale, lookup, rect, false);
      checks.push({ what: 'off: no step', ok: off.length === 0, detail: `${off.length}` });
      // On: one step a picture with effects (a reflected one's shadow and reflection each in a step of their own
      // before it), then a draw that makes nothing and draws the same pixels.
      clearEffectCache();
      const steps = pictureEffectWarmers(slide, undefined, scale, lookup, () => rect);
      const want = slide.objects.reduce((n, o) => {
        const i = o as ImageObject;
        return n + 1 + (i.reflection ? (i.shadow ? 2 : 1) : 0);
      }, 0);
      checks.push({ what: 'its steps', ok: steps.length === want, detail: `${steps.length} of ${want}` });
      // Each step's layer px: a reflected picture with a shadow makes its shadow, then its reflection, then (prepared,
      // its soft edge and inner shadow in its bitmap) nothing more: no step makes both.
      const made: number[] = [];
      for (const st of steps) {
        const w0 = effectWork();
        st();
        const w1 = effectWork();
        made.push(w1.full - w0.full + (w1.reduced - w0.reduced));
      }
      let i = 0;
      for (const o of slide.objects) {
        const im = o as ImageObject;
        if (im.reflection && im.shadow) {
          const [a, b, c] = made.slice(i, i + 3);
          checks.push({
            what: `${o.id}: shadow, reflection, rest in steps of their own`,
            ok: a! > 0 && b! > 0 && c === 0,
            detail: `${a} / ${b} / ${c} px`,
          });
          i += 3;
        } else i += 1 + (im.reflection ? 1 : 0);
      }
      const after = draw(slide, scale, lookup, rect);
      checks.push({
        what: 'the draw after the steps makes no layer',
        ok: after.made === 0,
        detail: `${after.made} px`,
      });
      let diff = 0;
      for (let i = 0; i < before.px.length; i++) if (before.px[i] !== after.px[i]) diff++;
      checks.push({ what: 'the same pixels', ok: diff === 0, detail: `${diff} bytes differ` });
      out.push({ name: `${name} @${scale}`, checks });
    }
    for (const b of made.values()) b.close();
  }
  return out;
}

(window as unknown as { __effectWarm: typeof run }).__effectWarm = run;
