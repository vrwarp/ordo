import {
  type ContentWhat,
  type ExpectFlip,
  type FlipCue,
  type FlipLayer,
  type FromRenderPicture,
  type GoneRefusal,
  type GoSeen,
  isStandInKey,
  monoNow,
  type PictureGone,
  WHAT_ORDER,
} from './picture-contract.ts';
import type { FrameGuard } from './engine.ts';
import type { GoCounterReader } from './go-counter.ts';
import { FlipRing } from './ring.ts';
import { LAYER_INDEX, type LayerStack, type StackContent } from './stacks.ts';

/** What `CueFlips` drives: the render engine (`RenderEngine` has these members). */
export type CueFlipHost<B> = {
  readonly layers: readonly LayerStack<B>[];
  offer(layer: number, c: StackContent<B>): void;
  flip(layer: number, key: string, at: number, fadeMs: number, cueIndex?: number, fx?: number): void;
  /** Keep a stand-in in the layer's slot for `cue` (the owner rule is CueFlips'); false: not kept (closed). */
  offerStandIn(layer: number, c: StackContent<B>, cue: number): boolean;
  /** Flip the layer's stand-in slot into its live stack at hub time `at`. */
  flipStandIn(layer: number, at: number): void;
  /** Close content that is not kept (its bitmaps). */
  close(c: StackContent<B>): void;
};

type Pending = { cue: number; seq: number; go: number; what: ContentWhat; layers: FlipLayer[] };

/** Offer metadata of the contract (`AssetToRender`): absent on main's path ('other', 0, -1, no stand-in). */
export type OfferMeta = {
  what?: ContentWhat;
  job?: number;
  cue?: number;
  standIn?: { cue: number };
  /** The asset worker generation of the job that made it (D1; absent on main's path). */
  gen?: number;
};

/** A key a layer kept and has not shown yet (it may be reported gone). */
type Kept = { key: string };

/** The worse of two ContentWhat by WHAT_ORDER. */
function worse(a: ContentWhat, b: ContentWhat): ContentWhat {
  return WHAT_ORDER.indexOf(a) <= WHAT_ORDER.indexOf(b) ? a : b;
}

/**
 * The render side of the B1 picture contract (ADR 0017 Decision 2 and O9; `picture-contract.ts`, D2-D5 as amended
 * by O5), on top of the engine's layer stacks:
 *
 * - `expectFlip`: the next cue's armed targets are protected on every layer (`LayerStack.expectFlip`): a later arm
 *   never evicts any of them. A newer `expectFlip` replaces the set. It also makes `cue` an owner of the stand-in
 *   slots and keeps the present step running every frame until that cue flips or a newer one is expected.
 * - `flipCue` ('go' in the ring = a flipCue received, one per flipCue; consumers pair go and flip on `flipSeq`):
 *   readiness is REVALIDATED here, at flip time: every layer's key must be held (live, armed or queued), a `standIn`
 *   layer's key must be in its slot for this cue, or the answer is `missing` with the keys gone and NO layer flips
 *   (the link starts their fallback at once). Otherwise every layer's flip is requested for the same `at` (the
 *   engine flips the layers of one `at` on one frame, `tickLayers`), each real target is protected until the cue
 *   presents (`LayerStack.holdFlip`), and the answer is `ok`. A `standIn` layer takes NO hold: the real target of
 *   the same cue keeps its protection and its pending flip ("parked") and flips over the stand-in when it is ready,
 *   a second flip record of the same `go`. A layer flipped by a newer cue drops an older cue's pending flip, real or
 *   stand-in, so an older cue never shows after a newer one. A stand-in flip already pending for the cue is not
 *   requested twice (a double give-up: 'ok', no second flip).
 * - The stand-in slot (D3, O5): owned by a held cue (a `flipCue` answered 'ok', not yet presented or superseded)
 *   first, else the expected cue (the cue of the newest `goSeen` counts as expected until its own `expectFlip` or
 *   `flipCue` comes: its live stand-in may arrive first, from another port, GateFix10); a stand-in for any other cue, or one that would displace the held cue's, is
 *   refused ('refused'); the slot is released when its cue presents with its real key, or is neither held nor
 *   expected any more ('released'). A second stand-in of the same cue replaces the first ('evicted' when its key
 *   differs).
 * - `pictureHeld` for every key a layer KEEPS (stack or slot), `pictureGone` for an offer it did not keep
 *   ('refused') and for a kept key that left without being shown ('evicted'); one counting `seq`, the loser before
 *   the newcomer.
 * - the flip ring: `go` and `flip` with the flipCue's `seq`, `go` and the worst `what` of its layers, a flip marked
 *   `drawn` false when the engine did not draw its frame; stalled frames from the frame gaps (`afterFrame`).
 *
 * Stamps: monoNow at the handler or the frame callback; the rAF time only measures frame gaps, so a flip is never
 * stamped before its go. `pending` is bounded: a cue in flight has one entry per `flipCue` (its stand-in flip and
 * its real one at most), and a newer cue on every layer settles the older ones on the next frame.
 */
export class CueFlips<B> {
  readonly ring: FlipRing;
  private host: CueFlipHost<B>;
  private post: (m: FromRenderPicture) => void;
  private pending: Pending[] = [];
  /** Cues settled on the current frame (reused: `presented` runs every frame while a cue is pending). */
  private readonly settled: Pending[] = [];
  private readonly settledDone: boolean[] = [];
  private heldSeq = 0;
  private expectCue = -1;
  /** The newest `expectFlip` was a GO's (go > 0), not an arm's. */
  private expectGo = false;
  /** The newest asset generation content came from (generations only grow): older content is closed (C6). */
  private contentGen = -1;
  private lastFrameAt = -1;
  /** Per layer: keys kept and never shown (at most armed + queued). */
  private readonly kept: Kept[][];
  /** Per layer: the `what` of the keys it holds (pruned to held keys). */
  private readonly whats: Map<string, ContentWhat>[];
  /** Per layer: the cue of its pending stand-in flip (-1 none). */
  private readonly standInFlipCue: Int32Array;
  /** Per layer: `LayerStack.flips` at the last sweep (a flip can evict a kept key). */
  private readonly seenFlips: Int32Array;
  /** Frames the present step ran (a cue pending or expected): the contract's S10 counter. */
  presents = 0;
  /**
   * The cue of the newest `flipCue` answered 'ok' (the live B1 cue), -1 after a newer GO's `expectFlip` or a plain
   * GO (`baseFlip`): its late picture is protected until the link flips it (`offer`).
   */
  private liveCue = -1;
  /** Per layer: the late picture of `liveCue` this class protected with the layer's hold ('' none). */
  private readonly lateHold: string[];
  /** The base path's (main's `flip`) pending slide flip of a cue: recorded in the ring when its key presents. */
  private base: { key: string; cue: number } | null = null;
  /** The GO number (the link's) this worker saw last (`goSeen`): its `seen` ring record is written once. */
  private seenGo = 0;
  /**
   * GateFix10: the cue of the newest GO seen (`goSeen`, message or counter) whose own `expectFlip` or `flipCue` has not
   * come yet (-1 none). It owns the stand-in slot as the expected cue does: the GO's live stand-in comes on the asset
   * port, which is not ordered with the link port, so it can arrive before the GO's `expectFlip` (epoch 10, arm J).
   */
  private goCue = -1;
  /** The link's GO counter (O46), when the window shares memory: a stand-in can see a GO before its message. */
  private counter: GoCounterReader | null = null;

  constructor(host: CueFlipHost<B>, post: (m: FromRenderPicture) => void, ring = new FlipRing()) {
    this.host = host;
    this.post = post;
    this.ring = ring;
    const n = host.layers.length;
    this.kept = Array.from({ length: n }, () => []);
    this.whats = Array.from({ length: n }, () => new Map());
    this.standInFlipCue = new Int32Array(n).fill(-1);
    this.seenFlips = new Int32Array(n);
    this.lateHold = Array.from({ length: n }, () => '');
  }

  /** Drop the late-picture holds this class set (a newer GO, a plain GO): an older cue's picture never blocks. */
  private dropLateHolds(): void {
    const layers = this.host.layers;
    for (let i = 0; i < layers.length; i++) {
      const k = this.lateHold[i]!;
      if (k === '') continue;
      if (layers[i]!.holdKey === k) layers[i]!.holdFlip('');
      this.lateHold[i] = '';
    }
  }

  private gone(
    layer: number,
    key: string,
    at: number,
    slot: PictureGone['slot'],
    why: PictureGone['why'],
    refusal?: GoneRefusal,
  ): void {
    this.post({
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

  private isHeldCue(cue: number): boolean {
    if (cue === -1) return false;
    for (const p of this.pending) if (p.cue === cue) return true;
    return false;
  }

  /** Whether `cue` may own a stand-in slot (D3, O5): a held cue, the expected cue, or the GO seen (GateFix10). */
  private ownsSlot(cue: number): boolean {
    return cue !== -1 && (cue === this.expectCue || cue === this.goCue || this.isHeldCue(cue));
  }

  /** S7e: whether the GO of `cue`, a slot's owner, has come (else the cue is only armed). */
  private goCame(cue: number): boolean {
    return cue === this.goCue || (cue === this.expectCue && this.expectGo) || this.isHeldCue(cue);
  }

  /** S7e: `cue`'s GO has come: its stand-in, already in a slot, waits for the cue's own slide now (`standInGo`). */
  private slotGo(cue: number): void {
    for (const ls of this.host.layers) if (ls.standInCue === cue) ls.standInGo = true;
  }

  /**
   * Content from the asset worker (or the link) for `layer`, offered to the engine and reported held or gone,
   * echoing the content's `what`, `job` and `cue`. Content with `standIn` goes to the layer's stand-in slot only;
   * a stand-in key without it is refused (D2).
   */
  offer(layer: number, c: StackContent<B>, at = monoNow(), o: OfferMeta = {}): void {
    // Content of an asset generation older than one already seen (a restarted worker's predecessor) is closed, never
    // stacked or slotted, and not reported: the link discards that generation's reports anyway.
    if (o.gen !== undefined && Number.isFinite(o.gen)) {
      if (o.gen < this.contentGen) {
        this.host.close(c);
        return;
      }
      this.contentGen = o.gen;
    }
    if (o.standIn) {
      this.offerStandIn(layer, c, o.standIn.cue, at, o);
      return;
    }
    const ls = this.host.layers[layer];
    if (ls && c.key !== '' && isStandInKey(c.key)) {
      this.host.close(c);
      this.gone(layer, c.key, at, 'stack', 'refused', 'standin-key');
      return;
    }
    // Q119 (live work outranks armed; arm Q2 at 3840): a picture of the LIVE cue that lands after the cue was shown
    // by its live-drawn slide waits for the link's flipCue in the armed stack or the queue. Until then the next cue's
    // arm must not evict it (the queue keeps the latest offer): it takes the layer's hold, which no pending flip owns
    // now, until the link flips it (its own hold then), a newer GO or a plain GO (`dropLateHolds`).
    let late = false;
    if (
      ls &&
      o.what === 'picture' &&
      o.cue !== undefined &&
      o.cue !== -1 &&
      o.cue === this.liveCue &&
      ls.liveStack.key !== c.key &&
      ls.holdKey === ''
    ) {
      ls.holdFlip(c.key);
      this.lateHold[layer] = c.key;
      late = true;
    }
    this.host.offer(layer, c);
    if (!ls || c.key === '') return;
    this.sweep(layer, at);
    if (!ls.holds(c.key)) {
      if (late) {
        ls.holdFlip('');
        this.lateHold[layer] = '';
      }
      this.gone(layer, c.key, at, 'stack', 'refused', 'stack');
      return;
    }
    const what = o.what ?? 'other';
    this.whats[layer]!.set(c.key, what);
    const kept = this.kept[layer]!;
    if (ls.liveStack.key !== c.key && !kept.some((k) => k.key === c.key)) kept.push({ key: c.key });
    this.post({
      t: 'pictureHeld',
      layer,
      key: c.key,
      at,
      seq: this.heldSeq++,
      slot: 'stack',
      cue: o.cue ?? -1,
      job: o.job ?? 0,
      what,
    });
  }

  /** A content the render worker refuses before the stacks see it (a picture that does not fit the frame). */
  refuse(layer: number, c: StackContent<B>, at = monoNow()): void {
    this.host.close(c);
    this.gone(layer, c.key, at, 'stack', 'refused', 'fit');
  }

  private offerStandIn(layer: number, c: StackContent<B>, cue: number, at: number, o: OfferMeta): void {
    const ls = this.host.layers[layer];
    // GateFix10: a GO the link counter shows and no message has brought yet is applied first (as `goSeen` would be).
    if (!this.ownsSlot(cue) && this.counter?.take()) {
      this.goSeen({ t: 'goSeen', cue: this.counter.cue, go: this.counter.go }, at, true);
    }
    const owner = this.ownsSlot(cue);
    // O5: the held cue's stand-in is never displaced by another cue's.
    const blocked = !!ls && ls.standInCue !== -1 && ls.standInCue !== cue && this.isHeldCue(ls.standInCue);
    if (!ls || !isStandInKey(c.key) || !owner || blocked) {
      this.host.close(c);
      const refusal = !ls || !isStandInKey(c.key) ? 'malformed' : !owner ? 'not-owner' : 'slot-held';
      this.gone(layer, c.key, at, 'standIn', 'refused', refusal);
      return;
    }
    const old = ls.standInKey;
    if (!this.host.offerStandIn(layer, c, cue)) {
      this.gone(layer, c.key, at, 'standIn', 'refused', 'host');
      return;
    }
    ls.standInGo = this.goCame(cue);
    if (old !== '' && old !== c.key) this.gone(layer, old, at, 'standIn', 'evicted');
    this.post({
      t: 'pictureHeld',
      layer,
      key: c.key,
      at,
      seq: this.heldSeq++,
      slot: 'standIn',
      cue,
      job: o.job ?? 0,
      what: 'standin',
    });
  }

  /**
   * After an offer or a flip on `layer`: a kept key the layer no longer holds left without being shown
   * ('evicted'); a kept key that is live now was shown (never reported). `whats` keeps only held keys.
   */
  private sweep(layer: number, at: number): void {
    const ls = this.host.layers[layer]!;
    const kept = this.kept[layer]!;
    let keep = 0;
    for (const k of kept) {
      if (ls.liveStack.key === k.key) continue;
      if (!ls.holds(k.key)) {
        this.gone(layer, k.key, at, 'stack', 'evicted');
        continue;
      }
      kept[keep++] = k;
    }
    kept.length = keep;
    const whats = this.whats[layer]!;
    if (whats.size > 3) for (const key of [...whats.keys()]) if (!ls.holds(key)) whats.delete(key);
    this.seenFlips[layer] = ls.flips;
  }

  /** Close the layer's stand-in slot, reported 'released'. */
  private releaseSlot(layer: number, at: number): void {
    const ls = this.host.layers[layer]!;
    const key = ls.standInKey;
    if (key === '') return;
    ls.dropStandIn();
    this.standInFlipCue[layer] = -1;
    this.gone(layer, key, at, 'standIn', 'released');
  }

  /** Close every slot whose owner is neither a held cue nor the expected cue (D3, O5). */
  private prune(at: number): void {
    /* @hot */
    const layers = this.host.layers;
    for (let i = 0; i < layers.length; i++) {
      const c = layers[i]!.standInCue;
      if (c !== -1 && !this.ownsSlot(c)) this.releaseSlot(i, at);
    }
  }

  expectFlip(m: ExpectFlip, at = monoNow()): void {
    // A GO's expectFlip (go > 0; an arm sends go 0) is a newer cue: no older cue's pending flip shows after it.
    if (m.go > 0) {
      this.dropOlder(m.cue, m.layers);
      this.liveCue = -1;
      this.dropLateHolds();
    }
    for (const ls of this.host.layers) ls.expectFlip('');
    for (const x of m.layers) this.host.layers[x.layer]?.expectFlip(x.key);
    this.expectCue = m.cue;
    this.expectGo = m.go > 0;
    if (m.go > 0) this.slotGo(m.cue);
    // The GO's own message (or a newer arm): the expected cue says who owns the slot from here (GateFix10).
    this.goCue = -1;
    this.prune(at);
  }

  /**
   * A GO for `m.cue` reached the link (`GoSeen`, before its `expectFlip` or `flipCue`): an older cue's pending
   * slide-layer flip (a B1 cue's, or the base path's of a plain cue) and every older cue's pending stand-in flip are
   * dropped now, not when the GO's own message comes. The dropped B1 cues settle as superseded on the next frame
   * (holds released, no ring flip); what is on the screen stays. The cue's own flips and the other layers' are left
   * to the GO's messages.
   */
  goSeen(m: GoSeen, at = monoNow(), byCounter = false): void {
    // O46 (Q167): when this GO reached the render worker, once per GO (the window from the link's receipt).
    if (m.go !== this.seenGo) {
      this.seenGo = m.go;
      this.ring.seen(m.cue, at, m.go, byCounter);
      // GateFix10: the GO's cue owns the stand-in slot until its own expectFlip or flipCue comes.
      this.goCue = m.cue;
      this.slotGo(m.cue);
    }
    const layers = this.host.layers;
    for (let i = 0; i < layers.length; i++) {
      const si = this.standInFlipCue[i]!;
      if (si !== -1 && si !== m.cue) {
        layers[i]!.cancelStandInFlip();
        this.standInFlipCue[i] = -1;
      }
    }
    const ls = layers[LAYER_INDEX.slide];
    if (ls?.flipPending) {
      const key = ls.flipKey;
      const owner = this.flipOwner(LAYER_INDEX.slide, key);
      // The base path's pending slide flip of an older cue (a plain cue) goes too: LinkCore sends the slide of the GO's
      // cue whatever it sent before (its flips compare the cue), so nothing waits on the dropped one.
      const b = this.base;
      const olderBase = owner === -1 && b !== null && b.key === key && b.cue !== m.cue;
      if ((owner !== -1 && owner !== m.cue) || olderBase) {
        ls.cancelFlip();
        if (b?.key === key) this.base = null;
      }
    }
    // An older cue still pending settles now as superseded (no ring flip): also one whose keys are already live (a
    // flipCue of the slide the base path shows: nothing is drawn, so its flip would be a later frame's record).
    let keep = 0;
    const older = this.settled;
    older.length = 0;
    for (const p of this.pending) {
      if (p.cue !== m.cue) older.push(p);
      else this.pending[keep++] = p;
    }
    this.pending.length = keep;
    for (const p of older) this.release(p, false, monoNow());
    older.length = 0;
  }

  /**
   * O46 (Q167): the engine's frame guard on the link's GO counter (`go-counter.ts`). `apply` takes the newest GO the
   * counter shows and applies it as its `goSeen` would (the message, when it comes later, finds nothing more to drop);
   * `stamp` is the frame's stamp for `afterFrame` (`takeStamp`), taken after the draw and before `changed` reads.
   */
  goGuard(reader: GoCounterReader): FrameGuard {
    this.counter = reader;
    const seen: GoSeen = { t: 'goSeen', cue: -1, go: 0 };
    return {
      apply: () => {
        /* @hot */
        if (!reader.take()) return false;
        seen.cue = reader.cue;
        seen.go = reader.go;
        this.goSeen(seen, monoNow(), true);
        return true;
      },
      stamp: () => {
        /* @hot */
        this.frameStamp = monoNow();
      },
      changed: () => reader.changed(),
    };
  }

  /** The guarded frame's stamp (`goGuard`), once: -1 when the frame took none (no guard, or no draw). */
  takeStamp(): number {
    /* @hot */
    const s = this.frameStamp;
    this.frameStamp = -1;
    return s;
  }

  private frameStamp = -1;

  /**
   * A settled cue's holds released (unless a cue still pending flips the same key on that layer); `done`: it
   * presented with its real keys, so its stand-in slot is released (D3).
   */
  private release(p: Pending, done: boolean, at: number): void {
    const layers = this.host.layers;
    for (const x of p.layers) {
      const ls = layers[x.layer]!;
      if (x.standIn) {
        if (this.standInFlipCue[x.layer] === p.cue) this.standInFlipCue[x.layer] = -1;
        continue;
      }
      // D3: the owner cue presented with its real key: its stand-in is no longer wanted.
      if (done && ls.standInCue === p.cue) this.releaseSlot(x.layer, at);
      // A hold is released unless a cue still pending flips the same key on that layer.
      if (ls.holdKey !== x.key) continue;
      if (this.pending.some((q) => q.layers.some((y) => y.layer === x.layer && y.key === x.key))) continue; // alloc-ok: settle only
      ls.holdFlip('');
    }
  }

  private whatOf(x: FlipLayer): ContentWhat {
    return x.standIn ? 'standin' : (this.whats[x.layer]?.get(x.key) ?? 'other');
  }

  flipCue(m: FlipCue, at = monoNow()): void {
    const layers = this.host.layers;
    let what: ContentWhat = 'other';
    for (const x of m.layers) what = worse(what, this.whatOf(x));
    this.ring.go(m.cue, at, m.seq, m.go, what);
    const missing: string[] = [];
    for (const x of m.layers) {
      const ls = layers[x.layer];
      let held = false;
      if (ls && x.standIn) held = x.key !== '' && ls.standInCue === m.cue && ls.standInKey === x.key;
      else if (ls) held = x.key === '' || ls.holds(x.key);
      if (!held) missing.push(x.key);
    }
    if (missing.length) {
      this.post({ t: 'flipAck', seq: m.seq, cue: m.cue, outcome: 'missing', missing });
      return;
    }
    if (m.layers.length > 0 && m.layers.every((x) => x.standIn && this.standInFlipCue[x.layer] === m.cue)) {
      this.post({ t: 'flipAck', seq: m.seq, cue: m.cue, outcome: 'ok' });
      return;
    }
    // The cue's expectFlip is now covered by the flip's own hold.
    if (m.cue === this.expectCue) {
      for (const ls of layers) ls.expectFlip('');
      this.expectCue = -1;
    }
    for (const x of m.layers) {
      const ls = layers[x.layer]!;
      // A newer cue on this layer: an older cue's pending stand-in flip never shows after it.
      const si = this.standInFlipCue[x.layer]!;
      if (si !== -1 && si !== m.cue) {
        ls.cancelStandInFlip();
        this.standInFlipCue[x.layer] = -1;
      }
      if (x.standIn) {
        // No hold: the real target keeps its protection. An older cue's pending real flip on this layer is
        // dropped; this cue's own stays pending (parked) and flips over the stand-in when ready.
        if (ls.flipPending && this.flipOwner(x.layer, ls.flipKey) !== m.cue) ls.cancelFlip();
        this.host.flipStandIn(x.layer, m.at);
        this.standInFlipCue[x.layer] = m.cue;
      } else {
        // The flip takes the layer's hold: a late picture's hold (this key or another) ends here.
        this.lateHold[x.layer] = '';
        ls.holdFlip(x.key);
        this.host.flip(
          x.layer,
          x.key,
          m.at,
          m.fadeMs,
          x.layer === LAYER_INDEX.slide ? m.cue : undefined,
          m.fx,
        );
      }
    }
    this.pending.push({
      cue: m.cue,
      seq: m.seq,
      go: m.go,
      what,
      layers: m.layers.map((x) => (x.standIn ? { layer: x.layer, key: x.key, standIn: true } : { ...x })),
    });
    this.liveCue = m.cue;
    // The GO's cue is held now (GateFix10: it no longer needs the GO seen to own its slot).
    if (m.cue === this.goCue) this.goCue = -1;
    this.post({ t: 'flipAck', seq: m.seq, cue: m.cue, outcome: 'ok' });
    this.prune(at);
  }

  /**
   * A newer GO of `cue` (Q131): every older cue's pending stand-in flip is cancelled on every layer, and an
   * older pending real flip on a layer the GO names is cancelled unless its key is one of the GO's targets there.
   * The dropped cues settle as superseded on the next frame (holds released, no ring flip); the previous frame stays.
   */
  private dropOlder(cue: number, targets: readonly FlipLayer[]): void {
    const layers = this.host.layers;
    for (let i = 0; i < layers.length; i++) {
      const si = this.standInFlipCue[i]!;
      if (si !== -1 && si !== cue) {
        layers[i]!.cancelStandInFlip();
        this.standInFlipCue[i] = -1;
      }
    }
    for (const x of targets) {
      const ls = layers[x.layer];
      if (!ls?.flipPending) continue;
      if (targets.some((y) => y.layer === x.layer && y.key === ls.flipKey)) continue;
      if (this.flipOwner(x.layer, ls.flipKey) === cue) continue;
      ls.cancelFlip();
    }
  }

  /** The cue of the pending real flip of `key` on `layer`; -1 when no B1 cue asked for it (the base path). */
  private flipOwner(layer: number, key: string): number {
    for (let i = this.pending.length - 1; i >= 0; i--) {
      const p = this.pending[i]!;
      for (const x of p.layers) if (x.layer === layer && !x.standIn && x.key === key) return p.cue;
    }
    return -1;
  }

  /**
   * The base path's flip (main's `flip` message) of `layer` to `key`: on the slide layer with a cue, the ring records
   * a `flip` of that cue (go 0, what 'other') on the frame its key presents, so arm H measures a plain GO as it
   * measures a pictured one; a newer base flip replaces it, and one whose key never presents records nothing.
   */
  baseFlip(layer: number, key: string, _at: number, cue?: number): void {
    if (layer !== LAYER_INDEX.slide || cue === undefined) return;
    this.liveCue = -1;
    // A plain cue's flip: its GO has no stand-in (GateFix10).
    if (cue === this.goCue) this.goCue = -1;
    this.dropLateHolds();
    // A plain GO of a newer cue: an older cue's pending stand-in flip on the layer never shows after it (its real
    // pending flip was replaced by this flip's own `requestFlip`).
    const si = this.standInFlipCue[layer]!;
    if (si !== -1 && si !== cue) {
      this.host.layers[layer]!.cancelStandInFlip();
      this.standInFlipCue[layer] = -1;
    }
    // A re-send of the key already live (the stack ignores it: no flip happens) records nothing: the ring's flip is a
    // frame that changed what the layer shows, never a later frame of the same key (GateFix3: a fade change after the
    // cover came down, recorded after the next GO's receipt).
    const ls = this.host.layers[layer]!;
    this.base = !ls.flipPending && ls.liveStack.key === key ? null : { key, cue };
  }

  /** The ring's snapshot, as the `ring` answer. */
  postRing(): void {
    this.post({ t: 'ring', ring: this.ring.snapshot() });
  }

  /**
   * After each engine frame: `frameAt` the frame's begin (rAF) time, monotonic; `drew` whether the engine drew it;
   * `now` monoNow at the callback. The previous frame lasted `frameAt - last` (a stalled frame goes to the ring);
   * then the cues whose layers all show their targets now are flipped, stamped no earlier than `now`.
   */
  afterFrame(frameAt: number, drew = true, now = monoNow()): void {
    /* @hot */
    if (this.lastFrameAt >= 0) this.ring.frame(this.lastFrameAt, frameAt - this.lastFrameAt);
    this.lastFrameAt = frameAt;
    this.presented(Math.max(now, frameAt), drew);
  }

  /**
   * Settle the pending cues after a frame at `at`: a cue whose layers are all live with its keys presented on this
   * frame (ring `flip`, holds released, its slot released when it showed its real key); a cue one of whose layers
   * can no longer show its key (a newer flip on that layer, a reset) is superseded (holds released, no `flip`).
   */
  presented(at: number, drew = true): void {
    /* @hot */
    const layers = this.host.layers;
    const b = this.base;
    if (b && layers[LAYER_INDEX.slide]!.liveStack.key === b.key) {
      this.ring.flip(b.cue, at, 0, 0, 'other', drew);
      this.base = null;
    }
    for (let i = 0; i < layers.length; i++)
      if (layers[i]!.flips !== this.seenFlips[i] && this.kept[i]!.length > 0) this.sweep(i, at);
    if (this.pending.length === 0 && this.expectCue < 0) return;
    this.presents++;
    if (this.pending.length === 0) return;
    const settled = this.settled;
    const doneOf = this.settledDone;
    settled.length = 0;
    doneOf.length = 0;
    let keep = 0;
    for (const p of this.pending) {
      let done = true;
      let gone = false;
      for (const x of p.layers) {
        const ls = layers[x.layer]!;
        if (ls.liveStack.key === x.key) continue;
        done = false;
        if (x.standIn) {
          if (!(ls.standInPending && ls.standInKey === x.key)) gone = true;
        } else if (!(ls.flipPending && ls.flipKey === x.key)) gone = true;
      }
      if (done || gone) {
        settled.push(p);
        doneOf.push(done);
        if (done) this.ring.flip(p.cue, at, p.seq, p.go, p.what, drew);
      } else this.pending[keep++] = p;
    }
    this.pending.length = keep;
    for (let s = 0; s < settled.length; s++) this.release(settled[s]!, doneOf[s]!, at);
    settled.length = 0;
    doneOf.length = 0;
    this.prune(at);
  }
}
