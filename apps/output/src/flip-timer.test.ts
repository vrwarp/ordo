import { describe, expect, it } from 'vitest';
import { FLIP_TIMER_ON, type FlipTimer, flipTimerOn, MAX_CHECK_FRAMES } from './flip-timer.ts';
import { frameLoop } from './render-frame.ts';
import { outputSwitches } from './switches.ts';

/*
 * d/svc item 4c (0.16.0 SS, `FLIP_TIMER_ON`): when a flip is due and the compositor withholds the begin-frame (no rAF
 * callback for more than a frame), the render worker draws that frame from a timer; the withheld rAF that arrives
 * later draws nothing twice. Off (or `?flip=raf`): frames only on rAF (0.15.0).
 */
const FRAME = 16;

function rig(on: boolean) {
  let now = 0;
  const rafs: ((ts: number) => void)[] = [];
  const timers: { at: number; cb: () => void; id: number }[] = [];
  let ids = 0;
  let due = false;
  let hidden = false;
  let frames = 0;
  let checks = 0;
  const timer: FlipTimer = {
    on,
    hidden: () => hidden,
    due: () => {
      checks++;
      return due;
    },
    frameMs: () => FRAME,
    setTimer: (cb, ms) => {
      const id = ++ids;
      timers.push({ at: now + ms, cb, id });
      return id;
    },
    clearTimer: (id) => {
      const i = timers.findIndex((t) => t.id === id);
      if (i >= 0) timers.splice(i, 1);
    },
  };
  const raf = frameLoop(
    () => ({ framesDrawn: frames, framesSkipped: 0 }),
    () => null,
    (cb) => {
      rafs.push(cb);
      return rafs.length;
    },
    0,
    () => now,
    timer,
  );
  // The engine's frame: counts, and asks for the next frame first (as RenderEngine.onFrame does).
  const frame = (_ts: number) => {
    raf(frame);
    frames++;
  };
  raf(frame);
  const advance = (ms: number) => {
    const end = now + ms;
    for (;;) {
      timers.sort((a, b) => a.at - b.at);
      const t = timers[0];
      if (!t || t.at > end) break;
      timers.shift();
      now = t.at;
      t.cb();
    }
    now = end;
  };
  return {
    advance,
    setDue: (d: boolean) => {
      due = d;
    },
    setHidden: (h: boolean) => {
      hidden = h;
    },
    frames: () => frames,
    checks: () => checks,
    timersPending: () => timers.length,
    deliverRaf: (i: number) => rafs[i]!(now),
    rafs,
  };
}

describe('flip timer (FLIP_TIMER_ON)', () => {
  it('is on in this build, and ?flip=raf turns it off per window', () => {
    expect(FLIP_TIMER_ON).toBe(true);
    expect(flipTimerOn({})).toBe(true);
    expect(flipTimerOn({ flip: 'raf' })).toBe(false);
    expect(flipTimerOn({}, false)).toBe(false);
    const q = (s: string) => new URLSearchParams(s);
    expect(outputSwitches(q('flip=raf'), false).drawing).toEqual({ flip: 'raf' });
    expect(outputSwitches(q('flip=timer'), false).refusedValues).toEqual(['flip=timer']);
  });

  it('a due flip whose rAF is withheld is drawn by the timer within a frame and a half; the late rAF draws nothing', () => {
    const r = rig(true);
    r.setDue(true);
    r.advance(FRAME * 1.5);
    expect(r.frames()).toBe(1);
    // The withheld callback of the first request arrives late: nothing drawn twice.
    r.deliverRaf(0);
    expect(r.frames()).toBe(1);
    // The next frame's rAF (asked for by the timer frame) draws as usual.
    r.deliverRaf(1);
    expect(r.frames()).toBe(2);
  });

  it('no flip due: the timer draws nothing and the frame waits for rAF; it draws once a flip comes due', () => {
    const r = rig(true);
    r.advance(FRAME * 3);
    expect(r.frames()).toBe(0);
    r.setDue(true);
    r.advance(FRAME);
    expect(r.frames()).toBe(1);
  });

  it('rAF on time: the timer of that request draws nothing', () => {
    const r = rig(true);
    r.setDue(true);
    r.deliverRaf(0);
    expect(r.frames()).toBe(1);
    r.advance(FRAME * 1.2);
    // The second request's own timer may draw now (its rAF is withheld too), never the first request's twice.
    expect(r.frames()).toBeLessThanOrEqual(2);
    r.deliverRaf(1);
    expect(r.frames()).toBe(2);
  });

  it('review live-8: a request whose rAF never comes (hidden window) stops polling after MAX_CHECK_FRAMES', () => {
    const r = rig(true);
    r.advance(FRAME * MAX_CHECK_FRAMES);
    const checks = r.checks();
    expect(checks).toBeGreaterThan(0);
    expect(r.timersPending()).toBe(0);
    r.advance(FRAME * 1000);
    expect(r.checks()).toBe(checks);
    // A flip that comes due after that waits for the rAF, as in 0.15.0.
    r.setDue(true);
    r.advance(FRAME * 10);
    expect(r.frames()).toBe(0);
    r.deliverRaf(0);
    expect(r.frames()).toBe(1);
  });

  it('review live-8: a hidden window draws no frame from the timer (a frame counted presented is a rAF frame)', () => {
    const r = rig(true);
    r.setHidden(true);
    r.setDue(true);
    r.advance(FRAME * MAX_CHECK_FRAMES * 2);
    expect(r.frames()).toBe(0);
    expect(r.timersPending()).toBe(0);
    // Its rAF, when the compositor gives one, draws as usual.
    r.deliverRaf(0);
    expect(r.frames()).toBe(1);
    // Shown again: the request made while hidden waits for its rAF; the next one's withheld rAF is drawn by the timer.
    r.setHidden(false);
    r.deliverRaf(1);
    expect(r.frames()).toBe(2);
    r.advance(FRAME * 1.5);
    expect(r.frames()).toBe(3);
  });

  it('off: frames only on rAF (0.15.0)', () => {
    const r = rig(false);
    r.setDue(true);
    r.advance(FRAME * 10);
    expect(r.frames()).toBe(0);
    r.deliverRaf(0);
    expect(r.frames()).toBe(1);
  });
});
