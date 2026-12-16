import type { Compositor, FrameInputs } from '@ordo/renderer/compositor.ts';
import { CueFlips } from '@ordo/renderer/cue-flip.ts';
import { RenderEngine } from '@ordo/renderer/engine.ts';
import type { HeldKeys } from '@ordo/renderer/messages.ts';
import { FlipRing } from '@ordo/renderer/ring.ts';
import { SRC_BITMAP, SRC_SCENE, type StackContent } from '@ordo/renderer/stacks.ts';
import type { FromRenderPicture, ToRenderPicture } from './picture-contract.ts';
import type { OfferOpts, RenderSide } from './picture-fakes.test-util.ts';

/**
 * The REAL render side (RenderEngine's layer stacks, `CueFlips`, `FlipRing`) as a contract `RenderSide`, moved here
 * from render-side.contract.test.ts for C1-int so the link's real-pair rig drives it too.
 *
 * The engine runs with a no-op compositor and a manual rAF and clock; `CueFlips` is wired as the render worker
 * wires it (offers through it, `flipCue`/`expectFlip`/`ring` to it, `presented` after each frame).
 *
 * The contract's frame model: `frame(at, dur)` is a frame presented at `at` that took `dur`. The engine flips on the
 * rAF whose vsync (about half a frame later) is at or after the flip time (`flipDue`); with the contract's zero
 * vsync lead the adapter sets the engine's frame period to 0, so a flip presents on the first frame at or after its
 * `at`, exactly as the contract states. The ring's frame durations come from the adapter (the worker measures them
 * from the rAF gaps, `CueFlips.afterFrame`, tested in cue-flip.test.ts).
 */

export class NullCompositor implements Compositor {
  readonly kind = 'webgpu' as const;
  readonly width = 1920;
  readonly height = 1080;
  draw(_f: FrameInputs): void {}
  destroy(): void {}
}

export class NullCanvas {
  width = 1920;
  height = 1080;
  getContext(): unknown {
    return null;
  }
}

export type Started = {
  engine: RenderEngine;
  clock: { t: number };
  next: { cb: ((ts: number) => void) | null };
};

export async function startEngine(): Promise<Started> {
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

export class RealRenderSide implements RenderSide {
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
    // As the render worker does: content with `standIn` goes to the slot (CueFlips decides), the rest to the stack.
    this.flips.offer(layer, { key, kind: SRC_BITMAP, bitmap }, at, {
      what: o.what,
      job: o.job,
      cue: o.cue,
      standIn: o.standIn,
    });
  }

  /**
   * B2 (ADR 0018): a composite as the asset worker answers it for a slide with an in-slide clip: SRC_SCENE content
   * (its base bitmap, the clip's slot and load generation), offered through the cue flip as the render worker does.
   */
  offerScene(
    layer: number,
    key: string,
    at: number,
    o: OfferOpts,
    scene: { videoSlot: number; videoGen: number },
  ): void {
    this.s.clock.t = at;
    this.created++;
    const bitmap = {
      close: () => {
        this.closed++;
      },
      width: 1920,
      height: 1080,
    } as unknown as ImageBitmap;
    const c: StackContent<ImageBitmap> = { key, kind: SRC_SCENE, bitmap, over: null, ...scene };
    this.flips.offer(layer, c, at, { what: o.what, job: o.job, cue: o.cue, standIn: o.standIn });
  }

  /** The live content of `layer` (its kind and scene fields). */
  liveContent(layer: number): { key: string; kind: number; videoSlot?: number; videoGen?: number } {
    const st = this.s.engine.layers[layer]!.liveStack;
    return { key: st.key, kind: st.kind, videoSlot: st.videoSlot, videoGen: st.videoGen };
  }

  /** The real flip ring (CueFlips'). */
  get ring(): FlipRing {
    return this.flips.ring;
  }

  standIn(layer: number): string {
    return this.s.engine.layers[layer]!.standInKey;
  }

  bitmaps(): { created: number; closed: number } {
    return { created: this.created, closed: this.closed };
  }

  presents(): number {
    return this.flips.presents;
  }

  send(m: ToRenderPicture, at: number): void {
    this.s.clock.t = at;
    if (m.t === 'flipCue') this.flips.flipCue(m, at);
    else if (m.t === 'expectFlip') this.flips.expectFlip(m, at);
    else if (m.t === 'goSeen') this.flips.goSeen(m);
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
