import type { PairSignal } from '@ordo/protocol';
import type { StageLayout, StageText, TimerDisplay } from './model.ts';

/**
 * Messages between the stage window's main thread (the host) and its link worker (design/16, design/25).
 *
 * The host owns only the DOM: React renders the view model the worker posts, fonts are added to
 * `document.fonts` (a worker's FontFaceSet does not reach the DOM), rAF frame statistics, wake lock,
 * fullscreen and the opener handle. The link worker owns the socket, the live mirror, config, the service
 * cache, timers and clock text, persistence, invariant checks and health. Plain unions (they carry
 * ArrayBuffers and MessagePorts); both ends are built together.
 */

export type Bus = 'hub' | 'fallback' | 'none';

export type ViewMessage = { id: string; text: string };

/** One slide of the live item as the lectern lists it (`/stage?view=lectern`); a repeated section is there again. */
export type LecternSlide = {
  slideId: string;
  cueIndex: number;
  number: number;
  section?: string;
  text: string;
  notes: string | null;
};

/** Everything the stage draws, computed by the link worker. */
export type StageView = {
  /** A live state has been applied (from the hub, the operator or the IndexedDB cache). */
  ready: boolean;
  bus: Bus;
  layout: StageLayout;
  current: StageText | null;
  next: StageText | null;
  /** The displayed slide's notes when the look shows them (`layout.notes`), cut to `NOTES_MAX`. */
  notes: string | null;
  /** Next slide's speaker notes preview for lectern look-ahead, when available. */
  nextNotes?: string | null;
  /** The live item's slides for the lectern, and the cue index of the one that is live. */
  activeCueIndex?: number;
  /** The words of the live slide are taken off the audience screens (Blank slide, Hold blank). */
  audienceBlank?: boolean;
  presentationTitle?: string;
  isSong?: boolean;
  lecternSlides?: LecternSlide[];
  clock: string;
  countdown: TimerDisplay | null;
  elapsed: TimerDisplay | null;
  remaining: TimerDisplay | null;
  /** Active operator messages, newest first (fades are animated by the host). */
  messages: ViewMessage[];
  title?: string;
  /** Hub clock offset and fallback flag, so the host's own hub time agrees with the worker's. */
  clockOffset: number;
  clockFallback: boolean;
  /** How far the booth's clock is ahead while it leads from another computer. */
  clockFar?: number;
};

export type WorkerStat = {
  name: string;
  generation: number;
  restarts: number;
  lastReason?: string;
  gaveUp: boolean;
};

/** What the host measures and sends every second. */
export type HostStats = {
  presented: number;
  missed: number;
  fps: number;
  longTasks: number;
  workers: WorkerStat[];
  /** Fonts the host failed to add to document.fonts since the last report. */
  fontErrors: string[];
};

export type FontPayload = {
  hash: string;
  /**
   * What the face is known by (`fontRowKey`) in the acknowledgement, `loadedFonts` and `dropFonts`: one file
   * can be two families' face. Absent: `hash`.
   */
  id?: string;
  family: string;
  weight: number;
  style: 'normal' | 'italic';
  /** A font match's face only (`Font.unicodeRange`). */
  unicodeRange?: string;
  /** The size a font match's face is drawn at (`FontStandIn.scale`). */
  scale?: number;
  data: ArrayBuffer;
};

// ---- main -> link ----
export type MainToLink =
  | {
      t: 'init';
      outputId: string;
      token: string;
      /** The room whose service the window shows; absent: the first. */
      room?: string;
      /**
       * The window was opened as a lectern (`?view=lectern` when the page loaded): its hello says so, so the hub
       * neither takes it for the stage screen's window nor lets a stage screen replace it.
       */
      view?: 'lectern';
      testMode: boolean;
      /** Supervisor generation of this link worker (0 on the first start). */
      generation: number;
      /** End of the host's window.postMessage relay to the opener; absent without an opener. */
      bridge?: MessagePort;
      /** Why the previous page reloaded itself, for the log. */
      reloadReason?: string;
      /** Fonts already in document.fonts by `FontPayload.id` or hash (a restarted worker need not send them again). */
      loadedFonts: string[];
    }
  /** A fallback-bus port handed over by the operator (offerPort / acceptPorts). */
  | { t: 'busPort'; port: MessagePort }
  /** The opener window is gone (or back): checked on the main thread, which can see it. */
  | { t: 'opener'; closed: boolean }
  /** A connection to a booth on another computer, proven to be paired (design/42 step 12): the pieces come over `port`. */
  | { t: 'peer'; booth: string; port: MessagePort }
  /** For the hub to relay to the booths. */
  | { t: 'pair'; pair: PairSignal }
  | { t: 'host'; stats: HostStats }
  /** Main-thread watchdog tick, every 250 ms: the worker reports the longest gap between ticks. */
  | { t: 'tick' }
  /** `hash` is the payload's `id` when it has one. */
  | { t: 'fontAck'; hash: string; ok: boolean; error?: string }
  /** Test hooks (`?test=1` only). */
  | { t: 'chaos'; k: 'delta'; msg: unknown }
  | { t: 'chaos'; k: 'state'; msg: unknown }
  /** The current state with its live cue out of range (shape-valid, invariant-violating). */
  | { t: 'chaos'; k: 'badState' };

// ---- link -> main ----
export type LinkToMain =
  | { t: 'view'; view: StageView }
  | { t: 'font'; font: FontPayload }
  /** Font matches to take out of document.fonts (`FontPayload.id`): removed, or the real font is there. */
  | { t: 'dropFonts'; ids: string[] }
  /** Telemetry for diagnostics and tests (about once a second). */
  | { t: 'diag'; diag: Record<string, unknown> }
  /** Crash-only restart of the whole window (persistent invariant violation, new app version). */
  | { t: 'reload'; reason: string }
  /** A newer stage window took this output's place: stop and close. */
  | { t: 'close'; reason: string }
  /** The hub let this page in: the booths can be told that it is here. */
  | { t: 'hubHere' }
  | { t: 'pair'; pair: PairSignal };
