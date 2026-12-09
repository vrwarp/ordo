import type { AssetJob, HeldKeys } from '@ordo/renderer/messages.ts';
import {
  type AssetBeat,
  type AssetPong,
  type ContentWhat,
  type FallbackFields,
  type FlipLayer,
  type FromRenderPicture,
  isLiveRank,
  isStandInKey,
  type JobRank,
  type JobSlice,
  type JobSpan,
  type MonoMs,
  PICTURE_MAX_HEIGHT,
  PICTURE_MAX_WIDTH,
  type PictureGone,
  type PictureJob,
  type PictureReport,
  RANK_LIVE_FALLBACK,
  RANK_LIVE_STANDIN,
  RANK_NEXT_PICTURE,
  type RerankItem,
  RING_STALL_MS,
  type RingRecord,
  type RingSnapshot,
  type StandInMeta,
  type StandInReport,
  standInKey,
  type ToRenderPicture,
  worstWhat,
} from './picture-contract.ts';

/**
 * Test doubles of the B1 picture contract (`picture-contract.ts`, design/29's B1 blocks), so the link (Track C1) can
 * be built and tested before the real render stack (Track A) and asset worker (Track B) have every capability, and
 * so A and B have one suite to pass (`picture-contract.suite.test-util.ts`). Deterministic: time is a ManualClock.
 *
 * Contract freeze (guidance 44, 45): each fake is a MODEL of the real side's rules, not a looser stand-in, so a link
 * coded against it behaves the same on the real pair. The render fake copies LayerStack/CueFlips (stacks.ts,
 * cue-flip.ts) with fades of 0 and content always ready, plus the stand-in slot of contract D3 as amended by O5;
 * the asset fake copies the picture queue (picture-decode.ts) with the frozen rules: slots by kind, the same-key
 * rule, admission, rerank, beats with progress, slices, generations.
 */

// ---- a manual clock ----

type Timer = { at: number; n: number; fn: () => void; every?: number; dead?: boolean };

/** Discrete time for the fakes: `advance` runs every timer due, in time order (ties in the order set). */
export class ManualClock {
  private t = 0;
  private n = 0;
  private timers: Timer[] = [];

  now(): number {
    return this.t;
  }

  /** Run `fn` at now + ms. Returns a cancel function. */
  after(ms: number, fn: () => void): () => void {
    const tm: Timer = { at: this.t + Math.max(0, ms), n: this.n++, fn };
    this.timers.push(tm);
    return () => {
      tm.dead = true;
    };
  }

  /** Run `fn` every `ms` from now + ms. Returns a cancel function. */
  every(ms: number, fn: () => void): () => void {
    const tm: Timer = { at: this.t + ms, n: this.n++, fn, every: ms };
    this.timers.push(tm);
    return () => {
      tm.dead = true;
    };
  }

  advance(ms: number): void {
    const end = this.t + ms;
    for (;;) {
      this.timers = this.timers.filter((x) => !x.dead);
      let next: Timer | undefined;
      for (const x of this.timers)
        if (x.at <= end && (!next || x.at < next.at || (x.at === next.at && x.n < next.n))) next = x;
      if (!next) break;
      this.t = next.at;
      if (next.every) {
        next.at += next.every;
        next.n = this.n++;
      } else next.dead = true;
      next.fn();
    }
    this.t = end;
  }
}

// ---- the render side ----

/** What an offer carries besides its key: `AssetToRender`'s `standIn`, `what`, `job` and the cue. */
export type OfferOpts = { standIn?: { cue: number }; what?: ContentWhat; job?: number; cue?: number };

/**
 * The capabilities a render side has built (contract freeze): a suite case whose cap is false is skipped for that
 * side, never deleted. Track A owns them: `slot` the stand-in slot (and the present step running while a cue is
 * expected), `gone` the `pictureGone` reports, `ring` the ring's `flipSeq`/`go`/`what`. The fake has all.
 */
export type RenderCaps = { slot: boolean; gone: boolean; ring: boolean };
export const FAKE_RENDER_CAPS: RenderCaps = { slot: true, gone: true, ring: true };

/** What a render side does under the contract: the real one is the render worker's stack and ring (Track A). */
export interface RenderSide {
  /** Content for `key` arrived from the asset worker at monotonic `at`. */
  offer(layer: number, key: string, at: number, o?: OfferOpts): void;
  /** A link -> render message of the contract (`flipCue`, `expectFlip`, `ring`). */
  send(m: ToRenderPicture, at: number): void;
  /** A frame started at `at` (monotonic) and took `dur` ms: due flips present on it. */
  frame(at: number, dur: number): void;
  /** The layer's STACK keys (live, armed, queued); the stand-in slot is `standIn`. */
  held(layer: number): HeldKeys;
  /** The key in the layer's stand-in slot, '' when empty. */
  standIn(layer: number): string;
  /** Bitmaps offered (one per non-empty offer) and bitmaps the side closed (refused, evicted, released, dropped). */
  bitmaps(): { created: number; closed: number };
  /** How many frames ran the present step (a cue pending, or expected). */
  presents(): number;
  /** The render -> link messages since the last call. */
  take(): FromRenderPicture[];
}

/** A ring with the contract's semantics: seq, coalesced stall runs, `dropped` on overflow, go/flip ids. */
export class FakeRing {
  private recs: RingRecord[] = [];
  private seq = 0;
  private dropped = 0;
  /** The open stall run (the newest record while consecutive stalled frames continue). */
  private run: RingRecord | null = null;
  readonly capacity: number;
  constructor(capacity: number) {
    this.capacity = capacity;
  }

  private write(r: Omit<RingRecord, 'seq'>): RingRecord {
    const rec = { ...r, seq: this.seq++ };
    this.recs.push(rec);
    if (this.recs.length > this.capacity) {
      this.recs.shift();
      this.dropped++;
    }
    return rec;
  }

  go(cue: number, at: number, flipSeq = 0, go = 0, what: ContentWhat = 'other'): void {
    this.run = null;
    this.write({ kind: 'go', at, cue, flipSeq, go, what, drawn: true, frames: 0, maxDur: 0, totalDur: 0 });
  }

  flip(cue: number, at: number, flipSeq = 0, go = 0, what: ContentWhat = 'other', drawn = true): void {
    this.run = null;
    this.write({ kind: 'flip', at, cue, flipSeq, go, what, drawn, frames: 0, maxDur: 0, totalDur: 0 });
  }

  frame(at: number, dur: number): void {
    if (dur <= RING_STALL_MS) {
      this.run = null;
      return;
    }
    if (this.run && this.recs[this.recs.length - 1] === this.run) {
      this.run.frames++;
      this.run.maxDur = Math.max(this.run.maxDur, dur);
      this.run.totalDur += dur;
      return;
    }
    this.run = this.write({
      kind: 'stall-run',
      at,
      cue: -1,
      flipSeq: 0,
      go: 0,
      what: 'other',
      drawn: true,
      frames: 1,
      maxDur: dur,
      totalDur: dur,
    });
  }

  snapshot(): RingSnapshot {
    return {
      records: this.recs.map((r) => ({ ...r })),
      seq: this.seq,
      dropped: this.dropped,
      capacity: this.capacity,
    };
  }
}

type FakeLayer = {
  live: string;
  armed: string;
  queued: string;
  /**
   * stacks.ts `expectKey` (the expected cue's target) and `holdKey` (an acknowledged flip's), kept apart;
   * `expectKey2` a second expected key of the layer (a GO's fallback and picture, C1-int R1).
   */
  expectKey: string;
  expectKey2: string;
  holdKey: string;
  flipPending: boolean;
  flipKey: string;
  /** Hub time (FlipCue.at). */
  flipAt: number;
  /** The stand-in slot (contract D3): its key and owner cue. */
  slot: { key: string; cue: number } | null;
};

type Pending = { cue: number; seq: number; go: number; layers: FlipLayer[] };

/**
 * The render side as the contract states it: a model of LayerStack + CueFlips with fades of 0 and content always
 * ready (the real one is Track A's), plus the stand-in slot.
 *
 * - An offer replaces the armed key (evicting it) unless the armed key is protected (`expectFlip`'s target, an
 *   acknowledged flip's target, or a pending flip's); then it waits in a one-deep queue (latest wins, the loser
 *   evicted), promoted after the flip; a newcomer behind a protected queued key is let go (refused). A duplicate of
 *   the live key is dropped and still held.
 * - A `flipCue` is revalidated on receipt: every layer's key must be live, armed or queued ('' always; a
 *   `standIn: true` layer against its slot) or 'missing' names the keys gone and NOTHING changes. An 'ok' flip
 *   holds its keys and presents all its layers on the first frame whose hub time is at or after its `at`; a newer
 *   flip on a layer supersedes the older cue (no flip record for it). A flip whose key left the layer stays
 *   pending and shows nothing new.
 * - Held only when kept (`pictureHeld`); `pictureGone` for keys never flipped that leave or are not kept; one seq.
 * - Stand-in slot (D3 as amended by O5): owned by a held (pending) cue first, else the expected cue.
 */
export class FakeRenderSide implements RenderSide {
  private layers = new Map<number, FakeLayer>();
  private out: FromRenderPicture[] = [];
  private pending: Pending[] = [];
  private heldSeq = 0;
  private expectCue = -1;
  /** cue-flip.ts GateFix10: the newest GO seen whose own expectFlip or flipCue has not come (-1 none), and its go. */
  private goCue = -1;
  private seenGo = 0;
  private created = 0;
  private closed = 0;
  private nPresents = 0;
  /** The `what` of each key as offered. */
  private whatOf = new Map<string, ContentWhat>();
  /** Keys that have been live: their leaving is never a `pictureGone`. */
  private shown = new Set<string>();
  readonly ring: FakeRing;
  /** Hub time minus monotonic time (FlipCue.at is hub time, frames are monotonic). */
  readonly clockOffset: number;
  /** Test switch: an armed key is never protected (main's behaviour before Track A): the contract suite goes red. */
  unprotected = false;

  constructor(ringCapacity = 65_536, clockOffset = 0) {
    this.ring = new FakeRing(ringCapacity);
    this.clockOffset = clockOffset;
  }

  private layer(i: number): FakeLayer {
    let l = this.layers.get(i);
    if (!l) {
      l = {
        live: '',
        armed: '',
        queued: '',
        expectKey: '',
        expectKey2: '',
        holdKey: '',
        flipPending: false,
        flipKey: '',
        flipAt: 0,
        slot: null,
      };
      this.layers.set(i, l);
    }
    return l;
  }

  private protects(l: FakeLayer, k: string): boolean {
    return k !== '' && (k === l.expectKey || k === l.expectKey2 || k === l.holdKey);
  }

  private holds(l: FakeLayer, k: string): boolean {
    return k === l.live || k === l.armed || (l.queued !== '' && k === l.queued);
  }

  private isHeldCue(cue: number): boolean {
    return cue !== -1 && this.pending.some((p) => p.cue === cue);
  }

  private gone(
    layer: number,
    key: string,
    at: number,
    slot: 'stack' | 'standIn',
    why: 'evicted' | 'refused' | 'released',
    refusal?: PictureGone['refusal'],
  ): void {
    this.out.push({
      t: 'pictureGone',
      layer,
      key,
      at,
      seq: this.heldSeq++,
      slot,
      why,
      ...(refusal ? { refusal } : {}),
    });
  }

  /** A stack key leaves without having been live: closed, and reported gone unless it was shown. */
  private dropStack(layer: number, key: string, at: number): void {
    if (key === '') return;
    this.closed++;
    if (!this.shown.has(key)) this.gone(layer, key, at, 'stack', 'evicted');
  }

  private releaseSlot(layer: number, l: FakeLayer, at: number): void {
    if (!l.slot) return;
    this.closed++;
    this.gone(layer, l.slot.key, at, 'standIn', 'released');
    l.slot = null;
  }

  /** Close every slot whose owner is neither a held cue nor the expected cue (D3, O5). */
  /** Whether `cue` may own a stand-in slot: a held cue, the expected cue, or the GO seen (cue-flip.ts, GateFix10). */
  private ownsSlot(cue: number): boolean {
    return cue !== -1 && (this.isHeldCue(cue) || cue === this.expectCue || cue === this.goCue);
  }

  private prune(at: number): void {
    for (const [i, l] of this.layers) if (l.slot && !this.ownsSlot(l.slot.cue)) this.releaseSlot(i, l, at);
  }

  offer(layer: number, key: string, at: number, o: OfferOpts = {}): void {
    if (key !== '') this.created++;
    if (o.standIn) {
      this.offerStandIn(layer, key, o.standIn.cue, at, o);
      return;
    }
    const what = o.what ?? 'other';
    if (key !== '') this.whatOf.set(key, what);
    const l = this.layer(layer);
    if (isStandInKey(key)) {
      // D2: a stand-in key never enters the stacks.
      this.closed++;
      this.gone(layer, key, at, 'stack', 'refused', 'standin-key');
      return;
    }
    if (key !== '' && key === l.live) {
      // stacks.ts: a duplicate of the live key is dropped; the layer still holds the key.
      this.closed++;
    } else {
      const busy =
        !this.unprotected &&
        ((l.flipPending && l.armed === l.flipKey && key !== l.flipKey) ||
          (this.protects(l, l.armed) && key !== l.armed));
      if (busy) {
        if (l.queued !== '' && this.protects(l, l.queued) && key !== l.queued) {
          // The queue holds a protected target: the newcomer is let go, never held.
          if (key !== '') {
            this.closed++;
            this.gone(layer, key, at, 'stack', 'refused', 'stack');
          }
          return;
        }
        if (l.queued !== '') {
          if (l.queued === key) this.closed++;
          else this.dropStack(layer, l.queued, at);
        }
        l.queued = key;
      } else {
        if (l.armed !== '') {
          if (l.armed === key) this.closed++;
          else this.dropStack(layer, l.armed, at);
        }
        l.armed = key;
      }
    }
    if (key !== '' && this.holds(l, key))
      this.out.push({
        t: 'pictureHeld',
        layer,
        key,
        at,
        seq: this.heldSeq++,
        slot: 'stack',
        cue: o.cue ?? -1,
        job: o.job ?? 0,
        what,
      });
  }

  private offerStandIn(layer: number, key: string, cue: number, at: number, o: OfferOpts): void {
    const l = this.layer(layer);
    const owner = this.ownsSlot(cue);
    // O5: the held cue's stand-in is never displaced by another cue's.
    const blocked = l.slot !== null && l.slot.cue !== cue && this.isHeldCue(l.slot.cue);
    if (!isStandInKey(key) || !owner || blocked) {
      this.closed++;
      this.gone(
        layer,
        key,
        at,
        'standIn',
        'refused',
        !isStandInKey(key) ? 'malformed' : !owner ? 'not-owner' : 'slot-held',
      );
      return;
    }
    if (l.slot) {
      this.closed++;
      if (l.slot.key !== key) this.gone(layer, l.slot.key, at, 'standIn', 'evicted');
    }
    l.slot = { key, cue };
    this.whatOf.set(key, 'standin');
    this.out.push({
      t: 'pictureHeld',
      layer,
      key,
      at,
      seq: this.heldSeq++,
      slot: 'standIn',
      cue,
      job: o.job ?? 0,
      what: 'standin',
    });
  }

  private whatOfLayer(x: FlipLayer): ContentWhat {
    return x.standIn ? 'standin' : (this.whatOf.get(x.key) ?? 'other');
  }

  send(m: ToRenderPicture, at: number): void {
    switch (m.t) {
      case 'expectFlip':
        for (const l of this.layers.values()) {
          l.expectKey = '';
          l.expectKey2 = '';
        }
        // two keys of one layer: both expected (stacks.ts expectFlip adds the second)
        for (const x of m.layers) {
          const l = this.layer(x.layer);
          if (l.expectKey === '' || l.expectKey === x.key) l.expectKey = x.key;
          else l.expectKey2 = x.key;
        }
        this.expectCue = m.cue;
        this.goCue = -1;
        this.prune(at);
        return;
      case 'flipCue': {
        this.ring.go(m.cue, at, m.seq, m.go, worstWhat(m.layers.map((x) => this.whatOfLayer(x))));
        const missing = m.layers
          .filter((x) => {
            const l = this.layer(x.layer);
            if (x.standIn) return l.slot?.key !== x.key;
            return x.key !== '' && !this.holds(l, x.key);
          })
          .map((x) => x.key);
        if (missing.length) {
          this.out.push({ t: 'flipAck', seq: m.seq, cue: m.cue, outcome: 'missing', missing });
          return;
        }
        // The cue's expectFlip is now covered by the flip's own hold (cue-flip.ts).
        if (m.cue === this.expectCue) {
          for (const l of this.layers.values()) {
            l.expectKey = '';
            l.expectKey2 = '';
          }
          this.expectCue = -1;
        }
        for (const x of m.layers) {
          const l = this.layer(x.layer);
          l.holdKey = x.key;
          if (!(x.key === l.live && !l.flipPending)) {
            // A second flip on the layer overwrites the first: the older cue is superseded.
            l.flipPending = true;
            l.flipKey = x.key;
            l.flipAt = m.at;
          }
        }
        this.pending.push({ cue: m.cue, seq: m.seq, go: m.go, layers: m.layers.map((x) => ({ ...x })) });
        if (m.cue === this.goCue) this.goCue = -1;
        this.out.push({ t: 'flipAck', seq: m.seq, cue: m.cue, outcome: 'ok' });
        this.prune(at);
        return;
      }
      case 'goSeen':
        if (m.go !== this.seenGo) {
          this.seenGo = m.go;
          this.goCue = m.cue;
        }
        // cue-flip.ts `goSeen`: an older B1 cue's pending flip of the slide layer (1 in these rigs), or its pending
        // stand-in flip on any layer, is dropped at the GO's receipt; it settles superseded on the next frame.
        for (const [i, l] of this.layers) {
          if (!l.flipPending) continue;
          const owner = this.pending.findLast((p) =>
            p.layers.some((x) => x.layer === i && x.key === l.flipKey),
          );
          const x = owner?.layers.find((y) => y.layer === i && y.key === l.flipKey);
          if (owner && owner.cue !== m.cue && (i === 1 || x?.standIn)) l.flipPending = false;
        }
        {
          // older cues settle as superseded now (no ring flip), also one whose keys are already live
          const keep = this.pending.filter((p) => p.cue === m.cue);
          for (const p of this.pending)
            if (p.cue !== m.cue)
              for (const x of p.layers) {
                const l = this.layer(x.layer);
                if (
                  l.holdKey === x.key &&
                  !keep.some((q) => q.layers.some((y) => y.layer === x.layer && y.key === x.key))
                )
                  l.holdKey = '';
              }
          this.pending = keep;
        }
        return;
      case 'ring':
        this.out.push({ t: 'ring', ring: this.ring.snapshot() });
        return;
    }
  }

  frame(at: number, dur: number): void {
    if (this.expectCue !== -1 || this.pending.length > 0) this.nPresents++;
    const hub = at + this.clockOffset;
    for (const [i, l] of this.layers) {
      if (!l.flipPending || l.flipAt > hub) continue;
      const k = l.flipKey;
      if (k === l.live) {
        l.flipPending = false;
        continue;
      }
      if (l.slot && l.slot.key === k) {
        // D3: the stand-in MOVES from the slot into the layer; the stacks' armed and queued keys stay.
        if (l.live !== '') this.closed++;
        l.live = k;
        l.slot = null;
        l.flipPending = false;
        this.shown.add(k);
        continue;
      }
      if (l.armed !== k) {
        if (l.queued !== '' && l.queued === k) {
          this.dropStack(i, l.armed, at);
          l.armed = l.queued;
          l.queued = '';
        } else if (k === '') {
          this.dropStack(i, l.armed, at);
          l.armed = '';
        } else continue; // not held any more: the old content stays, the flip stays pending
      }
      const old = l.live;
      l.live = l.armed;
      l.armed = old;
      l.flipPending = false;
      if (l.live !== '') this.shown.add(l.live);
      if (l.queued !== '') {
        if (l.armed !== '') this.closed++;
        l.armed = l.queued;
        l.queued = '';
      }
    }
    // cue-flip.ts `presented`: a cue all of whose layers show its keys flipped; one that cannot any more is superseded.
    const keep: Pending[] = [];
    const settled: { p: Pending; done: boolean }[] = [];
    for (const p of this.pending) {
      let done = true;
      let gone = false;
      for (const x of p.layers) {
        const l = this.layer(x.layer);
        if (l.live === x.key) continue;
        done = false;
        if (!(l.flipPending && l.flipKey === x.key)) gone = true;
      }
      if (done || gone) {
        settled.push({ p, done });
        if (done) this.ring.flip(p.cue, at, p.seq, p.go, worstWhat(p.layers.map((x) => this.whatOfLayer(x))));
      } else keep.push(p);
    }
    this.pending = keep;
    for (const { p, done } of settled)
      for (const x of p.layers) {
        const l = this.layer(x.layer);
        if (
          l.holdKey === x.key &&
          !keep.some((q) => q.layers.some((y) => y.layer === x.layer && y.key === x.key))
        )
          l.holdKey = '';
        // D3: the owner cue presented with its real key: its stand-in is no longer wanted.
        if (done && !x.standIn && l.slot && l.slot.cue === p.cue) this.releaseSlot(x.layer, l, at);
      }
    this.prune(at);
    this.ring.frame(at, dur);
  }

  held(layer: number): HeldKeys {
    const l = this.layer(layer);
    return { live: l.live, armed: l.armed, queued: l.queued };
  }

  standIn(layer: number): string {
    return this.layer(layer).slot?.key ?? '';
  }

  bitmaps(): { created: number; closed: number } {
    return { created: this.created, closed: this.closed };
  }

  presents(): number {
    return this.nPresents;
  }

  take(): FromRenderPicture[] {
    const o = this.out;
    this.out = [];
    return o;
  }
}

// ---- the asset side ----

/** A fallback: a live 'slide' job drawn in place of a picture (`FallbackFields` on the send). */
export type FallbackJob = Extract<AssetJob, { kind: 'slide' }>;

/** Link -> asset messages the asset side takes under the contract (each is a `ToAsset` member). */
export type AssetIn =
  | { t: 'picture'; job: PictureJob }
  | { t: 'job'; job: FallbackJob; role: 'live'; fallback: FallbackFields }
  | { t: 'standIn'; job: FallbackJob; meta: StandInMeta }
  | { t: 'rerank'; items: RerankItem[] }
  | { t: 'admit'; goAt: MonoMs | null; windowMs: number; go: number }
  | { t: 'cancel'; keys: string[] }
  | { t: 'watch'; gen: number; beatMs: number; sliceMs: number }
  | { t: 'stall'; ms: number }
  | { t: 'ping'; gen: number; seq: number };

/** Asset -> link messages under the contract ('done' is a fallback's, as main's slide jobs answer). */
export type AssetOut =
  | AssetPong
  | PictureReport
  | StandInReport
  | AssetBeat
  | JobSpan
  | JobSlice
  | { t: 'done'; layer: number; key: string; ms: number; gen?: number; job?: number };

/**
 * The capabilities an asset side has built (contract freeze): a suite case whose cap is false is skipped for that
 * side, never deleted. Track B owns them: `rerank` (rerank, and the same-key adopt of a job in flight), `admit`
 * (the admission window, the armed stand-in's order, the per-kind start rule), `beats` (the beat fields, 'work'
 * beats per slice and settle, slices, the live stand-in at a slice boundary, generations). The fake has all.
 */
export type AssetCaps = { rerank: boolean; admit: boolean; beats: boolean };
export const FAKE_ASSET_CAPS: AssetCaps = { rerank: true, admit: true, beats: true };

/** What an asset side does under the contract: the real one is the asset worker's picture path (Track B). */
export interface AssetSide {
  send(m: AssetIn): void;
  /** Let `ms` of time pass (the fake's ManualClock; a real adapter advances fake timers). */
  advance(ms: number): void;
  now(): number;
  /** The asset -> link messages since the last call. */
  take(): AssetOut[];
  /** Pictures decoded and pictures closed by the worker itself (a delivered bitmap is the renderer's to close). */
  bitmaps(): { created: number; closed: number };
}

/** A failure of a key's job: a string means cause 'invalid'. */
export type FailOf = (
  key: string,
) => string | { error: string; cause: 'invalid' | 'missing' | 'unavailable' } | undefined;

/** The options a side is made with (the suite's `make`; a real adapter maps them onto its host's stubs). */
export type AssetSideOptions = {
  /** PICTURE decodes at once (default 1, as picture-decode.ts). Fallback and stand-in draws have their own slot. */
  slots?: number;
  /** How long a job's decode or draw takes, ms. */
  durationOf?: (key: string) => number;
  failOf?: FailOf;
  /** A picture whose DECODED bitmap is larger than the cap though its declared size is not. */
  oversizeOf?: (key: string) => boolean;
  /** A job that never settles: timer beats go on, no 'work' beat, no end span (the HUNG input). */
  hangKey?: string;
  /** A draw job that blocks the thread this long when it starts: no beat, no settle (the SILENT input). */
  blockOf?: (key: string) => number;
};

export type FakeAssetOptions = AssetSideOptions & { clock?: ManualClock };

type Kind = 'picture' | 'fallback' | 'standin';
/** Within a rank: a stand-in starts before a fallback, a fallback before a picture (contract header). */
const KIND_ORDER: Record<Kind, number> = { standin: 0, fallback: 1, picture: 2 };

/** Most urgent first: rank, then kind (KIND_ORDER), then arrival. */
function urgency(a: Entry, b: Entry): number {
  return a.rank - b.rank || KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.n - b.n;
}

type Entry = {
  key: string;
  layer: number;
  cue: number;
  rank: JobRank;
  role: 'live' | 'armed';
  kind: Kind;
  gen: number;
  job: number;
  go: number;
  /** Arrival order: the queue's tiebreak and the `running` map key. */
  n: number;
  cancelled: boolean;
  /** Of an older generation: settles silently (no span, no report, no beat), its bitmap closed. */
  mute: boolean;
  startedAt: number;
  /** Its last progress (start, slice end, settle): a pong's `lastWorkAt` (Q146). */
  workAt: number;
  settledAt: number;
  /** A draw's time left (ms) and whether it waits for its next slice. */
  left: number;
  resume: boolean;
  /** Settled, its delivery held by the admission window. */
  parked: boolean;
};

/**
 * The asset side as the contract states it (the real one is Track B's picture-decode.ts in the asset worker):
 *
 * - three kinds with their own slots: picture decodes (`slots`, default 1; asynchronous, off the thread), fallback
 *   draws (one) and stand-in draws (one); draws run on the worker's ONE thread in slices of `watch.sliceMs` (a
 *   stand-in in one slice), so nothing starts while a slice runs and a message waits for the slice end;
 * - start rule: per kind the most urgent waiting job (rank, then stand-in before picture, then arrival); a non-live
 *   job never starts while any live job waits; a live stand-in runs at the next slice boundary of a fallback; a draw
 *   that took its slot re-picks at its first slice (the most urgent then); a waiting picture the rule holds back
 *   holds back every less urgent picture too (the window's held armed pictures step aside);
 * - admission (`admit`): no armed job starts or is delivered in [goAt - w, goAt + w); a one-shot timer ends it;
 * - same key resent: waiting -> replaced; in flight -> adopted (new job, one report); cancelled in flight -> new job;
 * - cancel: a queued job is dropped, a running one settles (its picture bitmap closed), never reports;
 * - after `watch`: a beat at once and every `beatMs` (not while the thread is busy), a 'work' beat at every slice end
 *   and settle, a span per job; `stall` blocks the thread; a new generation drops the older one's work.
 */
export class FakeAssetSide implements AssetSide {
  readonly clock: ManualClock;
  private slots: number;
  private durationOf: (key: string) => number;
  private failOf: FailOf;
  private oversizeOf: (key: string) => boolean;
  private hangKey: string | undefined;
  private blockOf: (key: string) => number;
  private queue: Entry[] = [];
  private running = new Map<number, Entry>();
  private parked: Entry[] = [];
  private out: AssetOut[] = [];
  private n = 0;
  private watching: { gen: number; sliceMs: number } | null = null;
  private stopBeat: (() => void) | null = null;
  private work = 0;
  private liveWork = 0;
  private admitWin: { goAt: number; w: number } | null = null;
  private stopAdmit: (() => void) | null = null;
  private blockedUntil = -1;
  private created = 0;
  private closed = 0;
  /** The order jobs started in (keys), for tests. */
  readonly started: string[] = [];
  /** Test switch: start jobs in arrival order, ignoring rank: the contract suite goes red. */
  ignoreRank = false;
  /** Test switch: the admission window holds nothing. */
  ignoreAdmit = false;
  /** Test switch: one pool of `slots` for every kind (a live fallback waits behind a decode). */
  sharedSlots = false;

  constructor(o: FakeAssetOptions = {}) {
    this.clock = o.clock ?? new ManualClock();
    this.slots = o.slots ?? 1;
    this.durationOf = o.durationOf ?? (() => 20);
    this.failOf = o.failOf ?? (() => undefined);
    this.oversizeOf = o.oversizeOf ?? (() => false);
    this.hangKey = o.hangKey;
    this.blockOf = o.blockOf ?? (() => 0);
  }

  now(): number {
    return this.clock.now();
  }

  private blocked(): boolean {
    return this.clock.now() < this.blockedUntil;
  }

  private block(ms: number): void {
    this.blockedUntil = Math.max(this.blockedUntil, this.clock.now() + ms);
  }

  /** Run `fn` now, or when the thread is free again. */
  private onThread(fn: () => void): void {
    if (this.blocked()) this.clock.after(this.blockedUntil - this.clock.now(), () => this.onThread(fn));
    else fn();
  }

  /**
   * Let the thread turn: messages queued meanwhile run first, then the draw that yielded continues (only here: a
   * message handler never resumes a draw, as in the worker, where the draw is an awaiting task).
   */
  private yieldThenPump(): void {
    this.clock.after(0, () => this.onThread(() => this.pump(true)));
  }

  /**
   * A message is read at once: its effect on the queue (a job waiting, a cancel, a rerank, a window) is in place
   * before anything starts, as a worker reads every message queued during a slice before its next start. Nothing
   * STARTS while the thread is busy (a draw slice, a stall); that waits for the thread.
   */
  send(m: AssetIn): void {
    this.receive(m);
  }

  private receive(m: AssetIn): void {
    switch (m.t) {
      case 'picture': {
        const j = m.job;
        if (j.w > PICTURE_MAX_WIDTH || j.h > PICTURE_MAX_HEIGHT || !(j.w > 0) || !(j.h > 0)) {
          this.out.push({
            t: 'picture',
            layer: j.layer,
            key: j.key,
            gen: j.gen,
            job: j.job,
            outcome: 'refused',
          });
          return;
        }
        this.enqueue({
          key: j.key,
          layer: j.layer,
          cue: j.cue,
          rank: j.rank,
          role: j.role,
          kind: 'picture',
          gen: j.gen,
          job: j.job,
          go: j.go,
        });
        return;
      }
      case 'job':
        this.enqueue({
          key: m.job.key,
          layer: m.job.layer,
          cue: m.job.cueIndex,
          rank: m.fallback.rank,
          role: 'live',
          kind: 'fallback',
          gen: m.fallback.gen,
          job: m.fallback.job,
          go: m.fallback.go,
        });
        return;
      case 'standIn': {
        if (!this.watching) return; // contract: ignored without `watch`
        const s = m.meta;
        this.enqueue({
          key: s.key,
          layer: s.layer,
          cue: s.cue,
          rank: s.role === 'live' ? RANK_LIVE_STANDIN : RANK_NEXT_PICTURE,
          role: s.role,
          kind: 'standin',
          gen: s.gen,
          job: s.job,
          go: s.go,
        });
        return;
      }
      case 'rerank':
        if (!this.watching) return;
        for (const it of m.items) {
          const e = [...this.queue, ...this.running.values(), ...this.parked].find(
            (q) => q.key === it.key && q.job === it.job && !q.cancelled && !q.mute,
          );
          if (!e) continue; // unknown key or job number: ignored, no answer
          e.rank = it.rank;
          e.role = it.role;
          e.go = it.go;
        }
        this.releaseParked();
        this.pump();
        return;
      case 'admit': {
        if (!this.watching) return;
        this.stopAdmit?.();
        this.stopAdmit = null;
        this.admitWin = m.goAt === null ? null : { goAt: m.goAt, w: m.windowMs };
        const end = this.admitWin ? this.admitWin.goAt + this.admitWin.w : 0;
        // ONE-SHOT: the worker's own timer ends the window; nothing else needs to happen (guidance 7 item 3).
        if (this.admitWin && end > this.clock.now())
          this.stopAdmit = this.clock.after(end - this.clock.now(), () =>
            this.onThread(() => {
              this.releaseParked();
              this.pump();
            }),
          );
        this.releaseParked();
        this.pump();
        return;
      }
      case 'cancel': {
        const keys = new Set(m.keys);
        this.queue = this.queue.filter((e) => !keys.has(e.key));
        for (const r of this.running.values()) if (keys.has(r.key)) r.cancelled = true;
        this.parked = this.parked.filter((e) => {
          if (!keys.has(e.key)) return true;
          if (e.kind === 'picture') this.closed++;
          return false;
        });
        this.pump();
        return;
      }
      case 'watch': {
        if (this.watching && this.watching.gen !== m.gen) {
          // Nothing of an older generation is sent after a new watch: waiting work dropped, running work muted.
          this.queue = [];
          for (const e of this.parked) if (e.kind === 'picture') this.closed++;
          this.parked = [];
          for (const r of this.running.values()) r.mute = true;
        }
        if (!this.watching || this.watching.gen !== m.gen) {
          this.work = 0;
          this.liveWork = 0;
        }
        this.watching = { gen: m.gen, sliceMs: m.sliceMs };
        this.stopBeat?.();
        this.onThread(() => this.beat('timer'));
        this.stopBeat = this.clock.every(m.beatMs, () => {
          if (!this.blocked()) this.beat('timer');
        });
        return;
      }
      case 'stall':
        this.block(m.ms);
        this.clock.after(m.ms, () => this.onThread(() => this.pump(true)));
        return;
      case 'ping': {
        // Q146: answered at the thread's next turn (not while a slice or a stall holds it), after `watch` of `gen`.
        const gen = m.gen;
        const seq = m.seq;
        this.onThread(() => {
          if (!this.watching || this.watching.gen !== gen) return;
          const running: AssetPong['running'] = [];
          for (const r of this.running.values())
            if (!r.mute && r.startedAt >= 0)
              running.push({ key: r.key, job: r.job, role: r.role, lastWorkAt: r.workAt });
          this.out.push({ t: 'pong', gen, seq, at: this.clock.now(), running });
        });
        return;
      }
    }
  }

  private inWindow(): boolean {
    if (!this.admitWin || this.ignoreAdmit) return false;
    const t = this.clock.now();
    return t >= this.admitWin.goAt - this.admitWin.w && t < this.admitWin.goAt + this.admitWin.w;
  }

  private enqueue(
    e: Omit<
      Entry,
      'n' | 'cancelled' | 'mute' | 'startedAt' | 'workAt' | 'settledAt' | 'left' | 'resume' | 'parked'
    >,
  ): void {
    // A WAITING job sent again under its key is replaced (by key, as picture-decode.ts): one start, the new job.
    this.queue = this.queue.filter((q) => q.key !== e.key);
    // One IN FLIGHT (or settled and admission-held) and not cancelled: the new send adopts it, no second decode.
    const inFlight = [...this.running.values(), ...this.parked].find(
      (r) => r.key === e.key && !r.cancelled && !r.mute,
    );
    if (inFlight) {
      inFlight.job = e.job;
      inFlight.rank = e.rank;
      inFlight.role = e.role;
      inFlight.go = e.go;
      inFlight.gen = e.gen;
      this.releaseParked();
      this.pump();
      return;
    }
    this.queue.push({
      ...e,
      n: this.n++,
      cancelled: false,
      mute: false,
      startedAt: -1,
      workAt: -1,
      settledAt: -1,
      left: 0,
      resume: false,
      parked: false,
    });
    this.pump();
  }

  private busy(kind: Kind): number {
    let k = 0;
    for (const r of this.running.values()) if (this.sharedSlots || r.kind === kind) k++;
    return k;
  }

  private free(kind: Kind): boolean {
    const cap = this.sharedSlots ? this.slots : kind === 'picture' ? this.slots : 1;
    return this.busy(kind) < cap;
  }

  private startable(e: Entry): boolean {
    if (e.resume) return true;
    if (!this.free(e.kind)) return false;
    if (this.ignoreRank) return true;
    if (e.role === 'armed' && this.inWindow()) return false;
    // A draw that took its slot but has not run its first slice still waits, for the order and for admission.
    const pending = [...this.running.values()].filter((r) => r.resume && r.startedAt < 0 && !r.cancelled);
    // A non-live job never starts while any live job waits (admission).
    if (!isLiveRank(e.rank) && [...this.queue, ...pending].some((q) => q !== e && isLiveRank(q.rank)))
      return false;
    // Within a rank, a decode does not start ahead of a draw about to start (a stand-in before a picture).
    if (e.kind === 'picture' && pending.some((d) => d.rank === e.rank && urgency(d, e) < 0)) return false;
    return true;
  }

  /**
   * Start what may start while the thread is free: picture decodes (starting one takes no thread time) and at most
   * one draw slice (the most urgent new draw, or with `resume` the draw that yielded), which takes the thread.
   */
  private pump(resume = false): void {
    for (;;) {
      if (this.blocked()) return;
      this.requeueOvertaken();
      const cands = [...this.queue, ...(resume ? [...this.running.values()].filter((r) => r.resume) : [])];
      const order = this.ignoreRank ? cands.sort((a, b) => a.n - b.n) : cands.sort(urgency);
      // A decode takes no thread time: it starts before the thread is taken by a draw, unless a draw of its own rank
      // comes first (within a rank a stand-in starts before a picture).
      const draws = order.filter((x) => x.kind !== 'picture' && this.startable(x));
      // Per kind the most urgent waiting picture or none (one held by the window steps aside).
      const pic = order.find(
        (x) => x.kind === 'picture' && (this.ignoreRank || !(x.role === 'armed' && this.inWindow())),
      );
      const e =
        (pic && this.startable(pic) && !draws.some((d) => d.rank === pic.rank && urgency(d, pic) < 0)
          ? pic
          : undefined) ?? draws[0];
      if (!e) return;
      if (e.resume) this.slice(e);
      else {
        this.queue = this.queue.filter((q) => q !== e);
        this.start(e);
      }
    }
  }

  /**
   * A draw that took its slot but has not run its first slice gives the slot back when, by now, it may not start:
   * a more urgent job of its kind arrived, a live job waits and it is not live, or it is armed inside a window. At
   * its thread turn the worker picks the most urgent job then, not the one picked when the slot freed.
   */
  private requeueOvertaken(): void {
    if (this.ignoreRank) return;
    for (const r of [...this.running.values()]) {
      if (!r.resume || r.startedAt >= 0 || r.cancelled || r.mute) continue;
      this.running.delete(r.n); // as if the slot were free again: would it be r's turn?
      const overtaken =
        (r.role === 'armed' && this.inWindow()) ||
        (!isLiveRank(r.rank) && this.queue.some((q) => isLiveRank(q.rank))) ||
        this.queue.some((q) => q.kind === r.kind && urgency(q, r) < 0 && this.startable(q));
      if (!overtaken) {
        this.running.set(r.n, r);
        continue;
      }
      r.resume = false;
      this.queue.push(r);
    }
  }

  private span(e: Entry, phase: 'start' | 'end', cancelled?: boolean): void {
    if (!this.watching || e.mute) return;
    this.out.push({
      t: 'span',
      phase,
      key: e.key,
      job: e.job,
      kind: e.kind,
      role: e.role,
      lane:
        e.kind === 'picture' ? 'picture' : e.kind === 'standin' ? `standin ${e.layer}` : `layer ${e.layer}`,
      pool: e.kind === 'picture' ? 'picture' : 'general',
      gen: e.gen,
      at: this.clock.now(),
      ...(cancelled ? { cancelled: true } : {}),
    });
  }

  private liveOpen(): number {
    let k = 0;
    for (const e of [...this.queue, ...this.running.values(), ...this.parked])
      if (e.role === 'live' && !e.cancelled && !e.mute) k++;
    return k;
  }

  private beat(why: 'timer' | 'work'): void {
    if (!this.watching) return;
    this.out.push({
      t: 'beat',
      gen: this.watching.gen,
      at: this.clock.now(),
      why,
      work: this.work,
      liveWork: this.liveWork,
      liveOpen: this.liveOpen(),
    });
  }

  /** A slice ended or a decode settled: progress (a 'work' beat). */
  private workDone(e: Entry): void {
    if (!this.watching || e.mute) return;
    e.workAt = this.clock.now();
    this.work++;
    if (e.role === 'live') this.liveWork++;
    this.beat('work');
  }

  /**
   * A picture decode starts at once (its read and decode run off the thread). A draw takes its slot now and runs
   * its first slice at the next thread turn (as a lane job does), so a cancel read before then drops it unstarted.
   */
  private start(e: Entry): void {
    this.running.set(e.n, e);
    if (e.kind !== 'picture') {
      e.left = this.durationOf(e.key);
      e.resume = true;
      this.yieldThenPump();
      return;
    }
    e.startedAt = this.clock.now();
    e.workAt = e.startedAt;
    this.started.push(e.key);
    this.span(e, 'start');
    if (e.key === this.hangKey) return; // never settles
    this.clock.after(this.durationOf(e.key), () => this.onThread(() => this.settle(e)));
  }

  /** One synchronous slice of a draw on the thread (the first one starts the draw). */
  private slice(e: Entry): void {
    e.resume = false;
    if (e.startedAt < 0) {
      if (e.cancelled || e.mute) {
        this.running.delete(e.n); // cancelled before it ran: no span, no report
        return;
      }
      e.startedAt = this.clock.now();
      e.workAt = e.startedAt;
      this.started.push(e.key);
      this.span(e, 'start');
      if (e.key === this.hangKey) return; // never settles; the thread stays free
      const b = this.blockOf(e.key);
      if (b > 0) {
        this.block(b);
        this.clock.after(b, () => this.slice(e));
        return;
      }
    }
    const cap =
      e.kind === 'fallback' && this.watching && this.watching.sliceMs > 0 ? this.watching.sliceMs : e.left;
    const len = Math.min(cap, e.left);
    this.block(len);
    this.clock.after(len, () => {
      e.left -= len;
      if (e.left > 0 && !e.cancelled && !e.mute) {
        this.workDone(e);
        e.resume = true;
      } else this.settle(e);
      this.yieldThenPump();
    });
  }

  private settle(e: Entry): void {
    this.running.delete(e.n);
    e.settledAt = this.clock.now();
    const f = e.kind === 'fallback' ? undefined : this.failOf(e.key);
    const fail = typeof f === 'string' ? { error: f, cause: 'invalid' as const } : f;
    if (e.kind === 'picture' && !fail) this.created++;
    if (e.mute) {
      if (e.kind === 'picture' && !fail) this.closed++;
      this.pump();
      return;
    }
    if (e.cancelled) {
      if (e.kind === 'picture' && !fail) this.closed++;
      this.span(e, 'end', true);
      this.workDone(e);
      this.pump();
      return;
    }
    this.span(e, 'end');
    this.workDone(e);
    if (fail) {
      if (e.kind === 'picture')
        this.report(e, {
          outcome: 'error',
          error: fail.error,
          cause: fail.cause,
          decodeStartAt: e.startedAt,
          decodeEndAt: e.settledAt,
        });
      else
        this.out.push({
          t: 'standIn',
          layer: e.layer,
          key: e.key,
          cue: e.cue,
          gen: e.gen,
          job: e.job,
          outcome: 'error',
          error: fail.error,
        });
    } else if (e.kind === 'picture' && this.oversizeOf(e.key)) {
      this.closed++;
      this.report(e, { outcome: 'refused', decodeStartAt: e.startedAt, decodeEndAt: e.settledAt });
    } else if (e.role === 'armed' && this.inWindow()) {
      e.parked = true;
      this.parked.push(e);
    } else this.deliver(e);
    this.pump();
  }

  private releaseParked(): void {
    const go = this.parked.filter((e) => e.role === 'live' || !this.inWindow());
    if (!go.length) return;
    this.parked = this.parked.filter((e) => !go.includes(e));
    for (const e of go) this.deliver(e);
  }

  private report(e: Entry, r: Omit<PictureReport, 't' | 'layer' | 'key' | 'gen' | 'job'>): void {
    this.out.push({ t: 'picture', layer: e.layer, key: e.key, gen: e.gen, job: e.job, ...r });
  }

  private deliver(e: Entry): void {
    e.parked = false;
    if (e.kind === 'picture')
      this.report(e, {
        outcome: 'delivered',
        decodeStartAt: e.startedAt,
        decodeEndAt: e.settledAt,
        bytes: 1000,
      });
    else if (e.kind === 'standin')
      this.out.push({
        t: 'standIn',
        layer: e.layer,
        key: e.key,
        cue: e.cue,
        gen: e.gen,
        job: e.job,
        outcome: 'delivered',
        drawStartAt: e.startedAt,
        drawEndAt: e.settledAt,
      });
    else
      this.out.push({
        t: 'done',
        layer: e.layer,
        key: e.key,
        ms: e.settledAt - e.startedAt,
        gen: e.gen,
        job: e.job,
      });
  }

  advance(ms: number): void {
    this.clock.advance(ms);
  }

  take(): AssetOut[] {
    const o = this.out;
    this.out = [];
    return o;
  }

  bitmaps(): { created: number; closed: number } {
    return { created: this.created, closed: this.closed };
  }

  /** Keys waiting (not started), for tests. */
  waiting(): string[] {
    return this.queue.map((e) => e.key);
  }
}

// ---- builders ----

/** A picture job with defaults (1920x1080, armed, R2, gen 0, job 0, go 0). */
export function pictureJob(key: string, o: Partial<PictureJob> = {}): PictureJob {
  return {
    kind: 'picture',
    layer: 1,
    key,
    hash: `h-${key}`,
    w: 1920,
    h: 1080,
    cue: 0,
    role: 'armed',
    rank: RANK_NEXT_PICTURE,
    gen: 0,
    job: 0,
    go: 0,
    ...o,
  };
}

/** A synthetic slide job (one empty slide) under `key`: a fallback's or a stand-in's draw. */
export function fallbackJob(key: string, o: { layer?: number; cue?: number } = {}): FallbackJob {
  return {
    kind: 'slide',
    layer: o.layer ?? 1,
    key,
    cueIndex: o.cue ?? 0,
    slide: { id: `s-${key}`, objects: [] } as unknown as FallbackJob['slide'],
    isSong: false,
    look: {} as unknown as FallbackJob['look'],
    images: {},
  };
}

/** The `{t:'job'}` send of a fallback `key` for the picture `pictureKey` (contract FallbackFields). */
export function fallbackSend(
  key: string,
  pictureKey: string,
  o: { layer?: number; cue?: number; gen?: number; job?: number; go?: number } = {},
): Extract<AssetIn, { t: 'job' }> {
  return {
    t: 'job',
    job: fallbackJob(key, o),
    role: 'live',
    fallback: {
      fallbackFor: pictureKey,
      rank: RANK_LIVE_FALLBACK,
      gen: o.gen ?? 0,
      job: o.job ?? 0,
      go: o.go ?? 0,
    },
  };
}

/** The `{t:'standIn'}` send for the layer whose fallback key is `fallbackKey` (key `standInKey(fallbackKey)`). */
export function standInSend(
  fallbackKey: string,
  o: { layer?: number; cue?: number; role?: 'live' | 'armed'; gen?: number; job?: number; go?: number } = {},
): Extract<AssetIn, { t: 'standIn' }> {
  return {
    t: 'standIn',
    job: fallbackJob(fallbackKey, o),
    meta: {
      layer: o.layer ?? 1,
      key: standInKey(fallbackKey),
      cue: o.cue ?? 0,
      role: o.role ?? 'live',
      gen: o.gen ?? 0,
      job: o.job ?? 0,
      go: o.go ?? 0,
    },
  };
}
