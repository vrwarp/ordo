import {
  type ContentWhat,
  type ExpectFlip,
  type FlipCue,
  type FlipLayer,
  type FromRenderPicture,
  monoNow,
} from './picture-contract.ts';
import { FlipRing } from './ring.ts';
import { LAYER_INDEX, type LayerStack, type StackContent } from './stacks.ts';

/** What `CueFlips` drives: the render engine (`RenderEngine` has these members). */
export type CueFlipHost<B> = {
  readonly layers: readonly LayerStack<B>[];
  offer(layer: number, c: StackContent<B>): void;
  flip(layer: number, key: string, at: number, fadeMs: number, cueIndex?: number): void;
};

type Pending = { cue: number; layers: FlipLayer[] };

/**
 * The render side of the B1 picture contract (design/29 B1 §1.2 and §1.4; `picture-contract.ts`), on top of the
 * engine's layer stacks:
 *
 * - `expectFlip`: the next cue's armed targets are protected on every layer (`LayerStack.expectFlip`): a later arm
 *   never evicts any of them. A newer `expectFlip` replaces the set.
 * - `flipCue`: readiness is REVALIDATED here, at flip time: every layer's key must be held (live, armed or queued)
 *   or the answer is `missing` with the keys gone and NO layer flips (the link starts their fallback at once).
 *   Otherwise every layer's flip is requested for the same `at` (the engine flips the layers of one `at` on one
 *   frame, `tickLayers`), each target is protected until the cue presents (`LayerStack.holdFlip`), and the answer
 *   is `ok`.
 * - every offer the stack keeps is reported (`pictureHeld`, counting `seq`, monotonic `at`);
 * - the flip ring: `go` on each `flipCue`, `flip` on the frame the cue's layers are all live, stalled frames from
 *   the frame gaps (`afterFrame`).
 *
 * All `at` here are monotonic (`monoNow`); a `flipCue`'s own `at` is hub time, as the per-layer `flip`'s.
 */
export class CueFlips<B> {
  readonly ring: FlipRing;
  private host: CueFlipHost<B>;
  private post: (m: FromRenderPicture) => void;
  private pending: Pending[] = [];
  /** Cues settled on the current frame (reused: `presented` runs every frame while a cue is pending). */
  private readonly settled: Pending[] = [];
  private heldSeq = 0;
  private expectCue = -1;
  private lastFrameAt = -1;

  constructor(host: CueFlipHost<B>, post: (m: FromRenderPicture) => void, ring = new FlipRing()) {
    this.host = host;
    this.post = post;
    this.ring = ring;
  }

  /**
   * Content from the asset worker (or the link) for `layer`, offered to the engine and reported when kept, echoing
   * the content's `what`, `job` and `cue` (`AssetToRender`; absent: 'other', 0, -1). The stand-in slot is Track A's
   * (contract D2, D3): until it is built a stand-in never reaches here (the render worker refuses it).
   */
  offer(
    layer: number,
    c: StackContent<B>,
    at = monoNow(),
    o: { what?: ContentWhat; job?: number; cue?: number } = {},
  ): void {
    this.host.offer(layer, c);
    const ls = this.host.layers[layer];
    if (ls && c.key !== '' && ls.holds(c.key))
      this.post({
        t: 'pictureHeld',
        layer,
        key: c.key,
        at,
        seq: this.heldSeq++,
        slot: 'stack',
        cue: o.cue ?? -1,
        job: o.job ?? 0,
        what: o.what ?? 'other',
      });
  }

  expectFlip(m: ExpectFlip): void {
    for (const ls of this.host.layers) ls.expectFlip('');
    for (const x of m.layers) this.host.layers[x.layer]?.expectFlip(x.key);
    this.expectCue = m.cue;
  }

  flipCue(m: FlipCue, at = monoNow()): void {
    this.ring.go(m.cue, at);
    const layers = this.host.layers;
    const missing: string[] = [];
    for (const x of m.layers) {
      const ls = layers[x.layer];
      if (!ls || (x.key !== '' && !ls.holds(x.key))) missing.push(x.key);
    }
    if (missing.length) {
      this.post({ t: 'flipAck', seq: m.seq, cue: m.cue, outcome: 'missing', missing });
      return;
    }
    // The cue's expectFlip is now covered by the flip's own hold.
    if (m.cue === this.expectCue) {
      for (const ls of layers) ls.expectFlip('');
      this.expectCue = -1;
    }
    for (const x of m.layers) {
      layers[x.layer]!.holdFlip(x.key);
      this.host.flip(x.layer, x.key, m.at, m.fadeMs, x.layer === LAYER_INDEX.slide ? m.cue : undefined);
    }
    this.pending.push({ cue: m.cue, layers: m.layers.map((x) => ({ layer: x.layer, key: x.key })) });
    this.post({ t: 'flipAck', seq: m.seq, cue: m.cue, outcome: 'ok' });
  }

  /** The ring's snapshot, as the `ring` answer. */
  postRing(): void {
    this.post({ t: 'ring', ring: this.ring.snapshot() });
  }

  /**
   * After each engine frame (its rAF callback ran at monotonic `at`): the previous frame lasted `at - last` (a
   * stalled frame goes to the ring), then the cues whose layers all show their targets now are flipped.
   */
  afterFrame(at: number): void {
    if (this.lastFrameAt >= 0) this.ring.frame(this.lastFrameAt, at - this.lastFrameAt);
    this.lastFrameAt = at;
    this.presented(at);
  }

  /**
   * Settle the pending cues after a frame at `at`: a cue whose layers are all live with its keys presented on this
   * frame (ring `flip`, holds released); a cue one of whose layers can no longer show its key (a newer flip on that
   * layer, a reset) is superseded (holds released, no `flip` record).
   */
  presented(at: number): void {
    if (this.pending.length === 0) return;
    const layers = this.host.layers;
    const settled = this.settled;
    settled.length = 0;
    let keep = 0;
    for (const p of this.pending) {
      let done = true;
      let gone = false;
      for (const x of p.layers) {
        const ls = layers[x.layer]!;
        if (ls.liveStack.key === x.key) continue;
        done = false;
        if (!(ls.flipPending && ls.flipKey === x.key)) gone = true;
      }
      if (done || gone) {
        settled.push(p);
        if (done) this.ring.flip(p.cue, at);
      } else this.pending[keep++] = p;
    }
    this.pending.length = keep;
    // A hold is released unless a cue still pending flips the same key on that layer.
    for (const p of settled)
      for (const x of p.layers) {
        const ls = layers[x.layer]!;
        if (ls.holdKey !== x.key) continue;
        if (this.pending.some((q) => q.layers.some((y) => y.layer === x.layer && y.key === x.key))) continue;
        ls.holdFlip('');
      }
    settled.length = 0;
  }
}
