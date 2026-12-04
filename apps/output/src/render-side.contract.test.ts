import type { Compositor, FrameInputs } from '@ordo/renderer/compositor.ts';
import { CueFlips } from '@ordo/renderer/cue-flip.ts';
import { RenderEngine } from '@ordo/renderer/engine.ts';
import type { HeldKeys } from '@ordo/renderer/messages.ts';
import { FlipRing } from '@ordo/renderer/ring.ts';
import { SRC_BITMAP } from '@ordo/renderer/stacks.ts';
import { expect, it } from 'vitest';
import type { FromRenderPicture, ToRenderPicture } from './picture-contract.ts';
import { renderSideContract } from './picture-contract.suite.test-util.ts';
import type { OfferOpts, RenderCaps, RenderSide } from './picture-fakes.test-util.ts';

/**
 * B1 Track A: the REAL render side (RenderEngine's layer stacks, `CueFlips`, `FlipRing`) passes the shared render
 * side contract unchanged. The engine runs with a no-op compositor and a manual rAF and clock; `CueFlips` is wired as
 * the render worker wires it (offers through it, `flipCue`/`expectFlip`/`ring` to it, `presented` after each frame).
 *
 * The contract's frame model: `frame(at, dur)` is a frame presented at `at` that took `dur`. The engine flips on the
 * rAF whose vsync (about half a frame later) is at or after the flip time (`flipDue`); with the contract's zero
 * vsync lead the adapter sets the engine's frame period to 0, so a flip presents on the first frame at or after its
 * `at`, exactly as the contract states. The ring's frame durations come from the adapter (the worker measures them
 * from the rAF gaps, `CueFlips.afterFrame`, tested in cue-flip.test.ts).
 */

class NullCompositor implements Compositor {
  readonly kind = 'webgpu' as const;
  readonly width = 1920;
  readonly height = 1080;
  draw(_f: FrameInputs): void {}
  destroy(): void {}
}

class NullCanvas {
  width = 1920;
  height = 1080;
  getContext(): unknown {
    return null;
  }
}

type Started = { engine: RenderEngine; clock: { t: number }; next: { cb: ((ts: number) => void) | null } };

async function startEngine(): Promise<Started> {
  const clock = { t: 0 };
  const next: Started['next'] = { cb: null };
  const engine = new RenderEngine(
    {
      canvas: new NullCanvas() as unknown as OffscreenCanvas,
      width: 1920,
      height: 1080,
      testPixel: false,
      clear: { r: 0, g: 0, b: 0, a: 1 },
      clockOffset: 0,
      gpuRetryMs: 0,
    },
    {
      raf: (cb) => {
        next.cb = cb;
        return 0;
      },
      wallNow: () => clock.t,
      createGpu: async () => new NullCompositor(),
      probeAdapter: async () => null,
    },
  );
  engine.setSnapshot(0, 1, 1);
  await engine.start();
  return { engine, clock, next };
}

// The contract's `make` is synchronous and the engine starts asynchronously: start enough engines up front.
const pool: Started[] = await Promise.all(Array.from({ length: 16 }, () => startEngine()));

/**
 * What the real render side has built of the contract freeze (Track A flips each when built; the suite skips a
 * case whose cap is false): the stand-in slot, `pictureGone`, the ring's flipSeq/go/what.
 */
const CAPS: RenderCaps = { slot: false, gone: false, ring: false };

class RealRenderSide implements RenderSide {
  private out: FromRenderPicture[] = [];
  private readonly s: Started;
  private readonly flips: CueFlips<ImageBitmap>;
  private created = 0;
  private closed = 0;

  constructor(s: Started, ringCapacity?: number) {
    this.s = s;
    this.flips = new CueFlips(s.engine, (m) => this.out.push(m), new FlipRing(ringCapacity));
  }

  offer(layer: number, key: string, at: number, o: OfferOpts = {}): void {
    this.s.clock.t = at;
    if (key !== '') this.created++;
    const bitmap = {
      close: () => {
        this.closed++;
      },
      width: 1920,
      height: 1080,
    } as unknown as ImageBitmap;
    if (o.standIn) {
      // As the render worker does until Track A builds the slot (cap `slot`): a stand-in is closed, never offered.
      bitmap.close();
      return;
    }
    this.flips.offer(layer, { key, kind: SRC_BITMAP, bitmap }, at, { what: o.what, job: o.job, cue: o.cue });
  }

  standIn(_layer: number): string {
    return '';
  }

  bitmaps(): { created: number; closed: number } {
    return { created: this.created, closed: this.closed };
  }

  presents(): number {
    throw new Error('not built: the present step while a cue is expected is Track A (cap slot)');
  }

  send(m: ToRenderPicture, at: number): void {
    this.s.clock.t = at;
    if (m.t === 'flipCue') this.flips.flipCue(m, at);
    else if (m.t === 'expectFlip') this.flips.expectFlip(m);
    else this.flips.postRing();
  }

  frame(at: number, dur: number): void {
    this.s.clock.t = at;
    this.s.engine.clock.frameMs = 0;
    const cb = this.s.next.cb;
    if (!cb) throw new Error('the engine asked for no frame');
    cb(at);
    this.flips.presented(at);
    this.flips.ring.frame(at, dur);
  }

  held(layer: number): HeldKeys {
    return this.s.engine.layers[layer]!.heldKeys();
  }

  take(): FromRenderPicture[] {
    const o = this.out;
    this.out = [];
    return o;
  }
}

renderSideContract(
  'real',
  (cap) => {
    const s = pool.shift();
    if (!s) throw new Error('engine pool exhausted: raise its size');
    return new RealRenderSide(s, cap);
  },
  CAPS,
);

// Flipped to `it` at C1 integration (guidance 21 section 5): until then a missing capability is visible here, and
// a cap set true without flipping this makes it fail.
it.fails('every render contract cap is built (flipped at C1-int)', () => {
  expect(Object.values(CAPS).every(Boolean)).toBe(true);
});
