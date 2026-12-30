import type { Font, LiveState, Media, Playlist, Presentation } from '@ordo/domain';
import type { AccessMap } from '@ordo/protocol';
import type { BakeVerdict } from '../lib/capabilities.ts';
import type { BakeFocus, BakeGate, BakeHold, MakeAgain, MakeNow, useBake } from '../state/bake.ts';
import type { BakeIn, BakeOut } from '../workers/bakeJob.ts';
import type { KeysIn, KeysOut } from '../workers/bakeKeys.ts';
import type { PlanDeps } from './bakePlan.ts';
import type { BakeTimings } from './bakeTest.ts';

/** The worker as the service uses it (`FakeWorker` in the tests). */
export type BakeWorkerLike = {
  postMessage(m: BakeIn): void;
  terminate(): void;
  onmessage: ((ev: { data: BakeOut }) => void) | null;
  /** The worker's script failed to load or threw outside a job: the picture maker, not the slide, is at fault. */
  onerror: ((ev: unknown) => void) | null;
};

/** The keys worker (workers/bakeKeys.worker.ts): one message of slides in, one of keys out. */
export type KeysWorkerLike = {
  postMessage(m: KeysIn): void;
  terminate(): void;
  onmessage: ((ev: { data: KeysOut }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
};

type StoreLike<T> = { getState(): T; subscribe(fn: (state: T, prev: T) => void): () => void };

export type BakeLiveSlice = {
  state: Pick<LiveState, 'mode'>;
  held: boolean;
  authority: string;
  hubConnected: boolean;
  goLivePrepare?: unknown;
};
export type BakeLibrarySlice = {
  data: {
    presentations: Presentation[];
    playlists: Playlist[];
    media: Media[];
    fonts: Font[];
    /** Who may do what (design/34 §4.2); absent on a hub without accounts. */
    access?: AccessMap;
  };
  loaded: boolean;
  source: 'none' | 'cache' | 'hub';
  /** The core's last failure to read the hub's library (cleared by the next good read). */
  error?: string;
};

export type BakeServiceDeps = {
  api(
    path: string,
    init?: { method?: string; body?: Blob; json?: unknown; headers?: Record<string, string> },
  ): Promise<unknown>;
  createWorker(): BakeWorkerLike | undefined;
  /** The worker that works out the keys of heavy slides (absent or undefined: they are worked out on the main thread). */
  createKeysWorker?(): KeysWorkerLike | undefined;
  now(): number;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(t: unknown): void;
  /** Resolves when the computer has been idle for a moment (`requestIdleCallback`). */
  idle(): Promise<void>;
  /** Lets the event loop run between slices of the plan. */
  yieldTask(): Promise<void>;
  random(): number;
  /** `canBake` of the real environment, now. */
  gate(): BakeVerdict;
  stores: { live: StoreLike<BakeLiveSlice>; library: StoreLike<BakeLibrarySlice> };
  /** The presentation open in the route. */
  openId(): string | undefined;
  /** Who made the picture, as the hub records it (the role is known late, so read at each use). */
  madeBy(): string;
  /** The absolute URL a worker fetches a font file from. */
  fontUrl(hash: string): string;
  /** An SVG drawn by this page for the worker. */
  drawSvg(blob: Blob): Promise<ImageBitmap | undefined>;
  log(level: 'info' | 'warn' | 'error', text: string): void;
  /** Overrides of the waits (`?test=1`). */
  timings?: Partial<BakeTimings>;
  /** The plan's own functions, replaced in tests. */
  plan?: PlanDeps;
};

type StoreSnapshot = ReturnType<typeof useBake.getState>;
export type BakeSnapshot = {
  gate: BakeGate;
  hold?: BakeHold;
  running?: StoreSnapshot['running'];
  totals: StoreSnapshot['totals'];
  slides: StoreSnapshot['slides'];
  presentations: StoreSnapshot['presentations'];
  /** Workers alive (at most one). */
  workers: number;
  /** Keys the keys worker has worked out in this page's life (heavy slides; the main thread worked out none of them). */
  keysByWorker: number;
  /** Timers armed (none for a library with nothing pending). */
  timers: number;
  timings: BakeTimings;
  sweeps: number;
  /** The last 20 hub calls the service made. */
  requests: { method: string; path: string; status: number }[];
  /** The last picture made: the worker's milliseconds by phase, the bytes by size, the stand-in faces; never the bytes. */
  lastMade?: {
    ms: Record<string, number>;
    pictures: { size: number; type: string; bytes: number }[];
    opaque: boolean;
    standIns: number;
  };
};

export type BakeService = {
  start(): () => void;
  refresh(presentationId: string, options?: { force?: boolean }): Promise<void>;
  makeNow: MakeNow;
  makeAgain: MakeAgain;
  focus(focus: BakeFocus): void;
  holdForGoLive(): void;
  snapshot(): BakeSnapshot;
  /** In test mode the waits may be changed later. */
  readonly timings: BakeTimings;
};
