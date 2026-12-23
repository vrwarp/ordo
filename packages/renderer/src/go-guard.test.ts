import { describe, expect, it } from 'vitest';
import type { Compositor, FrameInputs } from './compositor.ts';
import { CueFlips } from './cue-flip.ts';
import { type FrameGuard, RenderEngine } from './engine.ts';
import { GoCounterReader, GoCounterWriter, GO_COUNTER_INTS } from './go-counter.ts';
import { type FlipCue, type FromRenderPicture, monoNow } from './picture-contract.ts';
import { LAYER_INDEX, SRC_BITMAP } from './stacks.ts';

/**
 * O46 (Q167): the GO counter closes arm M's in-frame window. The real engine and cue flip, a compositor that records
 * what each draw shows (ungated, as Canvas 2D), and the link's side played by a GoCounterWriter: a GO that reaches
 * the link while a frame is being drawn (written inside `draw`, the receipt stamped right after) must not leave a
 * frame of the replaced cue stamped after that receipt, and no other flip of that frame waits.
 */

const W = 64;
const H = 36;
const SLIDE = LAYER_INDEX.slide;
const BG = LAYER_INDEX.background;

type Bm = { name: string; closed: number; close(): void };
const bitmap = (name: string): ImageBitmap => {
  const b: Bm = {
    name,
    closed: 0,
    close() {
      b.closed++;
    },
  };
  return b as unknown as ImageBitmap;
};

class Recorder implements Compositor {
  readonly kind = '2d' as const;
  readonly width = W;
  readonly height = H;
  /** Per draw: the live keys of the background and slide layers. */
  readonly drawn: string[] = [];
  /** Runs inside the next draw (the link receiving a GO while this frame is drawn). */
  during: (() => void) | null = null;
  draw(f: FrameInputs): void {
    this.drawn.push(`${f.layers[BG]!.liveStack.key}|${f.layers[SLIDE]!.liveStack.key}`);
    const d = this.during;
    this.during = null;
    d?.();
  }
  /** close-016 leak: the GPU still runs the last drawn frame (gpu-fence.ts); the engine then draws no new frame. */
  busy = false;
  /** Runs inside the next `gpuBusy` poll (the link receiving a GO while a held frame is stepped). */
  duringBusy: (() => void) | null = null;
  gpuBusy(): boolean {
    const d = this.duringBusy;
    this.duringBusy = null;
    d?.();
    return this.busy;
  }
  destroy(): void {}
}

async function setup(withCounter = true) {
  const r = new Recorder();
  let pending: ((ts: number) => void) | null = null;
  let ts = 0;
  let cf: CueFlips<ImageBitmap> | null = null;
  let guard: FrameGuard | null = null;
  const buf = new SharedArrayBuffer(GO_COUNTER_INTS * 4);
  const reader = new GoCounterReader(buf);
  const writer = new GoCounterWriter(buf);
  const e = new RenderEngine(
    {
      canvas: {} as OffscreenCanvas,
      width: W,
      height: H,
      testPixel: false,
      clear: { r: 0, g: 0, b: 0, a: 1 },
      clockOffset: 0,
      gpuRetryMs: 0,
    },
    {
      raf: (cb) => {
        pending = cb;
        return 1;
      },
      wallNow: () => 0,
      createGpu: async () => r,
      setTimeout: () => 0,
      ...(withCounter
        ? {
            goGuard: {
              apply: () => guard?.apply() ?? false,
              stamp: () => guard?.stamp(),
              changed: () => guard?.changed() ?? false,
            },
          }
        : {}),
    },
  );
  const out: FromRenderPicture[] = [];
  cf = new CueFlips(e, (m) => out.push(m));
  if (withCounter) guard = cf.goGuard(reader);
  await e.start();
  /** One frame as the render worker runs it: the engine's frame, then the cue flip's, stamped as render.worker.ts does. */
  const frame = () => {
    const cb = pending;
    pending = null;
    cb?.((ts += 16));
    const st = cf!.takeStamp();
    cf!.afterFrame(performance.timeOrigin + ts, true, st >= 0 ? st : monoNow());
  };
  const offer = (layer: number, key: string, what: 'fallback' | 'picture' | 'other' = 'other', cue = -1) =>
    cf!.offer(layer, { key, kind: SRC_BITMAP, bitmap: bitmap(key), cueIndex: cue }, monoNow(), {
      what,
    });
  const flipCue = (cue: number, layers: [number, string][], seq: number, go = cue): FlipCue => ({
    t: 'flipCue',
    layers: layers.map(([layer, key]) => ({ layer, key })),
    at: 0,
    fadeMs: 0,
    cue,
    seq,
    go,
  });
  /** The link receives GO `go` for `cue`: the counter first, then the receipt's stamp (picture-link.ts goReceived). */
  const goAtLink = (cue: number, go: number): number => {
    writer.write(cue, go);
    return monoNow();
  };
  const records = () => cf!.ring.snapshot().records;
  return { r, e, cf: cf!, frame, offer, flipCue, goAtLink, records };
}

describe('O46: the GO counter at the frame (arm M in-frame window)', () => {
  // Owner 2026-12-23T02:38Z "Draw GO frames at once" (owner-answers.md): a frame that flips is drawn at once even while
  // the GPU still runs the last one, so the GO guard takes its flips back as on any drawn frame (guardFrame). Replaces
  // the leak stage's held-frame case (the flip made on a frame the fence held back, taken back there).
  it("close-016 leak: a frame that flips while the GPU is busy is drawn at once; a GO that reaches the link while it draws takes the replaced cue's upgrade back", async () => {
    const t = await setup();
    t.offer(SLIDE, 'F5', 'fallback', 5);
    t.cf.flipCue(t.flipCue(5, [[SLIDE, 'F5']], 1, 5));
    t.frame();
    expect(t.r.drawn.at(-1)).toBe('|F5');
    // the GPU still runs that frame; cue 5's upgrade flips on the next one, which is drawn all the same ...
    t.r.busy = true;
    t.offer(SLIDE, 'P5', 'picture', 5);
    t.cf.flipCue(t.flipCue(5, [[SLIDE, 'P5']], 2, 5));
    // ... and GO 6 reaches the link while that frame draws
    let receipt = Number.POSITIVE_INFINITY;
    t.r.during = () => {
      receipt = t.goAtLink(6, 6);
    };
    t.r.duringBusy = () => {
      receipt = t.goAtLink(6, 6);
    };
    const draws = t.r.drawn.length;
    t.frame();
    expect(t.e.framesGpuHeld, 'a frame that flips is never held for the GPU').toBe(0);
    expect(t.r.drawn.length, 'the flip frame is drawn').toBeGreaterThan(draws);
    const late = t
      .records()
      .filter((x) => x.kind === 'flip' && x.cue !== 6 && x.at > receipt)
      .map((x) => [x.cue, x.what]);
    expect(late, 'a flip of the replaced cue stamped after the GO receipt').toEqual([]);
    // drawn with P5, taken back, drawn again with F5 (as without the fence): what is committed is what was drawn last
    expect(t.r.drawn.slice(draws)).toEqual(['|P5', '|F5']);
    expect(t.e.layers[SLIDE]!.liveStack.key, 'the flip of the replaced cue is taken back').toBe('F5');
    expect(t.e.guardRedraws).toBe(1);
    // the GPU still busy, nothing new to show: not drawn again
    t.frame();
    expect(t.r.drawn.slice(draws)).toEqual(['|P5', '|F5']);
    t.r.busy = false;
    t.frame();
    expect(t.r.drawn.slice(draws).every((d, i) => i === 0 || d === '|F5')).toBe(true);
  });

  it("a GO that reaches the link while a frame draws the replaced cue's upgrade: the frame is drawn again without it", async () => {
    const t = await setup();
    t.offer(SLIDE, 'F5', 'fallback', 5);
    t.cf.flipCue(t.flipCue(5, [[SLIDE, 'F5']], 1, 5));
    t.frame();
    // cue 5's picture lands and the link commits its upgrade (pending the next frame) ...
    t.offer(SLIDE, 'P5', 'picture', 5);
    t.cf.flipCue(t.flipCue(5, [[SLIDE, 'P5']], 2, 5));
    // ... and GO 6 reaches the link while the next frame is drawing it (its goSeen message is not taken yet)
    let receipt = Number.POSITIVE_INFINITY;
    t.r.during = () => {
      receipt = t.goAtLink(6, 6);
    };
    t.frame();
    const late = t
      .records()
      .filter((x) => x.kind === 'flip' && x.cue !== 6 && x.at > receipt)
      .map((x) => [x.cue, x.what]);
    expect(late, 'a flip of the replaced cue stamped after the GO receipt').toEqual([]);
    // the frame was drawn with P5, taken back, and drawn again with F5: that is what is committed
    expect(t.r.drawn.slice(-2)).toEqual(['|P5', '|F5']);
    expect(t.e.layers[SLIDE]!.liveStack.key).toBe('F5');
    expect(t.e.guardRedraws).toBe(1);
    // the GO reached the render worker by the counter, at this frame (before its goSeen message)
    expect(
      t
        .records()
        .filter((x) => x.kind === 'seen')
        .map((x) => [x.cue, x.go, x.frames]),
    ).toEqual([[6, 6, 1]]);
    // the goSeen message that follows drops nothing more and records no second seen
    t.cf.goSeen({ t: 'goSeen', cue: 6, go: 6 });
    expect(t.records().filter((x) => x.kind === 'seen')).toHaveLength(1);
    // the GO's own cue flips on its first frame after its flipCue
    t.offer(SLIDE, 'F6', 'fallback', 6);
    t.cf.flipCue(t.flipCue(6, [[SLIDE, 'F6']], 3, 6));
    t.frame();
    expect(t.e.layers[SLIDE]!.liveStack.key).toBe('F6');
    expect(
      t
        .records()
        .filter((x) => x.kind === 'flip')
        .map((x) => [x.cue, x.what]),
    ).toEqual([
      [5, 'fallback'],
      [6, 'fallback'],
    ]);
  });

  it('the frame taken back keeps every other flip on it: a layer the GO does not drop flips on the same frame', async () => {
    const t = await setup();
    t.offer(SLIDE, 'F5', 'fallback', 5);
    t.cf.flipCue(t.flipCue(5, [[SLIDE, 'F5']], 1, 5));
    t.frame();
    t.offer(SLIDE, 'P5', 'picture', 5);
    t.cf.flipCue(t.flipCue(5, [[SLIDE, 'P5']], 2, 5));
    // the base path's background flip, due on the same frame (rule g: the GO's messages leave other layers alone)
    t.offer(BG, 'bg2');
    t.e.flip(BG, 'bg2', 0, 0);
    let receipt = Number.POSITIVE_INFINITY;
    t.r.during = () => {
      receipt = t.goAtLink(6, 6);
    };
    t.frame();
    expect(t.r.drawn.slice(-2)).toEqual(['bg2|P5', 'bg2|F5']);
    expect(t.e.layers[BG]!.liveStack.key).toBe('bg2');
    expect(t.records().filter((x) => x.kind === 'flip' && x.cue === 5 && x.at > receipt)).toEqual([]);
  });

  it('a GO the link received between frames drops the older flip before the next frame flips it (never drawn)', async () => {
    const t = await setup();
    t.offer(SLIDE, 'F5', 'fallback', 5);
    t.cf.flipCue(t.flipCue(5, [[SLIDE, 'F5']], 1, 5));
    t.frame();
    t.offer(SLIDE, 'P5', 'picture', 5);
    t.cf.flipCue(t.flipCue(5, [[SLIDE, 'P5']], 2, 5));
    t.goAtLink(6, 6);
    t.frame();
    expect(t.r.drawn.at(-1)).toBe('|F5');
    expect(t.r.drawn).not.toContain('|P5');
    expect(t.e.guardRedraws).toBe(0);
  });

  it('a frame taken back releases no bitmap the restored frame shows, and every bitmap it let go is closed once', async () => {
    const t = await setup();
    t.offer(SLIDE, 'A', 'other');
    t.e.flip(SLIDE, 'A', 0, 0);
    t.frame();
    const a = t.e.layers[SLIDE]!.liveStack.bitmap as unknown as Bm;
    t.offer(SLIDE, 'P5', 'picture', 5);
    t.cf.flipCue(t.flipCue(5, [[SLIDE, 'P5']], 1, 5));
    // the next cue's arm queued behind the protected target: promoted (A let go) on the flip's frame
    t.offer(SLIDE, 'N', 'other');
    t.r.during = () => {
      t.goAtLink(6, 6);
    };
    t.frame();
    expect(t.r.drawn.slice(-2)).toEqual(['|P5', '|A']);
    expect(a.closed).toBe(0);
    expect(t.e.layers[SLIDE]!.liveStack.key).toBe('A');
    // a later flip lets A go: closed exactly once
    t.offer(SLIDE, 'B', 'other');
    t.e.flip(SLIDE, 'B', 0, 0);
    t.frame();
    t.frame();
    expect(t.e.layers[SLIDE]!.liveStack.key).toBe('B');
    expect(a.closed).toBe(1);
  });

  it('without a counter (a window not cross-origin isolated) the frame is stamped after its callback as before', async () => {
    const t = await setup(false);
    t.offer(SLIDE, 'F5', 'fallback', 5);
    t.cf.flipCue(t.flipCue(5, [[SLIDE, 'F5']], 1, 5));
    t.frame();
    expect(t.cf.takeStamp()).toBe(-1);
    expect(t.records().filter((x) => x.kind === 'flip')).toHaveLength(1);
  });
});
