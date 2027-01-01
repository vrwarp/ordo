/**
 * The stage link worker's logic (design/16, design/25), separated from the worker bootstrap so it runs in
 * Node tests with fakes: live link, config, flip timing, fonts from the service cache, the view model,
 * IndexedDB persistence, invariant checks and health.
 */
import { type FileStore, fillCache } from '@ordo/cache';
import { clock as defaultClock, fileUrl, type HubClock, type OutputLink } from '@ordo/client';
import { joinSaved, loadCopy, saveCopy, slimState } from '@ordo/client/savedLive.ts';
import {
  type Cue,
  DEFAULT_GENERAL,
  type Font,
  type LiveState,
  type LivePassage,
  type Look,
  type ManifestFile,
  passageView,
  type ResolvedPlaylist,
  shownLookId,
  type SlideContent,
  fontRowKey,
  visibleFonts,
  scaleField,
} from '@ordo/domain';
import { checkInvariants, isLiveStateShape } from '@ordo/live-state';
import { APP_VERSION, type OutputConfigRes, type OutputHealth } from '@ordo/protocol';
import { flipDelay, resolveStageLook, stageFontFamilies, stageLayout } from './model.ts';
import type { FontPayload, HostStats, LinkToMain, StageView } from './protocol.ts';
import { buildView, viewSignature } from './view.ts';

/** The missing family (lower case) a font match's id (`fontRowKey`) names; undefined for any other face. */
function matchFamily(id: string): string | undefined {
  const parts = id.split('|');
  return parts[1] === 'standin' ? parts.slice(2, -2).join('|') : undefined;
}

export type KV = {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
};

export type CoreDeps = {
  link: OutputLink;
  json: KV;
  store: FileStore;
  post: (m: LinkToMain, transfer?: Transferable[]) => void;
  loadConfig: () => Promise<OutputConfigRes>;
  /** Fetch a file from the hub (default: `fetch(fileUrl(hash))`). */
  fetchHub?: (hash: string) => Promise<Blob>;
  clock?: HubClock;
  /** Wall clock for intervals and the watchdog (tests inject a fake). */
  now?: () => number;
  testMode?: boolean;
  /** Fonts already in the host's document.fonts (`fontRowKey`: the face's file and family). */
  loadedFonts?: string[];
};

/** The state is saved at most this often while it changes. */
const SAVE_DEBOUNCE_MS = 500;
/** The service's copy is saved after the stage published a view, and at the latest this long after it arrived. */
const COPY_SAVE_LATEST_MS = 5000;
const LOG_MAX = 50;
/** Fonts that failed to download are tried again after this long. */
const FONT_RETRY_MS = 10_000;

/**
 * Owns everything of the stage window that is not DOM. Posts `view` whenever what the stage draws
 * changes (state, flip, config, or the clock text on the quarter-second tick).
 */
export class StageLinkCore {
  readonly link: OutputLink;
  private config?: OutputConfigRes;
  private shown: SlideContent | null = null;
  private shownSeq = -1;
  private flipTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingAt = 0;
  private lateFlips = 0;
  private cache = { ready: 0, total: 0 };
  private fontsSig = '';
  private sentFonts = new Set<string>();
  private loadedFonts: Set<string>;
  private fontRetry: ReturnType<typeof setTimeout> | null = null;
  private lastError?: string;
  private lastViewSig = '';
  private lastView?: StageView;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private tickTimer: ReturnType<typeof setTimeout> | null = null;
  private expiryTimer: ReturnType<typeof setTimeout> | null = null;
  private intervals: ReturnType<typeof setInterval>[] = [];
  private host: HostStats = { presented: 0, missed: 0, fps: 0, longTasks: 0, workers: [], fontErrors: [] };
  /** When the host's last 250 ms watchdog tick arrived, and the longest gap since the last health. */
  private lastTick: number;
  private maxStall = 0;
  /** The value sent in the last health (diagnostics shows it). */
  private reportedStall = 0;
  private log: string[] = [];
  private gaps = 0;
  private resyncPending = false;
  private invariantResyncs = 0;
  private offlineStart = false;
  private lastGapResync = 0;
  /** The spent resync budget was logged (once until a state applies again). */
  private budgetLogged = false;
  /** The last state that passed the invariant checks: what the stage draws. */
  private good: LiveState;
  private hasGood = false;
  /** The Bible passage that was up last: it is still drawn until what comes after it does. */
  private passage?: LivePassage;
  /** The copy of the service saved on this window (or loaded from it) and the save wanted next. */
  private copySavedId?: string;
  private copyWanted?: { id: string; resolved: ResolvedPlaylist; cues: Cue[] };
  private copyCtl?: AbortController;
  /** The id whose save is under way: a GO that names it again must not restart (abort) it. */
  private copySavingId?: string;
  private copyTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly clock: HubClock;
  private readonly now: () => number;
  private stopped = false;

  private deps: CoreDeps;
  constructor(deps: CoreDeps) {
    this.deps = deps;
    this.link = deps.link;
    this.clock = deps.clock ?? defaultClock;
    this.now = deps.now ?? (() => Date.now());
    this.loadedFonts = new Set(deps.loadedFonts ?? []);
    this.lastTick = this.now();
    this.good = deps.link.state;
  }

  diagLog(line: string): void {
    const ts = new Date(this.now()).toISOString().slice(11, 19);
    this.log.push(`${ts} ${line}`.slice(0, 300));
    if (this.log.length > LOG_MAX) this.log.splice(0, this.log.length - LOG_MAX);
  }

  get outputId(): string {
    return this.link.outputId;
  }

  /** Paint from IndexedDB first (offline start), then connect. */
  async start(reloadReason?: string): Promise<void> {
    if (reloadReason) this.diagLog(`window reloaded itself: ${reloadReason}`);
    const link = this.link;
    link.mirror.on('change', ({ event }) => this.onState(!event));
    link.mirror.on('gap', ({ have, got, reason }) => {
      this.gaps++;
      // A rejected delta already asked (OutputLink); a rejected full state has not: ask, rate-limited and
      // within the link's resync budget. Past the budget the last good view stays and health says why.
      if (reason !== 'malformed-state') {
        this.diagLog(`live state ${reason} (have ${have}, got ${got}): resync`);
        return;
      }
      if (this.now() - this.lastGapResync <= 500) return;
      this.lastGapResync = this.now();
      const asked = link.requestResync();
      if (asked) this.diagLog(`malformed live state (have ${have}, got ${got}): resync`);
      else if (!this.budgetLogged) {
        this.budgetLogged = true;
        this.diagLog(link.resyncError ?? 'resync budget spent');
      }
    });
    link.mirror.on('change', () => {
      this.budgetLogged = false;
    });
    link.on('bus', ({ bus, reason }) => {
      this.diagLog(`bus ${bus}${reason ? ` (${reason})` : ''}`);
      if (bus === 'hub') void this.loadConfig();
      this.publish();
    });
    link.on('library', (m) => {
      if (m.changes.some((c) => c.kind === 'settings' || c.kind === 'font')) void this.loadConfig();
    });
    link.hub.on('welcome', () => {
      void this.loadConfig();
      this.deps.post({ t: 'hubHere' });
    });
    link.on('rtc', (m) => {
      if (m.pair && m.from === 'operator') this.deps.post({ t: 'pair', pair: m.pair });
    });
    link.hub.on('bye', (m) => {
      this.diagLog(`hub said bye: ${m.reason}`);
      // Inside a worker HubConnection cannot reload the page: the host does.
      if (m.reason === 'version') this.deps.post({ t: 'reload', reason: 'new app version' });
      if (m.reason === 'superseded') {
        this.stop();
        this.deps.post({ t: 'close', reason: 'superseded' });
      }
    });

    // Offline start: the last config and state from IndexedDB, before any connection.
    const [cfg, saved, held] = await Promise.all([
      this.deps.json.get<OutputConfigRes>(`config:${this.outputId}`).catch(() => undefined),
      this.deps.json
        .get<{ state: LiveState; copy?: string }>(`state:${this.outputId}`)
        .catch(() => undefined),
      this.deps.json.get<{ at: number }>(`held:${this.outputId}`).catch(() => undefined),
    ]);
    if (this.stopped) return;
    // See the output's link core: a held service survives a reload, for at most a service day.
    if (held && typeof held.at === 'number' && Date.now() - held.at < 8 * 60 * 60 * 1000)
      link.restoreHeld(true);
    link.on('held', ({ held: on, refresh }) => {
      if (!refresh)
        this.diagLog(
          on ? 'the operator holds this service (started without the hub)' : 'operator hold released',
        );
      void this.deps.json.set(`held:${this.outputId}`, on ? { at: this.now() } : null).catch(() => undefined);
    });
    if (cfg && !this.config) this.applyConfig(cfg);
    let cached: LiveState | undefined = saved?.state;
    if (saved && typeof saved.copy === 'string') {
      // The record names a copy (live-by-ref): only a complete saved copy with that id paints, joined to the
      // record; anything else waits for the hub. The joined copy is the one the first hello says it holds.
      const copy = await loadCopy(this.deps.json, this.outputId).catch(() => undefined);
      if (copy && copy.id === saved.copy) {
        cached = joinSaved(saved.state as never, copy);
        link.hub.copies.seed(copy.id, copy.resolved);
        this.copySavedId = copy.id;
      } else {
        cached = undefined;
        this.diagLog('the saved service copy is not complete; waiting for the hub');
      }
    }
    if (cached && !link.mirror.ready && isLiveStateShape(cached)) {
      const bad = checkInvariants(cached);
      if (bad.length) this.diagLog(`cached state violates invariants (${bad[0]}); not painted`);
      else {
        this.offlineStart = true;
        link.mirror.applyState(cached);
        this.diagLog(`painted cached state seq ${cached.seq}`);
      }
    }
    link.start();
    void this.loadConfig();
    this.intervals.push(setInterval(() => this.sendHealth(), 1000));
    this.intervals.push(setInterval(() => this.postDiag(), 1000));
    this.scheduleTick();
    this.publish();
  }

  stop(): void {
    this.stopped = true;
    this.link.stop();
    for (const t of this.intervals) clearInterval(t);
    for (const t of [this.flipTimer, this.saveTimer, this.tickTimer, this.expiryTimer, this.fontRetry])
      if (t) clearTimeout(t);
  }

  // ---- host input ----

  onHost(stats: HostStats): void {
    this.host = stats;
    for (const e of stats.fontErrors) {
      this.lastError = e;
      this.diagLog(e);
    }
  }

  /** The host's 250 ms main-thread tick. */
  onTick(): void {
    this.sampleStall();
    this.lastTick = this.now();
  }

  /** The gap since the last tick counts too: a main thread stalled right now has sent nothing. */
  private sampleStall(): void {
    this.maxStall = Math.max(this.maxStall, this.now() - this.lastTick);
  }

  onFontAck(hash: string, ok: boolean, error?: string): void {
    if (ok) {
      // A font match dropped while its acknowledgement was on the way is not there any more.
      if (matchFamily(hash) !== undefined && !this.sentFonts.has(hash)) return;
      this.loadedFonts.add(hash);
      this.dropMatches();
    } else {
      this.sentFonts.delete(hash);
      this.lastError = `font ${hash.slice(0, 8)}: ${error ?? 'could not be added'}`;
      this.diagLog(this.lastError);
    }
  }

  setOpenerClosed(closed: boolean): void {
    const fb = this.link.fallback;
    if (fb && fb.openerClosed !== closed) {
      fb.openerClosed = closed;
      this.diagLog(closed ? 'opener window closed' : 'opener window back');
      this.link.watchFallback();
    }
  }

  /** Test hook: feed a message as if the hub sent it; malformed ones must resync, never crash. */
  injectFromHub(kind: 'delta' | 'state', msg: unknown): void {
    this.diagLog(`chaos: injected ${kind}`);
    if (kind === 'delta') this.link.hub.emit('delta', msg as never);
    else this.link.hub.emit('state', msg as never);
  }

  /** Test hook: the current state with its live cue out of range, as if the hub sent it. */
  injectBadState(): void {
    const s = this.link.state;
    const bad = { ...s, seq: s.seq + 1, live: s.cues.length + 5 };
    this.injectFromHub('state', { t: 'live.state', v: 1, seq: bad.seq, state: bad });
  }

  // ---- config ----

  private async loadConfig(): Promise<void> {
    try {
      const cfg = await this.deps.loadConfig();
      if (this.stopped) return;
      this.applyConfig(cfg);
      void this.deps.json.set(`config:${this.outputId}`, cfg).catch(() => undefined);
      if (this.lastError?.startsWith('config:')) this.lastError = undefined;
    } catch (e) {
      this.lastError = `config: ${(e as Error).message}`;
    }
  }

  private applyConfig(cfg: OutputConfigRes): void {
    this.config = cfg;
    this.ensureFonts();
    this.publish();
  }

  private look(): Look {
    const { config, good } = this;
    const id = config && shownLookId(config.output, good, config.looks);
    return resolveStageLook(id, good.resolved?.looks, config?.looks);
  }

  // ---- live state ----

  /** Apply a new live state: check invariants, schedule the slide flip at the layer's `at`, persist. */
  private onState(fullState: boolean): void {
    if (!this.checkState(fullState)) return;
    const s = this.link.state;
    this.good = s;
    this.hasGood = true;
    if (s.passage) this.passage = s.passage;
    // A passage is read from the stage as from the screens (design/49).
    const layer = passageView(s).layers.slide;
    if (layer.seq !== this.shownSeq || (layer.content === null) !== (this.shown === null)) {
      this.shownSeq = layer.seq;
      const content = layer.content;
      const delay = flipDelay(layer.at, this.clock.now());
      if (this.flipTimer) clearTimeout(this.flipTimer);
      this.flipTimer = null;
      if (delay <= 0 || !Number.isFinite(delay)) this.shown = content;
      else {
        this.pendingAt = layer.at;
        this.flipTimer = setTimeout(
          () => {
            this.flipTimer = null;
            if (this.clock.now() - this.pendingAt > 50) this.lateFlips++;
            // As the state has it now: the order may have changed since the GO.
            this.shown = passageView(this.good).layers.slide.content;
            this.publish();
          },
          Math.min(delay, 10_000),
        );
      }
    }
    // The same slide at another place, after a change of the order (`carry` in live-state moves its cue index).
    else if (!this.flipTimer) this.shown = layer.content;
    if (this.shown && !this.drawn().cues[this.shown.cueIndex]) this.shown = null;
    this.ensureFonts();
    this.publish();
    this.scheduleSave();
  }

  /** The state that what is shown is a part of: the service's, or the passage over it. */
  private drawn(): LiveState {
    const p = this.passage;
    if (!p || this.shown?.presentationId !== p.id) return this.good;
    return passageView(this.good.passage?.id === p.id ? this.good : { ...this.good, passage: p });
  }

  /**
   * Invariants as code (design/25): every applied state is checked. A violation asks for a full state; if
   * the full state that answers it still violates, the window reloads (crash-only restart). Returns false
   * while the state is not trustworthy (the last good view stays on screen).
   */
  private checkState(fullState: boolean): boolean {
    const bad = checkInvariants(this.link.state);
    if (bad.length === 0) {
      if (fullState) this.resyncPending = false;
      return true;
    }
    if (this.resyncPending && fullState) {
      this.diagLog(`invariants still violated after a resync (${bad[0]}): reloading`);
      this.resyncPending = false;
      this.deps.post({ t: 'reload', reason: `live state invariants: ${bad[0]}` });
    } else if (!this.resyncPending) {
      this.resyncPending = true;
      this.invariantResyncs++;
      this.diagLog(`live state invariant violated (${bad.join('; ').slice(0, 200)}): resync`);
      this.resync();
    }
    return false;
  }

  private resync(): void {
    const fb = this.link.fallback;
    if (this.link.bus === 'fallback' && fb) fb.ready(-1);
    else this.link.hub.send({ t: 'live.resync' });
  }

  private scheduleSave(): void {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      const state = this.good;
      if (!this.hasGood) return;
      // What a GO writes is small whatever the service: the state without its copy and cue list and the copy's
      // id; the copy and the cue list are saved once, in pieces, off the GO (`runCopySave`). A copy the hub did
      // not give this window (the fallback bus's) is saved whole, as before.
      const held = this.link.hub.copies;
      const named =
        state.mode === 'live' && !!state.resolved && held.id !== undefined && state.resolved === held.value;
      if (named) this.wantCopy(held.id as string, state.resolved as ResolvedPlaylist, state.cues);
      const record = named
        ? { state: slimState(state), copy: held.id, savedAt: this.now() }
        : { state, savedAt: this.now() };
      this.deps.json.set(`state:${this.outputId}`, record).catch((e: Error) => {
        this.diagLog(`state not saved: ${e.message}`);
      });
    }, SAVE_DEBOUNCE_MS);
  }

  /** The copy of this service is to be saved (once per id): after the next view this stage publishes, or in 5 s. */
  private wantCopy(id: string, resolved: ResolvedPlaylist, cues: Cue[]): void {
    if (this.copySavedId === id || this.copyWanted?.id === id || this.copySavingId === id) return;
    this.copyCtl?.abort();
    if (this.copyTimer) clearTimeout(this.copyTimer);
    this.copyWanted = { id, resolved, cues };
    this.copyTimer = setTimeout(() => this.runCopySave(), COPY_SAVE_LATEST_MS);
  }

  /** Save the wanted copy in pieces, a task of its own; a failure is one diagnostic line (see the output's). */
  private runCopySave(): void {
    const w = this.copyWanted;
    if (this.copyTimer) clearTimeout(this.copyTimer);
    this.copyTimer = null;
    if (!w || this.stopped) return;
    this.copyWanted = undefined;
    const ctl = new AbortController();
    this.copyCtl = ctl;
    this.copySavingId = w.id;
    const t0 = this.now();
    void saveCopy(this.deps.json, this.outputId, w.id, w.resolved, w.cues, { signal: ctl.signal }).then(
      (r) => {
        if (this.copyCtl === ctl) {
          this.copyCtl = undefined;
          this.copySavingId = undefined;
        }
        if (r === 'saved' || r === 'present') {
          this.copySavedId = w.id;
          this.diagLog(`service copy saved (${r}, ${this.now() - t0} ms)`);
        } else if (r === 'failed') this.diagLog('the service copy could not be saved on this computer');
      },
    );
  }

  // ---- view ----

  /** Post the view when it changed. */
  publish(): void {
    if (this.stopped) return;
    // A view is going out: the copy wanted is saved in a task of its own right after it.
    if (this.copyWanted) {
      if (this.copyTimer) clearTimeout(this.copyTimer);
      this.copyTimer = setTimeout(() => this.runCopySave(), 0);
    }
    const g = this.config?.general ?? DEFAULT_GENERAL;
    const look = this.look();
    const view = buildView({
      state: this.drawn(),
      ready: this.hasGood,
      shown: this.shown,
      layout: stageLayout(look),
      general: { timeZone: g.timeZone, clock24h: g.clock24h },
      bus: this.link.bus,
      now: this.clock.now(),
      title: this.config?.output.name,
      clockOffset: this.clock.offset,
      clockFallback: this.clock.fallback,
      clockFar: this.clock.fallback ? this.clock.far : 0,
    });
    const sig = viewSignature(view);
    if (sig === this.lastViewSig) return;
    this.lastViewSig = sig;
    this.lastView = view;
    this.deps.post({ t: 'view', view });
    this.scheduleExpiry();
  }

  get view(): StageView | undefined {
    return this.lastView;
  }

  /** Re-publish on every quarter second, aligned so the clock flips on the second. */
  private scheduleTick(): void {
    if (this.stopped) return;
    const n = this.clock.now();
    this.tickTimer = setTimeout(
      () => {
        this.publish();
        this.scheduleTick();
      },
      250 - (((n % 250) + 250) % 250) + 2,
    );
  }

  /** Wake exactly at the next message expiry instead of waiting for the tick. */
  private scheduleExpiry(): void {
    if (this.expiryTimer) clearTimeout(this.expiryTimer);
    this.expiryTimer = null;
    const now = this.clock.now();
    let t: number | undefined;
    for (const m of this.good.messages ?? [])
      if (m.expiresAt !== undefined && m.expiresAt > now && (t === undefined || m.expiresAt < t))
        t = m.expiresAt;
    if (t === undefined) return;
    this.expiryTimer = setTimeout(() => this.publish(), Math.min(t - now, 60_000) + 5);
  }

  // ---- fonts ----

  /** The faces of the stage's families by `fontRowKey`: a font match only while the family has no real face. */
  private fontsFor(): Map<string, Font> {
    const families = stageFontFamilies(stageLayout(this.look()));
    const all = [...(this.config?.fonts ?? []), ...(this.good.resolved?.fonts ?? [])];
    const rows = new Map<string, Font>();
    for (const f of visibleFonts(all)) if (families.has(f.family)) rows.set(fontRowKey(f), f);
    return rows;
  }

  /**
   * Take the font matches that are not listed any more out of the host's document: at once when the match was
   * removed, after the first real face is in when the real font replaces it.
   */
  private dropMatches(): void {
    const held = [...new Set([...this.loadedFonts, ...this.sentFonts])].filter(
      (id) => matchFamily(id) !== undefined,
    );
    if (!held.length) return;
    const now = this.fontsFor();
    const ids = held.filter((id) => {
      if (now.has(id)) return false;
      const real = [...now].filter(([, f]) => f.family.trim().toLowerCase() === matchFamily(id));
      return !real.length || real.some(([k]) => this.loadedFonts.has(k));
    });
    if (!ids.length) return;
    for (const id of ids) {
      this.loadedFonts.delete(id);
      this.sentFonts.delete(id);
    }
    this.deps.post({ t: 'dropFonts', ids });
  }

  private ensureFonts(): void {
    const fonts = this.fontsFor();
    const sig = [...fonts.keys()].sort().join(',');
    if (sig === this.fontsSig) return;
    this.fontsSig = sig;
    this.dropMatches();
    void this.loadFonts(fonts);
  }

  private async fetchFile(hash: string): Promise<Blob> {
    const fb = this.link.fallback;
    if (this.link.bus === 'fallback' && fb) {
      const b = await fb.requestFile(hash);
      if (b) return b;
    }
    try {
      if (this.deps.fetchHub) return await this.deps.fetchHub(hash);
      const res = await fetch(fileUrl(hash));
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.blob();
    } catch (err) {
      if (fb?.available) {
        const b = await fb.requestFile(hash);
        if (b) return b;
      }
      throw err;
    }
  }

  /** Download into the service cache (Cache API), then hand the bytes to the host for document.fonts. */
  private async loadFonts(fonts: ReadonlyMap<string, Font>): Promise<void> {
    // Once per file: a font match can share its file with another row.
    const byHash = new Map<string, ManifestFile>();
    for (const { file } of fonts.values())
      byHash.set(file.hash, { hash: file.hash, bytes: file.bytes, mime: file.mime });
    const files = [...byHash.values()];
    this.cache = { ready: 0, total: files.length };
    const p = await fillCache(
      this.deps.store,
      files,
      (h) => this.fetchFile(h),
      (pr) => {
        this.cache = { ready: pr.ready, total: pr.total };
      },
      { concurrency: 3, retries: 2 },
    );
    if (this.stopped) return;
    for (const [id, f] of fonts) {
      const hash = f.file.hash;
      if (this.loadedFonts.has(id) || this.sentFonts.has(id)) continue;
      try {
        const blob = await this.deps.store.get(hash);
        if (!blob) continue;
        const data = await blob.arrayBuffer();
        // Dropped from the list while the files were read.
        if (f.standIn && !this.fontsFor().has(id)) continue;
        const font: FontPayload = {
          hash,
          id,
          family: f.family,
          weight: f.weight,
          style: f.style === 'italic' ? 'italic' : 'normal',
          ...(f.standIn && f.unicodeRange ? { unicodeRange: f.unicodeRange } : {}),
          ...scaleField(f),
          data,
        };
        this.sentFonts.add(id);
        this.deps.post({ t: 'font', font }, [font.data]);
      } catch (e) {
        this.lastError = `font ${f.family}: ${(e as Error).message}`;
      }
    }
    if (p.failed.length && !this.fontRetry) {
      // Retry later (hub back, or the operator can serve them over the fallback bus).
      this.fontRetry = setTimeout(() => {
        this.fontRetry = null;
        this.fontsSig = '';
        this.ensureFonts();
      }, FONT_RETRY_MS);
    }
  }

  // ---- health and diagnostics ----

  private sendHealth(): void {
    const s = this.link.state;
    this.sampleStall();
    this.reportedStall = Math.round(this.maxStall);
    this.maxStall = 0;
    const h: OutputHealth = {
      presented: this.host.presented,
      missed: this.host.missed,
      longTasks: this.host.longTasks,
      lateFlips: this.lateFlips,
      live: s.live,
      cache: this.cache,
      gpuLost: 0,
      videoDropped: 0,
      fps: this.host.fps,
      appVersion: APP_VERSION,
      mainThreadStallMs: this.reportedStall,
      workers: this.host.workers.slice(0, 8).map((w) => ({
        name: w.name.slice(0, 40),
        generation: w.generation,
        restarts: w.restarts,
        lastReason: w.lastReason?.slice(0, 300),
        gaveUp: w.gaveUp,
      })),
      recentLog: this.log.slice(-20),
    };
    if (this.lastError) h.error = this.lastError.slice(0, 300);
    this.link.sendHealth(h);
  }

  diag(): Record<string, unknown> {
    const s = this.link.state;
    return {
      outputId: this.outputId,
      bus: this.link.bus,
      fallbackTransport: this.link.fallback?.transport,
      seq: s.seq,
      mode: s.mode,
      live: s.live,
      shown: this.shown,
      ready: this.link.mirror.ready,
      offlineStart: this.offlineStart,
      clockOffset: this.clock.offset,
      fonts: [...this.loadedFonts],
      cache: this.cache,
      resyncs: this.gaps,
      resyncError: this.link.resyncError,
      invariantResyncs: this.invariantResyncs,
      lateFlips: this.lateFlips,
      mainThreadStallMs: this.reportedStall,
      error: this.lastError,
      log: this.log.slice(-20),
    };
  }

  private postDiag(): void {
    this.deps.post({ t: 'diag', diag: this.diag() });
  }
}
