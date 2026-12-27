import { ALL_COUNTDOWNS } from './list.ts';
import { createCountdownPainter } from './painter.ts';

/** Page code of the thumbnail sheet and of the browser test of the countdowns: bundled with esbuild, run in Chromium. */
const SHEET = { perRow: 5, width: 256, height: 144 };
const TOTAL = 300_000;
/** How far into the five minutes a thumbnail shows its timer: far enough that its picture has come about. */
const LEFT = 105_000;

export function drawCountdownSheet(quality: number): string {
  const canvas = new OffscreenCanvas(1920, 1080);
  const out = document.createElement('canvas');
  out.width = SHEET.perRow * SHEET.width;
  out.height = Math.ceil(ALL_COUNTDOWNS.length / SHEET.perRow) * SHEET.height;
  const k = out.getContext('2d')!;
  k.imageSmoothingQuality = 'high';
  ALL_COUNTDOWNS.forEach(({ id }, i) => {
    const painter = createCountdownPainter(id, 1, true);
    if (!painter) throw new Error(`${id} has no painter`);
    painter.draw(canvas, { leftMs: LEFT, totalMs: TOTAL, sinceMs: 0 }, 0, { still: true, wait: true });
    const [x, y] = [(i % SHEET.perRow) * SHEET.width, Math.floor(i / SHEET.perRow) * SHEET.height];
    k.drawImage(canvas, x, y, SHEET.width, SHEET.height);
  });
  return out.toDataURL('image/webp', quality);
}

export type CountdownCheck = {
  id: string;
  /** Pixels that differ between two moments of one second, where the numerals are. */
  moved: number;
  /** Pixels that differ between 4:44 and 4:43 but not where the numeral that changes is. */
  shifted: number;
  /** Pixels that tell the picture with its numerals from the one without. */
  numerals: number;
  /** Pixels that differ between the picture without numerals right after one that has them and a second one. */
  left: number;
  /** How far the picture drawn small is from the one drawn large and made small, as a share of its brightness. */
  resized: number;
  /** The picture after the ending differs from the one at zero. */
  ends: number;
};

const [W, H] = [480, 270];
/** What the tests hold every timer to, on small pictures. */
export function checkCountdowns(ids: readonly string[]): CountdownCheck[] {
  const canvas = new OffscreenCanvas(W, H);
  const k = canvas.getContext('2d', { willReadFrequently: true })!;
  const large = new OffscreenCanvas(1920, 1080);
  const small = new OffscreenCanvas(W, H).getContext('2d', { willReadFrequently: true })!;
  small.imageSmoothingQuality = 'high';
  return ids.map((id) => {
    const painter = createCountdownPainter(id, 1, true)!;
    const shot = (leftMs: number, sinceMs = 0, blank = false) => {
      painter.draw(canvas, { leftMs, totalMs: TOTAL, sinceMs }, 0, { still: true, wait: true, blank });
      return k.getImageData(0, 0, W, H).data;
    };
    const differ = (a: Uint8ClampedArray, b: Uint8ClampedArray, x0 = 0, x1 = 1) => {
      let n = 0;
      for (let i = 0; i < a.length; i += 4) {
        const x = ((i / 4) % W) / W;
        if (x < x0 || x >= x1) continue;
        if (Math.abs(a[i]! - b[i]!) + Math.abs(a[i + 1]! - b[i + 1]!) + Math.abs(a[i + 2]! - b[i + 2]!) > 90)
          n++;
      }
      return n / (W * H);
    };
    const at = shot(284_000);
    // While it counts and in the middle of its ending.
    const resized = [
      [60_000, 0],
      [0, 3000],
    ].map(([leftMs = 0, sinceMs = 0]) => {
      const drawn = shot(leftMs, sinceMs);
      painter.draw(large, { leftMs, totalMs: TOTAL, sinceMs }, 0, { still: true, wait: true });
      small.drawImage(large, 0, 0, W, H);
      const [a, b] = [drawn, small.getImageData(0, 0, W, H).data];
      let [off, sum] = [0, 0];
      for (let i = 0; i < a.length; i++) {
        if (i % 4 === 3) continue;
        off += Math.abs(a[i]! - b[i]!);
        sum += b[i]!;
      }
      return off / Math.max(1, sum);
    });
    const moved = differ(at, shot(283_100));
    // The minutes, left of the colon: nothing of them moves when the seconds do.
    const shifted = differ(at, shot(283_000), 0.05, 0.45);
    const blank = shot(284_000, 0, true);
    return {
      id,
      moved,
      shifted,
      numerals: differ(at, blank),
      left: differ(blank, shot(284_000, 0, true)),
      resized: Math.max(...resized),
      ends: differ(shot(0, 0), shot(0, 16_000)),
    };
  });
}

Object.assign(window, { __drawCountdownSheet: drawCountdownSheet, __checkCountdowns: checkCountdowns });
