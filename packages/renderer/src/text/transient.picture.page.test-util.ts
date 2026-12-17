import { DEFAULT_LYRIC_STYLE, LOOK_MAIN, type Slide, type SlideObject } from '@ordo/domain';
import { rasterSlide } from '../raster.ts';
import { spriteCache } from '../spritecache.ts';
import { prepareTextPictures } from '../text2d.ts';
import {
  drawWithoutMakingPictures,
  TransientPictures,
  warpPicturesMade,
  withTransientPictures,
} from './pictures.ts';
import './warp.ts';

/**
 * Browser side of transient.picture.browser.test.ts (C2 track M, M-12): a B2 composite of three bent titles at 3840
 * drawn as a GO draws it (over a full-window picture target, `drawWithoutMakingPictures`), its pictures made ahead
 * either into the shared sprite cache (0.14.0's slide job) or into a job's holder (`TransientPictures`); the two
 * canvases are compared byte for byte.
 */

export type TransientResult = {
  /** Bytes that differ between the cached-picture draw and the holder draw. */
  readonly differ: number;
  /** Inked (non-background) pixels of the holder draw. */
  readonly inked: number;
  readonly madeCache: number;
  readonly madeHolder: number;
  /** Pictures the holder held, and 'warp' entries in the cache after the holder draw (0). */
  readonly held: number;
  readonly cachedAfterHolder: number;
};

const W = 3840;
const H = 2160;
const PRESETS = ['textWave1', 'textArchUp', 'textInflate'] as const;

function slide(): Slide {
  return {
    id: 'm12',
    objects: PRESETS.map(
      (preset, i) =>
        ({
          id: `t${i}`,
          type: 'text',
          box: { x: 160, y: 60 + i * 330, w: 1600, h: 280, rotation: 0 },
          text: ['Amazing grace, how sweet', 'How great Thou art!', 'Alleluia, give thanks'][i]!,
          style: {
            ...DEFAULT_LYRIC_STYLE,
            fontFamily: 'Liberation Sans',
            fontWeight: 400,
            fontSizePx: 96,
            color: { r: 255, g: 255, b: 255, a: 1 },
            align: 'center',
            valign: 'middle',
            lineHeight: 1.1,
            padding: 0,
            outline: { width: 3, color: { r: 20, g: 20, b: 90, a: 1 } },
            shadow: { dx: 6, dy: 8, blur: 10, color: { r: 0, g: 0, b: 0, a: 0.7 } },
          },
          opacity: 1,
          warp: { preset },
        }) as SlideObject,
    ),
  };
}

function goDraw(holder?: TransientPictures): { data: Uint8ClampedArray; made: number } {
  spriteCache.clear('warp');
  const s = slide();
  const made0 = warpPicturesMade();
  for (const o of s.objects)
    if (holder) withTransientPictures(holder, () => prepareTextPictures([o], 2));
    else prepareTextPictures([o], 2);
  const made = warpPicturesMade() - made0;
  const canvas = new OffscreenCanvas(W, H);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  // The picture target the composite copies first.
  ctx.fillStyle = '#26384a';
  ctx.fillRect(0, 0, W, H);
  const go = () =>
    drawWithoutMakingPictures(() =>
      rasterSlide(ctx, structuredClone(s), LOOK_MAIN, 2, () => undefined, { isSong: true }),
    );
  if (holder) withTransientPictures(holder, go);
  else go();
  return { data: ctx.getImageData(0, 0, W, H).data, made };
}

async function transient(fontBase64: string): Promise<TransientResult> {
  const bytes = Uint8Array.from(atob(fontBase64), (ch) => ch.charCodeAt(0));
  const face = new FontFace('Liberation Sans', bytes.buffer);
  await face.load();
  document.fonts.add(face);
  const a = goDraw();
  const holder = new TransientPictures();
  const b = goDraw(holder);
  const held = holder.count;
  const cachedAfterHolder = spriteCache.count('warp');
  holder.close();
  let differ = 0;
  let inked = 0;
  for (let i = 0; i < a.data.length; i++) if (a.data[i] !== b.data[i]) differ++;
  for (let i = 0; i < b.data.length; i += 4)
    if (b.data[i] !== 0x26 || b.data[i + 1] !== 0x38 || b.data[i + 2] !== 0x4a) inked++;
  return { differ, inked, madeCache: a.made, madeHolder: b.made, held, cachedAfterHolder };
}

(window as unknown as { __transientPictures: typeof transient }).__transientPictures = transient;
