import { describe, expect, it } from 'vitest';
import {
  HOLD_BACKUP_CUE_MS,
  HOLD_BACKUP_MIN_MS,
  HOLD_BACKUP_ON,
  HOLD_CPU_CANVAS_ON,
  HoldBackup,
  type HoldFrame,
  holdBytesOk,
  holdContext,
} from './hold-canvas.ts';

/*
 * d/svc deepen1 (chaos-output 8b): the hold canvas (the main thread's copy of the last frame, shown while the render
 * worker or its GPU device is gone) is CPU-backed. A plain `getContext('2d')` is GPU-backed in Chromium: a GPU process
 * crash lost its pixels (contextlost, then a blank canvas) at the moment the hold was shown over the lost WebGPU
 * canvas, and the screen went black.
 */
function fakeCanvas() {
  const asked: unknown[] = [];
  return {
    asked,
    canvas: {
      getContext: (kind: string, o?: unknown) => {
        asked.push([kind, o]);
        return {} as CanvasRenderingContext2D;
      },
    } as unknown as HTMLCanvasElement,
  };
}

describe('hold canvas (HOLD_CPU_CANVAS_ON)', () => {
  it('is on in this build', () => {
    expect(HOLD_CPU_CANVAS_ON).toBe(true);
  });

  it('asks an opaque, CPU-backed 2D context when on', () => {
    const f = fakeCanvas();
    expect(holdContext(f.canvas)).not.toBeNull();
    expect(f.asked).toEqual([['2d', { alpha: false, willReadFrequently: true }]]);
  });

  it("off: 0.15.0's opaque context, GPU-backed", () => {
    const f = fakeCanvas();
    holdContext(f.canvas, false);
    expect(f.asked).toEqual([['2d', { alpha: false }]]);
  });
});

/*
 * chaos-output "a GPU process crash under a Canvas 2D window" (docs/handoff-canvas2d-gpu-crash.md): the hold canvas
 * loses its pixels with the GPU process all the same (what it holds is a drawing of a GPU-backed copy), so the picture
 * is kept a second time as bytes, read off the GPU without blocking and only when due; host.ts paints a fresh hold
 * canvas from them when the hold canvas loses its context.
 */
type Src = { width: number; height: number; fill: number; alpha?: number };

function reader() {
  const reads: { src: Src; finish(ok?: boolean): Promise<void>; closed: boolean }[] = [];
  const frameOf = (src: Src): HoldFrame => {
    let dest: Uint8ClampedArray | undefined;
    let settle: ((ok: boolean) => void) | undefined;
    const read = {
      src,
      closed: false,
      finish: async (ok = true) => {
        if (ok && dest)
          for (let i = 0; i < dest.length; i += 4) {
            dest[i] = src.fill;
            dest[i + 3] = src.alpha ?? 255;
          }
        settle?.(ok);
        await Promise.resolve();
        await Promise.resolve();
      },
    };
    reads.push(read);
    return {
      copyTo: (d) => {
        dest = d;
        return new Promise<void>((res, rej) => {
          settle = (ok) => (ok ? res() : rej(new Error('gone')));
        });
      },
      close: () => {
        read.closed = true;
      },
    };
  };
  return { reads, backup: new HoldBackup<Src>(frameOf) };
}

const src = (fill: number, alpha?: number): Src => ({ width: 4, height: 2, fill, alpha });

describe('hold backup (HOLD_BACKUP_ON)', () => {
  it('is on in this build', () => {
    expect(HOLD_BACKUP_ON).toBe(true);
  });

  it('keeps the bytes of the first copy, its size and its cue', async () => {
    const { reads, backup } = reader();
    expect(backup.kept).toBeNull();
    expect(backup.keptCue).toBe(-1);
    backup.keep(src(7), 3, 1000);
    expect(reads).toHaveLength(1);
    expect(backup.kept, 'not before the read has answered').toBeNull();
    await reads[0]!.finish();
    expect(reads[0]!.closed).toBe(true);
    expect(backup.kept?.width).toBe(4);
    expect(backup.kept?.height).toBe(2);
    expect(backup.kept?.data.length).toBe(4 * 2 * 4);
    expect(backup.kept?.data[0]).toBe(7);
    expect(backup.keptCue).toBe(3);
  });

  it('reads one copy at a time, and only when due', async () => {
    const { reads, backup } = reader();
    backup.keep(src(1), 0, 0);
    backup.keep(src(2), 0, 10);
    expect(reads, 'one read at a time').toHaveLength(1);
    await reads[0]!.finish();
    // The cue's first copy may be of a fade under way: its next copy is read HOLD_BACKUP_CUE_MS later, not sooner.
    backup.keep(src(2), 0, HOLD_BACKUP_CUE_MS - 1);
    expect(reads).toHaveLength(1);
    backup.keep(src(2), 0, HOLD_BACKUP_CUE_MS);
    expect(reads).toHaveLength(2);
    await reads[1]!.finish();
    expect(backup.kept?.data[0]).toBe(2);
    // From then the same cue's copy is read every HOLD_BACKUP_MIN_MS.
    const t = HOLD_BACKUP_CUE_MS;
    backup.keep(src(3), 0, t + HOLD_BACKUP_MIN_MS - 1);
    expect(reads).toHaveLength(2);
    backup.keep(src(3), 0, t + HOLD_BACKUP_MIN_MS);
    expect(reads).toHaveLength(3);
    await reads[2]!.finish();
    // A new cue's copy is read HOLD_BACKUP_CUE_MS after the last read at the earliest (rapid GOs: two reads a second).
    const u = t + HOLD_BACKUP_MIN_MS;
    backup.keep(src(4), 1, u + HOLD_BACKUP_CUE_MS - 1);
    expect(reads).toHaveLength(3);
    expect(backup.keptCue).toBe(0);
    backup.keep(src(4), 1, u + HOLD_BACKUP_CUE_MS);
    expect(reads).toHaveLength(4);
    await reads[3]!.finish();
    expect(backup.keptCue).toBe(1);
    expect(backup.kept?.data[0]).toBe(4);
  });

  it('keeps the copy it had when a read fails or answers with no picture', async () => {
    const { reads, backup } = reader();
    backup.keep(src(5), 2, 0);
    await reads[0]!.finish();
    backup.keep(src(6), 3, 1000);
    await reads[1]!.finish(false);
    expect(reads[1]!.closed).toBe(true);
    expect(backup.kept?.data[0]).toBe(5);
    expect(backup.keptCue).toBe(2);
    // A dying GPU answers a read with zeros (alpha 0): not a picture.
    backup.keep(src(0, 0), 3, 2000);
    await reads[2]!.finish();
    expect(backup.kept?.data[0]).toBe(5);
    expect(backup.keptCue).toBe(2);
    // The next read is asked as usual.
    backup.keep(src(6), 3, 3000);
    await reads[3]!.finish();
    expect(backup.keptCue).toBe(3);
  });

  it('a loss drops the read on its way and leaves the new GPU process alone for HOLD_BACKUP_MIN_MS', async () => {
    const { reads, backup } = reader();
    backup.keep(src(5), 2, 0);
    await reads[0]!.finish();
    backup.keep(src(9), 2, HOLD_BACKUP_CUE_MS);
    backup.lost(HOLD_BACKUP_CUE_MS + 20);
    await reads[1]!.finish();
    expect(backup.kept?.data[0], 'the read asked before the loss is not kept').toBe(5);
    const t = HOLD_BACKUP_CUE_MS + 20;
    backup.keep(src(9), 2, t + HOLD_BACKUP_MIN_MS - 1);
    expect(reads).toHaveLength(2);
    backup.keep(src(9), 2, t + HOLD_BACKUP_MIN_MS);
    expect(reads).toHaveLength(3);
  });

  it('keeps nothing where no frame can be made of the copy (no VideoFrame): a lost hold is black, as before', () => {
    const backup = new HoldBackup<Src>(() => {
      throw new Error('VideoFrame is not defined');
    });
    backup.keep(src(1), 0, 0);
    expect(backup.kept).toBeNull();
    expect(backup.keptCue).toBe(-1);
  });

  it('holdBytesOk: an opaque frame is a picture, zeros are not', () => {
    const ok = new Uint8ClampedArray(64 * 4).fill(255);
    expect(holdBytesOk(ok)).toBe(true);
    expect(holdBytesOk(new Uint8ClampedArray(64 * 4))).toBe(false);
    ok[32 * 4 + 3] = 0;
    expect(holdBytesOk(ok)).toBe(false);
    expect(holdBytesOk(new Uint8ClampedArray(0))).toBe(false);
  });
});
