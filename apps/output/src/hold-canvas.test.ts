import { describe, expect, it } from 'vitest';
import {
  HOLD_BACKUP_ON,
  HOLD_BACKUP_SETTLE_MS,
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

const T = HOLD_BACKUP_SETTLE_MS;

describe('hold backup (HOLD_BACKUP_ON)', () => {
  it('is on in this build', () => {
    expect(HOLD_BACKUP_ON).toBe(true);
  });

  it("reads a cue's picture once the hold has shown that cue for the settle time, and keeps its bytes, size and cue", async () => {
    const { reads, backup } = reader();
    expect(backup.kept).toBeNull();
    expect(backup.keptCue).toBe(-1);
    backup.keep(src(7), 3, 1000);
    expect(reads, 'a frame is made of the copy (the bitmap may be closed)').toHaveLength(1);
    backup.flush(1000 + T - 1);
    expect(backup.kept, 'nothing is read before the settle time').toBeNull();
    backup.flush(1000 + T);
    expect(backup.kept, 'not before the read has answered').toBeNull();
    await reads[0]!.finish();
    expect(reads[0]!.closed).toBe(true);
    expect(backup.kept?.width).toBe(4);
    expect(backup.kept?.height).toBe(2);
    expect(backup.kept?.data.length).toBe(4 * 2 * 4);
    expect(backup.kept?.data[0]).toBe(7);
    expect(backup.keptCue).toBe(3);
  });

  it('reads the newest copy of the cue (the first may be of a fade under way), once', async () => {
    const { reads, backup } = reader();
    backup.keep(src(1), 0, 0);
    backup.keep(src(2), 0, 300);
    backup.keep(src(3), 0, 600);
    expect(
      reads.map((r) => r.closed),
      'the older copies are let go',
    ).toEqual([true, true, false]);
    // The settle time counts from the cue's first copy.
    backup.flush(T);
    await reads[2]!.finish();
    expect(backup.kept?.data[0]).toBe(3);
    // The cue's picture is kept: its later copies are not read (no GPU time while a slide stands).
    backup.keep(src(4), 0, T + 300);
    backup.flush(10 * T);
    expect(reads).toHaveLength(3);
    expect(backup.kept?.data[0]).toBe(3);
  });

  it('GOs in quick succession read nothing; the cue that stays is read', async () => {
    const { reads, backup } = reader();
    for (let cue = 0; cue < 6; cue++) {
      backup.keep(src(cue), cue, cue * (T / 2));
      backup.flush(cue * (T / 2) + T / 4);
    }
    expect(
      reads.filter((r) => !r.closed),
      'one copy waits',
    ).toHaveLength(1);
    expect(backup.kept).toBeNull();
    backup.flush(5 * (T / 2) + T);
    await reads[5]!.finish();
    expect(backup.keptCue).toBe(5);
    expect(reads.every((r) => r.closed)).toBe(true);
  });

  it('back on the kept cue before the new one settled: the new one is not read', async () => {
    const { reads, backup } = reader();
    backup.keep(src(5), 2, 0);
    backup.flush(T);
    await reads[0]!.finish();
    backup.keep(src(6), 3, 2 * T);
    backup.keep(src(5), 2, 2 * T + 100);
    backup.flush(4 * T);
    expect(reads[1]!.closed).toBe(true);
    expect(backup.keptCue).toBe(2);
    expect(backup.kept?.data[0]).toBe(5);
  });

  it('keeps the picture it had when a read fails or answers with no picture', async () => {
    const { reads, backup } = reader();
    backup.keep(src(5), 2, 0);
    backup.flush(T);
    await reads[0]!.finish();
    backup.keep(src(6), 3, 2 * T);
    backup.flush(3 * T);
    await reads[1]!.finish(false);
    expect(reads[1]!.closed).toBe(true);
    expect(backup.kept?.data[0]).toBe(5);
    expect(backup.keptCue).toBe(2);
    // A dying GPU answers a read with zeros (alpha 0): not a picture.
    backup.keep(src(0, 0), 3, 4 * T);
    backup.flush(5 * T);
    await reads[2]!.finish();
    expect(backup.kept?.data[0]).toBe(5);
    expect(backup.keptCue).toBe(2);
    // The cue's next copy is read as usual.
    backup.keep(src(6), 3, 6 * T);
    backup.flush(7 * T);
    await reads[3]!.finish();
    expect(backup.keptCue).toBe(3);
  });

  it('a loss drops the read on its way and the waiting copy', async () => {
    const { reads, backup } = reader();
    backup.keep(src(5), 2, 0);
    backup.flush(T);
    await reads[0]!.finish();
    backup.keep(src(9), 3, 2 * T);
    backup.flush(3 * T);
    backup.keep(src(8), 4, 3 * T + 10);
    backup.lost();
    await reads[1]!.finish();
    expect(backup.kept?.data[0], 'the read asked before the loss is not kept').toBe(5);
    expect(backup.keptCue).toBe(2);
    expect(reads[2]!.closed, 'the waiting copy is let go').toBe(true);
    backup.flush(10 * T);
    expect(backup.keptCue).toBe(2);
  });

  it('keeps nothing where no frame can be made of the copy (no VideoFrame): a lost hold is black, as before', () => {
    const backup = new HoldBackup<Src>(() => {
      throw new Error('VideoFrame is not defined');
    });
    backup.keep(src(1), 0, 0);
    backup.flush(10 * T);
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
