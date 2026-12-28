import type { AssetJob, ToAsset } from '@ordo/renderer/messages.ts';
import type { GoCounterWriter } from '@ordo/renderer/go-counter.ts';
import { GiveUpClock, type GiveUpEntry } from './giveup-clock.ts';
import { REFRESH_FADE_MS } from './late.ts';
import type { LinkTrace } from './link-trace.ts';
import {
  ADMIT_WINDOW_MS,
  type AssetBeat,
  type AssetPong,
  type ContentWhat,
  type FallbackFields,
  type FlipAck,
  type FlipLayer,
  HEARTBEAT_MS,
  type JobSlice,
  type JobSpan,
  type PictureClient,
  type PictureGone,
  type PictureHeld,
  type PictureReport,
  PING_CONFIRM_MS,
  type RerankItem,
  RANK_LIVE_FALLBACK,
  RANK_LIVE_PICTURE,
  RANK_LIVE_STANDIN,
  RANK_NEXT_PICTURE,
  type RingSnapshot,
  SLICE_CAP_MS,
  type StandInReport,
  type ToRenderPicture,
  standInKey,
} from './picture-contract.ts';
import type { ArmHSwitches } from './switches.ts';
import {
  type HeardBy,
  type Judgement,
  type WatchdogState,
  initial,
  judge,
  pingOutcome,
  picturesAllowed,
  step,
} from './watchdog.ts';

/**
 * The link's picture half (design/29 b1:chain items 2-4; ADR 0017): the race of a pictured
 * live cue (picture, fallback live draw, stand-in, previous frame), the arm of a pictured next cue, the give-up
 * clock, the asset-worker watchdog and the link trace. LinkCore creates it only when `picturesOn` (the one gate),
 * calls it for slides that have a picture row, and feeds it from its two port handlers only (`PictureClient`).
 * A cue with no picture row never reaches it (the base path, main's messages: C11).
 *
 * Rules, in the order they act:
 * - GO receipt: `goReceived(cue)` stamps the 150 ms anchor in the message handler (a second copy keeps the first).
 *   A live cue seen without a GO (restored state, take-over, hub restart) is a GO at its first send (liveSince).
 * - Probe at the GO: the picture or the fallback key held in the layer's STACK (never the stand-in, D5) -> one
 *   `flipCue`, no job. Not held -> in the same turn: `expectFlip` (D4, before the stand-in), the fallback live
 *   draw at R0, the picture at R1 (an armed picture still in flight is promoted by `rerank`, D7), the live
 *   stand-in, and the give-up armed at max(receipt, send) + 150.
 * - Whatever of picture and fallback is held first flips; the picture first cancels the fallback; the fallback
 *   first is replaced by the picture only while that cue is still live (an in-place fade).
 * - `flipAck` 'missing' of a real key: the fallback starts at once, `due` does not move. 'missing' of the stand-in
 *   key: nothing flips, the previous frame stays (no loop).
 * - Give-up (timer, every message, every tick): the best thing held flips (picture > fallback > stand-in), always
 *   with a 'giveup' record carrying its lateness. Nothing held and no stand-in (Q131): the previous slide stays,
 *   counted (`noStandIn`) and logged, never an older cue after a newer one.
 * - A newer GO cancels the older cue's picture, fallback and stand-in jobs at once.
 * - A re-draw of the cue on screen never gives up to a stand-in (first draw only).
 * - Watchdog (O4): SILENT 160 (Q144, scaled with the window; a fresh generation's grace, Q145) / HUNG 400 on
 *   live progress, judged while a live job is outstanding; a stall flips the stand-in when the live cue is not
 *   shown yet, and asks the host to restart the asset worker of THAT generation; past the respawn budget pictures
 *   are off until the window empties.
 */

/** A pictured slide of the live or armed cue, as LinkCore planned it. */
export type PicturedSlide = {
  cue: number;
  layer: number;
  /** The plan's slide key: the live draw (fallback) and the stand-in's base. */
  fallbackKey: string;
  pictureKey: string;
  hash: string;
  w: number;
  h: number;
  /** The slide job of the live draw (the fallback and the stand-in draw it). */
  job: Extract<AssetJob, { kind: 'slide' }>;
  /**
   * B2 (ADR 0018): a composite picture: the live set drawn over the picture file (`PictureJob.draw`, keyed
   * `pictureKey`). A new key for the same live cue (its video slot came, its live text changed) is a re-draw in
   * place, as any key change of the cue on screen. Absent: the B1 decode of `hash`.
   */
  draw?: Extract<AssetJob, { kind: 'slide' }>;
  fadeMs: number;
  /** How the slide comes in (`LayerPlan.fx`). */
  fx?: number;
  /** The GO's hub time (a future one is waited for: a scheduled GO). */
  at: number;
};

export type PictureLinkDeps = {
  now(): number;
  hubNow(): number;
  after(ms: number, fn: () => void): () => void;
  postRender(m: ToRenderPicture): void;
  postAsset(m: ToAsset): void;
  /** Send the live draw of the slide as a fallback through LinkCore's job path (tracked like its own jobs). */
  sendFallback(job: Extract<AssetJob, { kind: 'slide' }>, fields: FallbackFields): void;
  /** The renderer holds `key` in a stack (LinkCore's `held` report). */
  held(key: string): boolean;
  /**
   * Cancel a superseded cue's live fallback job that LinkCore still tracks (a GO BACK: the armed plan names the
   * same slide key, so its need-set keeps it): LinkCore forgets the key, so a later need sends it again at its own
   * rank. Absent (the fakes): LinkCore's need-set cancel alone.
   */
  release?(key: string): void;
  /** The slide layer's flip as LinkCore records it (so its own flips never fight this one). */
  flipped(layer: number, key: string, cue: number): void;
  /**
   * Rule g: the cue's OTHER layers that change at this GO, so its first flip moves every layer on one
   * frame. `seq` undefined: the keys the expectFlip protects (held or not). `seq` given: the first flipCue is being
   * posted; only the held ones (or '') ride it, and LinkCore records them as flipped by that seq (a 'missing' ack
   * undoes it). A layer not held stays on LinkCore's base flip. Absent (the fakes): the slide layer alone.
   */
  companions?(cue: number, seq: number | undefined): FlipLayer[];
  requestSync(): void;
  restartAsset(gen: number, reason: string): void;
  /**
   * O46 (Q167): the GO counter the render worker reads at its frames (`go-counter.ts`), written at a GO's receipt
   * before the receipt is stamped. Absent: the window shares no memory with its workers (the `goSeen` message only).
   */
  goCounter?: GoCounterWriter;
  diag(line: string): void;
  trace: LinkTrace;
  /** Arm H's test-mode toggles (switches.ts `?h=`): `order`, `nonext`, `admit` act here. Absent: shipping. */
  armH?: ArmHSwitches;
  /** The window's warm SILENT limit (owner Q143: `silentLimitMs` of its size). Absent: HEARTBEAT_MISS_MS. */
  silentMs?: number;
  /** The window's fresh grace (owner Q145: `freshSilentLimitMs` of its size). Absent: FRESH_SILENT_MS. */
  freshMs?: number;
};

type Shown = 'none' | 'standin' | 'fallback' | 'picture';

/** At most this many keys are kept from `pictureHeld` reports (4 layers x live, armed, queued, with room to spare). */
const STACK_KEYS_MAX = 32;

/**
 * PR 76 CI: an armed picture the render worker let go (`pictureGone` 'refused' or 'evicted' from a stack, while the
 * live cue's own content waited there for its flip) is sent again, at most this many times for one arm, so a stack
 * that keeps refusing it costs a bounded number of decodes (the worker's decode cache makes each one quick).
 */
export const ARMED_RESEND_MAX = 3;

type LiveEntry = {
  go: number;
  cue: number;
  s: PicturedSlide;
  siKey: string;
  shown: Shown;
  /** The cue reached the screen with a real key once: later key changes are re-draws, never a race. */
  drawn: boolean;
  started: boolean;
  fbJob: number;
  /** The fallback job whose 'fbcancel' is recorded (the picture flipped first): never recorded twice. */
  fbCancelled?: number;
  picJob: number;
  siJob: number;
  picFailed: boolean;
  needFallback: boolean;
  flipSeq: number;
  flipKey: string;
  /** When this GO's first flipCue was posted (the fast path's give-up anchor on a 'missing' answer); undefined: none. */
  firstFlipAt?: number;
  flipWhat: ContentWhat;
  noStandInCounted: boolean;
};

export class PictureLink implements PictureClient {
  private readonly d: PictureLinkDeps;
  private readonly giveUp: GiveUpClock;
  private gen = 0;
  private goSeq = 0;
  private jobSeq = 0;
  private flipSeq = 0;
  /** The GO stamped in the message handler: cue -> its go number (the newest only). */
  private stamped?: { cue: number; go: number };
  private e?: LiveEntry;
  /** The pictured armed cue whose jobs are out: its keys and job numbers. */
  private armed?: {
    cue: number;
    s: PicturedSlide;
    picJob: number;
    siJob: number;
    expectSent: boolean;
    /** Its picture job ended at the worker (span end or report): nothing of it runs any more (F2). */
    picEnded?: boolean;
    /** Times its picture was sent again after a stack let it go (`onGone`, at most ARMED_RESEND_MAX). */
    resends?: number;
  };
  /** The live cue's flip was acked 'ok' (D4: only then the next cue is expected). */
  private liveAcked = true;
  /** Arm H `defer`: the newest GO's receipt, and the timer that re-syncs when its window ends. */
  private lastGoAt = Number.NEGATIVE_INFINITY;
  private deferCancel: (() => void) | undefined;
  /** Keys held in a stack (pictureHeld slot 'stack', minus pictureGone) and each layer's stand-in slot. */
  private stack = new Set<string>();
  private slot = new Map<number, string>();
  /** Pictures that failed (error, refused, unsupported): their slides take the live draw from now on. */
  private failed = new Set<string>();
  /** Keys a flipAck named 'missing', not reported held since. */
  private missing = new Set<string>();
  /** The live-role jobs outstanding (watchdog) by key, and their job numbers. */
  private liveJobs = new Map<string, number>();
  private ws: WatchdogState = initial(0);
  private wdCancel?: () => void;
  private restartRequested = -1;
  private lastTurn = 0;
  /** Q146: the number of the watchdog's last ping (D1-like: restarts at 1 with a new link). */
  private pingSeq = 0;
  /** Q147: the span start (`at`) of each slide, fallback or stand-in draw of this generation running now. */
  private drawStarts = new Map<string, number>();
  /** O11: the longest beat gaps of this generation already traced ('beatgap'), fresh, warm and warm-bare (Q147). */
  private gapTraced = { fresh: 0, warm: 0, bare: 0 };
  /** Q131: give-ups with nothing held and no stand-in (the previous slide stayed). */
  noStandIn = 0;
  giveUps = 0;
  stalls = 0;
  /** O12: fallback draws of this race that failed (the worker's 'error' with their ids). */
  fallbackFailed = 0;

  constructor(d: PictureLinkDeps) {
    this.d = d;
    if (d.silentMs !== undefined || d.freshMs !== undefined) this.ws = initial(0, d.silentMs, d.freshMs);
    this.giveUp = new GiveUpClock({ now: d.now, after: d.after }, (e, now, late) =>
      this.onGiveUp(e, now, late),
    );
    this.lastTurn = d.now();
  }

  /** Whether pictures may be drawn now (the watchdog's budget, O4). */
  allowed(): boolean {
    return picturesAllowed(this.ws, this.d.now());
  }

  /**
   * O12: whether the live cue `cue` with this picture stays in the race though its picture failed (LinkCore keeps it
   * pictured): its stand-in, fallback or the previous slide (Q131), never the base path's undrawn key over them.
   */
  keeps(cue: number, pictureKey: string): boolean {
    const e = this.e;
    return !!e && e.cue === cue && e.s.pictureKey === pictureKey;
  }

  /** The failed picture keys (LinkCore arms their slides by the live draw). */
  hasFailed(pictureKey: string): boolean {
    return this.failed.has(pictureKey);
  }

  // ------------------------------------------------------------ inputs from LinkCore

  /**
   * A GO for `cue` arrived (in the message handler, before the state is applied to the plan). `moved`: the GO made
   * `cue` the live cue (a GO the state ignored, such as one to a cue that does not exist, drops nothing on screen).
   */
  goReceived(cue: number, clk?: { schedMs: number; rttMs: number }, moved = true): void {
    this.turn();
    const fresh = this.giveUp.go(cue);
    if (!fresh && this.stamped?.cue === cue) {
      this.d.trace.emit({ kind: 'go', key: '', cue, go: this.stamped.go, dup: true });
      return;
    }
    this.stamped = { cue, go: ++this.goSeq };
    // O46 (Q167): the counter first, then the receipt's stamp: a frame the render worker stamps before it reads the
    // counter unchanged is stamped before this receipt.
    if (moved) this.d.goCounter?.write(cue, this.stamped.go);
    this.lastGoAt = this.d.now();
    this.d.trace.emit({ kind: 'go', key: '', cue, go: this.stamped.go, ...clk });
    // GateFix3 (arm M): the render worker drops an older cue's pending upgrade now, not when this GO's expectFlip or
    // flipCue comes after the state is planned (a frame or more on 2 CPUs): O38 counts a flip of it drawn after this
    // receipt as stale.
    if (moved) this.d.postRender({ t: 'goSeen', cue, go: this.stamped.go });
    // Arm H (e), the admission rule: no armed job starts or is delivered within ADMIT_WINDOW_MS of this GO.
    if (this.d.armH?.admit) {
      const goAt = this.d.now();
      this.d.postAsset({ t: 'admit', goAt, windowMs: ADMIT_WINDOW_MS, go: this.stamped.go });
      this.d.trace.emit({
        kind: 'admit',
        key: '',
        cue,
        go: this.stamped.go,
        goAt,
        windowMs: ADMIT_WINDOW_MS,
      });
    }
  }

  /** The asset worker generation from `ports` (its first one included): watch it, send the live cue's jobs again. */
  onAssetGen(gen: number): void {
    // Q146: a ping of the older generation has no outcome any more.
    if (this.ws.ping) this.endPing('void');
    this.gen = gen;
    this.restartRequested = -1;
    this.ws = step(this.ws, { e: 'watch', gen, at: this.d.now() });
    this.drawStarts.clear();
    this.gapTraced = { fresh: 0, warm: 0, bare: 0 };
    this.liveJobs.clear();
    this.d.postAsset({ t: 'watch', gen, beatMs: HEARTBEAT_MS, sliceMs: SLICE_CAP_MS });
    const e = this.e;
    if (e) {
      e.started = false;
      e.fbJob = 0;
      e.picJob = 0;
      e.siJob = 0;
    }
    this.armed = undefined;
    this.d.requestSync();
  }

  /**
   * A new render worker: nothing it held is held; the live cue's give-up re-anchors at its next send. O13 (E-arms
   * F5): the live cue is drawn again, so its jobs go out again (their earlier results went to the old worker): its
   * picture (the asset worker's cache makes it quick when it was decoded), the stand-in and the fallback.
   */
  onRenderGen(): void {
    this.stack.clear();
    this.slot.clear();
    this.missing.clear();
    // D4 on the new renderer: with a live cue, the next cue is armed only after its flip there is acked (else the
    // armed content competes with the live cue's for the new stacks and evicts it, arm M).
    this.liveAcked = !this.e;
    const e = this.e;
    if (e) {
      e.started = false;
      e.shown = 'none';
      e.flipKey = '';
      e.drawn = false;
      e.fbJob = 0;
      e.picJob = 0;
      e.siJob = 0;
      e.noStandInCounted = false;
      e.firstFlipAt = undefined;
      this.giveUp.resend(e.cue);
    }
    this.armed = undefined;
  }

  /** The render worker says which cue it presents (telemetry): the give-up waits no more. */
  presented(cue: number | undefined): void {
    if (cue === undefined) return;
    this.giveUp.presented(cue);
    const e = this.e;
    if (e && e.cue === cue && (e.shown === 'fallback' || e.shown === 'picture')) e.drawn = true;
  }

  /**
   * The live cue is pictured: run its race. Called on every sync. `onScreen`: the cue is already shown by the base
   * path's draw of its fallback key (B2: its clip's slot or its picture row came after the GO): a re-draw in place,
   * never a new GO (no stand-in, no give-up; the slide shown stays until the picture is held). Only for a composite
   * (`s.draw`, B2 moving): a B1 picture runs the race of 0.13.0 whatever is on screen, so off is today's behaviour.
   */
  live(s: PicturedSlide, onScreen = false): void {
    this.turn();
    let e = this.e;
    if (!e || e.cue !== s.cue) {
      e = this.newGo(s);
      if (onScreen && s.draw && e.shown === 'none') {
        e.drawn = true;
        e.shown = 'fallback';
        e.flipKey = s.fallbackKey;
        e.flipWhat = 'fallback';
        // The flip of the cue on screen was acked by the base path: the next cue may be armed (D4).
        this.liveAcked = true;
      }
    } else if (e.s.fallbackKey !== s.fallbackKey || e.s.pictureKey !== s.pictureKey) {
      // A key change of the cue on screen is a re-draw: the old content stays until the new one is held. A picture
      // job of the older key not held yet is stale (B2: a composite made for another clip slot): cancelled. A B1
      // picture's older job is left to run, as in 0.13.0.
      if (
        (e.s.draw || s.draw) &&
        e.picJob &&
        e.s.pictureKey !== s.pictureKey &&
        !this.stack.has(e.s.pictureKey)
      ) {
        this.d.postAsset({ t: 'cancel', keys: [e.s.pictureKey] });
        this.d.trace.emit({
          kind: 'pcancel',
          key: e.s.pictureKey,
          cue: e.cue,
          job: e.picJob,
          jobKind: 'picture',
        });
        this.liveEnd(e.s.pictureKey);
      }
      e.s = s;
      e.siKey = standInKey(s.fallbackKey);
      e.started = false;
      e.fbJob = 0;
      e.picJob = 0;
      e.siJob = 0;
      e.picFailed = this.failed.has(s.pictureKey);
    } else e.s = s;
    this.drive(e);
  }

  /**
   * Whether `cue`'s other layers wait for its first flip (rule g): it is the race's live cue, nothing of it flipped
   * yet, it is not a re-draw of a cue on screen, and its give-up has not fired (after a give-up that flipped
   * nothing, Q131, the other layers take the base flip).
   */
  holdsCompanions(cue: number): boolean {
    const e = this.e;
    return !!e && e.cue === cue && e.shown === 'none' && !e.drawn && !this.giveUp.firedFor(cue);
  }

  /** The live cue is not pictured (a plain cue, or pictures went off): the race ends, its jobs are cancelled. */
  livePlain(): void {
    if (this.e) this.supersede(this.e);
    this.e = undefined;
  }

  /** The armed (next) cue: pictured, or undefined. Its picture and stand-in go out after the live flip's ack. */
  arm(s: PicturedSlide | undefined): void {
    const a = this.armed;
    if (a && (!s || a.cue !== s.cue || a.s.pictureKey !== s.pictureKey)) {
      if (!this.e || this.e.s.pictureKey !== a.s.pictureKey) this.cancelArmed(a);
      this.armed = undefined;
    }
    if (!s || this.failed.has(s.pictureKey) || (this.e && this.e.cue === s.cue)) return;
    // D4: armed only after the live flip is acked (arm H's `order` arms at once: the order before the rule).
    if (!this.liveAcked && !this.d.armH?.order) return;
    // Arm H's `defer`: nothing of the next cue (expectFlip, stand-in, picture) before ADMIT_WINDOW_MS after a GO.
    if (this.d.armH?.defer && !this.armed) {
      const wait = this.lastGoAt + ADMIT_WINDOW_MS - this.d.now();
      if (wait > 0) {
        if (!this.deferCancel)
          this.deferCancel = this.d.after(wait, () => {
            this.deferCancel = undefined;
            this.d.requestSync();
          });
        return;
      }
    }
    if (!this.armed) this.armed = { cue: s.cue, s, picJob: 0, siJob: 0, expectSent: false };
    const x = this.armed;
    if (!x.expectSent) {
      x.expectSent = true;
      this.d.postRender({
        t: 'expectFlip',
        layers: [{ layer: s.layer, key: s.pictureKey }],
        cue: s.cue,
        go: 0,
      });
      this.d.trace.emit({ kind: 'arm', key: s.pictureKey, cue: s.cue });
    }
    if (!x.siJob) x.siJob = this.sendStandIn(s, 'armed', 0);
    // Arm H's `nonext`: the next cue's picture job is not sent (its stand-in is).
    if (!x.picJob && !this.stack.has(s.pictureKey) && !this.d.armH?.nonext)
      x.picJob = this.sendPicture(s, 'armed', 0);
  }

  /** Cancel the armed cue's picture and stand-in (those not held). */
  private cancelArmed(a: { cue: number; s: PicturedSlide; picJob: number }): void {
    const keys = [a.s.pictureKey, standInKey(a.s.fallbackKey)].filter((k) => !this.stack.has(k));
    if (!keys.length) return;
    this.d.postAsset({ t: 'cancel', keys });
    this.d.trace.emit({
      kind: 'pcancel',
      key: a.s.pictureKey,
      cue: a.cue,
      job: a.picJob,
      jobKind: 'picture',
    });
  }

  /** Pictures turned off (the gate or a lost hub answer): cancel what is out, stop the timers, once. */
  off(): void {
    if (this.e) this.supersede(this.e);
    this.e = undefined;
    this.arm(undefined);
    this.wdCancel?.();
    this.wdCancel = undefined;
    this.liveJobs.clear();
  }

  /** After every applied message and on every tick (the give-up's late-timer checks). */
  check(): void {
    this.giveUp.check();
  }

  // ------------------------------------------------------------ the race

  private newGo(s: PicturedSlide): LiveEntry {
    const old = this.e;
    // A jump: the armed cue is not the one that goes live. Its picture is cancelled before the older live one's (whose
    // cancel frees the picture slot, Q151) and before the new jobs are sent: else the slot starts it, a decode nobody
    // wants, and the new live picture waits behind it until its cancel is read.
    const next = this.armed;
    if (next && next.cue !== s.cue && next.s.pictureKey !== s.pictureKey) {
      this.cancelArmed(next);
      this.armed = undefined;
    }
    if (old) this.supersede(old);
    let go: number;
    if (this.stamped?.cue === s.cue) go = this.stamped.go;
    else {
      // A live cue seen without its GO (restore, take-over, hub restart): a GO at its first send.
      go = ++this.goSeq;
      this.giveUp.go(s.cue);
      this.d.trace.emit({ kind: 'go', key: '', cue: s.cue, go });
    }
    const e: LiveEntry = {
      go,
      cue: s.cue,
      s,
      siKey: standInKey(s.fallbackKey),
      shown: 'none',
      drawn: false,
      started: false,
      fbJob: 0,
      picJob: 0,
      siJob: 0,
      picFailed: this.failed.has(s.pictureKey),
      needFallback: false,
      flipSeq: 0,
      flipKey: '',
      flipWhat: 'other',
      noStandInCounted: false,
    };
    // The armed cue went live: its picture (and stand-in) are promoted, never cancelled and sent again (D7). A picture
    // whose job already ENDED at the worker is not promoted (E-arms F2: a rerank of it waits for nothing): when it is
    // not held it is sent again live (the worker's decode cache makes it quick), else it is flipped. (An armed
    // stand-in the slot refused stays as it was: the live cue's give-up finds no stand-in, Q131.)
    const a = this.armed;
    if (a && a.cue === s.cue && a.s.pictureKey === s.pictureKey) {
      e.picJob = a.picEnded ? 0 : a.picJob;
      e.siJob = a.siJob;
      const items: RerankItem[] = [];
      if (e.picJob && !this.stack.has(s.pictureKey))
        items.push({ key: s.pictureKey, job: a.picJob, rank: RANK_LIVE_PICTURE, role: 'live', go });
      if (a.siJob && this.slot.get(s.layer) !== e.siKey)
        items.push({ key: e.siKey, job: a.siJob, rank: RANK_LIVE_STANDIN, role: 'live', go });
      if (items.length) {
        this.d.postAsset({ t: 'rerank', items });
        for (const it of items) {
          this.d.trace.emit({
            kind: 'rerank',
            key: it.key,
            cue: s.cue,
            job: it.job,
            role: 'live',
            rank: it.rank,
            go,
          });
          this.liveStart(it.key, it.job);
        }
      }
      this.armed = undefined;
    }
    this.liveAcked = false;
    this.e = e;
    return e;
  }

  private drive(e: LiveEntry): void {
    const s = e.s;
    if (this.isHeld(s.pictureKey)) {
      if (e.flipKey !== s.pictureKey) this.flip(e, s.pictureKey, 'picture');
      return;
    }
    const fb = this.isHeld(s.fallbackKey);
    // A fallback replaces nothing but a stand-in, the previous frame, or an older key of this cue (a re-draw).
    const current = e.flipKey === s.pictureKey || e.flipKey === s.fallbackKey;
    if (fb && (e.shown === 'none' || e.shown === 'standin' || !current))
      this.flip(e, s.fallbackKey, 'fallback');
    if (!e.started) {
      e.started = true;
      if (!fb) {
        // Q119: not ready at the GO -> everything in this turn; the stand-in after expectFlip (D4).
        this.d.postRender({
          t: 'expectFlip',
          // Both of the slide layer's candidates are the GO's targets: whichever lands first is flipped, so an
          // arm that overtakes the flipCue may evict neither (C1-int R1; the stack keeps two expected keys).
          layers: [
            { layer: s.layer, key: s.fallbackKey },
            ...(e.picFailed ? [] : [{ layer: s.layer, key: s.pictureKey }]),
            ...(e.drawn ? [] : (this.d.companions?.(e.cue, undefined) ?? [])),
          ],
          cue: e.cue,
          go: e.go,
        });
        if (!e.drawn) {
          this.sendFallbackFor(e);
          if (!e.picFailed && !e.picJob) e.picJob = this.sendPicture(s, 'live', e.go);
          if (!e.siJob && this.slot.get(s.layer) !== e.siKey) e.siJob = this.sendStandIn(s, 'live', e.go);
          // A scheduled GO (the hub's `at` ahead): the flip waits for it, and so does the give-up.
          const wait = s.at - this.d.hubNow();
          this.giveUp.sent(e.cue, wait > 0 ? this.d.now() + wait : undefined);
        } else {
          // A re-draw of the cue on screen: no stand-in, no give-up; the old content stays until the new one is held.
          this.sendFallbackFor(e);
          if (!e.picFailed && !e.picJob) e.picJob = this.sendPicture(s, 'live', e.go);
        }
      } else if (!e.picFailed && !e.picJob) e.picJob = this.sendPicture(s, 'live', e.go);
    }
    if (e.needFallback && !e.fbJob && !fb) this.sendFallbackFor(e);
  }

  /** Q148: whether the render worker holds `key` (a picture of the armed cue): its live-drawn arm may be released. */
  holds(key: string): boolean {
    return this.isHeld(key);
  }

  /**
   * Held in a stack: a `pictureHeld` (minus `pictureGone`) or LinkCore's `held` report; never a key a `flipAck`
   * just named 'missing' until it is reported held again (the `held` report can be older than the ack).
   */
  private isHeld(key: string): boolean {
    return !this.missing.has(key) && (this.stack.has(key) || this.d.held(key));
  }

  private flip(e: LiveEntry, key: string, what: ContentWhat, standIn = false): void {
    if (e.flipKey === key) return;
    const s = e.s;
    const seq = ++this.flipSeq;
    const fadeMs = e.shown === 'none' ? s.fadeMs : REFRESH_FADE_MS;
    // Rule g: the cue's first flip carries its other layers (those held); a replace in place carries the slide only.
    const others = e.shown === 'none' && !e.drawn ? (this.d.companions?.(e.cue, seq) ?? []) : [];
    e.flipSeq = seq;
    e.firstFlipAt ??= this.d.now();
    e.flipKey = key;
    e.flipWhat = what;
    e.shown = standIn ? 'standin' : what === 'picture' ? 'picture' : 'fallback';
    this.d.postRender({
      t: 'flipCue',
      layers: [standIn ? { layer: s.layer, key, standIn: true } : { layer: s.layer, key }, ...others],
      // A scheduled GO flips at the hub's `at`; any other flip at once on the render worker's own clock (0), so a
      // hub-offset step the render worker has not been told of yet never delays it (review ordering-3).
      at: s.at > this.d.hubNow() ? s.at : 0,
      fadeMs,
      ...(fadeMs > 0 && s.fx ? { fx: s.fx } : {}),
      cue: e.cue,
      seq,
      go: e.go,
    });
    this.d.flipped(s.layer, key, e.cue);
    if (what === 'picture') {
      // The picture first: its fallback and stand-in are no longer wanted.
      const drop = [s.fallbackKey, e.siKey].filter((k) => !this.stack.has(k) && this.slot.get(s.layer) !== k);
      if (e.fbJob && drop.includes(s.fallbackKey)) {
        e.fbCancelled = e.fbJob;
        this.d.trace.emit({ kind: 'fbcancel', key: s.fallbackKey, cue: e.cue, job: e.fbJob, go: e.go });
        this.liveEnd(s.fallbackKey);
      }
      if (e.fbJob || e.siJob) this.d.postAsset({ t: 'cancel', keys: drop });
      this.liveEnd(e.siKey);
    }
  }

  private supersede(e: LiveEntry): void {
    const s = e.s;
    const keys: string[] = [];
    if (e.picJob && !this.stack.has(s.pictureKey)) {
      keys.push(s.pictureKey);
      this.d.trace.emit({
        kind: 'pcancel',
        key: s.pictureKey,
        cue: e.cue,
        job: e.picJob,
        jobKind: 'picture',
      });
    }
    if (e.siJob && this.slot.get(s.layer) !== e.siKey) {
      keys.push(e.siKey);
      this.d.trace.emit({ kind: 'pcancel', key: e.siKey, cue: e.cue, job: e.siJob, jobKind: 'standin' });
    }
    if (e.fbJob && !this.stack.has(s.fallbackKey) && !this.d.held(s.fallbackKey)) {
      // Plan 1.2: every older cue's fallback is cancelled at a newer GO. LinkCore's need-set cancels it when no plan
      // names it; when one does (a GO BACK: it is the armed slide now) it is released here, before the new job.
      this.d.release?.(s.fallbackKey);
      // Recorded once a job: a fallback the picture's flip already cancelled is not recorded again.
      if (e.fbCancelled !== e.fbJob)
        this.d.trace.emit({ kind: 'fbcancel', key: s.fallbackKey, cue: e.cue, job: e.fbJob, go: e.go });
    }
    if (keys.length) this.d.postAsset({ t: 'cancel', keys });
    for (const k of [s.pictureKey, s.fallbackKey, e.siKey]) this.liveEnd(k);
  }

  private onGiveUp(g: GiveUpEntry, _now: number, lateness: number): void {
    const e = this.e;
    if (!e || e.cue !== g.cue || e.drawn) return;
    this.giveUps++;
    const s = e.s;
    const standIn = this.slot.get(s.layer) === e.siKey;
    const pic = this.isHeld(s.pictureKey);
    const fb = this.isHeld(s.fallbackKey);
    const real = e.shown === 'fallback' || e.shown === 'picture';
    const shown = !real && !pic && !fb && standIn ? 'standin' : 'none';
    this.d.trace.emit({ kind: 'giveup', key: s.fallbackKey, cue: e.cue, go: e.go, shown, lateness });
    if (real) return;
    if (pic) {
      this.flip(e, s.pictureKey, 'picture');
      return;
    }
    if (fb) {
      this.flip(e, s.fallbackKey, 'fallback');
      return;
    }
    if (standIn) {
      this.flip(e, e.siKey, 'standin', true);
      this.d.trace.emit({
        kind: 'standin',
        key: e.siKey,
        cue: e.cue,
        go: e.go,
        why: 'giveup',
        flipSeq: e.flipSeq,
      });
      return;
    }
    // Q131: nothing held, no stand-in: the previous slide stays until the stand-in or the slide is ready.
    this.countNoStandIn(e, 'give-up');
  }

  private countNoStandIn(e: LiveEntry, why: string): void {
    if (e.noStandInCounted) return;
    e.noStandInCounted = true;
    this.noStandIn++;
    this.d.diag(`cue ${e.cue}: nothing to show at the ${why} (no stand-in yet); the previous slide stays`);
  }

  // ------------------------------------------------------------ sends

  private sendFallbackFor(e: LiveEntry): void {
    if (e.fbJob) return;
    const job = ++this.jobSeq;
    e.fbJob = job;
    e.needFallback = false;
    const fields: FallbackFields = {
      fallbackFor: e.s.pictureKey,
      rank: RANK_LIVE_FALLBACK,
      gen: this.gen,
      job,
      go: e.go,
    };
    this.d.sendFallback(e.s.job, fields);
    this.d.trace.emit({ kind: 'fbstart', key: e.s.fallbackKey, cue: e.cue, job, go: e.go });
    this.d.trace.emit({
      kind: 'send',
      key: e.s.fallbackKey,
      cue: e.cue,
      job,
      jobKind: 'fallback',
      role: 'live',
      rank: RANK_LIVE_FALLBACK,
      go: e.go,
    });
    this.liveStart(e.s.fallbackKey, job);
  }

  private sendPicture(s: PicturedSlide, role: 'live' | 'armed', go: number): number {
    const job = ++this.jobSeq;
    const rank = role === 'live' ? RANK_LIVE_PICTURE : RANK_NEXT_PICTURE;
    this.d.postAsset({
      t: 'picture',
      job: {
        kind: 'picture',
        layer: s.layer,
        key: s.pictureKey,
        hash: s.hash,
        w: s.w,
        h: s.h,
        cue: s.cue,
        role,
        rank,
        gen: this.gen,
        job,
        go,
        ...(s.draw ? { draw: s.draw } : {}),
      },
    });
    this.d.trace.emit({
      kind: 'send',
      key: s.pictureKey,
      cue: s.cue,
      job,
      jobKind: 'picture',
      role,
      rank,
      go,
    });
    if (role === 'live') this.liveStart(s.pictureKey, job);
    return job;
  }

  private sendStandIn(s: PicturedSlide, role: 'live' | 'armed', go: number): number {
    // Quick words would show what has not come up yet (design/36).
    if (s.job.moves) return 0;
    const job = ++this.jobSeq;
    const key = standInKey(s.fallbackKey);
    this.d.postAsset({
      t: 'standIn',
      job: { ...s.job, key },
      meta: { layer: s.layer, key, cue: s.cue, role, gen: this.gen, job, go },
    });
    const rank = role === 'live' ? RANK_LIVE_STANDIN : RANK_NEXT_PICTURE;
    this.d.trace.emit({ kind: 'send', key, cue: s.cue, job, jobKind: 'standin', role, rank, go });
    if (role === 'live') this.liveStart(key, job);
    return job;
  }

  // ------------------------------------------------------------ render reports (PictureClient)

  onFlipAck(m: FlipAck): void {
    this.turn();
    const e = this.e;
    if (!e || m.seq !== e.flipSeq) return;
    if (m.outcome === 'ok') {
      this.d.trace.emit({
        kind: 'flip',
        key: e.flipKey,
        cue: e.cue,
        go: e.go,
        what: e.flipWhat,
        flipSeq: m.seq,
      });
      this.liveAcked = true;
      this.d.requestSync();
      return;
    }
    if (m.outcome === 'unsupported') {
      this.d.diag('the renderer has no cue flip: slide images off for this window');
      this.failed.add(e.s.pictureKey);
      return;
    }
    // 'missing': revalidated at flip time and gone (D5).
    const missing = m.missing ?? [];
    e.flipKey = '';
    if (missing.includes(e.siKey)) {
      e.shown = 'none';
      this.countNoStandIn(e, 'stand-in flip');
      return;
    }
    e.shown = 'none';
    for (const k of missing) {
      this.stack.delete(k);
      this.missing.add(k);
    }
    e.needFallback = true;
    // F13: the GO was not ready after all (what was held at it is gone): it runs the not-ready GO's turn now (Q119):
    // the expectFlip (a stack that does not expect the slide refuses it), the fallback, the picture and the live
    // stand-in, so the give-up has a stand-in to show.
    e.started = false;
    // Plan 1.2: due does not move: a fast-path GO's give-up runs from its first flip (about the GO's receipt), not
    // from this answer's receipt (review ordering-4). A scheduled GO's wait is not hold, as in `drive`.
    const wait = e.s.at - this.d.hubNow();
    this.giveUp.sent(e.cue, wait > 0 ? this.d.now() + wait : undefined, e.firstFlipAt);
    this.drive(e);
    this.giveUp.sent(e.cue);
  }

  onHeld(m: PictureHeld): void {
    this.turn();
    this.missing.delete(m.key);
    // The base path's content ('other') is LinkCore's `held` report's business: neither kept nor traced here.
    if (m.what === 'other' && m.slot === 'stack') return;
    if (m.slot === 'standIn') this.slot.set(m.layer, m.key);
    else {
      this.stack.delete(m.key);
      this.stack.add(m.key);
      // Bounded: a layer stack holds three keys; older reports are long gone or evicted.
      if (this.stack.size > STACK_KEYS_MAX) this.stack.delete(this.stack.values().next().value!);
    }
    this.d.trace.emit({ kind: 'held', key: m.key, cue: m.cue, job: m.job, what: m.what });
    const e = this.e;
    if (e && m.slot === 'stack' && (m.key === e.s.pictureKey || m.key === e.s.fallbackKey)) this.drive(e);
  }

  onGone(m: PictureGone): void {
    this.turn();
    let kept: boolean;
    if (m.slot === 'standIn') {
      kept = this.slot.get(m.layer) === m.key;
      if (kept) this.slot.delete(m.layer);
    } else kept = this.stack.delete(m.key);
    // Like `held`: the base path's content is not traced; a key kept here, or a picture or stand-in refused, is.
    if (kept || m.key.startsWith('pic|') || m.key.startsWith('si:'))
      this.d.trace.emit({
        kind: 'gone',
        key: m.key,
        cue: -1,
        why: m.why,
        slot: m.slot,
        ...(m.refusal ? { refusal: m.refusal } : {}),
      });
    // A 'refused' picture is not failed here: the render worker also refuses one its stack did not keep (a transient),
    // and since review performance-1 the asset worker decodes every picture it sends to fit the frame.
    // PR 76 CI: the armed cue's picture let go from a stack (refused while the live cue's content waited there for its
    // flip, or evicted) is sent again (the stack's rule: "the link re-arms what it sees is not held"), at most
    // ARMED_RESEND_MAX times an arm; else its GO finds only the live-drawn slide and shows that first.
    const a = this.armed;
    if (
      a &&
      m.slot === 'stack' &&
      (m.why === 'refused' || m.why === 'evicted') &&
      m.key === a.s.pictureKey &&
      a.picJob !== 0 &&
      (a.resends ?? 0) < ARMED_RESEND_MAX
    ) {
      a.resends = (a.resends ?? 0) + 1;
      a.picJob = 0;
      a.picEnded = false;
      this.arm(a.s);
    }
  }

  onRing(_ring: RingSnapshot): void {}

  // ------------------------------------------------------------ asset reports (PictureClient)

  onReport(m: PictureReport): void {
    this.turn();
    if (m.gen !== this.gen) return;
    this.heard('report');
    this.jobEnded(m.gen);
    this.jobStopped(m.key, m.gen);
    this.armedEnded(m.key, m.job);
    this.liveEnd(m.key, m.job);
    this.pingCheck();
    if (m.outcome === 'delivered') return;
    this.pictureFailed(m.key, `${m.outcome}${m.error ? ` (${m.error})` : ''}`);
  }

  /** A picture that will not be shown in this window: drawn live from now on, never asked for again. */
  private pictureFailed(key: string, why: string): void {
    this.failed.add(key);
    this.d.diag(`image ${key.slice(0, 40)}: ${why}; drawn live`);
    const e = this.e;
    if (e && e.s.pictureKey === key) {
      e.picFailed = true;
      e.needFallback = true;
      this.drive(e);
    }
    if (this.armed?.s.pictureKey === key) this.armed = undefined;
    this.d.requestSync();
  }

  onStandIn(m: StandInReport): void {
    this.turn();
    if (m.gen !== this.gen) return;
    this.heard('report');
    this.jobEnded(m.gen);
    this.jobStopped(m.key, m.gen);
    this.armedEnded(m.key, m.job);
    this.liveEnd(m.key, m.job);
    this.pingCheck();
  }

  onBeat(m: AssetBeat): void {
    this.turn();
    if (m.gen !== this.gen) return;
    this.heard('beat');
    this.ws = step(this.ws, { e: 'beat', gen: m.gen, at: m.at, liveWork: m.liveWork });
    this.traceGaps();
    this.pingCheck();
  }

  /**
   * The worker's answer to a ping (Q146): it tells the link the thread turns (a SILENT verdict is cancelled); it
   * cancels a HUNG one only when it names the live job running with recent progress. Not traced itself.
   */
  onPong(m: AssetPong): void {
    this.turn();
    if (m.gen !== this.gen) return;
    this.ws = step(this.ws, { e: 'pong', gen: m.gen, seq: m.seq, at: m.at, running: m.running });
    this.heard('pong');
    this.pingCheck();
  }

  onSpan(m: JobSpan): void {
    this.turn();
    if (m.gen !== this.gen) return;
    this.heard('span');
    // Q147: a slide, fallback or stand-in draw's span (worker clock), to tell a gap that is one such turn.
    if (m.kind === 'slide' || m.kind === 'fallback' || m.kind === 'standin') {
      if (m.phase === 'start') this.drawStarts.set(m.key, m.at);
      else {
        const from = this.drawStarts.get(m.key);
        this.drawStarts.delete(m.key);
        if (from !== undefined) this.ws = step(this.ws, { e: 'draw', gen: m.gen, from, to: m.at });
      }
    }
    if (m.kind === 'picture' || m.kind === 'fallback' || m.kind === 'standin')
      this.d.trace.emit({
        kind: m.phase === 'start' ? 'jobstart' : 'jobend',
        key: m.key,
        cue: -1,
        job: m.job,
        jobKind: m.kind,
        role: m.role,
        pool: m.pool,
        lane: m.lane,
        gen: m.gen,
        ...(m.cancelled ? { cancelled: true } : {}),
      });
    if (m.role === 'live') this.ws = step(this.ws, { e: 'liveWork', gen: m.gen, at: m.at });
    // O15: the watchdog counts a live job only while the worker runs it (started, not ended).
    if (m.phase === 'start')
      this.ws = step(this.ws, { e: 'jobStart', key: m.key, gen: m.gen, now: this.d.now() });
    if (m.phase === 'end' && !m.cancelled) this.ws = step(this.ws, { e: 'jobEnd', gen: m.gen, at: m.at });
    if (m.phase === 'end') this.jobStopped(m.key, m.gen);
    if (m.phase === 'end') this.armedEnded(m.key, m.job);
    if (m.phase === 'end') this.liveEnd(m.key, m.job);
    this.pingCheck();
  }

  /** A run of a picture job of this generation: traced only, for the causal check per slice. */
  onSlice(m: JobSlice): void {
    this.turn();
    if (m.gen !== this.gen) return;
    this.heard('slice');
    this.pingCheck();
    this.d.trace.emit({
      kind: 'slice',
      key: m.key,
      cue: -1,
      job: m.job,
      gen: m.gen,
      from: m.from,
      to: m.to,
      sliceOf: m.what,
    });
  }

  /**
   * O12: a fallback draw of this race failed (the asset worker's 'error' with its generation and job). Counted and
   * logged; the job ended. What is on screen stays: the stand-in, or the previous slide (Q131); the draw is not sent
   * again for this showing (a failing draw would loop).
   */
  onFallbackFailed(key: string, gen: number, job: number, error: string): void {
    this.turn();
    if (gen !== this.gen) return;
    const e = this.e;
    const mine = (e && e.s.fallbackKey === key && e.fbJob === job) || this.liveJobs.get(key) === job;
    this.heard('report');
    if (!mine) {
      this.pingCheck();
      return;
    }
    this.fallbackFailed++;
    this.d.diag(
      `cue ${e && e.s.fallbackKey === key ? e.cue : '?'}: its fallback draw failed (${error.slice(0, 80)}); ${e?.shown === 'standin' || (e && this.slot.get(e.s.layer) === e.siKey) ? 'the stand-in stays' : 'the previous slide stays until the stand-in'}`,
    );
    this.jobEnded(gen);
    this.jobStopped(key, gen);
    this.liveEnd(key, job);
    this.pingCheck();
  }

  onFallbackDone(key: string, gen: number | undefined, job: number | undefined): void {
    this.turn();
    if (job === undefined || gen !== this.gen) return;
    this.heard('report');
    this.jobEnded(gen);
    this.jobStopped(key, gen);
    this.liveEnd(key, job);
    this.pingCheck();
  }

  // ------------------------------------------------------------ the watchdog

  private turn(): void {
    this.lastTurn = this.d.now();
  }

  /** Q146: a message of the current generation reached the link (a waiting SILENT ping is cancelled by it). */
  private heard(what: HeardBy): void {
    if (this.ws.ping) this.ws = step(this.ws, { e: 'heard', gen: this.gen, what });
  }

  /**
   * Q146: after a message is read: a waiting ping that is cancelled now (or void: no live job outstanding) ends here,
   * and the watchdog goes back to its cadence. A confirmation is only ever taken by the ping's own timer.
   */
  private pingCheck(): void {
    if (!this.ws.ping) return;
    const o = pingOutcome(this.ws, this.d.now());
    if (o.outcome !== 'cancelled' && o.outcome !== 'void') return;
    this.endPing(o.outcome, o.outcome === 'cancelled' ? o.by : undefined);
    this.wdCancel?.();
    this.wdCancel = undefined;
    if (this.ws.live.length > 0) this.scheduleWatch();
  }

  /** Q146: the ping's outcome: traced (its verdict, outcome, what cancelled it and the wait) and cleared. */
  private endPing(outcome: 'cancelled' | 'confirmed' | 'void', by?: HeardBy | 'progress'): void {
    const p = this.ws.ping;
    if (!p) return;
    const now = this.d.now();
    const e = this.e;
    this.d.trace.emit({
      kind: 'ping',
      key: '',
      cue: e?.cue ?? -1,
      ...(e ? { go: e.go } : {}),
      why: p.why,
      gen: this.ws.gen,
      outcome,
      ...(by ? { by } : {}),
      waitMs: Math.round((now - p.sentAt) * 10) / 10,
    });
    this.ws = step(this.ws, { e: 'pingEnd', now, cancelled: outcome === 'cancelled' });
  }

  /** F2: the armed cue's picture job ended at the worker (a span end, a report). */
  private armedEnded(key: string, job: number): void {
    const a = this.armed;
    if (a && job === a.picJob && key === a.s.pictureKey) a.picEnded = true;
  }

  /** O15: the worker no longer runs a job of `key` (a span end, a report): it is not counted by HUNG. */
  private jobStopped(key: string, gen: number): void {
    this.ws = step(this.ws, { e: 'jobStop', key, gen, at: this.d.now() });
  }

  /** Q139: a job of the current generation ended (a report, at the link's receipt): the generation is warm. */
  private jobEnded(gen: number): void {
    this.ws = step(this.ws, { e: 'jobEnd', gen, at: this.d.now() });
  }

  /**
   * O11: trace a new longest beat gap of this generation (fresh and warm apart), by at least 1 ms. Q147: a warm one
   * that is one known one-turn draw carries `drawMs`; the longest warm gap that is not (bare) is traced as its own
   * series (a new bare maximum that is not a new warm maximum gets a record without `drawMs`).
   */
  private traceGaps(): void {
    const emit = (gapMs: number, fresh: boolean, drawMs: number | null) =>
      this.d.trace.emit({
        kind: 'beatgap',
        key: '',
        cue: -1,
        gen: this.ws.gen,
        gapMs: Math.round(gapMs * 10) / 10,
        fresh,
        ...(drawMs !== null ? { drawMs: Math.round(drawMs * 10) / 10 } : {}),
      });
    const t = this.gapTraced;
    if (this.ws.maxGapFresh >= t.fresh + 1) {
      t.fresh = this.ws.maxGapFresh;
      emit(t.fresh, true, null);
    }
    if (this.ws.maxGapWarm >= t.warm + 1) {
      t.warm = this.ws.maxGapWarm;
      emit(t.warm, false, this.ws.maxGapWarmDrawMs);
      if (this.ws.maxGapWarmDrawMs === null) t.bare = Math.max(t.bare, t.warm);
    }
    if (this.ws.maxGapWarmBare >= t.bare + 1) {
      t.bare = this.ws.maxGapWarmBare;
      emit(t.bare, false, null);
    }
  }

  private liveStart(key: string, job: number): void {
    this.liveJobs.set(key, job);
    this.ws = step(this.ws, { e: 'liveStart', key, now: this.d.now() });
    if (!this.wdCancel) this.scheduleWatch();
  }

  private liveEnd(key: string, job?: number): void {
    const j = this.liveJobs.get(key);
    if (j === undefined || (job !== undefined && job !== j)) return;
    this.liveJobs.delete(key);
    this.ws = step(this.ws, { e: 'liveEnd', key, gen: this.ws.gen, at: this.d.now() });
  }

  private scheduleWatch(): void {
    this.wdCancel = this.d.after(HEARTBEAT_MS, () => {
      this.wdCancel = undefined;
      this.watchTick(false);
    });
  }

  private watchTick(deferred: boolean): void {
    if (this.ws.live.length === 0) {
      if (this.ws.ping) this.endPing('void');
      return;
    }
    if (this.restartRequested === this.gen) return;
    const now = this.d.now();
    const e = this.e;
    const q = {
      now,
      linkGapMs: deferred ? 0 : now - this.lastTurn,
      deferred,
      liveCueShown: !!e && (e.drawn || e.shown === 'fallback' || e.shown === 'picture'),
    };
    const p = this.ws.ping;
    if (p) {
      // Q146: a verdict waits for its ping. Its outcome: cancelled by a message (normally taken at that message),
      // still waiting, or confirmed (nothing for PING_CONFIRM_MS), after reading what queued while the link was away.
      const o = pingOutcome(this.ws, now);
      if (o.outcome === 'cancelled' || o.outcome === 'void') {
        this.endPing(o.outcome, o.outcome === 'cancelled' ? o.by : undefined);
        this.scheduleWatch();
        return;
      }
      if (o.outcome === 'wait') {
        this.wdCancel = this.d.after(Math.max(1, PING_CONFIRM_MS - (now - p.sentAt)), () => {
          this.wdCancel = undefined;
          this.watchTick(false);
        });
        return;
      }
      const j = judge(this.ws, q);
      if (j.action === 'recheck') {
        this.recheck();
        return;
      }
      if (j.verdict !== 'silent' && j.verdict !== 'hung') {
        // The verdict no longer holds (e.g. a fresh generation now in one long turn, judged by its grace: O20).
        this.endPing('void');
        this.ws = { ...j.state, ping: null };
        this.scheduleWatch();
        return;
      }
      // Confirmed: the verdict acts, and only now its state (the respawn budget) is taken (Q146).
      this.endPing('confirmed');
      this.ws = { ...j.state, ping: null, quietFrom: this.ws.quietFrom };
      if (this.act(j, now)) this.scheduleWatch();
      return;
    }
    const j = judge(this.ws, q);
    if (j.action === 'recheck') {
      this.recheck();
      return;
    }
    if (j.verdict === 'silent' || j.verdict === 'hung') {
      // Q146: no action yet: ping the asset port and wait up to PING_CONFIRM_MS for any message of the generation.
      const seq = ++this.pingSeq;
      this.ws = step(this.ws, { e: 'ping', why: j.verdict, seq, now });
      this.d.postAsset({ t: 'ping', gen: this.gen, seq });
      this.wdCancel = this.d.after(PING_CONFIRM_MS, () => {
        this.wdCancel = undefined;
        this.watchTick(false);
      });
      return;
    }
    this.ws = j.state;
    this.scheduleWatch();
  }

  /** The link's own lag: judge again one turn later, after the messages queued meanwhile. */
  private recheck(): void {
    this.wdCancel = this.d.after(0, () => {
      this.wdCancel = undefined;
      this.watchTick(true);
    });
  }

  /** A confirmed verdict acts (Q146): trace, the stand-in, the respawn or pictures off. Whether to keep watching. */
  private act(j: Judgement, now: number): boolean {
    if (j.verdict !== 'silent' && j.verdict !== 'hung') return true;
    const e = this.e;
    this.stalls++;
    this.d.trace.emit({
      kind: 'stall',
      key: '',
      cue: e?.cue ?? -1,
      go: e?.go ?? 0,
      why: j.verdict,
      gen: this.gen,
      fresh: j.fresh,
    });
    if (j.flipStandin && e && e.shown === 'none') {
      if (this.slot.get(e.s.layer) === e.siKey) {
        this.flip(e, e.siKey, 'standin', true);
        this.d.trace.emit({
          kind: 'standin',
          key: e.siKey,
          cue: e.cue,
          go: e.go,
          why: j.verdict,
          flipSeq: e.flipSeq,
        });
      } else this.countNoStandIn(e, 'stall');
    }
    if (j.action === 'respawn') {
      this.restartRequested = this.gen;
      this.ws = step(this.ws, { e: 'respawned', now });
      this.d.trace.emit({ kind: 'respawn', key: '', cue: -1, gen: this.gen });
      this.d.restartAsset(this.gen, `the asset worker stalled (${j.verdict}, ${Math.round(j.forMs)} ms)`);
      return false;
    }
    if (j.action === 'picturesOff') {
      this.d.diag('the asset worker stalled again: slide images off for a minute, slides drawn live');
      this.d.requestSync();
      return false;
    }
    return true;
  }
}
