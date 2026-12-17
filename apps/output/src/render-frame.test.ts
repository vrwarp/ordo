import { CueFlips } from '@ordo/renderer/cue-flip.ts';
import { RenderEngine } from '@ordo/renderer/engine.ts';
import type { FlipCue } from '@ordo/renderer/picture-contract.ts';
import { FlipRing } from '@ordo/renderer/ring.ts';
import { LAYER_INDEX, SRC_BITMAP } from '@ordo/renderer/stacks.ts';
import { describe, expect, it } from 'vitest';
import type { AssetToRender } from '@ordo/renderer/messages.ts';
import { assetContent, assetLiveRole, frameLoop } from './render-frame.ts';
import { NullCanvas, NullCompositor } from './render-side.real.test-util.ts';

/**
 * O55: the render worker's frame glue (render-frame.ts, wired by render.worker.ts) with the real RenderEngine and the
 * real CueFlips and flip ring. GateFix9: a frame the engine does not draw because the canvas already shows it is on the
 * screen, so a cue flip presented on it is recorded `drawn` in the ring; a frame the engine drew is too.
 */

const SLIDE = LAYER_INDEX.slide;
const FRAME_MS = 16;

async function rig() {
  const clock = { t: 0 };
  let pending: ((ts: number) => void) | null = null;
  let cueFlips: CueFlips<ImageBitmap> | null = null;
  // The engine is made before the loop can see it, as in the worker (`engine` is assigned after construction).
  let engine: RenderEngine | null = null;
  const raf = frameLoop(
    () => engine,
    () => cueFlips,
    (cb) => {
      pending = cb;
      return 1;
    },
    0,
    () => clock.t,
  );
  const e = new RenderEngine(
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
      raf,
      wallNow: () => clock.t,
      createGpu: async () => new NullCompositor(),
      probeAdapter: async () => null,
    },
  );
  e.setSnapshot(0, 1, 1);
  await e.start();
  engine = e;
  const cf = new CueFlips<ImageBitmap>(e, () => undefined, new FlipRing());
  cueFlips = cf;
  const frames = (n = 1) => {
    for (let i = 0; i < n; i++) {
      clock.t += FRAME_MS;
      // As render-side.real.test-util.ts: a flip presents on the first frame at or after its time.
      e.clock.frameMs = 0;
      const cb = pending;
      pending = null;
      cb?.(clock.t);
    }
  };
  const offer = (key: string, cue: number) =>
    cf.offer(
      SLIDE,
      {
        key,
        kind: SRC_BITMAP,
        bitmap: { close: () => undefined, width: 1920, height: 1080 } as unknown as ImageBitmap,
      },
      clock.t,
      { cue },
    );
  const flipCue = (cue: number, key: string): FlipCue => ({
    t: 'flipCue',
    layers: [{ layer: SLIDE, key }],
    at: clock.t,
    fadeMs: 0,
    cue,
    seq: cue,
    go: cue,
  });
  const flipOf = (cue: number) => cf.ring.snapshot().records.find((r) => r.kind === 'flip' && r.cue === cue);
  return { e, cf, clock, frames, offer, flipCue, flipOf };
}

describe('render worker frame glue (O55)', () => {
  it('records a cue flip presented on a frame the engine did not draw because the canvas shows it as drawn', async () => {
    const r = await rig();
    r.frames(2);
    r.offer('A', 1);
    r.frames();
    r.cf.flipCue(r.flipCue(1, 'A'), r.clock.t);
    r.frames(2);
    expect(r.e.layers[SLIDE]!.liveStack.key).toBe('A');
    // Cue 1 changed the live stack: the engine drew that frame.
    expect(r.flipOf(1)?.drawn).toBe(true);
    r.frames(3);
    // Cue 2 shows the key already live (a re-send): nothing on the canvas changes, the engine skips the frame.
    const drawn = r.e.framesDrawn;
    const skipped = r.e.framesSkipped;
    r.cf.flipCue(r.flipCue(2, 'A'), r.clock.t);
    r.frames();
    expect(r.flipOf(2)).toBeDefined();
    expect(r.e.framesDrawn).toBe(drawn);
    expect(r.e.framesSkipped).toBe(skipped + 1);
    expect(r.flipOf(2)?.drawn).toBe(true);
  });
});

describe('render worker: content carries its role (O84, Q198)', () => {
  const drawn = (key: string, role: 'live' | 'armed'): AssetToRender => ({
    t: 'content',
    layer: SLIDE,
    key,
    kind: SRC_BITMAP,
    bitmap: { close: () => undefined, width: 1920, height: 1080 } as unknown as ImageBitmap,
    role,
  });

  it("the armed cue's content delivered before the GO's flip (the inverted order) still lets the GO draw on its frame", async () => {
    const r = await rig();
    // Track G off (`?arm=wait`, the render init): 0.14.0's O84, the newcomer let go (the on-twin follows).
    for (const ls of r.e.layers) ls.armQueue = false;
    r.frames(2);
    // The previous GO: L is live.
    r.cf.offer(SLIDE, assetContent(drawn('L', 'live')), r.clock.t);
    r.e.flip(SLIDE, 'L', r.clock.t, 0);
    r.frames(2);
    expect(r.e.layers[SLIDE]!.liveStack.key).toBe('L');
    // The GO to G: both contents come from the asset port before the link port's flip.
    r.cf.offer(SLIDE, assetContent(drawn('G', 'live')), r.clock.t);
    r.cf.offer(SLIDE, assetContent(drawn('N', 'armed')), r.clock.t);
    expect(r.e.layers[SLIDE]!.heldKeys()).toEqual({ live: 'L', armed: 'G', queued: '' });
    const late = r.e.layers[SLIDE]!.lateFlips;
    const at = r.clock.t + FRAME_MS;
    r.e.flip(SLIDE, 'G', at, 0);
    r.cf.baseFlip(SLIDE, 'G', at, 7);
    r.frames();
    expect(r.e.layers[SLIDE]!.liveStack.key, 'the GO is drawn on its frame').toBe('G');
    expect(r.e.layers[SLIDE]!.lateFlips, 'not late').toBe(late);
    // The newcomer was let go: held keys no longer name it, so the link arms it again (pruneDelivered).
    expect(r.e.heldKeys()[SLIDE]).toEqual({ live: 'G', armed: 'L', queued: '' });
  });

  it("track G: the next cue's stand-in delivered before the GO's flip waits in the queue; the GO draws on its frame, the stand-in is armed after", async () => {
    const r = await rig();
    r.frames(2);
    r.cf.offer(SLIDE, assetContent(drawn('L', 'live')), r.clock.t);
    r.e.flip(SLIDE, 'L', r.clock.t, 0);
    r.frames(2);
    r.cf.offer(SLIDE, assetContent(drawn('G', 'live')), r.clock.t);
    r.cf.offer(SLIDE, assetContent(drawn('N', 'armed')), r.clock.t);
    expect(r.e.layers[SLIDE]!.heldKeys()).toEqual({ live: 'L', armed: 'G', queued: 'N' });
    const late = r.e.layers[SLIDE]!.lateFlips;
    const at = r.clock.t + FRAME_MS;
    r.e.flip(SLIDE, 'G', at, 0);
    r.cf.baseFlip(SLIDE, 'G', at, 7);
    r.frames();
    expect(r.e.layers[SLIDE]!.liveStack.key, 'the GO is drawn on its frame').toBe('G');
    expect(r.e.layers[SLIDE]!.lateFlips, 'not late').toBe(late);
    // Kept: armed once the flip took G, so the next GO needs no new draw.
    expect(r.e.heldKeys()[SLIDE]).toEqual({ live: 'G', armed: 'N', queued: '' });
  });

  it("track G (deepen C2): a stand-in a GO took (liveRole on the asset port) is not evicted by the next cue's content before the GO's flip; before the engine, the waiting offer takes it", async () => {
    const r = await rig();
    r.frames(2);
    r.cf.offer(SLIDE, assetContent(drawn('L', 'live')), r.clock.t);
    r.e.flip(SLIDE, 'L', r.clock.t, 0);
    r.frames(2);
    // The asset port: N's stand-in (armed), N taken by its GO, the next cue's M; the link port's flip comes last.
    r.cf.offer(SLIDE, assetContent(drawn('N', 'armed')), r.clock.t);
    assetLiveRole({ t: 'liveRole', layer: SLIDE, key: 'N' }, r.e, []);
    r.cf.offer(SLIDE, assetContent(drawn('M', 'armed')), r.clock.t);
    expect(r.e.layers[SLIDE]!.heldKeys()).toEqual({ live: 'L', armed: 'N', queued: 'M' });
    const late = r.e.layers[SLIDE]!.lateFlips;
    const at = r.clock.t + FRAME_MS;
    r.e.flip(SLIDE, 'N', at, 0);
    r.cf.baseFlip(SLIDE, 'N', at, 8);
    r.frames();
    expect(r.e.layers[SLIDE]!.liveStack.key, 'the GO is drawn on its frame').toBe('N');
    expect(r.e.layers[SLIDE]!.lateFlips).toBe(late);
    expect(r.e.heldKeys()[SLIDE]).toEqual({ live: 'N', armed: 'M', queued: '' });
    // No engine yet (offers wait): the waiting offer of that layer and key takes the live role; others keep theirs.
    const early = [
      { layer: SLIDE, c: assetContent(drawn('N', 'armed')) },
      { layer: SLIDE + 1, c: assetContent(drawn('N', 'armed')) },
      { layer: SLIDE, c: assetContent(drawn('M', 'armed')) },
    ];
    assetLiveRole({ t: 'liveRole', layer: SLIDE, key: 'N' }, null, early);
    expect(early.map((o) => o.c.role)).toEqual(['live', 'armed', 'armed']);
    // An unknown layer is ignored.
    assetLiveRole({ t: 'liveRole', layer: 99, key: 'N' }, r.e, []);
  });
});
