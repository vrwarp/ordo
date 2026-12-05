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
 * - SILENT: no beat of the current generation for the window's limit (`silentMs`: HEARTBEAT_MISS_MS, 160 (Q144), at
 *   1920x1080, scaled with the window's pixels up to 400 at 3840x2160, owner Q143, `silentLimitMs`), judged on the
 *   beat's own `at` (the worker's clock), never on its receipt. Not reset by arming: a worker already blocked at the GO is caught at once.
 *   A FRESH generation (no job of it has ended yet: `warmAt` null) is judged against the window's fresh grace
 *   instead (`freshMs`: FRESH_SILENT_MS, 400, at 1920x1080, scaled with the pixels, 1600 at 3840x2160, not capped;
 *   owner Q139, Q145, `freshSilentLimitMs`): its first draws may run long single turns; one that never beats is
 *   still caught at that grace.
 * - HUNG: beats arrive but no progress of a live job (`AssetBeat.liveWork` rising, a live job's span or report) for
 *   JOB_HARD_LIMIT_MS (400), counted from the later of the last progress and the moment a job first became counted.
 *   "Beats arrive" (O4): the generation beat within its warm limit (`silentMs`); a thread away longer is in one long
 *   turn and SILENT alone judges it, so a fresh generation keeps its Q145 grace through a long first draw.
 *   Counted (O15): a job the link names live AND the worker has started and not ended (its span start, no end or
 *   report since). A picture reranked or queued live without a start is not a live job; one that ended before the
 *   link named it live (a rerank of a finished job, E-arms F2) is not either. SILENT needs no start: a frozen
 *   thread starts nothing, so it is judged while a live job is outstanding, started or not.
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
  /** The fresh grace of this window (Q139, Q145, `freshSilentLimitMs`); kept across generations. */
  freshMs: number;
  /** This generation's first beat `at`; null: not judged yet. */
  firstBeatAt: number | null;
  /** The newest beat `at` of this generation (the worker's clock). */
  lastBeatAt: number;
  /** The newest live-job progress `at` (or `liveWork` rising). */
  lastLiveWorkAt: number;
  /** The newest `liveWork` count a beat carried (a rise is progress). */
  liveWork: number;
  /** Keys of the outstanding live-role jobs (sent, or reranked, live; not ended). SILENT is judged while any. */
  live: readonly string[];
  /** Keys of this generation's jobs the worker started and has not ended (O15). */
  started: readonly string[];
  /** When the counted jobs (`live` and `started`, O15) went from none to one; null while none (HUNG unarmed). */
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
  /** The worker started a job of `key` (its span start, O15). */
  | { e: 'jobStart'; key: string; gen: number; now: number }
  /** The worker ended a job of `key` (span end, cancelled or not; a report; O15). */
  | { e: 'jobStop'; key: string; gen: number; at: number }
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
  /** The generation was fresh: SILENT was judged against the fresh grace (`freshMs`, Q139, Q145). */
  fresh: boolean;
  state: WatchdogState;
};

export function initial(
  gen: number,
  silentMs: number = HEARTBEAT_MISS_MS,
  freshMs: number = FRESH_SILENT_MS,
): WatchdogState {
  return {
    gen,
    silentMs,
    freshMs,
    firstBeatAt: null,
    lastBeatAt: 0,
    lastLiveWorkAt: 0,
    liveWork: 0,
    warmAt: null,
    maxGapFresh: 0,
    maxGapWarm: 0,
    live: [],
    started: [],
    armedAt: null,
    respawns: [],
    offUntil: null,
  };
}

const prune = (r: readonly number[], now: number) => r.filter((t) => t > now - WATCHDOG_RESPAWN_WINDOW_MS);

/** O15: the jobs HUNG judges, live and started. */
const counted = (s: Pick<WatchdogState, 'live' | 'started'>) => s.live.filter((k) => s.started.includes(k));

/** After `live` or `started` changed: arm the HUNG clock at `now` when the counted jobs went from none to one. */
function rearm(prev: WatchdogState, next: WatchdogState, now: number): WatchdogState {
  const was = counted(prev).length > 0;
  const is = counted(next).length > 0;
  if (!is) return { ...next, armedAt: null };
  if (was) return next;
  return { ...next, armedAt: now, lastLiveWorkAt: Math.max(next.lastLiveWorkAt, now) };
}

export function step(s: WatchdogState, ev: WatchdogEvent): WatchdogState {
  switch (ev.e) {
    case 'watch':
      // A new generation: judging starts over at its first beat; the budget stays. The caller sends the live
      // jobs again (liveStart) after `watch`.
      return { ...initial(ev.gen, s.silentMs, s.freshMs), respawns: s.respawns, offUntil: s.offUntil };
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
    case 'liveStart':
      if (s.live.includes(ev.key)) return s;
      return rearm(s, { ...s, live: [...s.live, ev.key] }, ev.now);
    case 'jobStart':
      if (ev.gen !== s.gen || s.started.includes(ev.key)) return s;
      return rearm(s, { ...s, started: [...s.started, ev.key] }, ev.now);
    case 'jobStop': {
      if (ev.gen !== s.gen || !s.started.includes(ev.key)) return s;
      const wasCounted = counted(s).includes(ev.key);
      const next = { ...s, started: s.started.filter((k) => k !== ev.key) };
      // A live job's end is progress (as `liveEnd`).
      if (wasCounted) next.lastLiveWorkAt = Math.max(s.lastLiveWorkAt, ev.at);
      return rearm(s, next, ev.at);
    }
    case 'liveWork':
      if (ev.gen !== s.gen) return s;
      return { ...s, lastLiveWorkAt: Math.max(s.lastLiveWorkAt, ev.at) };
    case 'liveEnd': {
      if (ev.gen !== s.gen || !s.live.includes(ev.key)) return s;
      const next = {
        ...s,
        live: s.live.filter((k) => k !== ev.key),
        lastLiveWorkAt: Math.max(s.lastLiveWorkAt, ev.at),
      };
      return rearm(s, next, ev.at);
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
  const silentLimit = state.warmAt === null ? state.freshMs : state.silentMs;
  // O15: HUNG only while a counted job (live and started) is out. O4: HUNG is "beats but no progress": a thread
  // that has not beaten for the warm limit is in one long turn, judged by SILENT alone (on a fresh generation that
  // is the Q145 grace; on a warm one SILENT's limit is reached first anyway).
  const beating = silentFor < state.silentMs;
  const hungFor =
    state.armedAt === null || !beating ? 0 : q.now - Math.max(state.lastLiveWorkAt, state.armedAt);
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
