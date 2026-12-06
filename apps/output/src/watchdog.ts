import {
  type AssetPong,
  FRESH_SILENT_MS,
  HEARTBEAT_MISS_MS,
  HEARTBEAT_MS,
  JOB_HARD_LIMIT_MS,
  LAG_METER_MIN_GAP_MS,
  PING_CONFIRM_MS,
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
 * - Ping before acting (owner Q146): `judge` gives the verdict; the link then posts a `ping` (event 'ping') and the
 *   verdict acts only when `pingOutcome` says 'confirmed': nothing of the generation for PING_CONFIRM_MS (SILENT),
 *   or no progress of the live job and no pong naming it running with progress within JOB_HARD_LIMIT_MS (HUNG).
 *   Any message of the generation ('heard') cancels a SILENT ping; progress (a live job's work, end, or a rising
 *   `liveWork`) or such a pong cancels a HUNG one. The link adopts `judge`'s state (the budget) only for a confirmed
 *   verdict, so the budget counts confirmed verdicts only. After a cancelled SILENT ping the silence counts from the
 *   cancel at the earliest (`quietFrom`), so one message never starts a ping loop.
 * - Q147 (O11's print): a warm gap is "one known one-turn draw" when the span of one slide, fallback or stand-in
 *   draw of the generation lies in it and covers all of it but at most one beat period (HEARTBEAT_MS): the thread
 *   was in that one turn. `maxGapWarmBare` is the longest warm gap that is not; verdicts are unchanged.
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
  /** When the generation was watched (Q139: a generation that never beats is SILENT from here); null: unknown. */
  watchAt: number | null;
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
  /** Q147: the draw length of the gap that set `maxGapWarm` when it was one one-turn draw; null: bare. */
  maxGapWarmDrawMs: number | null;
  /** Q147: the longest warm gap that is NOT one one-turn draw. */
  maxGapWarmBare: number;
  /** Q147: the newest draw span of this generation (worker clock), to explain the gap its end beat closes. */
  lastDraw: { from: number; to: number } | null;
  /** Q146: the ping the link posted for a verdict, waiting for its outcome; null: none. */
  ping: PingWait | null;
  /** Q146: SILENT counts from here at the earliest (the last cancelled SILENT ping); -Infinity: none. */
  quietFrom: number;
  /** Respawns this module ordered, within the window. */
  respawns: readonly number[];
  /** Pictures are off until this time (budget spent); null: allowed. */
  offUntil: number | null;
};

/** What told the link that the generation turns (Q146): the first message of it after the ping. */
export type HeardBy = 'beat' | 'pong' | 'span' | 'slice' | 'report';

/** Q146: a verdict's ping, waiting for its outcome. */
export type PingWait = {
  why: StallWhy;
  seq: number;
  /** When the link posted it (monoNow()). */
  sentAt: number;
  /** The first message of the generation since (SILENT's cancel); null: none yet. */
  heard: HeardBy | null;
  /** Progress of a live job since (HUNG's cancel). */
  progressed: boolean;
  /** A pong named a counted live job running with progress within JOB_HARD_LIMIT_MS (HUNG's other cancel). */
  pongRunning: boolean;
};

export type PingOutcome =
  | { outcome: 'wait' }
  | { outcome: 'confirmed' }
  | { outcome: 'cancelled'; by: HeardBy | 'progress' }
  | { outcome: 'void' };

export type WatchdogEvent =
  /** A new generation watched at `at` (the link's monoNow; absent: judged from its first beat only). */
  | { e: 'watch'; gen: number; at?: number }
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
  | { e: 'respawned'; now: number }
  /** Q147: a draw of the generation (slide, fallback or stand-in span) ran from `from` to `to` (worker clock). */
  | { e: 'draw'; gen: number; from: number; to: number }
  /** Q146: the link posted a ping for a verdict `why`. */
  | { e: 'ping'; why: StallWhy; seq: number; now: number }
  /** Q146: a message of generation `gen` reached the link. */
  | { e: 'heard'; gen: number; what: HeardBy }
  /** Q146: the worker's pong (its running jobs and their last progress). */
  | ({ e: 'pong' } & Pick<AssetPong, 'gen' | 'seq' | 'at' | 'running'>)
  /** Q146: the ping's outcome was taken (cancelled, or confirmed and acted on, or void). */
  | { e: 'pingEnd'; now: number; cancelled: boolean };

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
    watchAt: null,
    lastBeatAt: 0,
    lastLiveWorkAt: 0,
    liveWork: 0,
    warmAt: null,
    maxGapFresh: 0,
    maxGapWarm: 0,
    maxGapWarmDrawMs: null,
    maxGapWarmBare: 0,
    lastDraw: null,
    ping: null,
    quietFrom: Number.NEGATIVE_INFINITY,
    live: [],
    started: [],
    armedAt: null,
    respawns: [],
    offUntil: null,
  };
}

const prune = (r: readonly number[], now: number) => r.filter((t) => t > now - WATCHDOG_RESPAWN_WINDOW_MS);

/** Q146: progress of a live job while a ping waits. */
const progressed = (p: PingWait | null): PingWait | null =>
  p && !p.progressed ? { ...p, progressed: true } : p;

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
      return {
        ...initial(ev.gen, s.silentMs, s.freshMs),
        watchAt: ev.at ?? null,
        respawns: s.respawns,
        offUntil: s.offUntil,
      };
    case 'beat': {
      if (ev.gen !== s.gen) return s;
      const rose = ev.liveWork !== undefined && ev.liveWork > s.liveWork;
      // O11: the gap since the previous beat, fresh if it began before the generation's first job end.
      const gap = s.firstBeatAt !== null ? ev.at - s.lastBeatAt : 0;
      const warmGap = s.warmAt !== null && s.warmAt <= s.lastBeatAt;
      // Q147: the gap is one one-turn draw when the newest draw lies in it and leaves at most a beat period of it.
      const d = s.lastDraw;
      const drawMs =
        warmGap &&
        gap > 0 &&
        d &&
        d.from >= s.lastBeatAt &&
        d.to <= ev.at &&
        gap - (d.to - d.from) <= HEARTBEAT_MS
          ? d.to - d.from
          : null;
      const newWarm = warmGap && gap > s.maxGapWarm;
      return {
        ...s,
        maxGapFresh: !warmGap && gap > s.maxGapFresh ? gap : s.maxGapFresh,
        maxGapWarm: newWarm ? gap : s.maxGapWarm,
        maxGapWarmDrawMs: newWarm ? drawMs : s.maxGapWarmDrawMs,
        maxGapWarmBare: warmGap && drawMs === null && gap > s.maxGapWarmBare ? gap : s.maxGapWarmBare,
        firstBeatAt: s.firstBeatAt ?? ev.at,
        lastBeatAt: Math.max(s.lastBeatAt, ev.at),
        liveWork: ev.liveWork !== undefined ? Math.max(s.liveWork, ev.liveWork) : s.liveWork,
        lastLiveWorkAt: rose ? Math.max(s.lastLiveWorkAt, ev.at) : s.lastLiveWorkAt,
        ping: rose ? progressed(s.ping) : s.ping,
      };
    }
    case 'draw':
      if (ev.gen !== s.gen) return s;
      return { ...s, lastDraw: { from: ev.from, to: ev.to } };
    case 'ping':
      return {
        ...s,
        ping: {
          why: ev.why,
          seq: ev.seq,
          sentAt: ev.now,
          heard: null,
          progressed: false,
          pongRunning: false,
        },
      };
    case 'heard':
      if (ev.gen !== s.gen || !s.ping || s.ping.heard) return s;
      return { ...s, ping: { ...s.ping, heard: ev.what } };
    case 'pong': {
      if (ev.gen !== s.gen) return s;
      // HUNG's other cancel: the pong names a counted live job running with progress within the HUNG limit; that
      // progress restarts the HUNG clock (the link had not received it).
      const live = counted(s);
      const recent = ev.running.filter(
        (r) => live.includes(r.key) && ev.at - r.lastWorkAt < JOB_HARD_LIMIT_MS,
      );
      if (!recent.length || !s.ping) return s;
      const workAt = Math.max(...recent.map((r) => r.lastWorkAt));
      return {
        ...s,
        lastLiveWorkAt: Math.max(s.lastLiveWorkAt, workAt),
        ping: { ...s.ping, pongRunning: true },
      };
    }
    case 'pingEnd': {
      if (!s.ping) return s;
      const silent = s.ping.why === 'silent';
      return { ...s, ping: null, quietFrom: ev.cancelled && silent ? ev.now : s.quietFrom };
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
      if (wasCounted) {
        next.lastLiveWorkAt = Math.max(s.lastLiveWorkAt, ev.at);
        next.ping = progressed(s.ping);
      }
      return rearm(s, next, ev.at);
    }
    case 'liveWork':
      if (ev.gen !== s.gen) return s;
      return { ...s, lastLiveWorkAt: Math.max(s.lastLiveWorkAt, ev.at), ping: progressed(s.ping) };
    case 'liveEnd': {
      if (ev.gen !== s.gen || !s.live.includes(ev.key)) return s;
      const next = {
        ...s,
        live: s.live.filter((k) => k !== ev.key),
        lastLiveWorkAt: Math.max(s.lastLiveWorkAt, ev.at),
        ping: progressed(s.ping),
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

/**
 * Q146: the outcome of the pending ping at `now`. SILENT: any message of the generation cancels. HUNG: progress of a
 * live job, a pong naming a counted live job running with recent progress, or no counted job any more cancels;
 * messages alone do not. No live job outstanding: 'void'. Otherwise 'confirmed' once PING_CONFIRM_MS passed since
 * the post, else 'wait'. Without a pending ping: 'void'.
 */
export function pingOutcome(s: WatchdogState, now: number): PingOutcome {
  const p = s.ping;
  if (!p || s.live.length === 0) return { outcome: 'void' };
  if (p.why === 'silent' && p.heard) return { outcome: 'cancelled', by: p.heard };
  if (p.why === 'hung') {
    if (p.progressed || counted(s).length === 0) return { outcome: 'cancelled', by: 'progress' };
    if (p.pongRunning) return { outcome: 'cancelled', by: 'pong' };
  }
  return now - p.sentAt >= PING_CONFIRM_MS ? { outcome: 'confirmed' } : { outcome: 'wait' };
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
  // Q139 (refines O4): a generation that never beats at birth is still caught, at its fresh grace from its watch.
  const since = state.firstBeatAt === null ? state.watchAt : state.lastBeatAt;
  if (since === null) return out('ok', 'none');
  // Q146: after a cancelled SILENT ping the silence counts from the cancel at the earliest.
  const silentFor = q.now - Math.max(since, state.quietFrom);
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
