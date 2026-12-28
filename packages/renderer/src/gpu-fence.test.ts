import { describe, expect, it } from 'vitest';
import { Canvas2DCompositor, NO_ASSIST } from './canvas2d.ts';
import { gpuAssistFor } from './engine.ts';
import { FENCE_GIVE_UP_MS, GPU_FENCE_ON, GpuFence, LEAD_MAX_MS, type FenceGl } from './gpu-fence.ts';
import { GPU_UPLOAD_ON, type GpuUpload } from './gpu-upload.ts';
import { LAYER_INDEX, LAYERS, LayerStack, SRC_BITMAP, SRC_SCENE, type StackContent } from './stacks.ts';
import type { FrameInputs } from './compositor.ts';
import { crossfadeWeight } from './timing.ts';

/**
 * close-016 leak, unit level: the fence's states (gpu-fence.ts) on a stand-in WebGL2, the Canvas 2D compositor's use
 * of its fence and uploader, and the switches (both on in 0.16.0; off, the compositor is 0.15.0's). The real browser
 * path (pixels of a GPU copy, a fence on SwiftShader) is gpu-assist.browser.test.ts.
 */

type Sync = { signalled: boolean };

function fakeGl() {
  const syncs: Sync[] = [];
  const gl = {
    TEXTURE_2D: 1,
    RGBA: 2,
    UNSIGNED_BYTE: 3,
    SYNC_GPU_COMMANDS_COMPLETE: 4,
    SYNC_STATUS: 5,
    SIGNALED: 6,
    uploads: 0,
    deleted: 0,
    lost: false,
    throwOnUpload: false,
    createTexture: () => ({}),
    bindTexture: () => undefined,
    texImage2D: () => {
      if (gl.throwOnUpload) throw new Error('upload');
      gl.uploads++;
    },
    fenceSync: () => {
      const s = { signalled: false };
      syncs.push(s);
      return s;
    },
    // A lost WebGL context answers null to every query (WebGL 1.0 §5.15.12).
    getSyncParameter: (s: unknown) => (gl.lost ? null : (s as Sync).signalled ? 6 : 7),
    deleteSync: () => {
      gl.deleted++;
    },
    flush: () => undefined,
    isContextLost: () => gl.lost,
  };
  return { gl: gl as typeof gl & FenceGl, syncs };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

function fence(opts: { cropFails?: boolean } = {}) {
  const { gl, syncs } = fakeGl();
  const clock = { now: 0 };
  let closed = 0;
  const f = new GpuFence({
    gl,
    now: () => clock.now,
    crop: () =>
      opts.cropFails
        ? Promise.reject(new Error('crop'))
        : Promise.resolve({
            close: () => {
              closed++;
            },
          }),
  });
  return { f, gl, syncs, clock, closed: () => closed };
}

describe('GpuFence (close-016 leak)', () => {
  it('is not busy before a frame is marked', () => {
    const { f } = fence();
    expect(f.busy()).toBe(false);
  });

  it('is busy from the mark until the sync after the frame is signalled, never blocking', async () => {
    const { f, gl, syncs, closed } = fence();
    f.mark();
    // The crop is on its way: busy.
    expect(f.busy()).toBe(true);
    await tick();
    expect(gl.uploads).toBe(1);
    expect(syncs.length).toBe(1);
    expect(closed()).toBe(1);
    expect(f.busy()).toBe(true);
    // A second mark while one is pending adds nothing.
    f.mark();
    await tick();
    expect(syncs.length).toBe(1);
    syncs[0]!.signalled = true;
    expect(f.busy()).toBe(false);
    expect(gl.deleted).toBe(1);
    expect(f.held).toBe(2);
    f.mark();
    await tick();
    expect(syncs.length).toBe(2);
  });

  it(`gives up on a fence after FENCE_GIVE_UP_MS (${FENCE_GIVE_UP_MS} ms) and stays usable`, async () => {
    const { f, syncs, clock } = fence();
    f.mark();
    await tick();
    clock.now = FENCE_GIVE_UP_MS;
    expect(f.busy()).toBe(true);
    clock.now = FENCE_GIVE_UP_MS + 1;
    expect(f.busy()).toBe(false);
    expect(f.gaveUp).toBe(1);
    expect(f.alive).toBe(true);
    f.mark();
    await tick();
    expect(syncs.length).toBe(2);
  });

  // close-016 r12 (owner 2026-12-23T02:38Z "Draw GO frames at once"): a frame that flips is drawn while the GPU may
  // still run an older one; the fence then follows that newer frame, so the next frames wait for it (at most one
  // frame's work ahead of the GPU, as before).
  it('renew: a frame drawn while an older one is fenced is fenced in its place', async () => {
    const { f, gl, syncs, clock, closed } = fence();
    f.mark();
    await tick();
    expect(syncs.length).toBe(1);
    clock.now = 100;
    f.mark(undefined, true);
    await tick();
    expect(syncs.length, 'the newer frame has its own sync').toBe(2);
    expect(gl.deleted, 'the older sync is let go').toBe(1);
    // The older frame done is not enough: the newer one is fenced.
    syncs[0]!.signalled = true;
    expect(f.busy()).toBe(true);
    syncs[1]!.signalled = true;
    expect(f.busy()).toBe(false);
    // Renewed while the older crop is still on its way: that crop is dropped (closed), one sync follows.
    f.mark();
    f.mark(undefined, true);
    await tick();
    expect(syncs.length).toBe(3);
    expect(closed()).toBe(4);
    syncs[2]!.signalled = true;
    expect(f.busy()).toBe(false);
    // A fence renewed again and again still gives up FENCE_GIVE_UP_MS after its oldest unsignalled mark.
    clock.now = 1000;
    f.mark();
    await tick();
    clock.now = 1000 + FENCE_GIVE_UP_MS - 100;
    f.mark(undefined, true);
    await tick();
    clock.now = 1000 + FENCE_GIVE_UP_MS + 1;
    expect(f.busy()).toBe(false);
    expect(f.gaveUp).toBe(1);
  });

  it('renew on an idle fence is a plain mark', async () => {
    const { f, gl, syncs } = fence();
    f.mark(undefined, true);
    await tick();
    expect(syncs.length).toBe(1);
    expect(gl.deleted).toBe(0);
  });

  it('lagMs: a frame mark to its signal, measured only when polled frame by frame (a late first poll measures nothing)', async () => {
    const { f, syncs, clock } = fence();
    expect(f.lagMs).toBe(0);
    expect(f.measured, 'nothing measured yet').toBe(false);
    f.mark();
    await tick();
    clock.now = 16;
    expect(f.busy()).toBe(true);
    clock.now = 32;
    expect(f.busy()).toBe(true);
    clock.now = 48;
    syncs[0]!.signalled = true;
    expect(f.busy()).toBe(false);
    expect(f.lagMs).toBe(48);
    expect(f.measured).toBe(true);
    // Idle: the next poll comes long after the frame (its GPU time is not known): nothing measured.
    clock.now = 1000;
    f.mark();
    await tick();
    clock.now = 3000;
    syncs[1]!.signalled = true;
    expect(f.busy()).toBe(false);
    expect(f.lagMs).toBe(48);
    // Signalled at the first poll, one frame after the mark: at most that frame.
    f.mark();
    await tick();
    clock.now = 3016;
    syncs[2]!.signalled = true;
    expect(f.busy()).toBe(false);
    expect(f.lagMs).toBe(16);
  });

  // close-016 r12 (owner 2026-12-23T02:38Z "Draw GO frames at once"): a frame that flips or draws a fade (new pictures,
  // two sources mixed) runs far longer on the GPU than an idle redraw (r12 diag, SwiftShader on two CPUs: idle lag
  // 17-56 ms, the flip frame and the fade frames after it 120-295 ms). The lead of a fade is its frames' lag.
  it('fadeLagMs: measured only on frames marked as drawing a flip or a fade; an idle frame measures lagMs alone', async () => {
    const { f, syncs, clock } = fence();
    expect(f.fadeLagMs).toBe(0);
    expect(f.fadeMeasured).toBe(false);
    f.mark();
    await tick();
    clock.now = 16;
    syncs[0]!.signalled = true;
    expect(f.busy()).toBe(false);
    expect(f.lagMs).toBe(16);
    expect(f.measured).toBe(true);
    expect(f.fadeMeasured, 'an idle frame says nothing of a fade frame').toBe(false);
    expect(f.fadeLagMs).toBe(0);
    clock.now = 100;
    f.mark(undefined, true, true);
    await tick();
    clock.now = 140;
    expect(f.busy()).toBe(true);
    clock.now = 180;
    expect(f.busy()).toBe(true);
    clock.now = 220;
    syncs[1]!.signalled = true;
    expect(f.busy()).toBe(false);
    expect(f.fadeLagMs).toBe(120);
    expect(f.fadeMeasured).toBe(true);
    expect(f.lagMs, 'a fade frame is a frame').toBe(120);
    // a plain frame after it leaves the fade lag as it was
    clock.now = 300;
    f.mark();
    await tick();
    clock.now = 310;
    syncs[2]!.signalled = true;
    expect(f.busy()).toBe(false);
    expect(f.lagMs).toBe(10);
    expect(f.fadeLagMs).toBe(120);
    // a fade frame that renews a plain mark still running is measured as a fade frame, from its own mark
    clock.now = 400;
    f.mark();
    await tick();
    clock.now = 410;
    f.mark(undefined, true, true);
    await tick();
    clock.now = 450;
    expect(f.busy()).toBe(true);
    clock.now = 490;
    syncs[4]!.signalled = true;
    expect(f.busy()).toBe(false);
    expect(f.fadeLagMs).toBe(80);
  });

  // close-016 r12: `running` is `busy` for what is not a held frame (a poll on a frame not drawn, a GPU copy waiting for
  // the GPU): the same states and lag, no frame counted as held, never past FENCE_GIVE_UP_MS.
  it('running: the GPU still runs the last marked frame, polled as busy but counting no held frame', async () => {
    const { f, syncs, clock } = fence();
    expect(f.running()).toBe(false);
    f.mark();
    expect(f.running(), 'the crop is on its way').toBe(true);
    await tick();
    clock.now = 16;
    expect(f.running()).toBe(true);
    clock.now = 32;
    syncs[0]!.signalled = true;
    expect(f.running()).toBe(false);
    expect(f.held).toBe(0);
    expect(f.lagMs, 'measured by frame-by-frame polls as busy does').toBe(32);
    expect(f.busy()).toBe(false);
    clock.now = 100;
    f.mark();
    await tick();
    clock.now = 100 + FENCE_GIVE_UP_MS + 1;
    expect(f.running(), 'never past the give-up').toBe(false);
    expect(f.held).toBe(0);
    const dead = fence({ cropFails: true });
    dead.f.mark();
    await tick();
    expect(dead.f.running()).toBe(false);
  });

  it('ends for good on a failed crop, a failed upload or a lost context: frames are drawn as without one', async () => {
    const a = fence({ cropFails: true });
    a.f.mark();
    await tick();
    expect(a.f.busy()).toBe(false);
    expect(a.f.alive).toBe(false);
    const b = fence();
    b.gl.throwOnUpload = true;
    b.f.mark();
    await tick();
    expect(b.f.busy()).toBe(false);
    expect(b.f.alive).toBe(false);
    expect(b.closed()).toBe(1);
    const c = fence();
    c.gl.lost = true;
    c.f.mark();
    await tick();
    expect(c.f.busy()).toBe(false);
    expect(c.f.alive).toBe(false);
  });

  it('close-016 r12: a context lost while a frame is fenced (a GPU process crash) holds nothing from then on, not until the give-up', async () => {
    // The sync of a lost context is never signalled: before, the fence held frames FENCE_GIVE_UP_MS after the crash.
    const a = fence();
    a.f.mark();
    await tick();
    a.clock.now = 16;
    expect(a.f.busy()).toBe(true);
    a.gl.lost = true;
    a.clock.now = 32;
    expect(a.f.running(), 'running: the GPU that ran the frame is gone').toBe(false);
    expect(a.f.busy()).toBe(false);
    expect(a.f.alive).toBe(false);
    expect(a.f.gaveUp, 'not a give-up').toBe(0);
    // lost while the crop is on its way: the same
    const b = fence();
    b.f.mark();
    expect(b.f.busy()).toBe(true);
    b.gl.lost = true;
    expect(b.f.busy()).toBe(false);
    expect(b.f.alive).toBe(false);
    await tick();
    expect(b.closed(), 'the crop that arrives after is closed').toBe(1);
    expect(b.gl.uploads).toBe(0);
  });
});

describe('Canvas 2D compositor with the GPU assist (close-016 leak)', () => {
  const W = 64;
  const H = 36;
  const bm = (tag: string) => {
    const b = { tag, width: W, height: H, closed: false, close: () => (b.closed = true) };
    return b;
  };
  type Bm = ReturnType<typeof bm>;
  const ctx = () =>
    new Proxy({} as Record<string, unknown>, {
      get: (t, k) => (typeof k === 'string' && k in t ? t[k] : () => undefined),
      set: (t, k, v) => {
        t[k as string] = v;
        return true;
      },
    });
  const canvas = { getContext: () => ctx() } as unknown as OffscreenCanvas;
  (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas ??= class {
    getContext() {
      return ctx();
    }
  };
  const inputs = (): FrameInputs => ({
    layers: LAYERS.map(() => new LayerStack<ImageBitmap>()),
    video: { frames: [null, null, null, null], version: new Int32Array(4), gen: new Int32Array(4).fill(-1) },
    now: 0,
    clear: new Float32Array([0, 0, 0, 1]),
    testPixel: new Int32Array([-1, 0, 0]),
  });

  it('off (no fence, no uploader, 0.15.0): never busy, content held as it came', () => {
    const c = new Canvas2DCompositor(canvas, W, H, NO_ASSIST);
    const a = bm('a');
    const content = { key: 'k', kind: SRC_BITMAP, bitmap: a as unknown as ImageBitmap };
    c.adopt(content);
    expect(content.bitmap).toBe(a);
    expect(a.closed).toBe(false);
    c.draw(inputs());
    expect(c.gpuBusy()).toBe(false);
  });

  it('marks its fence after each frame and reports it busy', () => {
    let marks = 0;
    let busy = true;
    const f = { mark: () => marks++, busy: () => busy } as unknown as GpuFence;
    const c = new Canvas2DCompositor(canvas, W, H, { fence: f, upload: null });
    c.draw(inputs());
    expect(marks).toBe(1);
    expect(c.gpuBusy()).toBe(true);
    busy = false;
    expect(c.gpuBusy()).toBe(false);
  });

  it('close-016 r12: marks a frame that flips or draws a fade as a fade frame (its lag leads the fades), an idle one not', () => {
    const marks: [boolean, boolean][] = [];
    const f = {
      mark: (_src: unknown, renew = false, fade = false) => marks.push([renew, fade]),
      busy: () => false,
      alive: true,
    } as unknown as GpuFence;
    const c = new Canvas2DCompositor(canvas, W, H, { fence: f, upload: null, side: null });
    const idle = inputs();
    c.draw(idle);
    const flip = inputs();
    flip.flipFrame = true;
    c.draw(flip);
    const fade = inputs();
    const ls = fade.layers[LAYER_INDEX.slide]!;
    ls.offer({ key: 'B', kind: SRC_BITMAP, bitmap: bm('b') as unknown as ImageBitmap });
    ls.requestFlip('B', 100, 300, 0);
    ls.tick(100, 16);
    fade.now = 150;
    c.draw(fade);
    expect(marks).toEqual([
      [false, false],
      [true, true],
      [false, true],
    ]);
  });

  /** A compositor whose fence has measured nothing, a small sprite fading in from t = 100 to 400, and its last alpha. */
  const fresh = () => {
    let alpha = Number.NaN;
    const rec = () =>
      new Proxy({} as Record<string, unknown>, {
        get: (t, k) =>
          k === 'drawImage'
            ? () => (alpha = t.globalAlpha as number)
            : typeof k === 'string' && k in t
              ? t[k]
              : () => undefined,
        set: (t, k, v) => {
          t[k as string] = v;
          return true;
        },
      });
    const fence = {
      mark: () => undefined,
      busy: () => false,
      alive: true,
      fadeLagMs: 0,
      fadeMeasured: false,
    };
    const f = inputs();
    const ls = f.layers[LAYER_INDEX.slide]!;
    const sprite = { width: 8, height: 8, close: () => undefined } as unknown as ImageBitmap;
    ls.offer({ key: 'B', kind: SRC_BITMAP, bitmap: sprite });
    ls.requestFlip('B', 100, 300, 0);
    ls.tick(100, 16);
    const c = new Canvas2DCompositor({ getContext: () => rec() } as unknown as OffscreenCanvas, W, H, {
      fence: fence as unknown as GpuFence,
      upload: null,
    });
    return { c, f, ls, fence, shown: () => alpha };
  };

  // close-016 r12: a frame drawn while the GPU still runs the last one reaches the screen about the fence's lag later
  // (measured, `GpuFence.lagMs`): a crossfade is drawn at the weight of that time, so on a GPU that runs a few frames a
  // second the first frames of a fade from black are not near-black frames that stay up for a GPU frame each. No fence
  // (0.15.0, the switch off): drawn at the frame's own time.
  it('draws a crossfade at the weight of the time its frame reaches the screen (now + the fence lag, capped)', () => {
    const alphas: number[] = [];
    const rec = () =>
      new Proxy({} as Record<string, unknown>, {
        get: (t, k) =>
          k === 'drawImage'
            ? () => alphas.push(t.globalAlpha as number)
            : typeof k === 'string' && k in t
              ? t[k]
              : () => undefined,
        set: (t, k, v) => {
          t[k as string] = v;
          return true;
        },
      });
    const rcanvas = { getContext: () => rec() } as unknown as OffscreenCanvas;
    const fading = () => {
      const f = inputs();
      const ls = f.layers[LAYER_INDEX.slide]!;
      // A small sprite (not covering the frame): drawn alone at the fade's weight over the clear colour.
      ls.offer({
        key: 'B',
        kind: SRC_BITMAP,
        bitmap: { width: 8, height: 8, close: () => undefined } as unknown as ImageBitmap,
      });
      ls.requestFlip('B', 100, 300, 0);
      ls.tick(100, 16);
      expect(ls.fading).toBe(true);
      f.now = 110;
      return { f, ls };
    };
    // The lead is the lag of frames that draw a flip or a fade (`fadeLagMs`); an idle frame's lag (`lagMs`, here 30 ms,
    // measured) is not used: r12 diag, a flip frame drawn 33 ms ahead (the idle lag) stayed near-black on the screen.
    const lagged = (fadeLagMs: number) =>
      ({
        mark: () => undefined,
        busy: () => false,
        lagMs: 30,
        measured: true,
        fadeLagMs,
        alive: true,
      }) as unknown as GpuFence;
    // close-016 r12: a fence that has not measured its GPU's lag yet (`measured` false: a window's first GO can come
    // before any frame's GPU time was seen; r12 diag: the first GO of a fresh Canvas 2D window drew its flip frame at
    // weight 0 and the screen stayed black 1.9 s after it) draws as far ahead as the lead goes.
    const unmeasured = { ...lagged(0), fadeMeasured: false } as unknown as GpuFence;
    const measured0 = { ...lagged(0), fadeMeasured: true } as unknown as GpuFence;
    const idleOnly = { ...lagged(0), lagMs: 30, measured: true, fadeMeasured: false } as unknown as GpuFence;
    for (const [assist, at] of [
      [NO_ASSIST, 110],
      [{ fence: lagged(0), upload: null }, 110],
      [{ fence: measured0, upload: null }, 110],
      [{ fence: lagged(150), upload: null }, 260],
      [{ fence: lagged(5000), upload: null }, 110 + LEAD_MAX_MS],
      [{ fence: unmeasured, upload: null }, 110 + LEAD_MAX_MS],
      [{ fence: idleOnly, upload: null }, 110 + LEAD_MAX_MS],
    ] as const) {
      alphas.length = 0;
      const { f, ls } = fading();
      const c = new Canvas2DCompositor(rcanvas, W, H, assist);
      // The lead the next frame is drawn with, as the compositor golden asks it before drawing the frame that is to
      // reach the screen at a given time (golden/compositor-page.ts): the one `draw` uses.
      expect(c.fadeLeadMs()).toBe(at - 110);
      c.draw(f);
      expect(alphas.at(-1)).toBeCloseTo(ls.weight(at), 6);
    }
  });

  // e2e/decks-editing "a video plays on through Update show" on a fast CI runner: a fresh window's first fade was drawn
  // LEAD_MAX_MS ahead, then its GPU's lag was measured (a few ms) and the next frame went back to the fade's start.
  it('never takes a running fade back when the lead shrinks: a fresh window measures its GPU after the first frame', () => {
    const { c, f, ls, fence, shown } = fresh();
    const frames: number[] = [];
    // The time a slide's moving parts are drawn for: led as the fades are.
    const parts: number[] = [];
    for (f.now = 100; f.now < 420; f.now += 16) {
      ls.tick(f.now, 16);
      c.draw(f);
      frames.push(shown());
      parts.push((c as unknown as { partsAt: number }).partsAt);
      // The first frame's GPU time is seen before the second is drawn.
      fence.fadeMeasured = true;
      fence.fadeLagMs = 20;
    }
    expect(frames[0]).toBeCloseTo(crossfadeWeight(100 + LEAD_MAX_MS, 100, 300), 6);
    expect(
      frames.filter((a, i) => i > 0 && a < frames[i - 1]!),
      frames.map((a) => a.toFixed(2)).join(' '),
    ).toEqual([]);
    expect(frames.at(-1)).toBe(1);
    expect(parts[0]).toBe(100 + LEAD_MAX_MS);
    expect(parts).toEqual([...parts].sort((a, b) => a - b));
  });

  it('starts the next fade at its own time, and follows a clock that was set back', () => {
    const { c, f, ls, fence, shown } = fresh();
    f.now = 100;
    c.draw(f);
    fence.fadeMeasured = true;
    fence.fadeLagMs = 20;
    // Another slide right after: its fade has not been drawn yet, so nothing holds it.
    ls.offer({ key: '', kind: SRC_BITMAP });
    ls.requestFlip('', 116, 300, 100);
    ls.tick(116, 16);
    f.now = 116;
    c.draw(f);
    expect(shown()).toBeCloseTo(1 - ls.weight(136), 6);
    // The hub's clock stepped back further than any lead: the fade is drawn for the time it is now.
    f.now = 316;
    c.draw(f);
    f.now = 40;
    c.draw(f);
    expect(shown()).toBeCloseTo(1 - ls.weight(60), 6);
  });

  it('gpuPoll: reports whether the GPU still runs the last marked frame, holding no frame (no held count)', () => {
    let running = true;
    let held = 0;
    const f = {
      mark: () => undefined,
      busy: () => {
        held++;
        return running;
      },
      running: () => running,
      alive: true,
    } as unknown as GpuFence;
    const c = new Canvas2DCompositor(canvas, W, H, { fence: f, upload: null, side: null });
    c.draw(inputs());
    expect(c.gpuPoll()).toBe(true);
    running = false;
    expect(c.gpuPoll()).toBe(false);
    expect(held).toBe(0);
    expect(new Canvas2DCompositor(canvas, W, H, NO_ASSIST).gpuPoll()).toBe(false);
  });

  it('holds GPU copies of a picture and a scene base and over, the memory bitmaps kept behind them; keeps one it cannot copy', () => {
    const copies: string[] = [];
    const up: GpuUpload = {
      made: 0,
      lost: () => false,
      ready: () => true,
      fits: () => true,
      copy: (b) => {
        const t = (b as unknown as Bm).tag;
        if (t === 'nocopy') return null;
        copies.push(t);
        return bm(`gpu-${t}`) as unknown as ImageBitmap;
      },
    };
    const c = new Canvas2DCompositor(canvas, W, H, { fence: null, upload: up });
    const a = bm('a');
    const pic: StackContent<ImageBitmap> = {
      key: 'p',
      kind: SRC_BITMAP,
      bitmap: a as unknown as ImageBitmap,
    };
    c.adopt(pic);
    expect((pic.bitmap as unknown as Bm).tag).toBe('gpu-a');
    // close-016 leak check: kept until the copy is let go (a GPU loss takes the copy, never the memory bitmap).
    expect(a.closed).toBe(false);
    const base = bm('base');
    const over = bm('over');
    const scene: StackContent<ImageBitmap> = {
      key: 's',
      kind: SRC_SCENE,
      bitmap: base as unknown as ImageBitmap,
      over: over as unknown as ImageBitmap,
    };
    c.adopt(scene);
    expect([(scene.bitmap as unknown as Bm).tag, (scene.over as unknown as Bm).tag]).toEqual([
      'gpu-base',
      'gpu-over',
    ]);
    expect([base.closed, over.closed]).toEqual([false, false]);
    const n = bm('nocopy');
    const kept: StackContent<ImageBitmap> = {
      key: 'n',
      kind: SRC_BITMAP,
      bitmap: n as unknown as ImageBitmap,
    };
    c.adopt(kept);
    expect(kept.bitmap).toBe(n);
    expect(n.closed).toBe(false);
    expect(copies).toEqual(['a', 'base', 'over']);
  });
});

describe('copies made only when the uploader is ready (close-016 leak)', () => {
  const W = 64;
  const H = 36;
  const bm = (tag: string) => {
    const b = {
      tag,
      width: W,
      height: H,
      closed: false,
      close: () => {
        b.closed = true;
        b.width = 0;
      },
    };
    return b;
  };
  type Bm = ReturnType<typeof bm>;
  const ctx = () =>
    new Proxy({} as Record<string, unknown>, {
      get: (t, k) => (typeof k === 'string' && k in t ? t[k] : () => undefined),
      set: (t, k, v) => {
        t[k as string] = v;
        return true;
      },
    });
  const canvas = { getContext: () => ctx() } as unknown as OffscreenCanvas;
  (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas ??= class {
    getContext() {
      return ctx();
    }
  };
  const inputs = (): FrameInputs => ({
    layers: LAYERS.map(() => new LayerStack<ImageBitmap>()),
    video: { frames: [null, null, null, null], version: new Int32Array(4), gen: new Int32Array(4).fill(-1) },
    now: 0,
    clear: new Float32Array([0, 0, 0, 1]),
    testPixel: new Int32Array([-1, 0, 0]),
  });
  function uploader() {
    const st = { ready: false, lost: false, copies: [] as string[] };
    const up: GpuUpload = {
      made: 0,
      lost: () => st.lost,
      ready: () => st.ready,
      // close-016 r14: a bitmap tagged 'strip' is not of the uploader's size.
      fits: (b) => !(b as unknown as Bm).tag.startsWith('strip'),
      copy: (b) => {
        const t = (b as unknown as Bm).tag;
        // Every copy asked for is recorded (a strip's too: the compositor must not ask, `fits`).
        st.copies.push(t);
        if (t.startsWith('strip')) return null;
        return bm(`gpu-${t}`) as unknown as ImageBitmap;
      },
    };
    return { st, up };
  }

  it('holds a picture as it came while the uploader is busy, then swaps in its GPU copy where the layers hold it', () => {
    const { st, up } = uploader();
    const c = new Canvas2DCompositor(canvas, W, H, { fence: null, upload: up });
    const f = inputs();
    const a = bm('a');
    const content: StackContent<ImageBitmap> = {
      key: 'p',
      kind: SRC_BITMAP,
      bitmap: a as unknown as ImageBitmap,
    };
    c.adopt(content);
    expect(content.bitmap).toBe(a);
    expect(st.copies).toEqual([]);
    f.layers[1]!.offer(content);
    // Not ready: nothing copied.
    c.copyPending(f);
    expect(st.copies).toEqual([]);
    st.ready = true;
    c.copyPending(f);
    expect(st.copies).toEqual(['a']);
    // close-016 leak check: the memory bitmap is kept behind its copy (held by the compositor, not the layers).
    expect(a.closed).toBe(false);
    expect(c.keptOriginals()).toBe(1);
    expect(f.layers[1]!.holdsBitmap(a as unknown as ImageBitmap)).toBe(false);
    const held = f.layers[1]!.stacks.map((s) => (s.bitmap as unknown as Bm | null)?.tag);
    expect(held).toContain('gpu-a');
    // Nothing left to copy.
    c.copyPending(f);
    expect(st.copies).toEqual(['a']);
  });

  it('copies at most one a call, and drops a bitmap no layer holds any more (closed or let go)', () => {
    const { st, up } = uploader();
    const c = new Canvas2DCompositor(canvas, W, H, { fence: null, upload: up });
    const f = inputs();
    const gone = bm('gone');
    const closed = bm('closed');
    const kept = bm('kept');
    const kept2 = bm('kept2');
    for (const b of [gone, closed, kept, kept2])
      c.adopt({ key: b.tag, kind: SRC_BITMAP, bitmap: b as unknown as ImageBitmap });
    f.layers[1]!.offer({ key: 'kept', kind: SRC_BITMAP, bitmap: kept as unknown as ImageBitmap });
    f.layers[2]!.offer({ key: 'kept2', kind: SRC_BITMAP, bitmap: kept2 as unknown as ImageBitmap });
    closed.close();
    st.ready = true;
    c.copyPending(f);
    expect(st.copies).toEqual(['kept']);
    c.copyPending(f);
    expect(st.copies).toEqual(['kept', 'kept2']);
    expect(gone.closed).toBe(false);
  });

  // close-016 r14: the uploader's canvas is never resized (a resize waited 1.1-2.1 s on the GPU process while a video
  // played, and past 3 s the render worker was restarted): a picture not of its size is held as it came, never copied
  // and never queued for copyPending, whether the uploader is ready or not.
  it('holds a picture not of the uploader size as it came: no copy on arrival, none queued for later', () => {
    const { st, up } = uploader();
    const c = new Canvas2DCompositor(canvas, W, H, { fence: null, upload: up });
    const f = inputs();
    const base = bm('base');
    const strip = bm('strip-over');
    const scene: StackContent<ImageBitmap> = {
      key: 's',
      kind: SRC_SCENE,
      bitmap: base as unknown as ImageBitmap,
      over: strip as unknown as ImageBitmap,
    };
    st.ready = true;
    c.adopt(scene);
    expect((scene.bitmap as unknown as Bm).tag).toBe('gpu-base');
    expect(scene.over).toBe(strip);
    const late = bm('strip-late');
    st.ready = false;
    c.adopt({ key: 'l', kind: SRC_BITMAP, bitmap: late as unknown as ImageBitmap });
    f.layers[1]!.offer(scene);
    f.layers[2]!.offer({ key: 'l', kind: SRC_BITMAP, bitmap: late as unknown as ImageBitmap });
    st.ready = true;
    c.copyPending(f);
    c.copyPending(f);
    expect(st.copies).toEqual(['base']);
    expect([strip.closed, late.closed]).toEqual([false, false]);
    expect(c.keptOriginals()).toBe(1);
  });

  // close-016 r12 (owner 2026-12-22T15:24Z "Ship 4K as a known limit": arm N 1080 must pass its 680 MB ceiling): a
  // picture held as it came is drawn as it came, and a memory bitmap the 2D canvas draws even once stays in Chromium's
  // image cache (and the GPU process's transfer cache) after it is closed, until the cache's budget pushes it out (the
  // leak the copies avoid). Holding pictures back from the uploader while the GPU ran a frame or a layer faded (r12
  // 69c868c9, a589c5ee) put them on screen as they came: arm N 1080 no-LO max 800.7-809.7 MB (> 680), GPU process
  // 362-420 MB, against 658.1 MB / 269 MB with copies made as they arrive (r12 E1/E2 A/B). A picture is copied when the
  // uploader is ready, whatever the GPU runs and whatever fades.
  it('copies a picture as it arrives while the GPU still runs the last frame, and in copyPending likewise', () => {
    const { st, up } = uploader();
    st.ready = true;
    const f0 = {
      mark: () => undefined,
      busy: () => true,
      running: () => true,
      lagMs: 0,
      alive: true,
    } as unknown as GpuFence;
    const s0 = { ...f0 } as unknown as GpuFence;
    const c = new Canvas2DCompositor(canvas, W, H, { fence: f0, upload: up, side: s0 });
    const f = inputs();
    const a = bm('a');
    const content: StackContent<ImageBitmap> = {
      key: 'p',
      kind: SRC_BITMAP,
      bitmap: a as unknown as ImageBitmap,
    };
    c.adopt(content);
    expect(st.copies, 'copied while the GPU runs a frame').toEqual(['a']);
    expect((content.bitmap as unknown as Bm).tag).toBe('gpu-a');
    // Not ready on arrival: copied by copyPending once the uploader is, the GPU still running.
    st.ready = false;
    const b = bm('b');
    const cb: StackContent<ImageBitmap> = { key: 'q', kind: SRC_BITMAP, bitmap: b as unknown as ImageBitmap };
    c.adopt(cb);
    expect(st.copies).toEqual(['a']);
    f.layers[1]!.offer(cb);
    st.ready = true;
    c.copyPending(f);
    expect(st.copies).toEqual(['a', 'b']);
    expect(f.layers[1]!.stacks.map((x) => (x.bitmap as unknown as Bm | null)?.tag)).toContain('gpu-b');
  });

  // PR 76 nightly (lo, 2 pinned CPUs), arm L's hooked window: each arrival copy of a 1920x1080 memory bitmap held the
  // render worker 44-46 ms (texImage2D waiting on a busy GPU process), one after another, so a GO's live stand-in,
  // queued behind the copies of a superseded cue's picture and of the next cue's armed stand-in, was reported held
  // 116.8 ms after its draw ended, 0.9 ms after the GO's give-up found no stand-in: the GO was never drawn. A stand-in
  // is not copied on arrival (its held report waits for no upload); it is copied from the queue on a later frame while
  // a layer still holds it, and one let go first (the next stand-in took the slot, its cue's slide came) is never copied.
  it('queues a stand-in on arrival even with the uploader ready; copyPending copies it while held, never once let go', () => {
    const { st, up } = uploader();
    st.ready = true;
    const c = new Canvas2DCompositor(canvas, W, H, { fence: null, upload: up });
    const f = inputs();
    const ls = f.layers[LAYER_INDEX.slide]!;
    const a = bm('si-a');
    const ca: StackContent<ImageBitmap> = {
      key: 'si:a',
      kind: SRC_BITMAP,
      bitmap: a as unknown as ImageBitmap,
    };
    c.adopt(ca);
    expect(st.copies, 'no copy on arrival').toEqual([]);
    expect(ca.bitmap).toBe(a);
    expect(ls.putStandIn(ca, 1)).toBe(true);
    // The next stand-in takes the slot before a frame: the first is let go, never copied.
    const b = bm('si-b');
    const cb: StackContent<ImageBitmap> = {
      key: 'si:b',
      kind: SRC_BITMAP,
      bitmap: b as unknown as ImageBitmap,
    };
    c.adopt(cb);
    expect(st.copies).toEqual([]);
    expect(ls.putStandIn(cb, 2)).toBe(true);
    // A picture still copies on arrival (a picture drawn as it came stays in Chromium's image cache: arm N).
    const p = bm('p');
    const cp: StackContent<ImageBitmap> = { key: 'P', kind: SRC_BITMAP, bitmap: p as unknown as ImageBitmap };
    c.adopt(cp);
    expect(st.copies).toEqual(['p']);
    c.copyPending(f);
    expect(st.copies, 'the held stand-in copied from the queue').toEqual(['p', 'si-b']);
    expect(ls.holdsBitmap(b as unknown as ImageBitmap)).toBe(false);
    c.copyPending(f);
    expect(st.copies, 'the stand-in let go is never copied').toEqual(['p', 'si-b']);
  });

  it('copies a picture as it arrives while a layer fades or has a flip pending, and in copyPending likewise', () => {
    const { st, up } = uploader();
    st.ready = true;
    const c = new Canvas2DCompositor(canvas, W, H, { fence: null, upload: up });
    const f = inputs();
    const ls = f.layers[LAYER_INDEX.slide]!;
    const a = bm('a');
    ls.offer({ key: 'A', kind: SRC_BITMAP, bitmap: a as unknown as ImageBitmap });
    ls.requestFlip('A', 100, 300, 0);
    expect(ls.flipPending).toBe(true);
    c.draw(f);
    const b = bm('b');
    const cb: StackContent<ImageBitmap> = { key: 'B', kind: SRC_BITMAP, bitmap: b as unknown as ImageBitmap };
    c.adopt(cb);
    expect(st.copies, 'copied while a flip is pending').toEqual(['b']);
    ls.tick(100, 16);
    expect(ls.fading).toBe(true);
    st.ready = false;
    const d = bm('d');
    const cd: StackContent<ImageBitmap> = { key: 'D', kind: SRC_BITMAP, bitmap: d as unknown as ImageBitmap };
    c.adopt(cd);
    f.layers[LAYER_INDEX.background]!.offer(cd);
    st.ready = true;
    c.copyPending(f);
    expect(st.copies, 'copied while a layer fades').toEqual(['b', 'd']);
  });

  it('copies at once when the uploader is ready on arrival', () => {
    const { st, up } = uploader();
    st.ready = true;
    const c = new Canvas2DCompositor(canvas, W, H, { fence: null, upload: up });
    const a = bm('a');
    const content: StackContent<ImageBitmap> = {
      key: 'p',
      kind: SRC_BITMAP,
      bitmap: a as unknown as ImageBitmap,
    };
    c.adopt(content);
    expect((content.bitmap as unknown as Bm).tag).toBe('gpu-a');
    expect(a.closed).toBe(false);
    expect(c.keptOriginals()).toBe(1);
  });

  // close-016 leak check: a GPU copy dies with the GPU process (Browser.crashGpuProcess under a Canvas 2D window:
  // black through two GOs, e2e/chaos-output.spec.ts); the memory bitmap behind it does not.
  it('closes the memory bitmap behind a GPU copy once the copy is let go, not before', () => {
    const { st, up } = uploader();
    st.ready = true;
    const c = new Canvas2DCompositor(canvas, W, H, { fence: null, upload: up });
    const f = inputs();
    const a = bm('a');
    const b = bm('b');
    const pa: StackContent<ImageBitmap> = { key: 'a', kind: SRC_BITMAP, bitmap: a as unknown as ImageBitmap };
    const pb: StackContent<ImageBitmap> = { key: 'b', kind: SRC_BITMAP, bitmap: b as unknown as ImageBitmap };
    c.adopt(pa);
    c.adopt(pb);
    f.layers[1]!.offer(pa);
    expect(c.keptOriginals()).toBe(2);
    (pb.bitmap as unknown as Bm).close();
    c.copyPending(f);
    expect([a.closed, b.closed]).toEqual([false, true]);
    expect(c.keptOriginals()).toBe(1);
    c.destroy();
    expect(a.closed).toBe(true);
    expect(c.keptOriginals()).toBe(0);
  });

  it('a lost GPU puts the memory bitmaps back where the layers hold the copies, closes the copies, asks for a redraw and copies no more', () => {
    const { st, up } = uploader();
    st.ready = true;
    const c = new Canvas2DCompositor(canvas, W, H, { fence: null, upload: up });
    const f = inputs();
    const a = bm('a');
    const base = bm('base');
    const over = bm('over');
    const gone = bm('gone');
    const pa: StackContent<ImageBitmap> = { key: 'a', kind: SRC_BITMAP, bitmap: a as unknown as ImageBitmap };
    const scene: StackContent<ImageBitmap> = {
      key: 's',
      kind: SRC_SCENE,
      bitmap: base as unknown as ImageBitmap,
      over: over as unknown as ImageBitmap,
    };
    const pg: StackContent<ImageBitmap> = {
      key: 'g',
      kind: SRC_BITMAP,
      bitmap: gone as unknown as ImageBitmap,
    };
    for (const x of [pa, scene, pg]) c.adopt(x);
    const copies = [pa.bitmap, scene.bitmap, scene.over, pg.bitmap] as unknown as Bm[];
    f.layers[1]!.offer(pa);
    f.layers[2]!.offer(scene);
    copies[3]!.close();
    expect(c.copyPending(f)).toBe(false);
    st.lost = true;
    expect(c.copyPending(f)).toBe(true);
    const tags = (i: number) =>
      [...f.layers[i]!.stacks, f.layers[i]!.queued].flatMap((s) =>
        [s.bitmap, s.over].filter((x) => x).map((x) => (x as unknown as Bm).tag),
      );
    expect(tags(1)).toContain('a');
    expect(tags(2)).toEqual(expect.arrayContaining(['base', 'over']));
    expect([...tags(1), ...tags(2)].some((t) => t.startsWith('gpu-'))).toBe(false);
    expect(copies.map((x) => x.closed)).toEqual([true, true, true, true]);
    expect([a.closed, base.closed, over.closed, gone.closed]).toEqual([false, false, false, true]);
    expect(c.keptOriginals()).toBe(0);
    // No more copies: content arrives and is held as it came; nothing to redraw again.
    const n = bm('new');
    const pn: StackContent<ImageBitmap> = { key: 'n', kind: SRC_BITMAP, bitmap: n as unknown as ImageBitmap };
    c.adopt(pn);
    expect(pn.bitmap).toBe(n);
    expect(c.copyPending(f)).toBe(false);
    expect(st.copies).toEqual(['a', 'base', 'over', 'gone']);
  });

  it('gives the memory bitmaps back before another compositor takes the layers, and goes on copying', () => {
    const { st, up } = uploader();
    st.ready = true;
    const c = new Canvas2DCompositor(canvas, W, H, { fence: null, upload: up });
    const f = inputs();
    const a = bm('a');
    const pa: StackContent<ImageBitmap> = { key: 'a', kind: SRC_BITMAP, bitmap: a as unknown as ImageBitmap };
    c.adopt(pa);
    const copy = pa.bitmap as unknown as Bm;
    f.layers[1]!.offer(pa);
    c.giveBack(f);
    expect(f.layers[1]!.holdsBitmap(a as unknown as ImageBitmap)).toBe(true);
    expect([copy.closed, a.closed]).toEqual([true, false]);
    expect(c.keptOriginals()).toBe(0);
    const b = bm('b');
    const pb: StackContent<ImageBitmap> = { key: 'b', kind: SRC_BITMAP, bitmap: b as unknown as ImageBitmap };
    c.adopt(pb);
    expect((pb.bitmap as unknown as Bm).tag).toBe('gpu-b');
  });
});

describe('the switches (close-016 leak)', () => {
  it('ship on: GPU_FENCE_ON and GPU_UPLOAD_ON', () => {
    expect(GPU_FENCE_ON).toBe(true);
    expect(GPU_UPLOAD_ON).toBe(true);
  });

  it('gpuAssistFor makes a fence and an uploader by default, and neither when each is turned off', () => {
    const made: string[] = [];
    const make = {
      fence: () => {
        made.push('fence');
        return {} as GpuFence;
      },
      upload: (w: number, h: number) => {
        made.push(`upload ${w}x${h}`);
        return {} as GpuUpload;
      },
    };
    const cv = { width: 1920, height: 1080 } as OffscreenCanvas;
    const on = gpuAssistFor(cv, {}, make);
    expect(on.fence).not.toBeNull();
    expect(on.upload).not.toBeNull();
    expect(on.side).not.toBeNull();
    const off = gpuAssistFor(cv, { gpuFence: false, gpuUpload: false }, make);
    expect(off).toEqual({ fence: null, upload: null, side: null });
    // close-016 r14: the uploader is made at the size the window's pictures arrive at (1920 wide at most).
    gpuAssistFor(cv, { gpuFence: false, width: 3840, height: 2160 }, make);
    expect(made).toEqual(['fence', 'upload 1920x1080', 'fence', 'upload 1920x1080']);
  });
});
