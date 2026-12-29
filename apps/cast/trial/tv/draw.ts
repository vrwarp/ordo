import './shim.ts';
import { LOOK_MAIN, type Slide, type SlideObject } from '@ordo/domain';
import {
  type BuildPart,
  drawParts,
  FxPainter,
  fxCode,
  type ImageLookup,
  planBuild,
  PS_SIZE,
  rasterSlide,
} from '@ordo/renderer';
import {
  LYRIC_SHADOW,
  SERMON_PHOTO,
  TABLE,
  TRACED,
} from '../../../../packages/renderer/bench/slides.page.ts';

/** ordo's own drawing on the TV: the slides of the renderer's bench, its transitions, and a build of six lines. */

/** A build of six lines that fly, wipe and fade in, one after the other. */
const LINES = ['He restores', 'He leads', 'He is with us', 'He comforts', 'He prepares', 'He anoints'];
const EFFECTS = ['fly', 'wipe', 'fade', 'float', 'zoom', 'fly'] as const;
const line = SERMON_PHOTO.objects.find((o) => o.id === 'title') as SlideObject & { type: 'text' };
const { runs: _r, ...plain } = line;
export const BUILD: Slide = {
  id: 'build',
  objects: LINES.map((text, i) => ({
    ...plain,
    id: `l${i}`,
    text,
    box: { x: 160, y: 90 + i * 150, w: 1600, h: 140, rotation: 0 },
  })) as SlideObject[],
  build: LINES.map((_, i) => ({
    start: i ? 'after' : 'with',
    ms: 450,
    target: { objectId: `l${i}` },
    effect: EFFECTS[i],
  })) as Slide['build'],
};

export const SLIDES: { name: string; slide: Slide }[] = [
  { name: 'words of a song', slide: LYRIC_SHADOW },
  { name: 'sermon on a photo', slide: SERMON_PHOTO },
  { name: 'table', slide: TABLE },
  { name: 'heavy PowerPoint', slide: TRACED },
];

let photo: ImageBitmap | undefined;
async function pictures(): Promise<ImageLookup> {
  if (!photo) {
    const c = new OffscreenCanvas(1920, 1280);
    const g = c.getContext('2d')!;
    const sky = g.createLinearGradient(0, 0, 0, 1280);
    sky.addColorStop(0, '#3b6ea5');
    sky.addColorStop(0.55, '#f2c48d');
    sky.addColorStop(1, '#3d2b1f');
    g.fillStyle = sky;
    g.fillRect(0, 0, 1920, 1280);
    photo = await createImageBitmap(await c.convertToBlob({ type: 'image/jpeg', quality: 0.85 }));
  }
  return (id) => (id === 'photo' ? photo : undefined);
}

function draw(slide: Slide, w: number, images: ImageLookup): ImageBitmap {
  const c = new OffscreenCanvas(w, Math.round((w * 9) / 16));
  // As the output app's asset worker draws: without the GPU.
  const g = c.getContext('2d', { willReadFrequently: true })!;
  rasterSlide(g, slide, LOOK_MAIN, w / 1920, images, { isSong: !!slide.lyricObjectId });
  return c.transferToImageBitmap();
}

const breath = () => new Promise((r) => setTimeout(r, 30));

export async function drawTimes(
  slide: Slide,
  w: number,
  show: (b: ImageBitmap) => void,
): Promise<{ first: number; usual: number }> {
  const images = await pictures();
  const times: number[] = [];
  let first = 0;
  for (let i = 0; i < 6; i++) {
    // A copy, as one that has just come: nothing is remembered of the one before.
    const s = JSON.parse(JSON.stringify(slide)) as Slide;
    const t0 = performance.now();
    const b = draw(s, w, images);
    const took = performance.now() - t0;
    if (i) times.push(took);
    else first = took;
    show(b);
    b.close();
    await breath();
  }
  times.sort((a, b) => a - b);
  return { first, usual: times[times.length >> 1]! };
}

type Move = { name: string; draw(c: CanvasRenderingContext2D, t: number): void };

/** `clear`: what moves lies over a video, on nothing. */
export async function makeMoves(
  w: number,
  clear: boolean,
): Promise<{ slides: ImageBitmap[]; list: Move[]; close(): void }> {
  const images = await pictures();
  const h = Math.round((w * 9) / 16);
  const a = draw(clear ? BUILD : TABLE, w, images);
  await breath();
  const b = draw(clear ? LYRIC_SHADOW : SERMON_PHOTO, w, images);
  await breath();
  const scratch = document.createElement('canvas');
  scratch.width = w;
  scratch.height = h;
  const s = scratch.getContext('2d')!;
  const painter = new FxPainter();
  const style = (name: 'push' | 'wipe' | 'cube') =>
    fxCode({ kind: 'crossfade', ms: 1000, style: { name } } as Parameters<typeof fxCode>[0]);
  const fx = (name: string, code: number): Move => ({
    name,
    draw(c, t) {
      c.clearRect(0, 0, w, h);
      // There and back, a second each.
      const back = Math.floor(t / 1000) % 2 === 1;
      painter.draw(c, s, code, (t % 1000) / 1000, w, h, true, true, (ctx, isNew, alpha) => {
        ctx.globalAlpha = alpha;
        ctx.drawImage(isNew !== back ? b : a, 0, 0);
        ctx.globalAlpha = 1;
      });
    },
  });

  const parts: BuildPart<ImageBitmap>[] = [];
  const plan = planBuild(BUILD);
  for (const p of plan?.parts ?? []) {
    const box = (p.box ?? [0, 0, 1920, 1080]).map((v) => (v * w) / 1920);
    parts.push({ bitmap: draw(p.slide, w, images), x: 0, y: 0, w, h, box, fx: p.fx });
    await breath();
  }
  const state = new Float64Array(PS_SIZE);
  return {
    slides: [a, b],
    list: [
      {
        name: 'crossfade',
        draw(c, t) {
          c.clearRect(0, 0, w, h);
          const p = Math.abs(((t / 1000) % 2) - 1);
          c.globalAlpha = 1;
          if (!clear) c.drawImage(a, 0, 0);
          else {
            c.globalAlpha = 1 - p;
            c.drawImage(a, 0, 0);
          }
          c.globalAlpha = p;
          c.drawImage(b, 0, 0);
          c.globalAlpha = 1;
        },
      },
      fx('push', style('push')),
      fx('wipe', style('wipe')),
      fx('cube', style('cube')),
      {
        name: 'build of 6 lines',
        draw(c, t) {
          c.clearRect(0, 0, w, h);
          if (!clear) c.drawImage(b, 0, 0);
          drawParts(c, parts, { n: 0, at: 0 }, t, w, h, state);
        },
      },
    ],
    close() {
      a.close();
      b.close();
      for (const p of parts) p.bitmap.close();
    },
  };
}

export type Draw = { SLIDES: typeof SLIDES; drawTimes: typeof drawTimes; makeMoves: typeof makeMoves };
