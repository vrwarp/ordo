import { makeGpuFence } from './gpu-fence.ts';
import { makeGpuUpload } from './gpu-upload.ts';

/*
 * Browser side of gpu-assist.browser.test.ts (close-016 leak): the GPU copy of a memory bitmap against the bitmap
 * itself, and the fence on a GPU canvas.
 */

export type CopyCase = {
  w: number;
  h: number;
  differing: number;
  translucent: number;
  made: boolean;
  /** Diagnostics: largest byte difference, alpha bytes differing, bytes differing against the copy turned upside down. */
  maxDiff: number;
  alphaDiffering: number;
  flippedDiffering: number;
};
export type FenceRun = {
  made: boolean;
  /** Frames drawn in the window, and loop turns that found the GPU busy. */
  drawn: number;
  held: number;
  /** `getImageData` of one pixel right after the window: how far the GPU was behind (ms). */
  behindMs: number;
  alive: boolean;
  busyAfterMark: boolean;
};

/** Memory bitmaps (as the asset worker draws them): gradients, translucent shapes and text, `seed` varying them. */
function memoryBitmap(w: number, h: number, seed: number): ImageBitmap {
  const c = new OffscreenCanvas(w, h);
  const x = c.getContext('2d', { willReadFrequently: true })!;
  const g = x.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, `rgba(${(seed * 37) % 256}, 40, 200, 1)`);
  g.addColorStop(1, 'rgba(250, 220, 10, 0.2)');
  x.fillStyle = g;
  x.fillRect(0, 0, w, h * 0.7);
  for (let i = 0; i < 12; i++) {
    x.fillStyle = `rgba(${(i * 41 + seed) % 256}, ${(i * 83) % 256}, ${(i * 29) % 256}, ${0.1 + (i % 9) / 10})`;
    x.beginPath();
    x.arc(((i * 0.13 + 0.05) % 1) * w, ((i * 0.29 + 0.1) % 1) * h, Math.max(2, w / (6 + i)), 0, Math.PI * 2);
    x.fill();
  }
  x.fillStyle = 'rgba(255, 255, 255, 0.85)';
  x.font = `${Math.max(8, Math.round(h / 6))}px sans-serif`;
  x.fillText('Ordo 0.16', w * 0.1, h * 0.9);
  return c.transferToImageBitmap();
}

/** The pixels a bitmap draws onto a fresh transparent memory canvas (unpremultiplied, as `getImageData` reads). */
function pixels(b: ImageBitmap): Uint8ClampedArray {
  const c = new OffscreenCanvas(b.width, b.height);
  const x = c.getContext('2d', { willReadFrequently: true })!;
  x.drawImage(b, 0, 0);
  return x.getImageData(0, 0, b.width, b.height).data;
}

export async function runCopies(): Promise<CopyCase[]> {
  const out: CopyCase[] = [];
  for (const [w, h] of [
    [1920, 1080],
    [37, 23],
    [3840, 2160],
  ] as const) {
    // close-016 r14: an uploader is made at its pictures' size for good (never resized).
    const up = makeGpuUpload(w, h);
    const src = memoryBitmap(w, h, w);
    const want = pixels(src);
    const copy = up?.copy(src) ?? null;
    let differing = 0;
    let translucent = 0;
    let maxDiff = 0;
    let alphaDiffering = 0;
    let flippedDiffering = 0;
    if (copy) {
      const got = pixels(copy);
      const row = w * 4;
      for (let i = 0; i < want.length; i++) {
        const d = Math.abs(want[i]! - got[i]!);
        if (d) {
          differing++;
          if (d > maxDiff) maxDiff = d;
          if (i % 4 === 3) alphaDiffering++;
        }
        const y = Math.floor(i / row);
        if (want[i] !== got[(h - 1 - y) * row + (i % row)]) flippedDiffering++;
      }
      for (let i = 3; i < want.length; i += 4) if (want[i]! > 0 && want[i]! < 255) translucent++;
      copy.close();
    }
    src.close();
    out.push({
      w,
      h,
      differing,
      translucent,
      made: copy !== null,
      maxDiff,
      alphaDiffering,
      flippedDiffering,
    });
  }
  return out;
}

/**
 * A 1920x1080 crossfade drawn on a GPU canvas as fast as the page turns for `ms`: with the fence (`fenced`) a frame is
 * drawn only when the GPU has run the last one; without, every turn draws (as the compositor did before).
 */
export async function runFence(ms: number, fenced: boolean): Promise<FenceRun> {
  const W = 1920;
  const H = 1080;
  const canvas = new OffscreenCanvas(W, H);
  const ctx = canvas.getContext('2d', { alpha: false })!;
  const fence = fenced ? makeGpuFence(canvas) : null;
  const a = memoryBitmap(W, H, 1);
  const b = memoryBitmap(W, H, 2);
  let drawn = 0;
  let held = 0;
  let busyAfterMark = false;
  const t0 = performance.now();
  let i = 0;
  while (performance.now() - t0 < ms) {
    await new Promise((r) => setTimeout(r, 0));
    if (fence?.busy()) {
      held++;
      continue;
    }
    i++;
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#123';
    ctx.fillRect(0, 0, W, H);
    ctx.drawImage(i % 2 ? a : b, 0, 0);
    ctx.globalAlpha = (i % 20) / 20;
    ctx.drawImage(i % 2 ? b : a, 0, 0);
    drawn++;
    if (fence) {
      fence.mark();
      if (drawn === 1) busyAfterMark = fence.busy();
    }
  }
  const t = performance.now();
  ctx.getImageData(0, 0, 1, 1);
  const behindMs = performance.now() - t;
  a.close();
  b.close();
  return {
    made: fence !== null || !fenced,
    drawn,
    held,
    behindMs,
    alive: fence?.alive ?? false,
    busyAfterMark,
  };
}

Object.assign(window as object, { __copies: runCopies, __fence: runFence });
