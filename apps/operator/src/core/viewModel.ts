import type { ErrorBudget } from '@ordo/client';
import type { LiveState } from '@ordo/domain';
import type { OutputHealthEntry, RoomLive } from '@ordo/protocol';
import type { LibraryData } from '../lib/libraryData.ts';
import type { KeptDecks } from './keptDecks.ts';
import { applyLibOp, diffLibrary, type LibraryStore } from './libraryStore.ts';
import type { Post } from './parts.ts';
import type { CoreStats, LibOp, LiveSlice, OfflineEntry, ViewModelMsg } from './protocol.ts';
import type { Ready } from './ready.ts';
import { forPage, type Waiting } from './waiting.ts';

/*
 * What the page is told of the core: at most one post for each task, with only the slices that changed since the last one.
 * This file remembers what was posted; what there is to post is asked of the engine each time.
 */

export type Library = {
  data: LibraryData;
  rev: number;
  source: LibraryStore['source'];
  error?: string;
};

export type Slices = {
  view: LiveState;
  live: Omit<LiveSlice, 'state' | 'resolvedRev' | 'cuesRev'>;
  health: Record<string, OutputHealthEntry>;
  hubUnsaved: number | null;
  rooms?: RoomLive[];
  ready?: Ready;
  kept?: KeptDecks;
  waiting: readonly Waiting[];
  offline: Record<string, OfflineEntry>;
  budgets: ReturnType<ErrorBudget['snapshot']>;
  stats: CoreStats;
};

export type ViewModelDeps = {
  post: Post;
  library(): Library;
  /** The library was posted because it is another one. */
  onLibrary(): void;
  /** Undefined: the core has not started. */
  slices(): Slices | undefined;
};

export class ViewModel {
  private queued = false;
  /** The library is this computer's copy, the hub's, or known to be neither: it can be posted. */
  private libReady = false;
  private posted: {
    live?: string;
    resolved?: unknown;
    resolvedRev: number;
    cues?: unknown;
    cuesRev: number;
    health?: Record<string, OutputHealthEntry>;
    hubUnsaved?: number | null;
    rooms?: RoomLive[];
    waiting?: readonly Waiting[];
    ready?: Ready;
    kept?: KeptDecks;
    offline: string;
    budgets?: string;
    stats?: string;
    lib?: LibraryData;
    libRev: number;
  } = { resolvedRev: 0, cuesRev: 0, offline: '', libRev: -1 };
  private d: ViewModelDeps;

  constructor(d: ViewModelDeps) {
    this.d = d;
  }

  libraryReady(): void {
    this.libReady = true;
    this.schedule();
  }

  /** The library was posted in full: the page has it, and what the page writes into it is in both. */
  get hasLibrary(): boolean {
    return this.libReady && this.posted.libRev >= 0 && this.posted.lib !== undefined;
  }

  /** The page applied it already: move the baseline so it is not echoed back. */
  pageWrote(op: LibOp): void {
    this.posted.lib = applyLibOp(this.posted.lib!, op);
    this.schedule();
  }

  schedule(): void {
    if (this.queued) return;
    this.queued = true;
    queueMicrotask(() => {
      this.queued = false;
      this.flush();
    });
  }

  /** Post only the slices that changed since the last post. */
  flush(): void {
    const lib = this.d.library();
    const { data } = lib;
    if (this.libReady && (this.posted.libRev !== lib.rev || this.posted.lib !== data)) {
      const prev = this.posted.lib;
      const patch = prev ? diffLibrary(prev, data) : null;
      if (!prev || this.posted.libRev < 0) {
        this.d.post({ t: 'lib', rev: lib.rev, full: { data, source: lib.source }, error: lib.error });
      } else if (patch) this.d.post({ t: 'lib', rev: lib.rev, patch, error: lib.error });
      this.posted.lib = data;
      this.d.onLibrary();
      this.posted.libRev = lib.rev;
    }
    const s = this.d.slices();
    if (!s) return;
    const vm: ViewModelMsg = { t: 'vm' };
    let any = false;
    const { view } = s;
    if (view.resolved !== this.posted.resolved) {
      this.posted.resolved = view.resolved;
      this.posted.resolvedRev++;
      vm.resolved = { rev: this.posted.resolvedRev, value: view.resolved };
      any = true;
    }
    if (view.cues !== this.posted.cues) {
      this.posted.cues = view.cues;
      this.posted.cuesRev++;
      vm.cues = { rev: this.posted.cuesRev, value: view.cues };
      any = true;
    }
    const live: LiveSlice = {
      state: { ...view, resolved: undefined, cues: [] },
      resolvedRev: this.posted.resolvedRev,
      cuesRev: this.posted.cuesRev,
      ...s.live,
    };
    const liveKey = liveSignature(live, view);
    if (liveKey !== this.posted.live) {
      this.posted.live = liveKey;
      vm.live = live;
      any = true;
    }
    if (s.health !== this.posted.health) {
      this.posted.health = s.health;
      vm.health = s.health;
      any = true;
    }
    if (s.hubUnsaved !== (this.posted.hubUnsaved ?? null)) {
      this.posted.hubUnsaved = s.hubUnsaved;
      vm.hubUnsaved = s.hubUnsaved;
      any = true;
    }
    if (s.rooms !== this.posted.rooms) {
      this.posted.rooms = s.rooms;
      vm.rooms = s.rooms;
      any = true;
    }
    if (s.ready !== this.posted.ready) {
      this.posted.ready = s.ready;
      vm.ready = s.ready;
      any = true;
    }
    if (s.kept !== this.posted.kept) {
      this.posted.kept = s.kept;
      vm.kept = s.kept;
      any = true;
    }
    if (s.waiting !== this.posted.waiting) {
      this.posted.waiting = s.waiting;
      vm.waiting = forPage(s.waiting);
      any = true;
    }
    const ok = JSON.stringify(s.offline);
    if (ok !== this.posted.offline) {
      this.posted.offline = ok;
      vm.offline = s.offline;
      any = true;
    }
    const { budgets, stats } = s;
    const bk = JSON.stringify(budgets.map((b) => [b.kind, b.count, b.exceeded]));
    if (bk !== this.posted.budgets) {
      this.posted.budgets = bk;
      vm.budgets = budgets;
      any = true;
    }
    const sk = JSON.stringify({
      ...stats,
      mainThreadStallMs: Math.round(stats.mainThreadStallMs / 250),
      endpoints: Object.fromEntries(
        Object.entries(stats.endpoints).map(([k, v]) => [
          k,
          { ...v, sinceRxMs: Math.round(v.sinceRxMs / 1000) },
        ]),
      ),
    });
    if (sk !== this.posted.stats) {
      this.posted.stats = sk;
      vm.stats = stats;
      any = true;
    }
    if (any) this.d.post(vm);
  }
}

/** Changes in the live slice that matter to the UI (the state object identity covers the reducer). */
function liveSignature(l: LiveSlice, view: LiveState): string {
  return [
    view.seq,
    stateId(view),
    l.resolvedRev,
    l.cuesRev,
    l.authority,
    l.reconcile,
    l.pending,
    l.hubConnected,
    l.everConnected,
    l.look,
    l.stateKnown,
    l.hubRefused,
    l.hubAnswers,
    l.ownCache.ready,
    l.ownCache.total,
    l.ownCache.failed,
    l.ownCache.manifestId,
    Math.round(l.clock.offset),
    Math.round(l.clock.rtt),
    l.clock.fallback,
    l.held,
    l.waiting,
    l.alone,
  ].join('|');
}

const ids = new WeakMap<object, number>();
let nextStateId = 1;
/** Identity of a state object (optimistic views change identity without changing seq). */
function stateId(s: LiveState): number {
  let n = ids.get(s);
  if (!n) {
    n = nextStateId++;
    ids.set(s, n);
  }
  return n;
}
