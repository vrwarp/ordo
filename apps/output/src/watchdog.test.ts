import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  FRESH_SILENT_MS,
  HEARTBEAT_MISS_MS,
  JOB_HARD_LIMIT_MS,
  PING_CONFIRM_MS,
  freshSilentLimitMs,
  silentLimitMs,
} from './picture-contract.ts';
import {
  type WatchdogEvent,
  type WatchdogState,
  WATCHDOG_RESPAWN_MAX,
  WATCHDOG_RESPAWN_WINDOW_MS,
  initial,
  judge,
  pingOutcome,
  picturesAllowed,
  step,
} from './watchdog.ts';

const run = (s: WatchdogState, evs: WatchdogEvent[]) => evs.reduce(step, s);
/** Generation 1 watched, a beat at t0, warm (a job of it ended at t0, Q139), one live job sent and started at t0 (O15). */
const armed = (t0 = 0) =>
  run(initial(1), [
    { e: 'watch', gen: 1 },
    { e: 'beat', gen: 1, at: t0 },
    { e: 'jobEnd', gen: 1, at: t0 },
    { e: 'jobStart', key: 'k', gen: 1, now: t0 },
    { e: 'liveStart', key: 'k', now: t0 },
  ]);
/** The same, but FRESH: no job of generation 1 has ended (Q139). */
const armedFresh = (t0 = 0) =>
  run(initial(1), [
    { e: 'watch', gen: 1 },
    { e: 'beat', gen: 1, at: t0 },
    { e: 'jobStart', key: 'k', gen: 1, now: t0 },
    { e: 'liveStart', key: 'k', now: t0 },
  ]);
const q = (
  now: number,
  o: Partial<{ linkGapMs: number; deferred: boolean; liveCueShown: boolean }> = {},
) => ({
  now,
  linkGapMs: 0,
  deferred: false,
  liveCueShown: false,
  ...o,
});
const beats = (s: WatchdogState, from: number, to: number, every = 40) => {
  let x = s;
  for (let t = from; t <= to; t += every) x = step(x, { e: 'beat', gen: x.gen, at: t });
  return x;
};
/** A stall at `t`: respawn, then the new generation watched, beating and armed again. */
const stallAndRespawn = (s: WatchdogState, t: number) => {
  const j = judge(s, q(t));
  const next = run(j.state, [
    { e: 'respawned', now: t },
    { e: 'watch', gen: s.gen + 1 },
    { e: 'beat', gen: s.gen + 1, at: t + 1 },
    { e: 'jobEnd', gen: s.gen + 1, at: t + 1 },
    { e: 'jobStart', key: 'k', gen: s.gen + 1, now: t + 1 },
    { e: 'liveStart', key: 'k', now: t + 1 },
  ]);
  return { j, next };
};

describe('B1 asset-worker watchdog verdict (guidance 60, O4)', () => {
  it('is idle without a live job, however long the silence', () => {
    const s = run(initial(1), [
      { e: 'watch', gen: 1 },
      { e: 'beat', gen: 1, at: 0 },
    ]);
    expect(judge(s, q(10_000))).toMatchObject({ verdict: 'idle', action: 'none' });
  });

  it('Q139: a generation that never beats at birth is SILENT at its fresh grace from its watch, not before (review ordering-2)', () => {
    const s = run(initial(1), [
      { e: 'watch', gen: 1, at: 1000 },
      { e: 'liveStart', key: 'k', now: 1010 },
    ]);
    expect(judge(s, q(1000 + FRESH_SILENT_MS - 1)).verdict).toBe('ok');
    const j = judge(s, q(1000 + FRESH_SILENT_MS));
    expect(j.verdict).toBe('silent');
    expect(j.action).toBe('respawn');
    expect(j.fresh).toBe(true);
    // at 3840x2160 the grace is 1600 (Q145)
    const s4 = run(initial(1, silentLimitMs(3840, 2160), freshSilentLimitMs(3840, 2160)), [
      { e: 'watch', gen: 1, at: 0 },
      { e: 'liveStart', key: 'k', now: 0 },
    ]);
    expect(judge(s4, q(1599)).verdict).toBe('ok');
    expect(judge(s4, q(1600)).verdict).toBe('silent');
  });

  it('Q144: SILENT at 160 ms without a beat, not at 159 (a warm generation)', () => {
    const s = armed(0);
    expect(HEARTBEAT_MISS_MS).toBe(160);
    expect(judge(s, q(159)).verdict).toBe('ok');
    expect(judge(s, q(160))).toMatchObject({
      verdict: 'silent',
      action: 'respawn',
      forMs: 160,
      flipStandin: true,
    });
  });

  it('Q143, Q144: the warm SILENT limit scales with the window: 160 x max(1, w x h / (1920 x 1080)), capped at 400', () => {
    expect(silentLimitMs(1920, 1080)).toBe(HEARTBEAT_MISS_MS);
    expect(silentLimitMs(1280, 720)).toBe(HEARTBEAT_MISS_MS);
    expect(silentLimitMs(2560, 1440)).toBeCloseTo((160 * 2560 * 1440) / (1920 * 1080), 9);
    expect(silentLimitMs(2560, 1440).toFixed(1)).toBe('284.4');
    expect(silentLimitMs(3840, 2160)).toBe(JOB_HARD_LIMIT_MS);
    expect(silentLimitMs(7680, 4320)).toBe(JOB_HARD_LIMIT_MS);
    // a size not known (or nonsense) is judged as 1080, never as no limit
    for (const [w, h] of [
      [Number.NaN, 1080],
      [0, 0],
      [-1, 1080],
      [Number.POSITIVE_INFINITY, 1080],
    ] as const)
      expect(silentLimitMs(w, h), `${w}x${h}`).toBe(HEARTBEAT_MISS_MS);
  });

  it('Q143, Q144: a 2560x1440 window is SILENT at its scaled limit (284.4 ms), a 3840 window at 400; `watch` keeps the limit; a fresh grace not given is 400', () => {
    const lim = silentLimitMs(2560, 1440);
    const at = (silentMs: number, fresh = false) =>
      run(initial(1, silentMs), [
        { e: 'watch', gen: 1 },
        { e: 'beat', gen: 1, at: 0 },
        ...(fresh ? [] : [{ e: 'jobEnd', gen: 1, at: 0 } as const]),
        { e: 'liveStart', key: 'k', now: 0 },
      ]);
    expect(judge(at(lim), q(284)).verdict).toBe('ok');
    expect(judge(at(lim), q(285))).toMatchObject({ verdict: 'silent', action: 'respawn' });
    const k4 = at(silentLimitMs(3840, 2160));
    // beats until 0 only: at 399 neither SILENT (400) nor HUNG (400)
    expect(judge(k4, q(399)).verdict).toBe('ok');
    expect(judge(k4, q(400)).verdict).toBe('silent');
    // a respawned generation of the same window keeps the window's limit
    const next = step(at(lim), { e: 'watch', gen: 2 });
    expect(next.silentMs).toBe(lim);
    // fresh, no grace given: FRESH_SILENT_MS (400); the window's own grace is Q145's case below
    expect(judge(at(lim, true), q(399)).verdict).toBe('ok');
    expect(judge(at(lim, true), q(400))).toMatchObject({ verdict: 'silent', fresh: true });
    // the default is the 1080 limit
    expect(initial(1).silentMs).toBe(HEARTBEAT_MISS_MS);
  });

  it('Q145: the fresh grace scales with the window: 400 x max(1, w x h / (1920 x 1080)), not capped (1600 at 3840x2160)', () => {
    expect(freshSilentLimitMs(1920, 1080)).toBe(FRESH_SILENT_MS);
    expect(freshSilentLimitMs(1280, 720)).toBe(FRESH_SILENT_MS);
    expect(freshSilentLimitMs(2560, 1440).toFixed(1)).toBe('711.1');
    expect(freshSilentLimitMs(3840, 2160)).toBe(1600);
    expect(freshSilentLimitMs(7680, 4320)).toBe(6400);
    for (const [w, h] of [
      [Number.NaN, 1080],
      [0, 0],
      [-1, 1080],
      [Number.POSITIVE_INFINITY, 1080],
    ] as const)
      expect(freshSilentLimitMs(w, h), `${w}x${h}`).toBe(FRESH_SILENT_MS);
  });

  it('Q145: a fresh 3840 generation is SILENT at 1600 ms, not at 1599; its first job end brings the warm 400; `watch` keeps both limits', () => {
    const k4 = initial(1, silentLimitMs(3840, 2160), freshSilentLimitMs(3840, 2160));
    expect(k4.freshMs).toBe(1600);
    const fresh = run(k4, [
      { e: 'watch', gen: 1 },
      { e: 'beat', gen: 1, at: 0 },
      { e: 'liveStart', key: 'k', now: 0 },
    ]);
    // no job started: HUNG is not judged (O15), so only SILENT can speak
    expect(judge(fresh, q(1599)).verdict).toBe('ok');
    expect(judge(fresh, q(1600))).toMatchObject({ verdict: 'silent', fresh: true, forMs: 1600 });
    // the grace holds only until the generation's first job ends
    const warm = step(beats(fresh, 0, 1000), { e: 'jobEnd', gen: 1, at: 1000 });
    expect(judge(warm, q(1399)).verdict).toBe('ok');
    expect(judge(warm, q(1400))).toMatchObject({ verdict: 'silent', fresh: false, forMs: 400 });
    // a respawned generation of the same window is fresh again, with the same grace
    const next = step(warm, { e: 'watch', gen: 2 });
    expect(next.freshMs).toBe(1600);
    expect(next.silentMs).toBe(400);
    expect(initial(1).freshMs).toBe(FRESH_SILENT_MS);
  });

  it('O15: a live job the worker has not started is not counted: beats for 2 s, never HUNG; SILENT is still judged', () => {
    let s = run(initial(1), [
      { e: 'watch', gen: 1 },
      { e: 'beat', gen: 1, at: 0 },
      { e: 'jobEnd', gen: 1, at: 0 },
      { e: 'liveStart', key: 'k', now: 0 },
    ]);
    expect(judge(beats(s, 0, 2000), q(2000)).verdict).toBe('ok');
    // no beat at all: SILENT at the window's limit, started or not (a frozen thread starts nothing)
    expect(judge(s, q(159)).verdict).toBe('ok');
    expect(judge(s, q(160)).verdict).toBe('silent');
    // started at 300: HUNG counts from the start, 400 later
    s = step(beats(s, 0, 2000), { e: 'jobStart', key: 'k', gen: 1, now: 300 });
    expect(judge(s, q(699)).verdict).toBe('ok');
    expect(judge(s, q(700))).toMatchObject({ verdict: 'hung', forMs: 400 });
  });

  it('Q145 with O4: HUNG is "beats but no progress": a fresh generation in one long turn (no beat) is judged by its grace, not by HUNG at 400', () => {
    const k4 = run(initial(1, silentLimitMs(3840, 2160), freshSilentLimitMs(3840, 2160)), [
      { e: 'watch', gen: 1 },
      { e: 'beat', gen: 1, at: 0 },
      { e: 'jobStart', key: 'k', gen: 1, now: 0 },
      { e: 'liveStart', key: 'k', now: 0 },
    ]);
    // the started live job's thread is away (no beat, no progress): not HUNG at 400, SILENT at the grace (1600)
    expect(judge(k4, q(400)).verdict).toBe('ok');
    expect(judge(k4, q(1599)).verdict).toBe('ok');
    expect(judge(k4, q(1600))).toMatchObject({ verdict: 'silent', fresh: true });
    // beats arrive but the live job makes no progress: HUNG at 400, unchanged
    expect(judge(beats(k4, 0, 400), q(399)).verdict).toBe('ok');
    expect(judge(beats(k4, 0, 400), q(400))).toMatchObject({ verdict: 'hung', forMs: 400, fresh: true });
    // the turn ends with the live job's progress and beats again: judged from that progress
    const back = run(k4, [
      { e: 'liveWork', gen: 1, at: 1000 },
      { e: 'beat', gen: 1, at: 1000 },
    ]);
    expect(judge(beats(back, 1000, 1400), q(1399)).verdict).toBe('ok');
    expect(judge(beats(back, 1000, 1400), q(1400)).verdict).toBe('hung');
    // a warm generation is unchanged: a silent thread is SILENT at its limit
    const warm = step(k4, { e: 'jobEnd', gen: 1, at: 0 });
    expect(judge(warm, q(400))).toMatchObject({ verdict: 'silent', fresh: false });
  });

  it('O15: a job that ended is not counted, even when it is named live after its end (a rerank of a finished job)', () => {
    let s = run(initial(1), [
      { e: 'watch', gen: 1 },
      { e: 'beat', gen: 1, at: 0 },
      { e: 'jobStart', key: 'p', gen: 1, now: 0 },
      { e: 'jobStop', key: 'p', gen: 1, at: 20 },
      { e: 'liveStart', key: 'p', now: 30 },
    ]);
    s = beats(s, 0, 2000);
    expect(judge(s, q(2000)).verdict).toBe('ok');
    // started, then named live, then ended: counted only while it ran
    let u = run(initial(1), [
      { e: 'watch', gen: 1 },
      { e: 'beat', gen: 1, at: 0 },
      { e: 'jobStart', key: 'p', gen: 1, now: 0 },
      { e: 'liveStart', key: 'p', now: 100 },
    ]);
    u = beats(u, 0, 2000);
    expect(judge(u, q(500)).verdict).toBe('hung');
    u = step(u, { e: 'jobStop', key: 'p', gen: 1, at: 450 });
    expect(judge(u, q(2000)).verdict).toBe('ok');
    // a start or stop of another generation is not this one's
    const v = run(initial(1), [
      { e: 'watch', gen: 1 },
      { e: 'beat', gen: 1, at: 0 },
      { e: 'jobStart', key: 'p', gen: 0, now: 0 },
      { e: 'liveStart', key: 'p', now: 0 },
    ]);
    expect(judge(beats(v, 0, 2000), q(2000)).verdict).toBe('ok');
    // a new generation forgets what the old one started
    const w = step(step(u, { e: 'jobStart', key: 'p', gen: 1, now: 1000 }), { e: 'watch', gen: 2 });
    expect(w.started).toEqual([]);
  });

  it('one late beat is no stall', () => {
    const s = step(armed(0), { e: 'beat', gen: 1, at: 110 });
    expect(judge(s, q(131)).verdict).toBe('ok');
  });

  it('beats alone for 2 s with a live job: HUNG at 400 ms, not before (a beat is not progress)', () => {
    const s = beats(armed(0), 0, 2000);
    expect(judge(s, q(399)).verdict).toBe('ok');
    expect(judge(s, q(400))).toMatchObject({ verdict: 'hung', action: 'respawn', forMs: 400 });
  });

  it('live progress restarts the HUNG clock (a rising liveWork in a beat counts)', () => {
    let s = beats(armed(0), 0, 2000);
    s = step(s, { e: 'liveWork', gen: 1, at: 390 });
    expect(judge(s, q(789)).verdict).toBe('ok');
    expect(judge(s, q(790)).verdict).toBe('hung');
    let u = beats(armed(0), 0, 2000);
    u = step(u, { e: 'beat', gen: 1, at: 390, liveWork: 1 });
    expect(judge(u, q(789)).verdict).toBe('ok');
  });

  it('a healthy 900 ms cold job with slices is never stalled', () => {
    let s = armed(0);
    for (let t = 0; t <= 900; t += 10) {
      if (t % 40 === 0) s = step(s, { e: 'beat', gen: 1, at: t });
      if (t % 150 === 0) s = step(s, { e: 'liveWork', gen: 1, at: t });
      expect(judge(s, q(t)).verdict, String(t)).toBe('ok');
    }
  });

  it('the HUNG clock starts at arming; SILENT is not reset by arming', () => {
    let s = run(initial(1), [
      { e: 'watch', gen: 1 },
      { e: 'beat', gen: 1, at: 0 },
    ]);
    s = beats(s, 0, 5400);
    s = step(s, { e: 'jobStart', key: 'k', gen: 1, now: 4000 });
    s = step(s, { e: 'liveStart', key: 'k', now: 5000 });
    expect(judge(s, q(5100)).verdict).toBe('ok');
    expect(judge(s, q(5400)).verdict).toBe('hung');
    const u = run(initial(1), [
      { e: 'watch', gen: 1 },
      { e: 'beat', gen: 1, at: 0 },
      { e: 'jobEnd', gen: 1, at: 0 },
      { e: 'jobStart', key: 'k', gen: 1, now: 1000 },
      { e: 'liveStart', key: 'k', now: 1000 },
    ]);
    expect(judge(u, q(1000)).verdict).toBe('silent');
  });

  it("is judged on the beat's own time, which never moves back", () => {
    const s = step(armed(0), { e: 'beat', gen: 1, at: 190 });
    expect(judge(s, q(200)).verdict).toBe('ok');
    const u = step(armed(0), { e: 'beat', gen: 1, at: 0 });
    expect(judge(u, q(200)).verdict).toBe('silent');
    const w = run(armed(0), [
      { e: 'beat', gen: 1, at: 100 },
      { e: 'beat', gen: 1, at: 60 },
    ]);
    expect(w.lastBeatAt).toBe(100);
  });

  it("defers once for the link's own lag, then judges", () => {
    const s = armed(0);
    expect(judge(s, q(200, { linkGapMs: 20 }))).toMatchObject({ verdict: 'defer', action: 'recheck' });
    expect(judge(s, q(200, { linkGapMs: 19 })).verdict).toBe('silent');
    expect(judge(s, q(200, { linkGapMs: 500, deferred: true })).verdict).toBe('silent');
    // the beats queued while the link was away were read before the re-check
    const later = step(s, { e: 'beat', gen: 1, at: 190 });
    expect(judge(later, q(200, { linkGapMs: 500, deferred: true })).verdict).toBe('ok');
  });

  it("is not judged before the generation's first beat, and ignores an older generation's beats", () => {
    let s = run(armed(0), [
      { e: 'watch', gen: 2 },
      { e: 'liveStart', key: 'k', now: 0 },
      { e: 'beat', gen: 1, at: 500 },
    ]);
    expect(s.firstBeatAt).toBeNull();
    expect(judge(s, q(600)).verdict).toBe('ok');
    s = run(s, [
      { e: 'beat', gen: 2, at: 600 },
      { e: 'liveWork', gen: 2, at: 600 },
      { e: 'jobEnd', gen: 1, at: 600 },
    ]);
    // generation 2 is fresh: an older generation's job end does not warm it (Q139)
    expect(s.warmAt).toBeNull();
    expect(judge(s, q(720)).verdict).toBe('ok');
    expect(judge(s, q(1000)).verdict).toBe('silent');
    s = step(s, { e: 'jobEnd', gen: 2, at: 610 });
    expect(judge(s, q(759)).verdict).toBe('ok');
    expect(judge(s, q(760)).verdict).toBe('silent');
  });

  it('`watch` resets judging and keeps the budget', () => {
    const s = run(armed(0), [
      { e: 'respawned', now: 100 },
      { e: 'watch', gen: 2 },
    ]);
    expect(s.respawns).toEqual([100]);
    expect(s.firstBeatAt).toBeNull();
    expect(s.warmAt).toBeNull();
    expect(s.gen).toBe(2);
  });

  it('Q139: a fresh generation is SILENT at 400 ms (FRESH_SILENT_MS), not at 160 or 399; caught at 400 if it never beats again', () => {
    const s = armedFresh(0);
    expect(FRESH_SILENT_MS).toBe(JOB_HARD_LIMIT_MS);
    expect(judge(s, q(160)).verdict).toBe('ok');
    expect(judge(s, q(399)).verdict).toBe('ok');
    expect(judge(s, q(400))).toMatchObject({
      verdict: 'silent',
      action: 'respawn',
      forMs: 400,
      fresh: true,
      flipStandin: true,
    });
  });

  it('Q139: the first job end warms the generation: 160 ms from then on; a cancelled end is not sent as one', () => {
    let s = beats(armedFresh(0), 0, 200);
    expect(judge(s, q(330)).verdict).toBe('ok');
    s = step(s, { e: 'jobEnd', gen: 1, at: 210 });
    expect(s.warmAt).toBe(210);
    expect(judge(s, q(359)).verdict).toBe('ok');
    expect(judge(s, q(360))).toMatchObject({ verdict: 'silent', fresh: false, forMs: 160 });
    // a later job end never moves warmAt
    expect(step(s, { e: 'jobEnd', gen: 1, at: 500 }).warmAt).toBe(210);
  });

  it('Q139: a respawned generation is fresh again; HUNG is unchanged on a fresh generation', () => {
    const r = stallAndRespawn(armed(0), 200);
    expect(r.j.verdict).toBe('silent');
    const fresh = run(r.j.state, [
      { e: 'respawned', now: 200 },
      { e: 'watch', gen: 2 },
      { e: 'beat', gen: 2, at: 201 },
      { e: 'jobStart', key: 'k', gen: 2, now: 201 },
      { e: 'liveStart', key: 'k', now: 201 },
    ]);
    expect(judge(fresh, q(201 + 399)).verdict).toBe('ok');
    expect(judge(fresh, q(201 + 400)).verdict).toBe('silent');
    // beats keep coming, no progress: HUNG at 400 as on a warm generation
    const hung = beats(fresh, 201, 1000);
    expect(judge(hung, q(600)).verdict).toBe('ok');
    expect(judge(hung, q(601))).toMatchObject({ verdict: 'hung', fresh: true, forMs: 400 });
  });

  it('O11: the longest beat gap of a generation, fresh and warm apart (a gap is fresh if it began before the first job end)', () => {
    let s = run(initial(1), [{ e: 'watch', gen: 1 }]);
    s = run(s, [
      { e: 'beat', gen: 1, at: 0 },
      { e: 'beat', gen: 1, at: 150 }, // fresh gap 150
      { e: 'beat', gen: 1, at: 190 },
      { e: 'jobEnd', gen: 1, at: 200 }, // warm from 200: the gap 190-260 began before it
      { e: 'beat', gen: 1, at: 260 }, // fresh gap 70 (not a new max)
      { e: 'beat', gen: 1, at: 300 }, // warm gap 40
      { e: 'beat', gen: 1, at: 390 }, // warm gap 90
      { e: 'beat', gen: 1, at: 380 }, // out of order: no gap
      { e: 'beat', gen: 2, at: 900 }, // another generation: ignored
    ]);
    expect([s.maxGapFresh, s.maxGapWarm]).toEqual([150, 90]);
    // a new generation starts from zero
    s = step(s, { e: 'watch', gen: 2 });
    expect([s.maxGapFresh, s.maxGapWarm]).toEqual([0, 0]);
  });

  it('budget: two respawns a window, the third stall turns pictures off until the oldest is a window old', () => {
    let s = armed(0);
    const actions: string[] = [];
    for (const t of [1000, 10_000, 20_000]) {
      const r = stallAndRespawn(beats(s, s.lastBeatAt, t - 200), t);
      actions.push(r.j.action);
      if (r.j.action === 'respawn') s = r.next;
      else s = r.j.state;
    }
    expect(actions).toEqual(['respawn', 'respawn', 'picturesOff']);
    expect(s.offUntil).toBe(1000 + WATCHDOG_RESPAWN_WINDOW_MS);
    expect(picturesAllowed(s, 30_000)).toBe(false);
    // while off: no kill, the verdict is still given
    expect(judge(s, q(30_000))).toMatchObject({ verdict: 'silent', action: 'none' });
    // the window empties: pictures back, a fresh stall respawns (the 1000 respawn left the window)
    expect(picturesAllowed(s, 61_000)).toBe(true);
    expect(judge(s, q(61_000)).action).toBe('respawn');
  });

  it('respawns older than the window do not count', () => {
    const s = run(armed(0), [
      { e: 'respawned', now: 0 },
      { e: 'respawned', now: 61_000 },
    ]);
    expect(judge(s, q(62_000)).action).toBe('respawn');
  });

  it('never flips the stand-in over a live cue already shown; flips it otherwise, also when pictures go off', () => {
    expect(judge(armed(0), q(200, { liveCueShown: true }))).toMatchObject({
      action: 'respawn',
      flipStandin: false,
    });
    const s = run(armed(0), [
      { e: 'respawned', now: 10 },
      { e: 'respawned', now: 20 },
    ]);
    expect(judge(s, q(200))).toMatchObject({ action: 'picturesOff', flipStandin: true });
  });

  it('the last live job ending disarms; one of two ending keeps it armed', () => {
    const s = step(armed(0), { e: 'liveEnd', key: 'k', gen: 1, at: 10 });
    expect(judge(s, q(10_000)).verdict).toBe('idle');
    let u = run(armed(0), [
      { e: 'jobStart', key: 'b', gen: 1, now: 0 },
      { e: 'liveStart', key: 'b', now: 0 },
    ]);
    u = beats(step(u, { e: 'liveEnd', key: 'k', gen: 1, at: 300 }), 0, 1000);
    expect(judge(u, q(699)).verdict).toBe('ok');
    expect(judge(u, q(700)).verdict).toBe('hung');
  });

  it('a non-live job never moves the HUNG clock (only liveWork, a live end, a rising liveWork)', () => {
    let s = beats(armed(0), 0, 1000);
    s = step(s, { e: 'liveEnd', key: 'unknown', gen: 1, at: 390 });
    s = step(s, { e: 'beat', gen: 1, at: 390, liveWork: 0 });
    expect(judge(s, q(400)).verdict).toBe('hung');
  });

  it('is pure: no clock, no timer, input never mutated', () => {
    const src = readFileSync(new URL('./watchdog.ts', import.meta.url), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');
    expect(src).not.toMatch(/Date\.now|performance|setTimeout|setInterval/);
    const s = Object.freeze({ ...armed(0), live: Object.freeze(['k']), respawns: Object.freeze([10, 20]) });
    expect(() => judge(s, q(200))).not.toThrow();
    expect(judge(s, q(200))).toEqual(judge(s, q(200)));
  });

  it("stays below the Supervisor's restart budget", () => {
    expect(WATCHDOG_RESPAWN_MAX).toBe(2);
    expect(WATCHDOG_RESPAWN_WINDOW_MS).toBe(60_000);
    // packages/client isolation.ts: the Supervisor's default budget is 5 restarts a minute (restated here).
    expect(WATCHDOG_RESPAWN_MAX).toBeLessThan(5);
  });
});

describe('B1 watchdog Q146: a ping before a verdict acts (owner, 2026-12-05)', () => {
  /** A verdict at `t` pinged: the state the link keeps while it waits (judge's own state is NOT adopted). */
  const pinged = (s: WatchdogState, t: number, seq = 1) => {
    const j = judge(s, q(t));
    expect(['silent', 'hung']).toContain(j.verdict);
    return step(s, { e: 'ping', why: j.verdict as 'silent' | 'hung', seq, now: t });
  };

  it('PING_CONFIRM_MS is 400 (owner)', () => {
    expect(PING_CONFIRM_MS).toBe(400);
  });

  it('SILENT: nothing from the generation for 400 ms confirms; 399 ms waits', () => {
    const s = pinged(armed(0), 160);
    expect(s.ping).toMatchObject({ why: 'silent', seq: 1, sentAt: 160 });
    expect(pingOutcome(s, 559)).toEqual({ outcome: 'wait' });
    expect(pingOutcome(s, 560)).toEqual({ outcome: 'confirmed' });
    // the budget is untouched by a verdict that only pinged
    expect(s.respawns).toEqual([]);
  });

  it('SILENT: any message of the current generation in the window cancels (a delayed beat, a pong, a span)', () => {
    for (const what of ['beat', 'pong', 'span', 'report'] as const) {
      const s = step(pinged(armed(0), 160), { e: 'heard', gen: 1, what });
      expect(pingOutcome(s, 300), what).toEqual({ outcome: 'cancelled', by: what });
    }
    // an older generation's message cancels nothing
    const old = step(pinged(armed(0), 160), { e: 'heard', gen: 0, what: 'beat' });
    expect(pingOutcome(old, 560)).toEqual({ outcome: 'confirmed' });
  });

  it('HUNG: a beat or any other message does not cancel; progress of the live job does', () => {
    const s = pinged(beats(armed(0), 0, 2000), 400);
    expect(s.ping?.why).toBe('hung');
    const beat = step(step(s, { e: 'beat', gen: 1, at: 420 }), { e: 'heard', gen: 1, what: 'beat' });
    expect(pingOutcome(beat, 799)).toEqual({ outcome: 'wait' });
    expect(pingOutcome(beat, 800)).toEqual({ outcome: 'confirmed' });
    const work = step(s, { e: 'liveWork', gen: 1, at: 380 });
    expect(pingOutcome(work, 450)).toEqual({ outcome: 'cancelled', by: 'progress' });
    const rose = step(s, { e: 'beat', gen: 1, at: 430, liveWork: 1 });
    expect(pingOutcome(rose, 450)).toEqual({ outcome: 'cancelled', by: 'progress' });
    const ended = step(s, { e: 'jobStop', key: 'k', gen: 1, at: 440 });
    expect(pingOutcome(ended, 450)).toEqual({ outcome: 'cancelled', by: 'progress' });
  });

  it('HUNG: a pong naming the live job running with recent progress cancels; stale progress or another job does not', () => {
    const s = pinged(beats(armed(0), 0, 2000), 400);
    const pong = (running: { key: string; lastWorkAt: number }[], at = 450) =>
      step(s, {
        e: 'pong',
        gen: 1,
        seq: 1,
        at,
        running: running.map((r) => ({ ...r, job: 1, role: 'live' as const })),
      });
    expect(pingOutcome(pong([{ key: 'k', lastWorkAt: 300 }]), 460)).toEqual({
      outcome: 'cancelled',
      by: 'pong',
    });
    // the job's last progress is 400 ms or more before the pong: still hung (a decode that never settles)
    expect(pingOutcome(pong([{ key: 'k', lastWorkAt: 50 }]), 460)).toEqual({ outcome: 'wait' });
    expect(pingOutcome(pong([{ key: 'k', lastWorkAt: 50 }]), 800)).toEqual({ outcome: 'confirmed' });
    // another job running is not the live job's progress
    expect(pingOutcome(pong([{ key: 'other', lastWorkAt: 449 }]), 800)).toEqual({ outcome: 'confirmed' });
    // the pong restarts the HUNG clock at the job's progress it reported
    const c = step(pong([{ key: 'k', lastWorkAt: 300 }]), { e: 'pingEnd', now: 460, cancelled: true });
    expect(c.ping).toBeNull();
    expect(judge(c, q(699)).verdict).toBe('ok');
    expect(judge(c, q(700)).verdict).toBe('hung');
  });

  it('SILENT: a pong also tells the link the thread turns (cancels), but is not a beat for O11', () => {
    const s = step(step(pinged(armed(0), 160), { e: 'pong', gen: 1, seq: 1, at: 300, running: [] }), {
      e: 'heard',
      gen: 1,
      what: 'pong',
    });
    expect(pingOutcome(s, 310)).toEqual({ outcome: 'cancelled', by: 'pong' });
    expect(s.maxGapWarm).toBe(0);
  });

  it('after a cancelled SILENT ping, SILENT counts from the cancel at the earliest (one message never starts a ping loop)', () => {
    let s = step(pinged(armed(0), 160), { e: 'heard', gen: 1, what: 'span' });
    s = step(s, { e: 'pingEnd', now: 200, cancelled: true });
    expect(judge(s, q(359)).verdict).toBe('ok');
    expect(judge(s, q(360)).verdict).toBe('silent');
    // a confirmed one leaves the clock as it was
    const c = step(pinged(armed(0), 160), { e: 'pingEnd', now: 560, cancelled: false });
    expect(judge(c, q(560)).verdict).toBe('silent');
  });

  it('a new generation (`watch`) drops a pending ping', () => {
    const s = step(pinged(armed(0), 160), { e: 'watch', gen: 2 });
    expect(s.ping).toBeNull();
  });

  it('the budget counts confirmed verdicts only: pinged verdicts that were cancelled never turn pictures off', () => {
    let s = armed(0);
    for (let i = 0; i < 10; i++) {
      const t = 1000 + i * 1000;
      s = beats(s, s.lastBeatAt, t - 200);
      s = step(pinged(s, t, i + 1), { e: 'heard', gen: 1, what: 'beat' });
      s = step(s, { e: 'pingEnd', now: t + 10, cancelled: true });
    }
    expect(s.respawns).toEqual([]);
    expect(s.offUntil).toBeNull();
    expect(picturesAllowed(s, 11_000)).toBe(true);
  });
});

describe('B1 watchdog Q147: a warm gap that is one one-turn draw (owner, 2026-12-05)', () => {
  it('a draw span that covers the gap but for at most a beat period explains it: maxGapWarm keeps it, maxGapWarmBare leaves it out', () => {
    let s = beats(armed(0), 0, 100, 20);
    s = step(s, { e: 'draw', gen: 1, from: 105, to: 270 });
    s = step(s, { e: 'beat', gen: 1, at: 280 });
    expect(s.maxGapWarm).toBe(180);
    expect(s.maxGapWarmDrawMs).toBe(165);
    expect(s.maxGapWarmBare).toBe(20);
  });

  it('a draw that covers less of the gap (the rest longer than a beat period), or lies outside it, does not', () => {
    let s = beats(armed(0), 0, 100, 20);
    s = step(s, { e: 'draw', gen: 1, from: 105, to: 205 });
    s = step(s, { e: 'beat', gen: 1, at: 280 });
    expect(s.maxGapWarmBare).toBe(180);
    expect(s.maxGapWarmDrawMs).toBeNull();
    let u = beats(armed(0), 0, 100, 20);
    u = step(u, { e: 'draw', gen: 1, from: 50, to: 95 });
    u = step(u, { e: 'beat', gen: 1, at: 280 });
    expect(u.maxGapWarmBare).toBe(180);
    // another generation's draw explains nothing
    let w = beats(armed(0), 0, 100, 20);
    w = step(w, { e: 'draw', gen: 0, from: 105, to: 270 });
    w = step(w, { e: 'beat', gen: 1, at: 280 });
    expect(w.maxGapWarmBare).toBe(180);
  });

  it('the explanation changes no verdict: SILENT is judged as before', () => {
    let s = beats(armed(0), 0, 100, 20);
    s = step(s, { e: 'draw', gen: 1, from: 105, to: 270 });
    expect(judge(s, q(260)).verdict).toBe('silent');
  });
});
