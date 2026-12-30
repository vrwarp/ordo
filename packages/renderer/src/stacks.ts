import type { BuildPart } from './parts.ts';
import { PLANE_FLOATS } from './scene.ts';
import { crossfadeWeight, flipDue, isLateFlip } from './timing.ts';

/**
 * Track G (C1, ADR 0018 addendum G): the GO path holds its bound under CPU load. On, a cold armed slide's stand-in is drawn and
 * sent at the arm (asset worker), an armed newcomer that comes while the GO's content waits for its flip is queued
 * instead of let go (`LayerStack.armQueue`), and the link draws nothing of the GOed slide again before its flip time
 * plus FLIP_QUIET_MS (link/late-units.ts `unitRefreshDue`). Off, or a window with `?arm=wait`, each part takes 0.14.0's path.
 */
export const GO_ARM_STANDIN: boolean = true;

/** Render layers back to front. Indices are used in typed arrays and messages. */
export const LAYERS = ['background', 'slide', 'lowerThird', 'media', 'props'] as const;
export type RenderLayer = (typeof LAYERS)[number];
export const LAYER_INDEX: Record<RenderLayer, number> = {
  background: 0,
  slide: 1,
  lowerThird: 2,
  media: 3,
  props: 4,
};

/** What a stack draws. */
export const SRC_EMPTY = 0;
export const SRC_BITMAP = 1;
export const SRC_VIDEO = 2;
/**
 * A slide with a video playing in its box (design/27 §7.2): `bitmap` is the base (objects up to the playing
 * one, with its poster), the video of `videoSlot` is drawn through `plane`, then `over` (objects above it
 * that overlap the video). See scene.ts.
 */
export const SRC_SCENE = 3;

/** How a video is fitted to the frame. */
export const FIT_COVER = 0;
export const FIT_CONTAIN = 1;

/**
 * Content offered to a layer: a prepared bitmap, a video slot, a scene, or nothing.
 *
 * A bitmap is either full-frame (the output's size, at 0, 0) or a tight sprite (design/27 §7.3): the
 * bounding box of what was drawn, at device px offset `x`, `y` in the frame; outside it the layer is
 * transparent. A scene's base and over are each one or the other.
 */
export type StackContent<B> = {
  key: string;
  kind: number;
  /** SRC_BITMAP: the picture; SRC_SCENE: the base. */
  bitmap?: B | null;
  /** Device px offset of `bitmap` in the frame (whole pixels, >= 0; default 0). */
  x?: number;
  y?: number;
  /**
   * SRC_BITMAP: device px per bitmap px when composited (default 1). A B1 picture is decoded at most 1920 wide
   * (Q110.c), never upscaled at decode; on a wider window the asset worker states the scale and the render worker
   * scales the bitmap to the window once, when it receives it, and offers it at scale 1 (O28, Q158; `prescale.ts`).
   * A scale above 1 still reaching a stack (a scaler that could not run) is drawn upscaled at composite time (Canvas
   * 2D: the drawImage destination size; WebGPU: the rect uniform and a clamped linear sample). Kept in [1,
   * MAX_COMPOSITE_SCALE]: a window narrower than the bitmap gets a bitmap decoded at its own size (scale 1).
   */
  scale?: number;
  /**
   * `bitmap` is full-frame and opaque (every pixel's alpha is 1): the compositors draw it alone (WebGPU: the
   * replace pipeline, without blending; Canvas 2D: 'source-over' over the last frame, which it covers, O48) and skip
   * the clear and the layers under it while it shows at full weight.
   */
  opaque?: boolean;
  /** SRC_VIDEO: the video; SRC_SCENE: the video played through `plane`. */
  videoSlot?: number;
  fit?: number;
  cueIndex?: number;
  /** Replace the held copy of this key in place (a re-draw with content that arrived late). */
  refresh?: boolean;
  /**
   * A `refresh` of the live bitmap fades in over the old copy for this long (ms) instead of replacing it at once
   * (a slide's late parts, design/14 "Late units"); the old copy is kept until the fade ends.
   */
  refreshFadeMs?: number;
  /** What comes, goes or moves on this slide (design/36); the engine keeps it by `key`, no stack has it. */
  parts?: BuildPart<B>[];
  /** SRC_SCENE: objects above the video that overlap it (null when there are none). */
  over?: B | null;
  /** SRC_SCENE: device px offset of `over` in the frame (default 0). */
  overX?: number;
  overY?: number;
  /** SRC_SCENE: the video plane (PLANE_FLOATS floats, scene.ts), copied into the stack's own array. */
  plane?: Float32Array;
  /** SRC_SCENE: the slot generation the clip was loaded under; frames of another generation are not shown. */
  videoGen?: number;
  /**
   * O84 (Q198): the role of the job that made this content, as the link sent it: 'live' (the cue on the screen, a GO's
   * content) or 'armed' (the next cue). An armed-role newcomer never evicts live-role content no flip has taken yet
   * (`offer`), whatever order the render worker gets the asset port's content and the link port's flip in. Absent:
   * neither (main's path, tests): the stack's rules without roles.
   */
  role?: 'live' | 'armed';
};

/** The next content version (`Stack.version`), unique across every stack. */
let versions = 0;
const nextVersion = () => ++versions;

/** One fully prepared stack. Objects are pre-allocated and mutated in place. */
export class Stack<B> {
  key = '';
  kind = SRC_EMPTY;
  bitmap: B | null = null;
  /** See StackContent: the offset of `bitmap` (a tight sprite) and whether it is full-frame and opaque. */
  x = 0;
  y = 0;
  /** SRC_BITMAP: see StackContent.scale (1: drawn 1:1). */
  scale = 1;
  opaque = false;
  videoSlot = -1;
  fit = FIT_COVER;
  cueIndex = -1;
  /** SRC_SCENE: see StackContent. `plane` is pre-allocated and overwritten with set(), never replaced. */
  over: B | null = null;
  overX = 0;
  overY = 0;
  readonly plane = new Float32Array(PLANE_FLOATS);
  videoGen = -1;
  /**
   * O84: live-role content (`StackContent.role`) that no flip has taken yet: an armed-role offer does not evict it.
   * Cleared when a flip takes it into the live stack, or when a flip is requested to another key (`requestFlip`).
   */
  liveRole = false;
  /**
   * Set from one counter for every stack whenever the content changes, so the compositor knows to re-upload; a
   * content moved to another stack keeps its number (an in-place fade's copy becoming the live one), which the
   * GPU compositor copies on the GPU instead of uploading it again.
   */
  version = 0;
  /**
   * The compositor can draw this content (WebGPU: its bitmaps are uploaded completely). Content that needs
   * an upload starts not ready on a compositor that uploads (`LayerStack.gated`), and a flip to it waits
   * until the compositor sets this (design/27 §7.3 strip uploads): the previous content stays meanwhile.
   */
  ready = true;
}

/**
 * The two stacks (live and armed) of one layer, the pending flip and the crossfade between them.
 *
 * - `offer` places prepared content into the armed stack. While a crossfade is running the armed stack
 *   is the outgoing one, so the content waits in a one-deep queue until the fade ends (latest wins).
 * - `requestFlip` schedules a swap to `key` at hub time `at`. If the content for `key` is not there yet
 *   when `at` passes, the previous content is held and the flip happens on the first frame after it
 *   arrives (arm-then-flip ASAP).
 * - `tick` runs once per frame: ends finished fades, promotes queued content, performs due flips.
 * - An in-place refresh with `refreshFadeMs` (a slide's late parts, design/14 "Late units") goes to `incoming`
 *   and, once the compositor can draw it (`ready`), fades in over the live copy, which is kept until the fade
 *   ends; then it is the live copy. Only a bitmap over a bitmap fades (anything else swaps in place, as does a
 *   refresh during a flip's crossfade). A flip due meanwhile (a GO) ends it at once: the fresh copy, when ready,
 *   becomes the live one first, so the slide fades out whole; one not uploaded yet is dropped.
 */
export class LayerStack<B> {
  readonly stacks: [Stack<B>, Stack<B>] = [new Stack<B>(), new Stack<B>()];
  readonly queued = new Stack<B>();
  hasQueued = false;
  live = 0;
  fading = false;
  fadeStart = 0;
  fadeMs = 0;

  flipPending = false;
  flipKey = '';
  /**
   * B1 protected targets (`expectFlip`, `holdFlip`); '' none. `expectKey2`: a second expected key of this layer (a
   * GO's fallback AND picture, whichever lands first is flipped: both are its targets, C1-int R1).
   */
  expectKey = '';
  expectKey2 = '';
  holdKey = '';
  flipAt = 0;
  flipFadeMs = 0;
  /** How the pending flip, and the running fade, go (`fxCode`, transition-fx.ts); 0: a crossfade. */
  flipFx = 0;
  fadeFx = 0;
  flipRequestedAt = 0;

  lateFlips = 0;
  flips = 0;
  /** The live content's fresh copy fading in over it (`refreshFadeMs`): held while `hasIncoming`. */
  readonly incoming = new Stack<B>();
  hasIncoming = false;
  /** The in-place fade runs (the incoming copy is drawn over the live one at `refadeWeight`). */
  refading = false;
  refadeStart = 0;
  refadeMs = 0;
  /** Set whenever held keys change; the owner reports and clears it outside the frame loop. */
  dirty = false;
  /**
   * B1 stand-in slot (Q129 a; contract D2, D3): the first-draw picture of ONE cue, outside the stacks and never
   * drawn from here, so it evicts nothing and nothing evicts it. Who may own it is the cue flip's rule (`CueFlips`,
   * O5); the stack only keeps it, moves it into the live stack on its flip (`flipStandIn`) and closes it.
   */
  readonly standIn = new Stack<B>();
  /** The cue that owns the slot; -1 when empty. */
  standInCue = -1;
  /**
   * S7e: the GO of the slot's cue has come (`CueFlips` sets it), so its own slide is on its way and the slot waits only
   * for the give-up: the compositor does not copy it to the GPU meanwhile (`standInAwaitsSlide`). Read only while the
   * slot is owned; false for an armed cue's stand-in.
   */
  standInGo = false;
  /** A stand-in flip is pending: the slot moves into the live stack on the first frame at or after `standInAt`. */
  standInPending = false;
  standInAt = 0;
  /**
   * The compositor uploads content before it can draw it (WebGPU), so content with bitmaps is not `ready`
   * until it says so; false (Canvas 2D, tests) makes all content ready at once. Set by the engine.
   */
  gated = false;
  /**
   * Track G (`GO_ARM_STANDIN`; false with `?arm=wait`): an armed-role newcomer offered while the armed stack holds
   * live-role content no flip has taken yet is queued (latest armed wins) instead of let go (O84).
   */
  armQueue = GO_ARM_STANDIN;

  private release: (b: B) => void;
  constructor(release: (b: B) => void = () => undefined) {
    this.release = release;
  }

  // ---- O46 (Q167): a frame's checkpoint (`checkpoint`, `restore`, `commit`), allocation free ----

  /** A checkpoint is open: bitmaps let go meanwhile wait in `deferred` until `commit` (or come back on `restore`). */
  private holding = false;
  private readonly deferred: (B | null)[] = [null, null, null, null, null, null, null, null];
  private nDeferred = 0;
  private readonly shadows = [new Stack<B>(), new Stack<B>(), new Stack<B>(), new Stack<B>(), new Stack<B>()];
  private readonly shadowNums = new Float64Array(14);
  private readonly shadowFlags = new Uint8Array(9);

  /** Let a bitmap go, or keep it until `commit` while a checkpoint is open. */
  private free(b: B): void {
    /* @hot */
    if (!this.holding) {
      this.release(b);
      return;
    }
    if (this.nDeferred === this.deferred.length)
      this.deferred.push(b); // alloc-ok (more than eight in one frame)
    else this.deferred[this.nDeferred] = b;
    this.nDeferred++;
  }

  /** close-016 leak: whether one of this layer's stacks holds `b` (as its bitmap or its over). */
  holdsKey(key: string): boolean {
    for (let i = 0; i < 5; i++) if (this.ownStacks(i).key === key) return true;
    return false;
  }

  holdsBitmap(b: B): boolean {
    for (let i = 0; i < 5; i++) {
      const s = this.ownStacks(i);
      if (s.bitmap === b || s.over === b) return true;
    }
    return false;
  }

  /** S7e: whether `b` waits in the stand-in slot of a cue whose GO has come (`standInGo`). */
  standInAwaitsSlide(b: B): boolean {
    /* @hot */
    return this.standInCue !== -1 && this.standInGo && this.standIn.bitmap === b;
  }

  /**
   * close-016 hold: whether a flip of this layer (its stacks' or its stand-in slot's) is pending and due by the next frame
   * after `now` (hub time): the render worker draws that flip's frame next, so off-screen work waits for it.
   */
  flipComing(now: number, frameMs: number): boolean {
    /* @hot */
    return (
      (this.flipPending && flipDue(now + frameMs, this.flipAt, frameMs)) ||
      (this.standInPending && flipDue(now + frameMs, this.standInAt, frameMs))
    );
  }

  /** close-016 hold: whether `key` is the content a pending flip of this layer shows (its flip key, its stand-in's). */
  flipShowsKey(key: string): boolean {
    /* @hot */
    if (key === '') return false;
    return (this.flipPending && key === this.flipKey) || (this.standInPending && key === this.standInKey);
  }

  /**
   * close-016 hold: whether `b` is a bitmap (or over) of the content a pending real flip of this layer shows, so its
   * GPU copy may be made on that flip's frame. Never while a stand-in's flip is pending.
   */
  flipShowsBitmap(b: B): boolean {
    /* @hot */
    // PR 76 nightly (arm L hook): a stand-in's frame uploads nothing. It is the frame a GO's give-up waits for, and an
    // upload holds the render worker while the GPU is busy. The stand-in is drawn as it came and copied on a later
    // frame; the layer's real flip comes a frame after it (`flipBehindStandIn`), so its picture is not copied yet.
    if (this.standInPending && this.standInCue !== -1) return false;
    if (!this.flipPending) return false;
    for (let i = 0; i < 3; i++) {
      const s = this.ownStacks(i);
      if (s.key === this.flipKey && (s.bitmap === b || s.over === b)) return true;
    }
    return false;
  }

  /**
   * PR 76 nightly (arm L hook, lost GOs): the content of a pending real flip that would flip on the frame this layer's
   * stand-in flips (both due at `now`), or null. The engine holds that flip one frame while the content still waits
   * for its GPU copy (`Compositor.copyWaits`), so the stand-in's frame is drawn without the picture's upload.
   */
  flipBehindStandIn(now: number, frameMs: number): Stack<B> | null {
    /* @hot */
    if (!this.standInPending || this.standInCue === -1 || !this.flipPending) return null;
    if (!flipDue(now, this.standInAt, frameMs) || !flipDue(now, this.flipAt, frameMs)) return null;
    const key = this.flipKey;
    if (key === '') return null;
    if (this.armedStack.key === key) return this.armedStack;
    if (this.hasQueued && this.queued.key === key) return this.queued;
    return null;
  }

  /**
   * close-016 leak: put `to` in the place of `from` wherever this layer's stacks hold it (the same pixels on the GPU,
   * gpu-upload.ts); the caller closes `from`. Never inside a frame's checkpoint. Returns the places changed.
   */
  swapBitmap(from: B, to: B): number {
    let n = 0;
    for (let i = 0; i < 5; i++) {
      const s = this.ownStacks(i);
      if (s.bitmap === from) {
        s.bitmap = to;
        n++;
      }
      if (s.over === from) {
        s.over = to;
        n++;
      }
    }
    return n;
  }

  private ownStacks(i: number): Stack<B> {
    /* @hot */
    return i < 2 ? this.stacks[i]! : i === 2 ? this.queued : i === 3 ? this.incoming : this.standIn;
  }

  /**
   * Keep this layer's state as it is now, before a frame ticks it (O46): `restore` puts it back (the frame's flips
   * and fades undone, every bitmap it let go held again), `commit` keeps the frame's state and lets those go.
   */
  checkpoint(): void {
    /* @hot */
    for (let i = 0; i < 5; i++) copyStack(this.shadows[i]!, this.ownStacks(i));
    const n = this.shadowNums;
    n[0] = this.live;
    n[1] = this.fadeStart;
    n[2] = this.fadeMs;
    n[3] = this.flipAt;
    n[4] = this.flipFadeMs;
    n[5] = this.flipRequestedAt;
    n[6] = this.lateFlips;
    n[7] = this.flips;
    n[8] = this.refadeStart;
    n[9] = this.refadeMs;
    n[10] = this.standInCue;
    n[11] = this.standInAt;
    n[12] = this.flipFx;
    n[13] = this.fadeFx;
    const f = this.shadowFlags;
    f[0] = this.hasQueued ? 1 : 0;
    f[1] = this.fading ? 1 : 0;
    f[2] = this.flipPending ? 1 : 0;
    f[3] = this.hasIncoming ? 1 : 0;
    f[4] = this.refading ? 1 : 0;
    f[5] = this.standInPending ? 1 : 0;
    this.shadowKey = this.flipKey;
    this.holding = true;
    this.nDeferred = 0;
  }

  private shadowKey = '';

  /** Back to the checkpoint: the frame's flips and fades undone, its let-go bitmaps held again (not released). */
  restore(): void {
    /* @hot */
    if (!this.holding) return;
    for (let i = 0; i < 5; i++) {
      const s = this.ownStacks(i);
      const sh = this.shadows[i]!;
      // Content not moved keeps what the compositor did meanwhile (an upload made it ready).
      const ready = sh.version === s.version ? s.ready : sh.ready;
      copyStack(s, sh);
      s.ready = ready;
    }
    const n = this.shadowNums;
    this.live = n[0]!;
    this.fadeStart = n[1]!;
    this.fadeMs = n[2]!;
    this.flipAt = n[3]!;
    this.flipFadeMs = n[4]!;
    this.flipRequestedAt = n[5]!;
    this.lateFlips = n[6]!;
    this.flips = n[7]!;
    this.refadeStart = n[8]!;
    this.refadeMs = n[9]!;
    this.standInCue = n[10]!;
    this.standInAt = n[11]!;
    this.flipFx = n[12]!;
    this.fadeFx = n[13]!;
    const f = this.shadowFlags;
    this.hasQueued = f[0] === 1;
    this.fading = f[1] === 1;
    this.flipPending = f[2] === 1;
    this.hasIncoming = f[3] === 1;
    this.refading = f[4] === 1;
    this.standInPending = f[5] === 1;
    this.flipKey = this.shadowKey;
    for (let i = 0; i < this.nDeferred; i++) this.deferred[i] = null;
    this.nDeferred = 0;
    this.dirty = true;
  }

  /** Whether this layer flipped (a real or a stand-in flip) since its open checkpoint. */
  flippedSinceCheckpoint(): boolean {
    /* @hot */
    return this.holding && this.flips !== this.shadowNums[7];
  }

  /** Keep the frame's state: the checkpoint closes and the bitmaps the frame let go are released now. */
  commit(): void {
    /* @hot */
    if (!this.holding) return;
    this.holding = false;
    for (let i = 0; i < this.nDeferred; i++) {
      const b = this.deferred[i]!;
      this.deferred[i] = null;
      this.release(b);
    }
    this.nDeferred = 0;
    for (let i = 0; i < 5; i++) {
      const sh = this.shadows[i]!;
      sh.bitmap = null;
      sh.over = null;
    }
  }

  get liveStack(): Stack<B> {
    return this.stacks[this.live]!;
  }

  get armedStack(): Stack<B> {
    return this.stacks[1 - this.live]!;
  }

  /** Keys this layer holds (live, armed, queued), for arm bookkeeping on the main thread. */
  heldKeys(): { live: string; armed: string; queued: string } {
    return {
      live: this.liveStack.key,
      armed: this.armedStack.key,
      queued: this.hasQueued ? this.queued.key : '',
    };
  }

  offer(c: StackContent<B>): void {
    if (c.key === this.liveStack.key && c.key !== '') {
      if (c.refresh) {
        const fadeMs = typeof c.refreshFadeMs === 'number' && c.refreshFadeMs > 0 ? c.refreshFadeMs : 0;
        const live = this.liveStack;
        if (
          fadeMs &&
          !this.fading &&
          live.kind === SRC_BITMAP &&
          live.bitmap &&
          c.kind === SRC_BITMAP &&
          c.bitmap
        ) {
          // Late parts: the fresh copy fades in over the live one (a running in-place fade ends first, so the
          // parts it was bringing in stay; a copy not uploaded yet is replaced by this newer one).
          if (this.refading) this.endRefade();
          this.assign(this.incoming, c);
          this.hasIncoming = true;
          this.refadeMs = fadeMs;
          this.dirty = true;
          return;
        }
        // The live content drawn again (an image that arrived after the slide was armed): swap the copy
        // in place, no flip; a running fade keeps fading into the new copy.
        this.dropIncoming();
        this.assign(this.liveStack, c);
        this.dirty = true;
        return;
      }
      if (!this.fading) {
        // Already live (a duplicate arm): refresh nothing, drop the copy.
        if (c.bitmap) this.free(c.bitmap);
        if (c.over) this.free(c.over);
        return;
      }
    }
    // The armed stack is busy when it is the outgoing side of a fade, or when it holds the content of a
    // scheduled flip that has not happened yet (the next cue's arm must not evict the GO target), or a target
    // protected for a B1 GO (`expectFlip`, `holdFlip`).
    const armedKey = this.armedStack.key;
    // O84 (Q198): live-role content no flip has taken yet (a GO's content that came before its flip, from the asset
    // port while the flip comes on the link port) is never evicted by an armed-role newcomer, from the armed stack
    // or the queue. The newcomer is let go and reported, as below; the link arms it again (`pruneDelivered`).
    // Track G (`armQueue`, GO_ARM_STANDIN): the newcomer (the next cue's stand-in, drawn at its arm) is queued instead,
    // promoted after the pending flip; the queue's own rules below still let it go rather than evict anything.
    const armedNew = c.role === 'armed';
    const waitsForFlip = armedNew && c.key !== armedKey && this.armedStack.liveRole && !this.fading;
    if (waitsForFlip && !this.armQueue) {
      this.letGo(c);
      return;
    }
    const armedBusy =
      waitsForFlip ||
      this.fading ||
      (this.flipPending && armedKey === this.flipKey && c.key !== this.flipKey) ||
      (this.protects(armedKey) && c.key !== armedKey);
    if (armedBusy) {
      const q = this.queued.key;
      if (
        this.hasQueued &&
        (this.protects(q) ||
          (this.flipPending && q === this.flipKey) ||
          (armedNew && this.queued.liveRole)) &&
        c.key !== q
      ) {
        // The queue holds a protected target, or the pending flip's (armed during a fade): it is never evicted.
        // The newcomer is let go; the link sees it is not held (`held`) and arms it again after the flip. GateFix17:
        // a GO during a fade queues its slide; the next cue's content must not take the queue from it. Reported
        // (`dirty`), so the link soon sees a held report without it.
        this.letGo(c);
        return;
      }
      this.assign(this.queued, c);
      this.hasQueued = true;
    } else {
      // Track G: an older copy of the same key waiting in the queue is never promoted over this newer one.
      if (this.armQueue && this.hasQueued && this.queued.key === c.key) {
        this.clearStack(this.queued);
        this.hasQueued = false;
      }
      this.assign(this.armedStack, c);
    }
    this.dirty = true;
  }

  /**
   * Track G (deepen C2; `armQueue`): `key`'s content, offered armed (the next cue's stand-in, sent at its arm), was taken
   * by a GO after it was sent (`AssetLiveRole` from the asset port): held in the armed stack or the queue, it gets the
   * live role, so no armed newcomer evicts it before its flip, whichever port delivers first (O84). Content not held
   * (let go, cancelled) or already live is left as it is; a later flip to another key spends the role (`requestFlip`).
   */
  takeLive(key: string): void {
    if (!this.armQueue || key === '') return;
    if (this.armedStack.key === key) this.armedStack.liveRole = true;
    else if (this.hasQueued && this.queued.key === key) this.queued.liveRole = true;
  }

  /** Let an offered newcomer go (closed, not held) and mark the layer dirty, so a held report shows it is not held. */
  private letGo(c: StackContent<B>): void {
    if (c.bitmap) this.free(c.bitmap);
    if (c.over) this.free(c.over);
    this.dirty = true;
  }

  /**
   * B1 (`picture-contract.ts` ExpectFlip): `key` is the armed target of the next GO on this layer ('' none); until
   * it is replaced or cleared no later offer evicts it, from the armed stack or from the queue (`offer`). Content
   * offered meanwhile queues (latest wins) and is promoted after the flip; while the queue itself holds a protected
   * target, a newcomer is let go (the link re-arms what it sees is not held). A second call with another key adds
   * it (at most two: a GO's fallback and picture on one layer, C1-int R1); '' clears both.
   */
  expectFlip(key: string): void {
    if (key === '' || this.expectKey === '' || this.expectKey === key) {
      this.expectKey = key;
      this.expectKey2 = '';
    } else this.expectKey2 = key;
  }

  /**
   * B1: `key` is the target of an acknowledged `flipCue` on this layer ('' none): protected as `expectFlip` is,
   * until the cue presents or is superseded (`CueFlips`). Kept apart from `expectKey`, so the next cue's
   * `expectFlip` never unprotects a GO that has not presented yet.
   */
  holdFlip(key: string): void {
    this.holdKey = key;
  }

  /** Whether `key` is a protected B1 target on this layer (`expectFlip`, `holdFlip`). */
  protects(key: string): boolean {
    /* @hot */
    return key !== '' && (key === this.expectKey || key === this.expectKey2 || key === this.holdKey);
  }

  /** Whether this layer holds `key` (live, armed or queued): a flip to it can present without a new offer. */
  holds(key: string): boolean {
    /* @hot */
    return (
      key === this.liveStack.key || key === this.armedStack.key || (this.hasQueued && key === this.queued.key)
    );
  }

  /** The stand-in slot's key ('' when empty). */
  get standInKey(): string {
    return this.standInCue === -1 ? '' : this.standIn.key;
  }

  /**
   * Keep `c` (a bitmap) in the stand-in slot for `cue`, closing what the slot held (the same cue's older stand-in).
   * Whether `cue` may own the slot is the caller's rule (contract D3, O5); content that is not a bitmap is closed.
   */
  putStandIn(c: StackContent<B>, cue: number): boolean {
    if (c.kind !== SRC_BITMAP || !c.bitmap || c.key === '' || cue === -1) {
      if (c.bitmap) this.free(c.bitmap);
      if (c.over) this.free(c.over);
      return false;
    }
    this.assign(this.standIn, c);
    this.standInCue = cue;
    this.standInGo = false;
    this.dirty = true;
    return true;
  }

  /**
   * B1 test mode: add every bitmap this layer holds (live, armed, queued, incoming copy, stand-in
   * slot; a scene's base and over) to `into`: the render worker's `held`, walked from the stacks themselves.
   */
  addBitmaps(into: Set<B>): void {
    for (const s of [this.stacks[0], this.stacks[1], this.queued, this.incoming, this.standIn]) {
      if (s.bitmap) into.add(s.bitmap);
      if (s.over) into.add(s.over);
    }
  }

  /** Close the stand-in slot (and forget a pending stand-in flip). */
  dropStandIn(): void {
    this.standInPending = false;
    if (this.standInCue === -1 && this.standIn.key === '') return;
    this.clearStack(this.standIn);
    this.standInCue = -1;
    this.dirty = true;
  }

  /**
   * Flip the stand-in slot into the live stack at hub time `at` (contract D3): on its frame the slot's content
   * REPLACES the live content (no crossfade), the armed stack, the queue and a pending real flip stay as they are,
   * so the cue's picture, once ready, flips over the stand-in as any flip does. The slot is empty after.
   */
  flipStandIn(at: number): void {
    if (this.standInCue === -1) return;
    this.standInPending = true;
    this.standInAt = at;
  }

  /** Forget a pending stand-in flip (a newer cue flips the layer); the slot keeps its content. */
  cancelStandInFlip(): void {
    this.standInPending = false;
  }

  /** Forget a pending real flip (a newer cue flips this layer from its stand-in slot); its content stays held. */
  cancelFlip(): void {
    this.flipPending = false;
  }

  requestFlip(key: string, at: number, fadeMs: number, now: number, fx = 0): void {
    // O84: live-role content this flip does not target is no GO's content any more (a newer GO moved on).
    if (this.armedStack.key !== key) this.armedStack.liveRole = false;
    if (this.queued.key !== key) this.queued.liveRole = false;
    if (key === this.liveStack.key && !this.flipPending) return;
    this.flipPending = true;
    this.flipKey = key;
    this.flipAt = at;
    this.flipFadeMs = fadeMs;
    this.flipFx = fx;
    this.flipRequestedAt = now;
  }

  /**
   * Whether a flip due now waits only for its content's upload (armed, not `ready`): the engine holds the
   * other flips of the same cue meanwhile, so the cue's layers flip on one frame.
   */
  uploadWaiting(now: number, frameMs: number): boolean {
    /* @hot */
    if (!this.flipPending || !flipDue(now, this.flipAt, frameMs)) return false;
    const key = this.flipKey;
    if (key === '' || key === this.liveStack.key) return false;
    const a = this.armedStack;
    if (a.key === key) return !a.ready;
    return this.hasQueued && this.queued.key === key && this.gated && holdsBitmaps(this.queued);
  }

  /**
   * Returns true if the layer flipped on this frame. `hold`: another layer of the same cue is still
   * uploading (`uploadWaiting`), so a flip that could happen waits too (still counted late if it is).
   * GateFix16: a real flip on the frame the stand-in flips (the picture came before any frame showed its stand-in) is a
   * cut, as the stand-in's own flip is (D3): no fade from a stand-in that was never on the screen (design/29: a fade
   * only over what the screen shows). Canvas 2D drew that fade as a full-frame mix inside the frame, and on two CPUs
   * the frame ended after the next GO (gate epoch 16, arm L's hooked window).
   */
  tick(now: number, frameMs: number, hold = false, holdStandIn = false): boolean {
    /* @hot */
    let shown = false;
    if (this.standInPending && !holdStandIn && flipDue(now, this.standInAt, frameMs))
      shown = this.showStandIn();
    return this.tickFlip(now, frameMs, hold, shown) || shown;
  }

  /** `tick` for the fades and the real flip; `cut`: the stand-in flipped on this frame, so the flip does not fade. */
  private tickFlip(now: number, frameMs: number, hold: boolean, cut = false): boolean {
    /* @hot */
    if (this.fading && now >= this.fadeStart + this.fadeMs) this.endFade();
    if (this.hasIncoming) {
      // The in-place fade starts once its copy can be drawn, and ends after its time.
      if (!this.refading) {
        if (this.incoming.ready) {
          this.refading = true;
          this.refadeStart = now;
        }
      } else if (now >= this.refadeStart + this.refadeMs) this.endRefade();
    }
    if (!this.flipPending || !flipDue(now, this.flipAt, frameMs)) return false;
    const key = this.flipKey;
    if (key === this.liveStack.key) {
      this.flipPending = false;
      return false;
    }
    if (this.armedStack.key !== key) {
      if (this.hasQueued && this.queued.key === key) {
        if (this.fading) this.endFade();
        else this.promoteQueued();
      } else if (key === '') {
        if (this.fading) this.endFade();
        this.clearStack(this.armedStack);
      } else {
        return false; // not armed yet: hold the previous content
      }
    } else if (this.fading) {
      // Flipping back to the outgoing stack of a running fade (GO, then Prev quickly): stop the fade and
      // swap back; a new fade starts below from the current frame.
      this.fading = false;
    }
    // Not uploaded completely yet (strip uploads): hold the previous content; the flip happens on the first
    // frame after the upload completes (a late flip, as for content that arrives late).
    if (!this.armedStack.ready || hold) return false;
    // A GO during an in-place fade ends it at once: the slide leaves as its fresh copy when that can be drawn.
    if (this.hasIncoming) {
      if (this.refading) this.endRefade();
      else this.dropIncoming();
    }
    this.live = 1 - this.live;
    this.liveStack.liveRole = false;
    this.flipPending = false;
    this.flips++;
    if (isLateFlip(now, this.flipAt, this.flipRequestedAt, frameMs)) this.lateFlips++;
    if (this.flipFadeMs > 0 && !cut) {
      this.fading = true;
      this.fadeMs = this.flipFadeMs;
      this.fadeFx = this.flipFx;
      // A held flip (late) fades from now so the transition is still visible; on time it fades from `at`.
      this.fadeStart = now - this.flipAt > frameMs ? now : this.flipAt;
    } else if (this.hasQueued) this.promoteQueued();
    this.dirty = true;
    return true;
  }

  /** How far the running fade is, 0 to 1 in even time (`fxProgress` shapes it). */
  progress(now: number): number {
    /* @hot */
    return this.fading && this.fadeMs > 0
      ? Math.min(1, Math.max(0, (now - this.fadeStart) / this.fadeMs))
      : 1;
  }

  /** Incoming (live) weight of the running crossfade; 1 when not fading. */
  weight(now: number): number {
    /* @hot */
    return this.fading ? crossfadeWeight(now, this.fadeStart, this.fadeMs) : 1;
  }

  /** The weight of the fresh copy over the live one in a running in-place fade; 1 when none runs. */
  refadeWeight(now: number): number {
    /* @hot */
    return this.refading ? crossfadeWeight(now, this.refadeStart, this.refadeMs) : 1;
  }

  /** Drop everything (used on look change or teardown). */
  reset(): void {
    this.clearStack(this.stacks[0]);
    this.clearStack(this.stacks[1]);
    this.clearStack(this.queued);
    this.dropIncoming();
    this.dropStandIn();
    this.hasQueued = false;
    this.fading = false;
    this.flipPending = false;
    this.expectKey = '';
    this.expectKey2 = '';
    this.holdKey = '';
    this.dirty = true;
  }

  /**
   * The stand-in flip's frame: a running fade ends (its queue is promoted), an in-place fade's copy is dropped, the
   * live content is let go and the slot's content MOVES into the live stack (a new version: the pre-draw upload
   * takes it whole, as a refresh of the live copy). Returns false when the slot was emptied meanwhile.
   */
  private showStandIn(): boolean {
    /* @hot */
    this.standInPending = false;
    if (this.standInCue === -1) return false;
    if (this.fading) this.endFade();
    this.dropIncoming();
    this.move(this.liveStack, this.standIn);
    this.liveStack.liveRole = false;
    this.standInCue = -1;
    this.flips++;
    this.dirty = true;
    return true;
  }

  /** End the in-place fade: the fresh copy is the live one now (it keeps its version), the old one is let go. */
  private endRefade(): void {
    /* @hot */
    const live = this.liveStack;
    const inc = this.incoming;
    if (live.bitmap && live.bitmap !== inc.bitmap) this.free(live.bitmap);
    live.bitmap = inc.bitmap;
    live.x = inc.x;
    live.y = inc.y;
    live.scale = inc.scale;
    live.opaque = inc.opaque;
    live.cueIndex = inc.cueIndex;
    live.version = inc.version;
    live.ready = true;
    inc.bitmap = null;
    inc.key = '';
    inc.kind = SRC_EMPTY;
    this.hasIncoming = false;
    this.refading = false;
    this.dirty = true;
  }

  /** Drop an in-place fade's copy (not uploaded yet when a GO comes, or the live content replaced). */
  private dropIncoming(): void {
    if (!this.hasIncoming && this.incoming.key === '') return;
    this.clearStack(this.incoming);
    this.hasIncoming = false;
    this.refading = false;
  }

  private endFade(): void {
    /* @hot */
    this.fading = false;
    if (this.hasQueued) this.promoteQueued();
    this.dirty = true;
  }

  private promoteQueued(): void {
    /* @hot */
    this.move(this.armedStack, this.queued, this.armQueue);
    this.hasQueued = false;
  }

  /**
   * Move `q`'s content into `a` (releasing `a`'s own), leaving `q` empty: one owner of every bitmap. `keep`: `a` keeps
   * `q`'s version (track G, deepen C1: a queued copy the compositor uploaded ahead into its layer's fade texture is
   * then copied on the GPU, `GpuCompositor.ensureUploaded`); otherwise `a` is a new version (uploaded whole).
   */
  private move(a: Stack<B>, q: Stack<B>, keep = false): void {
    /* @hot */
    if (a.bitmap && a.bitmap !== q.bitmap) this.free(a.bitmap);
    if (a.over && a.over !== q.over) this.free(a.over);
    a.key = q.key;
    a.kind = q.kind;
    a.bitmap = q.bitmap;
    a.x = q.x;
    a.y = q.y;
    a.scale = q.scale;
    a.opaque = q.opaque;
    a.videoSlot = q.videoSlot;
    a.fit = q.fit;
    a.cueIndex = q.cueIndex;
    a.over = q.over;
    a.overX = q.overX;
    a.overY = q.overY;
    a.plane.set(q.plane);
    a.videoGen = q.videoGen;
    a.liveRole = q.liveRole;
    a.version = keep ? q.version : nextVersion();
    a.ready = !this.gated || !holdsBitmaps(a);
    if (keep) q.version = nextVersion();
    q.liveRole = false;
    q.bitmap = null;
    q.over = null;
    q.key = '';
    q.kind = SRC_EMPTY;
  }

  private clearStack(s: Stack<B>): void {
    /* @hot */
    if (s.bitmap) this.free(s.bitmap);
    if (s.over) this.free(s.over);
    s.bitmap = null;
    s.over = null;
    s.key = '';
    s.kind = SRC_EMPTY;
    s.x = 0;
    s.y = 0;
    s.scale = 1;
    s.opaque = false;
    s.overX = 0;
    s.overY = 0;
    s.videoSlot = -1;
    s.cueIndex = -1;
    s.plane.fill(0);
    s.videoGen = -1;
    s.liveRole = false;
    s.version = nextVersion();
    s.ready = true;
  }

  private assign(s: Stack<B>, c: StackContent<B>): void {
    // The same key offered again keeps a live role it had (a GO's content drawn again is still the GO's).
    s.liveRole = c.role === 'live' || (s.liveRole && s.key === c.key && c.key !== '');
    if (s.bitmap && s.bitmap !== c.bitmap) this.free(s.bitmap);
    if (s.over && s.over !== c.over) this.free(s.over);
    s.key = c.key;
    s.kind = c.key === '' ? SRC_EMPTY : c.kind;
    s.bitmap = c.bitmap ?? null;
    s.x = offset(c.x);
    s.y = offset(c.y);
    s.scale = s.kind === SRC_BITMAP ? compositeScale(c.scale) : 1;
    s.opaque = c.opaque === true && s.kind === SRC_BITMAP && s.x === 0 && s.y === 0;
    s.videoSlot = c.videoSlot ?? -1;
    s.fit = c.fit ?? FIT_COVER;
    s.cueIndex = c.cueIndex ?? -1;
    s.over = c.over ?? null;
    s.overX = offset(c.overX);
    s.overY = offset(c.overY);
    if (c.plane && c.plane.length === PLANE_FLOATS) s.plane.set(c.plane);
    else s.plane.fill(0);
    s.videoGen = c.videoGen ?? -1;
    s.version = nextVersion();
    s.ready = !this.gated || !holdsBitmaps(s);
  }

  /**
   * After a compositor is created or rebuilt (device loss): every stack is uploaded again, so content with
   * bitmaps is not ready until the new compositor has uploaded it, when it uploads (`gated`).
   */
  resetUploads(gated: boolean): void {
    // The stand-in slot is not uploaded while it waits (nothing draws it there): it keeps its content and is made
    // ready by the upload that follows its move into the live stack.
    this.gated = gated;
    for (const s of [this.stacks[0], this.stacks[1], this.queued, this.incoming]) {
      s.version = nextVersion();
      s.ready = !gated || !holdsBitmaps(s);
    }
  }
}

/** Copy every field of `src` into `dst` (O46's checkpoint; `plane` by value). */
function copyStack<B>(dst: Stack<B>, src: Stack<B>): void {
  /* @hot */
  dst.key = src.key;
  dst.kind = src.kind;
  dst.bitmap = src.bitmap;
  dst.x = src.x;
  dst.y = src.y;
  dst.scale = src.scale;
  dst.opaque = src.opaque;
  dst.videoSlot = src.videoSlot;
  dst.fit = src.fit;
  dst.cueIndex = src.cueIndex;
  dst.over = src.over;
  dst.overX = src.overX;
  dst.overY = src.overY;
  dst.plane.set(src.plane);
  dst.videoGen = src.videoGen;
  dst.liveRole = src.liveRole;
  dst.version = src.version;
  dst.ready = src.ready;
}

/** Whether a stack holds bitmaps a compositor uploads (a picture, or a scene's base or over). */
export function holdsBitmaps(s: Stack<unknown>): boolean {
  /* @hot */
  return (s.kind === SRC_BITMAP || s.kind === SRC_SCENE) && (s.bitmap !== null || s.over !== null);
}

/** The largest composite scale (a 1920 picture on a 7680 window is 4; the bound keeps a rect finite). */
export const MAX_COMPOSITE_SCALE = 8;

/** A composite scale: finite, in [1, MAX_COMPOSITE_SCALE]; anything else is 1. */
export function compositeScale(v: number | undefined): number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 1 ? Math.min(v, MAX_COMPOSITE_SCALE) : 1;
}

/**
 * The whole device px a bitmap side of `px` covers at composite scale `scale` (`Stack.scale`). Both compositors and
 * `opaqueLive` use it, so "covers the frame" and the drawn rect never disagree by a float ((1923 / 1920) x 1920 is
 * 1922.9999...), and a Canvas 2D opaque draw never leaves a half-covered last column. Scale 1 returns `px` untouched, so
 * every 1:1 draw is unchanged. Canvas 2D stretches by drawnPx / px, WebGPU by `scale`: under half a pixel apart over
 * the whole width when the product is not whole (accepted for B1).
 */
export function drawnPx(px: number, scale: number): number {
  /* @hot */
  return scale === 1 ? px : Math.round(px * scale);
}

/**
 * Whether a picture of `bw` x `bh` at offset `x`, `y` and composite `scale` may be offered to a `W` x `H` frame:
 * its drawn rect lies inside the frame (half a pixel of slack), so a picture wider than the window is
 * never cropped here (the sender decodes it at the window's size), and an `opaque` one also covers the frame to the
 * last row and column (a short picture would show the clear colour under it). A scale below 1 counts as 1, as the
 * stacks keep it.
 */
export function pictureFits(
  bw: number,
  bh: number,
  x: number,
  y: number,
  scale: number | undefined,
  opaque: boolean,
  W: number,
  H: number,
): boolean {
  const s = compositeScale(scale);
  const dw = drawnPx(bw, s);
  const dh = drawnPx(bh, s);
  if (!(x + dw <= W + 0.5 && y + dh <= H + 0.5)) return false;
  return !opaque || (x === 0 && y === 0 && dw >= W - 1 && dh >= H - 1);
}

/**
 * Whether a `bw` x `bh` picture has the window's aspect (one pixel of slack for odd sizes such as 1366x768): a
 * picture is only asked for and sent to a window of its own aspect; any other window draws the cue live (one
 * scalar scale cannot centre a picture and keep the opaque path).
 */
export function pictureAspectOk(bw: number, bh: number, W: number, H: number): boolean {
  if (!(bw > 0 && bh > 0 && W > 0 && H > 0)) return false;
  return Math.abs(Math.round(bh * (W / bw)) - H) <= 1;
}

/**
 * The size a `bw` x `bh` picture is decoded at for a `W` x `H` window (undefined: as it is). A picture wider than the
 * window is decoded at the window's size; with `pictureAspectOk` true that is at most one pixel off its aspect, so the
 * decoded bitmap fits and covers the frame exactly (`pictureFits` agrees for every size the aspect check accepts).
 */
export function pictureDecodeSize(
  bw: number,
  _bh: number,
  W: number,
  H: number,
): { w: number; h: number } | undefined {
  if (!(bw > W)) return undefined;
  return { w: Math.max(1, W), h: Math.max(1, H) };
}

/**
 * The composite scale of a `bw` x `bh` bitmap (a picture or a stand-in) on a `W` x `H` window: 1 when it is not
 * narrower than the window, else the scale that fits it inside the frame (`pictureFits` agrees for every size the
 * aspect check accepts).
 */
export function pictureScale(bw: number, bh: number, W: number, H: number): number {
  return W > bw ? Math.min(W / bw, H / bh) : 1;
}

/** A sprite offset: whole device px, at least 0, finite (bounded so an offset can never overflow a rect). */
function offset(v: number | undefined): number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.min(Math.round(v), 1 << 16) : 0;
}

/** Rect (x, y, w, h in device px) of a source of size sw x sh fitted into a dw x dh frame. */
export function fitRect(
  sw: number,
  sh: number,
  dw: number,
  dh: number,
  fit: number,
  out: Float32Array,
  offset = 0,
): void {
  /* @hot */
  if (sw <= 0 || sh <= 0) {
    out[offset] = 0;
    out[offset + 1] = 0;
    out[offset + 2] = dw;
    out[offset + 3] = dh;
    return;
  }
  const s = fit === FIT_CONTAIN ? Math.min(dw / sw, dh / sh) : Math.max(dw / sw, dh / sh);
  const w = sw * s;
  const h = sh * s;
  out[offset] = (dw - w) / 2;
  out[offset + 1] = (dh - h) / 2;
  out[offset + 2] = w;
  out[offset + 3] = h;
}
