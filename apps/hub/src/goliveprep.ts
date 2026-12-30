import type { Cue } from '@ordo/domain';
import { existsSync } from 'node:fs';
import type { Logger } from 'pino';
import { type DeckSpan, readCues } from './copybytes.ts';
import { GoLiveWorker, type PrepareOutput } from './golive-worker.ts';
import { type RawBundle, type LiveSource, LiveRejection } from './livesource.ts';
import type { WhyLeftOut } from './liveview.ts';
import type { Named } from './services.ts';

/** How a prepare stands (POST /live/prepare, design/29 M8; LivePrepareRes in @ordo/protocol). */
export type PrepareState = {
  playlistId: string;
  state: 'preparing' | 'ready' | 'failed';
  /** 0-90 while the bundle arrives (by its announced length), 90 while it is checked, 100 when done. */
  pct: number;
  /** Why it failed: the goLive's refusal. */
  reason?: string;
  /** When the hub's saved copy of the playlist was taken, if it has one. */
  savedAt?: number;
  /** The prepared copy's size (UTF-8 JSON bytes). */
  bytes?: number;
};

/** d/svc 10a: the cue list the worker serialised and hashed (`PrepareOutput.cues`). */
export type PreparedCues = { id: string; json: Uint8Array; count: number; list?: Cue[] };

/**
 * A goLive leaves the decks of its copy unread (domain unreadDecks.ts): the take-over parses the playlist, not the slides,
 * and a deck is read when its words are fixed or its slides hidden or arranged. Off, or with live-by-ref off (each
 * snapshot then writes every deck), the whole copy is parsed at the take-over. Same bytes and states either way.
 */
export const DECKS_UNREAD_ON = true;

export type Prepared =
  | {
      ok: true;
      buffer: Uint8Array;
      resolvedId: string;
      cues?: PreparedCues;
      deckSpans: DeckSpan[];
      named: Named;
      /** The font match files a saved copy names (`PrepareOutput.matchFiles`). */
      matchFiles?: string[];
      /** Whether the operator chose the saved copy. */
      saved: boolean;
      /** The decks in it, those it was prepared without, and the copy to prepare it from again (`asOfNow`). */
      decks: string[];
      leaveOut?: ReadonlyMap<string, WhyLeftOut>;
      bundle: RawBundle;
    }
  | { ok: false; reason: string };

type Prep = {
  playlistId: string;
  saved: boolean;
  /** Refused before it fetched anything: PREPARES_IN_FLIGHT_MAX others were in flight. */
  busy: boolean;
  ctrl: AbortController;
  state: PrepareState;
  promise: Promise<Prepared>;
  result?: Prepared;
  doneAt?: number;
  emittedAt: number;
  waiters: Set<() => void>;
  expiry?: NodeJS.Timeout;
};

/** A prepared goLive not applied within this is dropped; a goLive after it prepares again (design/29 M8). */
export const PREPARED_TTL_MS = 10_000;

/**
 * Prepares in flight at once: each holds its copy (up to BUNDLE_MAX_BYTES) while it arrives and its checked
 * form after, in the process that runs the service. One more is refused with PREPARE_BUSY_REASON.
 */
export const PREPARES_IN_FLIGHT_MAX = 2;

/** W67 (design/29 §3, blocking): the operator's "Could not go live" dialog shows it. */
export const PREPARE_BUSY_REASON =
  'Another service is still getting ready to go live. Try Go live again in a moment.';

/** Progress is reported at most this often. */
const PROGRESS_EVERY_MS = 100;

const CANCELLED = 'cancelled';

export type GoLivePrepOpts = {
  source: LiveSource;
  log: Logger;
  now: () => number;
  /** The decks of a copy stay unread at the take-over (`DECKS_UNREAD_ON`, live-by-ref on). */
  decksUnread: boolean;
  /** The goLive worker serialises and hashes the cue list. */
  cuesInWorker: boolean;
  pictures: PictureOptions;
};
/** What the hub's switch for pictures adds to a goLive resolve: nothing when it was not given. */
export type PictureOptions = { prerenderOn?: boolean; pictures?: boolean; moving?: boolean };

/**
 * Prepares goLives beside the running service (LiveService's part; design/29 §2.3 M8): a playlist's bundle is fetched,
 * checked and resolved in golive-worker.ts, and its copy kept ready for PREPARED_TTL_MS.
 */
export class GoLivePrep {
  private readonly source: LiveSource;
  private readonly log: Logger;
  private readonly now: () => number;
  private readonly opts: GoLivePrepOpts;
  readonly pictures: PictureOptions;
  private readonly preps = new Map<string, Prep>();
  private worker?: GoLiveWorker;
  private readonly onReplace = new Set<(p: Prep) => void>();

  constructor(opts: GoLivePrepOpts) {
    this.source = opts.source;
    this.log = opts.log;
    this.now = opts.now;
    this.opts = opts;
    this.pictures = opts.pictures;
  }

  close(): void {
    for (const p of this.preps.values()) {
      clearTimeout(p.expiry);
      p.ctrl.abort();
    }
    void this.worker?.close();
  }

  /** The prepares of these playlists still under way are abandoned: a goLive sent after this prepares afresh. */
  cancel(playlistIds: Iterable<string>): void {
    for (const playlistId of playlistIds) {
      const p = this.preps.get(playlistId);
      if (!p || p.result) continue;
      p.ctrl.abort();
      this.preps.delete(playlistId);
    }
  }

  /**
   * Start preparing a playlist's goLive (POST /live/prepare), or report the prepare under way. `saved`: go
   * live from the hub's saved copy instead of waiting for the library (W41's button); a fresh copy already
   * prepared is kept. `seen` (a poll that continues a Go live) gets the fresh result of the prepare it
   * watched; only a first request starts afresh after one that finished (a failure is not repeated, and a
   * prepare that ended between two polls is not fetched again). Without a remote source there is nothing to
   * prepare: ready at once.
   */
  prepare(playlistId: string, opts: { saved?: boolean; seen?: number } = {}): PrepareState {
    if (!this.source.bundle) return { playlistId, state: 'ready', pct: 100 };
    const cur = this.preps.get(playlistId);
    const fresh = cur?.result && this.now() - (cur.doneAt ?? 0) <= PREPARED_TTL_MS;
    if (opts.saved) {
      if (cur && fresh && cur.result?.ok) return cur.state;
      if (cur && !cur.result && cur.saved) return cur.state;
      if (cur && !cur.result) cur.ctrl.abort();
      return this.startPrepare(playlistId, true).state;
    }
    if (cur && !cur.result) return cur.state;
    if (cur && fresh && opts.seen !== undefined) return cur.state;
    return this.startPrepare(playlistId, false).state;
  }

  /**
   * `prepare`, then wait (up to `waitMs`) until it is done or its progress differs from `seen` (the operator
   * long-polls POST /live/prepare; without `seen` it waits for the prepare to end).
   */
  async prepareWait(
    playlistId: string,
    opts: { saved?: boolean; seen?: number; waitMs: number },
  ): Promise<PrepareState> {
    const first = this.prepare(playlistId, opts);
    const prep = this.preps.get(playlistId);
    if (!prep || first.state !== 'preparing') return first;
    const changed = () => {
      const s = this.preps.get(playlistId)?.state;
      return s?.state !== 'preparing' || (opts.seen !== undefined && s.pct !== opts.seen);
    };
    if (!changed()) {
      await new Promise<void>((resolve) => {
        // Watches the prepare and any that replaces it meanwhile (the saved copy chosen).
        const watched = new Set<Prep>();
        const check = () => {
          if (changed()) finish();
        };
        const watch = (p: Prep) => {
          if (p.playlistId !== playlistId) return;
          p.waiters.add(check);
          watched.add(p);
          check();
        };
        const finish = () => {
          clearTimeout(t);
          for (const p of watched) p.waiters.delete(check);
          this.onReplace.delete(watch);
          resolve();
        };
        const t = setTimeout(finish, opts.waitMs);
        this.onReplace.add(watch);
        watch(prep);
      });
    }
    return this.preps.get(playlistId)?.state ?? first;
  }

  private startPrepare(playlistId: string, saved: boolean): Prep {
    const prev = this.preps.get(playlistId);
    if (prev) clearTimeout(prev.expiry);
    let inFlight = 0;
    for (const [id, p] of this.preps) {
      if (id === playlistId) continue;
      if (!p.result) inFlight++;
      else {
        // Only the latest prepare's copy is kept ready; a goLive already waiting on an older one still has it.
        clearTimeout(p.expiry);
        this.preps.delete(id);
      }
    }
    const prep: Prep = {
      playlistId,
      saved,
      busy: inFlight >= PREPARES_IN_FLIGHT_MAX,
      ctrl: new AbortController(),
      state: { playlistId, state: 'preparing', pct: 0, ...this.savedAtOf(playlistId) },
      promise: Promise.resolve({ ok: false, reason: CANCELLED }),
      emittedAt: 0,
      waiters: new Set(),
    };
    this.preps.set(playlistId, prep);
    for (const f of this.onReplace) f(prep);
    prep.promise = this.runPrepare(prep).then((result) => {
      prep.result = result;
      prep.doneAt = this.now();
      prep.state = result.ok
        ? { ...prep.state, state: 'ready', pct: 100, bytes: result.buffer.byteLength }
        : { ...prep.state, state: 'failed', pct: 100, reason: result.reason };
      this.changed(prep, true);
      if (this.preps.get(playlistId) === prep) {
        prep.expiry = setTimeout(() => {
          if (this.preps.get(playlistId) === prep) this.preps.delete(playlistId);
        }, PREPARED_TTL_MS);
        prep.expiry.unref();
      }
      return result;
    });
    return prep;
  }

  private savedAtOf(playlistId: string): { savedAt?: number } {
    const at = this.source.savedAt?.(playlistId);
    return at !== undefined ? { savedAt: at } : {};
  }

  private changed(prep: Prep, force = false): void {
    const now = Date.now();
    if (!force && now - prep.emittedAt < PROGRESS_EVERY_MS) return;
    prep.emittedAt = now;
    for (const w of [...prep.waiters]) w();
  }

  private async runPrepare(prep: Prep): Promise<Prepared> {
    const { playlistId } = prep;
    if (prep.busy) {
      this.log.warn(
        { playlistId, inFlight: PREPARES_IN_FLIGHT_MAX },
        'goLive prepare refused: others in flight',
      );
      return { ok: false, reason: PREPARE_BUSY_REASON };
    }
    let bundle: RawBundle | undefined;
    try {
      bundle = await this.source.bundle!(playlistId, {
        saved: prep.saved,
        signal: prep.ctrl.signal,
        onProgress: (received, total) => {
          if (!total) return;
          const pct = Math.min(90, Math.floor((received / total) * 90));
          if (pct === prep.state.pct) return;
          prep.state = { ...prep.state, pct };
          this.changed(prep);
        },
      });
    } catch (e) {
      if (e instanceof LiveRejection) return { ok: false, reason: e.message };
      if (prep.ctrl.signal.aborted) return { ok: false, reason: CANCELLED };
      this.log.error({ playlistId, err: (e as Error).message }, 'goLive prepare failed');
      return { ok: false, reason: `Could not get the playlist ready: ${(e as Error).message}` };
    }
    if (prep.ctrl.signal.aborted) return { ok: false, reason: CANCELLED };
    if (!bundle) return { ok: false, reason: 'This playlist no longer exists. Reload the page.' };
    prep.state = { ...prep.state, pct: 90, ...this.savedAtOf(playlistId) };
    this.changed(prep, true);
    return this.asOfNow(playlistId, await this.check(playlistId, bundle, prep.saved));
  }

  /** The worker's cue list read beside the running service, when the copy's decks are to stay unread. */
  private async cueList(
    c: NonNullable<Extract<PrepareOutput, { ok: true }>['cues']>,
  ): Promise<{ list?: Cue[] }> {
    return this.opts.decksUnread ? { list: await readCues(c.json, c.ends) } : {};
  }

  /** A bundle checked and resolved in the worker, without the decks in `leaveOut`. */
  async check(
    playlistId: string,
    bundle: RawBundle,
    saved: boolean,
    leaveOut?: ReadonlyMap<string, WhyLeftOut>,
  ): Promise<Prepared> {
    let out: PrepareOutput;
    try {
      this.worker ??= new GoLiveWorker();
      out = await this.worker.run({
        playlistId,
        bundle: bundle.bytes,
        takenAt: bundle.takenAt,
        ...(bundle.cachedCopy ? { cachedCopy: bundle.cachedCopy } : {}),
        ...(bundle.dataDir ? { dataDir: bundle.dataDir } : {}),
        ...(leaveOut ? { leaveOut } : {}),
        ...this.pictures,
        cuesOn: this.opts.cuesInWorker,
      });
      if (this.worker.inline)
        this.log.warn('goLive check ran on the live loop: no worker thread could start');
    } catch (e) {
      this.log.error({ playlistId, err: (e as Error).message }, 'goLive check failed');
      return { ok: false, reason: `Could not check the service: ${(e as Error).message}` };
    }
    for (const w of out.warnings) this.log.warn(w.detail ?? {}, w.message);
    if (!out.ok) return { ok: false, reason: out.reason };
    this.log.info(
      { playlistId, bytes: out.buffer.byteLength, resolvedId: out.resolvedId.slice(0, 12), ...out.ms },
      'goLive prepared',
    );
    return {
      ok: true,
      buffer: out.buffer,
      resolvedId: out.resolvedId,
      ...(out.cues ? { cues: { ...out.cues, ...(await this.cueList(out.cues)) } } : {}),
      deckSpans: out.deckSpans,
      named: out.named,
      ...(out.matchFiles ? { matchFiles: out.matchFiles } : {}),
      saved,
      decks: out.decks,
      ...(leaveOut ? { leaveOut } : {}),
      bundle,
    };
  }

  /**
   * `r` without the decks that left Booth, or went, since its copy was taken: what counts is the moment of Go live
   * (design/34 §4.4), also for a prepare that was ready before it and for a copy kept since another day. A copy that
   * holds one is checked again without it; that takes nothing from the running service.
   */
  async asOfNow(playlistId: string, r: Prepared): Promise<Prepared> {
    const left = r.ok ? this.source.leftSince?.(r.decks, playlistId) : undefined;
    if (!r.ok || !left?.size) return r;
    this.log.info({ playlistId, decks: left.size }, 'goLive prepared again without decks Booth has no more');
    const leaveOut = new Map([...(r.leaveOut ?? []), ...left]);
    return this.asOfNow(playlistId, await this.check(playlistId, r.bundle, r.saved, leaveOut));
  }

  /**
   * What a goLive of `playlistId` applies: the prepare under way or a fresh one ready (used once), else a
   * new prepare. A prepare replaced meanwhile (the saved copy chosen) is followed to its replacement.
   */
  preparedFor(playlistId: string, saved = false): Promise<Prepared> {
    const cur = this.preps.get(playlistId);
    const usable = cur && (!cur.result || this.now() - (cur.doneAt ?? 0) <= PREPARED_TTL_MS);
    const prep = usable ? cur : this.startPrepare(playlistId, saved);
    const follow = (p: Prep): Promise<Prepared> =>
      p.promise.then((r) => {
        const next = this.preps.get(playlistId);
        if (!r.ok && r.reason === CANCELLED && next && next !== p) return follow(next);
        if (next === p) {
          clearTimeout(p.expiry);
          this.preps.delete(playlistId);
        }
        return r;
      });
    return follow(prep);
  }

  /**
   * `r`, or a new prepare when a font match file it names has gone since: the library keeps the files of a removed match
   * for a minute after the removal, and a saved copy may be prepared at the end of that minute.
   */
  async withMatchFiles(playlistId: string, r: Prepared): Promise<Prepared> {
    if (!r.ok || !r.matchFiles || r.matchFiles.every((path) => existsSync(path))) return r;
    this.log.warn({ playlistId }, 'goLive prepared again: files of a removed font match are gone');
    return this.withMatchFiles(playlistId, await this.preparedFor(playlistId, r.saved));
  }
}
