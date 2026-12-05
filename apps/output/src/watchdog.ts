import {
  FRESH_SILENT_MS,
  HEARTBEAT_MISS_MS,
  JOB_HARD_LIMIT_MS,
  LAG_METER_MIN_GAP_MS,
  type StallWhy,
} from './picture-contract.ts';

/**
 * B1's asset-worker watchdog verdict (design/29 b1:chain item 4; Q123.a as redefined by Q128.a; O4; guidance 60).
 * Pure: no timers, no clocks, no ports. Every time is monoNow() ms the link passes in; the link owns the timer
 * (one check per HEARTBEAT_MS while a live job is outstanding), the trace and the restart request.
 *
 * - SILENT: no beat of the current generation for the window's limit (`silentMs`: HEARTBEAT_MISS_MS, 120, at
 *   1920x1080, scaled with the window's pixels up to 400 at 3840x2160, owner Q143, `silentLimitMs`), judged on the
 *   beat's own `at` (the worker's clock), never on its receipt. Not reset by arming: a worker already blocked at the GO is caught at once.
 *   A FRESH generation (no job of it has ended yet: `warmAt` null) is judged against FRESH_SILENT_MS (400) instead
 *   (owner Q139): its first draws may run single turns over 120 ms; one that never beats is still caught at 400.
 * - HUNG: beats arrive but no progress of a live job (`AssetBeat.liveWork` rising, a live job's span or report) for
 *   JOB_HARD_LIMIT_MS (400), counted from the later of the last progress and the moment a job first became live.
 *   NOT wall time in flight: a cold fallback that keeps settling decodes is healthy. A beat is never progress.
 * - Judged only while a live-role job is outstanding and only after the generation's first beat (a respawned
 *   worker boots and loads fonts first).
 * - The link's own lag: when the link itself was away for LAG_METER_MIN_GAP_MS or more, the verdict is deferred one
 *   turn so beats queued meanwhile are read first.
 * - Respawn budget (O4, engineering): at most WATCHDOG_RESPAWN_MAX respawns in WATCHDOG_RESPAWN_WINDOW_MS; past it
 *   pictures are off (no kill) until the oldest counted respawn is a window old. It stays below the Supervisor's
 *   own budget (5 restarts a minute, packages/client isolation.ts), so the watchdog never exhausts it.
 * - The stand-in flips on a stall only while the live cue is not shown yet (a correct slide is never replaced).
 */

/** O4: respawns the watchdog may order inside one window. */
export const WATCHDOG_RESPAWN_MAX = 2;
/** O4: the window of the respawn budget. */
export const WATCHDOG_RESPAWN_WINDOW_MS = 60_000;

export type WatchdogState = {
  gen: number;
  /** The warm SILENT limit of this window (Q143, `silentLimitMs`); kept across generations. */
  silentMs: number;
  /** This generation's first beat `at`; null: not judged yet. */
  firstBeatAt: number | null;
  /** The newest beat `at` of this generation (the worker's clock). */
  lastBeatAt: number;
  /** The newest live-job progress `at` (or `liveWork` rising). */
  lastLiveWorkAt: number;
  /** The newest `liveWork` count a beat carried (a rise is progress). */
  liveWork: number;
  /** Keys of the outstanding live-role jobs. */
  live: readonly string[];
  /** When `live` went from empty to one; null while unarmed. */
  armedAt: number | null;
  /** The `at` of this generation's first job end (span end, report); null while the generation is fresh (Q139). */
  warmAt: number | null;
  /** O11: this generation's longest gap between consecutive beats (`at`), fresh and warm apart (0: none yet). */
  maxGapFresh: number;
  maxGapWarm: number;
  /** Respawns this module ordered, within the window. */
  respawns: readonly number[];
  /** Pictures are off until this time (budget spent); null: allowed. */
  offUntil: number | null;
};

export type WatchdogEvent =
  | { e: 'watch'; gen: number }
  | { e: 'beat'; gen: number; at: number; liveWork?: number }
  | { e: 'liveStart'; key: string; now: number }
  | { e: 'liveWork'; gen: number; at: number }
  | { e: 'liveEnd'; key: string; gen: number; at: number }
  /** Any job of the generation ended (not a cancel): the generation is warm from `at` on (Q139). */
  | { e: 'jobEnd'; gen: number; at: number }
  | { e: 'respawned'; now: number };

export type Verdict = 'idle' | 'ok' | 'defer' | StallWhy;

export type Judgement = {
  verdict: Verdict;
  action: 'none' | 'recheck' | 'respawn' | 'picturesOff';
  flipStandin: boolean;
  /** The measured gap (trace 'stall'). */
  forMs: number;
  /** The generation was fresh: SILENT was judged against FRESH_SILENT_MS (Q139). */
  fresh: boolean;
  state: WatchdogState;
};

export function initial(gen: number, silentMs: number = HEARTBEAT_MISS_MS): WatchdogState {
  return {
    gen,
    silentMs,
    firstBeatAt: null,
    lastBeatAt: 0,
    lastLiveWorkAt: 0,
    liveWork: 0,
    warmAt: null,
    maxGapFresh: 0,
    maxGapWarm: 0,
    live: [],
    armedAt: null,
    respawns: [],
    offUntil: null,
  };
}

const prune = (r: readonly number[], now: number) => r.filter((t) => t > now - WATCHDOG_RESPAWN_WINDOW_MS);

export function step(s: WatchdogState, ev: WatchdogEvent): WatchdogState {
  switch (ev.e) {
    case 'watch':
      // A new generation: judging starts over at its first beat; the budget stays. The caller sends the live
      // jobs again (liveStart) after `watch`.
      return { ...initial(ev.gen, s.silentMs), respawns: s.respawns, offUntil: s.offUntil };
    case 'beat': {
      if (ev.gen !== s.gen) return s;
      const rose = ev.liveWork !== undefined && ev.liveWork > s.liveWork;
      // O11: the gap since the previous beat, fresh if it began before the generation's first job end.
      const gap = s.firstBeatAt !== null ? ev.at - s.lastBeatAt : 0;
      const warmGap = s.warmAt !== null && s.warmAt <= s.lastBeatAt;
      return {
        ...s,
        maxGapFresh: !warmGap && gap > s.maxGapFresh ? gap : s.maxGapFresh,
        maxGapWarm: warmGap && gap > s.maxGapWarm ? gap : s.maxGapWarm,
        firstBeatAt: s.firstBeatAt ?? ev.at,
        lastBeatAt: Math.max(s.lastBeatAt, ev.at),
        liveWork: ev.liveWork !== undefined ? Math.max(s.liveWork, ev.liveWork) : s.liveWork,
        lastLiveWorkAt: rose ? Math.max(s.lastLiveWorkAt, ev.at) : s.lastLiveWorkAt,
      };
    }
    case 'liveStart': {
      if (s.live.includes(ev.key)) return s;
      const first = s.live.length === 0;
      return {
        ...s,
        live: [...s.live, ev.key],
        armedAt: first ? ev.now : s.armedAt,
        lastLiveWorkAt: first ? Math.max(s.lastLiveWorkAt, ev.now) : s.lastLiveWorkAt,
      };
    }
    case 'liveWork':
      if (ev.gen !== s.gen) return s;
      return { ...s, lastLiveWorkAt: Math.max(s.lastLiveWorkAt, ev.at) };
    case 'liveEnd': {
      if (ev.gen !== s.gen || !s.live.includes(ev.key)) return s;
      const live = s.live.filter((k) => k !== ev.key);
      return {
        ...s,
        live,
        armedAt: live.length ? s.armedAt : null,
        lastLiveWorkAt: Math.max(s.lastLiveWorkAt, ev.at),
      };
    }
    case 'jobEnd':
      if (ev.gen !== s.gen || s.warmAt !== null) return s;
      return { ...s, warmAt: ev.at };
    case 'respawned':
      return { ...s, respawns: [...prune(s.respawns, ev.now), ev.now] };
  }
}

export function picturesAllowed(s: WatchdogState, now: number): boolean {
  return s.offUntil === null || now >= s.offUntil;
}

export function judge(
  s: WatchdogState,
  q: { now: number; linkGapMs: number; deferred: boolean; liveCueShown: boolean },
): Judgement {
  let state = s;
  if (state.offUntil !== null && q.now >= state.offUntil)
    state = { ...state, offUntil: null, respawns: prune(state.respawns, q.now) };
  const out = (verdict: Verdict, action: Judgement['action'], forMs = 0): Judgement => ({
    verdict,
    action,
    flipStandin: (verdict === 'silent' || verdict === 'hung') && !q.liveCueShown,
    forMs,
    fresh: state.warmAt === null,
    state,
  });
  if (state.live.length === 0) return out('idle', 'none');
  if (state.firstBeatAt === null) return out('ok', 'none');
  const silentFor = q.now - state.lastBeatAt;
  const silentLimit = state.warmAt === null ? FRESH_SILENT_MS : state.silentMs;
  const hungFor = q.now - Math.max(state.lastLiveWorkAt, state.armedAt ?? 0);
  const stalled = silentFor >= silentLimit || hungFor >= JOB_HARD_LIMIT_MS;
  if (!stalled) return out('ok', 'none');
  if (q.linkGapMs >= LAG_METER_MIN_GAP_MS && !q.deferred) return out('defer', 'recheck');
  const why: StallWhy = silentFor >= silentLimit ? 'silent' : 'hung';
  const forMs = why === 'silent' ? silentFor : hungFor;
  if (state.offUntil !== null) return out(why, 'none', forMs);
  const respawns = prune(state.respawns, q.now);
  if (respawns.length < WATCHDOG_RESPAWN_MAX) {
    state = { ...state, respawns };
    return out(why, 'respawn', forMs);
  }
  state = { ...state, respawns, offUntil: respawns[0]! + WATCHDOG_RESPAWN_WINDOW_MS };
  return out(why, 'picturesOff', forMs);
}
