import type { Font, Look, Rgba, Slide } from '@ordo/domain';
import { visibleFonts } from '@ordo/domain/standins.ts';
import type { RenderTelemetry } from './health.ts';
import type {
  ContentWhat,
  FallbackFields,
  FromAssetPicture,
  FromRenderPicture,
  StandInMeta,
  ToAssetPicture,
  ToRenderPicture,
} from './picture-contract.ts';
import type { BuildPart } from './parts.ts';
import type { BannerWords } from './plan.ts';
import type { PropsModel } from './props.ts';
import { standInFields } from './text/metricFamilies.ts';

/**
 * Typed messages between the output's main thread, link worker, render worker and asset worker. They
 * carry transferables (OffscreenCanvas, ImageBitmap, VideoFrame, MessagePort), which is why they are plain
 * TypeScript unions rather than Zod schemas: every sender and receiver is in this repository and built
 * together.
 *
 * Topology (design/14, design/25): the main thread creates the three workers and three MessageChannels
 * (asset↔render, link↔render, link↔asset) and hands the ends over with a `ports` message, again after any
 * worker restart. Arming (jobs, content, flips) runs link → asset → render without the main thread; the
 * main thread sends the render worker only its canvas, video frames and the snapshot period.
 */

// ---- main/link -> render ----
export type RenderInit = {
  t: 'init';
  canvas: OffscreenCanvas;
  width: number;
  height: number;
  /** Write the live slide cue index into the top-left pixel. */
  testPixel: boolean;
  /** Skip WebGPU (tests, diagnostics). */
  forceCanvas2d?: boolean;
  /** Use WebGPU even on a software adapter, which otherwise gets Canvas 2D (tests; EngineOptions). */
  allowFallbackAdapter?: boolean;
  /** Port from the asset worker (bitmaps arrive here). Deprecated: ports now arrive with `ports`. */
  assetPort?: MessagePort;
  clear: Rgba;
  clockOffset: number;
  /**
   * O46 (Q167): the GO counter the link worker writes at a GO's receipt (`go-counter.ts`); read at every frame.
   * Absent when the window shares no memory with its workers (not cross-origin isolated).
   */
  goCounter?: SharedArrayBuffer;
  /** 'wait' (`?arm=wait`, track G): the stacks let an armed newcomer go as in 0.14.0 (`LayerStack.armQueue` false). */
  arm?: 'wait';
  /** 'raf' (`?flip=raf`, d/svc 4c): frames only on rAF (no frame timer for a due flip), as 0.15.0. */
  flip?: 'raf';
};

export type ToRender =
  | RenderInit
  | { t: 'clock'; offset: number }
  | { t: 'clear'; color: Rgba }
  /** Video or empty content for a layer stack (bitmaps come from the asset worker). */
  | {
      t: 'content';
      layer: number;
      key: string;
      kind: number;
      videoSlot?: number;
      fit?: number;
      cueIndex?: number;
      /** O84: the role of the cue the link sent it for (StackContent.role). */
      role?: ContentRole;
    }
  | {
      t: 'flip';
      layer: number;
      key: string;
      at: number;
      fadeMs: number;
      cueIndex?: number;
      /** How it goes (`fxCode`, transition-fx.ts); absent: a crossfade. */
      fx?: number;
    }
  /** design/36: `n` clicks are made on cue `cue`'s slide, the last at hub ms `at`. No content changes. */
  | { t: 'step'; cue: number; n: number; at: number }
  /**
   * A presented frame of a slot, tagged with the link's slot generation it was loaded under (`load`). While
   * the element plays, `startedAt` is the hub time of its media time 0 (its transport's) and `loopMs` the
   * clip length when it loops: the renderer presents the newest frame due by that clock (design/27 §7.2,
   * frame-ring.ts). Without them (paused, not started) the newest frame shows.
   */
  | { t: 'vframe'; slot: number; frame: VideoFrame; gen: number; startedAt?: number; loopMs?: number }
  | { t: 'vclear'; slot: number }
  /**
   * Period of the small frame copies sent back to the main thread (0 disables). `changedOnly` (GateFix11): copy only a
   * frame that shows something the last copy does not (RenderEngine.setSnapshot).
   */
  | { t: 'snapshot'; everyMs: number; width: number; height: number; changedOnly?: boolean }
  | { t: 'frames' }
  /** (main → render) B1 test mode: read the bitmap counters; answered by a 'bitmapCounts'. */
  | { t: 'bitmapCounts'; id: number }
  /** Main-thread watchdog tick (every 250 ms); the worker reports the longest gap as mainThreadStallMs. */
  | { t: 'tick' }
  /**
   * (main → render) Review live-8: the window was hidden or shown (`document.visibilityState`); sent at each change
   * and after each (re)start of the render worker. A hidden window draws no frame from the flip timer.
   */
  | { t: 'visibility'; hidden: boolean }
  /** A fresh canvas, sent in answer to `needCanvas`. */
  | { t: 'canvas'; canvas: OffscreenCanvas }
  /** (main → render) New channel ends after a (re)start: bitmaps from the asset worker, commands from the link. */
  | { t: 'ports'; asset?: MessagePort; link?: MessagePort; motion?: MessagePort }
  /** B1 pictures (`picture-contract.ts`): a cue's flip on one frame, its armed targets, the flip ring. */
  | ToRenderPicture;

// ---- motion -> render and back (via MessagePort; design/32 "Screens") ----
export type MotionToRender =
  /** One frame of plain MOTION_TEST_RGB: nothing else is sent before the render worker answers that it draws it. */
  | { t: 'test'; frame: VideoFrame }
  /** The newest picture of a motion slot, tagged with the link's generation (`AssetJob` image `motion.gen`). */
  | { t: 'vframe'; slot: number; frame: VideoFrame; gen: number }
  | { t: 'vclear'; slot: number };
export type RenderToMotion =
  /** null: there is no compositor just now; ask again. */
  | { t: 'test'; ok: boolean | null }
  /** A frame of this slot was taken: the motion worker keeps few on their way. */
  | { t: 'ack'; slot: number }
  /** The compositor was rebuilt: it needs the test frame, then the pictures, again. */
  | { t: 'again' };
/** The colour of the test frame: each channel its own, none of them near black. */
export const MOTION_TEST_RGB: readonly number[] = [204, 102, 51];

// ---- asset -> render (via MessagePort) ----
export type AssetToRender = {
  t: 'content';
  layer: number;
  key: string;
  /** SRC_BITMAP, or SRC_SCENE for a slide whose video plays in its box (design/27 §7.2). */
  kind: number;
  /** The picture; for SRC_SCENE the base. Full-frame, or a tight sprite at `x`, `y` (design/27 §7.3). */
  bitmap: ImageBitmap;
  /** Device px offset of a tight `bitmap` in the frame (absent: 0, a full-frame bitmap). */
  x?: number;
  y?: number;
  /** The full-frame `bitmap` is opaque: drawn without blending, hiding the layers under it (StackContent). */
  opaque?: boolean;
  /**
   * SRC_BITMAP: device px per bitmap px at composite time (StackContent.scale; absent: 1). A B1 picture decoded at
   * 1920 for a wider window carries window width / 1920; the render worker upscales it when it composites.
   */
  scale?: number;
  cueIndex?: number;
  /** A fresh copy of content the renderer may already show (a slide re-drawn with an image that arrived). */
  refresh?: boolean;
  /**
   * A `refresh` of the live copy fades in over this long (ms) instead of replacing it at once: a slide re-drawn
   * with the parts it was shown without (design/14 "Late units", `refreshFadeMs` 300). Absent or 0: swapped.
   */
  refreshFadeMs?: number;
  /** SRC_SCENE: objects above the video that overlap it, if any (full-frame, or tight at overX, overY). */
  over?: ImageBitmap | null;
  /** What comes, goes or moves on the slide (design/36), with the picture it lies on. */
  parts?: BuildPart<ImageBitmap>[];
  overX?: number;
  overY?: number;
  /** SRC_SCENE: the video plane (PLANE_FLOATS floats, scene.ts). */
  plane?: Float32Array;
  /** SRC_SCENE: the media slot playing the clip, and the slot generation it was loaded under. */
  videoSlot?: number;
  videoGen?: number;
  /** B1 (`picture-contract.ts`): what this content is; absent = 'other'. Echoed by `pictureHeld` and the ring. */
  what?: ContentWhat;
  /**
   * B1: a stand-in for cue `cue`: it goes to the layer's stand-in slot only, never the stack (contract D2, D3);
   * `key` is a `standInKey`.
   */
  standIn?: { cue: number };
  /** B1: the link's job number and the asset generation of the job that made it (absent: main's path, D1). */
  job?: number;
  gen?: number;
  /**
   * O84 (Q198): the role of the job that made it, from the link's job through the asset worker (`contentRole`):
   * an armed-role newcomer never evicts live-role content no flip has taken yet (StackContent.role).
   */
  role?: ContentRole;
};

/** O84: whose content it is on the render worker's stacks: the live cue's (a GO's) or the armed cue's. */
export type ContentRole = 'live' | 'armed';

/**
 * Track G (deepen C2), asset -> render on the asset port: a GO took an armed slide job after its stand-in was sent (a
 * `hurry` after it, `GO_ARM_STANDIN`): the stand-in is the GO's content, so it gets the live role on the stacks
 * (`LayerStack.takeLive`) before any later content of the asset port, whatever the link port's flip order (O84).
 */
export type AssetLiveRole = { t: 'liveRole'; layer: number; key: string };

// ---- render -> main and render -> link (port) ----
export type HeldKeys = { live: string; armed: string; queued: string };
export type FromRender =
  | { t: 'ready'; compositor: 'webgpu' | '2d'; note?: string }
  | { t: 'telemetry'; tel: RenderTelemetry; mainThreadStallMs?: number }
  | { t: 'frames'; frames: number[] }
  | { t: 'held'; layers: HeldKeys[] }
  /** A downscaled frame copy and the slide cue it shows (-1 none). */
  | { t: 'snapshot'; bitmap: ImageBitmap; cue?: number }
  /**
   * (render → main) B1 test mode: this worker's bitmap counters (all zero outside test mode) and
   * `held`, the bitmaps its stacks and stand-in slots hold, counted by walking them.
   */
  | {
      t: 'bitmapCounts';
      id: number;
      counts: BitmapCountsMsg;
      held: number;
      /** close-016 leak: bitmaps the Canvas 2D GPU assist made and closed (GPU copies, fence crops; counted above too). */
      gpu?: { copies: number; crops: number };
    }
  | { t: 'lost'; reason: string }
  | { t: 'restored'; compositor: 'webgpu' | '2d' }
  | { t: 'fatal'; error: string }
  /**
   * Switching between WebGPU and Canvas 2D needs a canvas never bound to the other context. The main
   * thread shows the new canvas on the next `ready` or `restored`, and drops it on `canvasUnused`.
   */
  | { t: 'needCanvas' }
  | { t: 'canvasUnused' }
  /** B1 pictures (`picture-contract.ts`): flip acks, held and gone keys, the flip ring. */
  | FromRenderPicture;

// ---- main -> asset ----
export type FontLoad = {
  family: string;
  weight: number;
  style: 'normal' | 'italic';
  hash: string;
  /** `Font.unicodeRange`: the CSS unicode-range of a subset or script face, for its FontFace (design/27 §10). */
  unicodeRange?: string;
  /** `Font.scope`: a deck-embedded face, drawn only for that presentation's slides (B3 embedded fonts). */
  scope?: string;
  /** A font match's face (`standInFields`): it stops drawing when it leaves the list. */
  standIn?: true;
  /** A font match's face of other widths than the family's (`FontFile.substitute`). */
  substitute?: true;
  /** The size a font match's face is drawn at (`FontFile.scale`). */
  scale?: number;
};

export type AssetJob =
  | {
      kind: 'slide';
      layer: number;
      key: string;
      cueIndex: number;
      slide: Slide;
      /**
       * The slide before the live clamp's cut (`SlideDesc.full`), only for a slide past a count: the asset worker
       * splits it into the part it draws at once and the frame under it (`frame.ts`), so every object is drawn.
       */
      full?: Slide;
      nextSlide?: Slide;
      isSong: boolean;
      presentationKind?: 'song' | 'slides' | 'loop';
      look: Look;
      /** mediaId -> file hash for every image the slide draws (`full`'s too, when it is given). */
      images: Record<string, string>;
      /** Re-draw of a key the renderer holds: it replaces the held copy in place (no flip). */
      refresh?: boolean;
      /** A `refresh` of the live slide fades in over this long, ms (`AssetToRender.refreshFadeMs`). */
      refreshFadeMs?: number;
      /**
       * The slide's video plays in the box of ImageObject `objectId` from media slot `slot`, loaded under
       * slot generation `gen` (design/27 §7.2): the worker answers SRC_SCENE. `w` x `h` is the clip's own
       * size, which the plane fits the video with (the poster's size only when it is unknown). Absent: a
       * plain bitmap, the poster included.
       */
      video?: { objectId: string; slot: number; gen: number; w?: number; h?: number };
      /**
       * The presentation whose deck-embedded faces draw this slide (B3 embedded fonts, `withFontScope`): set only
       * when one of its scoped faces is listed. Absent: the library's faces only.
       */
      fontScope?: string;
      /**
       * B2 composite (`PictureJob.draw`) only: another slide's picture names the same picture file (the steps of a
       * split reveal, a song's slides over one still part), so the asset worker keeps the file's decode for the next
       * composite rather than letting it go once drawn (at most one such file is kept). Absent: let go when drawn.
       */
      pictureShared?: boolean;
      /** Its objects come and go by its `build` (design/36): drawn apart, for the clicks. Absent: the finished slide. */
      moves?: true;
    }
  | {
      kind: 'image';
      layer: number;
      key: string;
      hash: string;
      fit: 'contain' | 'cover';
      cueIndex?: number;
      /**
       * A generated background's still (design/32): the worker answers SRC_SCENE, the still as its base and the
       * motion worker's `slot` drawn over the whole frame while it holds a picture of generation `gen`.
       */
      motion?: { slot: number; gen: number };
      /** Re-draw of a key the renderer holds: it replaces the held copy in place (no flip). */
      refresh?: boolean;
    }
  | {
      kind: 'lowerThird';
      layer: number;
      key: string;
      text: string;
      look: Look;
      /** The words it is drawn above (`LowerThirdDesc.words`). Absent: in its usual place. */
      words?: BannerWords;
    }
  | {
      kind: 'props';
      layer: number;
      key: string;
      model: PropsModel;
      look: Look;
      images: Record<string, string>;
    };

/**
 * Which cue a job draws for (design/27 §7.5 raster lanes): the live cue's layers go ahead of the armed
 * cue's. Props always go first. Absent: armed. 'late': a re-draw of a slide the renderer holds with the parts
 * it was shown without (design/14 "Late units"), below the live and armed cues.
 */
export type JobRole = 'live' | 'armed' | 'late';

/**
 * How an output draws, from its URL (apps/output `switches.ts`, beside `?renderer=2d`; venue troubleshooting
 * switches, design/14 "Late units"), carried to the asset worker in its `init`.
 */
export type DrawingSwitches = {
  /**
   * A part made after its slide was shown: 'fade' (`LATE_UNIT`, the owner's choice of 2026-11-13) fades it in
   * on the screen; 'next' (`?late=next`) leaves it to the slide's next draw.
   */
  late?: 'fade' | 'next';
  /** False (`?warm=off`): the live playlist's units are not made ahead. */
  warm?: boolean;
  /** 'base' (`?effects=base`): effects and decorations drawn as 62a1c3a drew them (wired by C6). */
  effects?: 'units' | 'base';
  /** Test mode only (`?unitTurnMs=`): each turn of unit making is followed by this long a wait, ms. */
  unitTurnMs?: number;
  /**
   * 'off' (`?frame=off`; implied by `?effects=base`): a slide past a count is drawn cut as it was before the
   * underlay frame, at most 200 objects and 16 pictures (`frame.ts` `setFrames`).
   */
  frame?: 'off';
  /**
   * 'wait' (`?arm=wait`, track G): an armed slide job sends nothing before its units are made or a GO hurries it, as
   * in 0.14.0. Absent: a cold armed slide sends a stand-in first when `GO_ARM_STANDIN` is on (stacks.ts).
   */
  arm?: 'wait';
  /**
   * Test mode only (`?bent=held|direct`, C2 track M): whether the asset worker's live jobs hold their heavy bent texts'
   * pictures themselves (`LIVE_BENT_PICTURES_ON` otherwise); ignored outside test mode.
   */
  liveBent?: boolean;
  /**
   * 'gpu' (`?standin=gpu`, d/svc item 3): the stand-in's own canvas keeps 0.15.0's plain (GPU-backed) context.
   * Absent: a CPU-backed context when `STANDIN_CPU_CANVAS_ON` is on (apps/output standin-canvas.ts).
   */
  standin?: 'gpu';
  /**
   * 'whole' (`?jump=whole`, d/svc item 4b): a GO to a cold cue draws once, whole, as 0.15.0. 'standin' (`?jump=standin`,
   * test mode only, close-016): a stand-in first whatever the build (the on path of a switch shipped off). Absent: a
   * stand-in first when `JUMP_STANDIN_ON` is on (apps/output jump-standin.ts; off in 0.16.0).
   */
  jump?: 'whole' | 'standin';
  /**
   * 'raf' (`?flip=raf`, d/svc item 4c): the render worker draws frames only on rAF, as 0.15.0. Absent: a due flip whose
   * rAF is withheld is drawn from a timer when `FLIP_TIMER_ON` is on (apps/output flip-timer.ts).
   */
  flip?: 'raf';
  /**
   * 'inturn' (`?charts=inturn`, d/svc item 5): charts are laid out in the draw turn, as 0.15.0. Absent: laid out ahead
   * in warm steps of their own when `CHARTS_AHEAD_ON` is on (renderer chart/warm.ts).
   */
  charts?: 'inturn';
  /**
   * Test mode only (`?frameBudgetMs=`, d/svc deepen1): the turn time an underlay frame may take before it is dropped
   * (`FRAME_BUDGET_MS` otherwise), so the e2e can drop one and see the W46 line (frame.ts `FrameMakeOptions.budgetMs`).
   */
  frameBudgetMs?: number;
  /**
   * Test mode only (`?standinHoldMs=`, d/svc deepen2): after a cold jump's stand-in is sent (`JUMP_STANDIN_ON`), the
   * job waits this long before it draws its full copy, so the e2e can hold the stand-in as the live content.
   */
  standinHoldMs?: number;
};

/**
 * The live playlist's slides an output draws as authored, in cue order from the live cue (design/14 "Late
 * units", warm-up): their units are made ahead in bulk work, unpinned, until two thirds of the unit cache.
 */
export type WarmUnitsJob = {
  key: string;
  /**
   * `images`: mediaId -> file hash of the slide's pictures, for a slide that has some: the frame the worker makes of
   * a crowded slide draws them (`frame.ts`); absent for a slide without pictures.
   */
  slides: { cueIndex: number; slide: Slide; images?: Record<string, string>; fontScope?: string }[];
  look: Look;
};

/**
 * Bulk work for later (design/27 §7.5): the pictures of the cue after the armed one, prepared into the
 * asset worker's cache so that arming it after the next GO only draws. `slide` (with `nextSlide` and `look`)
 * names the targets as the slide job will ask for them; `sources` are files drawn as their source (a
 * background or media image cue). Nothing is sent to the renderer.
 */
export type WarmJob = {
  key: string;
  slide?: Slide;
  /** The slide before the live clamp's cut (`SlideDesc.full`), for a slide past a count (`AssetJob.full`). */
  full?: Slide;
  nextSlide?: Slide;
  look: Look;
  images: Record<string, string>;
  sources?: string[];
  /** B3: the slide's deck scope (as its slide job's `fontScope`), so the frame it makes ahead is the one the job asks for. */
  fontScope?: string;
};

export type ToAsset =
  | {
      t: 'init';
      port?: MessagePort;
      width: number;
      height: number;
      token: string;
      apiPrefix: string;
      /** The output's drawing switches (`DrawingSwitches`). */
      drawing?: DrawingSwitches;
      /** B1: test mode; only then does the worker honour `stall`, and only from the main thread. */
      testMode?: boolean;
      /**
       * Track H (H2): a channel to the prepare worker (apps/output/src/prepare-away.ts), sent only while the switch is
       * on: large picture targets are prepared there. Absent: every target is prepared on the asset thread.
       */
      prepare?: MessagePort;
    }
  /** (main → asset) New channel ends after a (re)start: bitmaps go to `render`, jobs arrive on `link`. */
  | { t: 'ports'; render?: MessagePort; link?: MessagePort }
  | { t: 'fonts'; fonts: FontLoad[] }
  /**
   * `fallback` (B1, `picture-contract.ts` FallbackFields): the slide job is a picture's fallback, ranked R0 with
   * its ids; absent on main (the unranked path).
   */
  | { t: 'job'; job: AssetJob; role?: JobRole; fallback?: FallbackFields }
  | { t: 'warm'; warm: WarmJob }
  /** The live playlist's units, made ahead (`WarmUnitsJob`); a newer one replaces it. */
  | { t: 'warmUnits'; warm: WarmUnitsJob }
  /**
   * A GO to a cue whose armed or warm job (these keys) is still running: it stops waiting for units at once,
   * draws with what is ready and leaves the rest to a late job (design/14 "Late units").
   */
  | { t: 'hurry'; keys: string[] }
  /**
   * After an asset worker restart (design/14 "Late units"): the renderer holds this slide (live or armed) with
   * parts left late, or made by the worker that went away and not drawn in yet. This worker makes the units its
   * draw copies in a late job and reports them (`unitsReady`) without drawing it: a re-draw now would draw the
   * parts made before as their stand-ins, the decorations not at all.
   */
  | { t: 'units'; job: Extract<AssetJob, { kind: 'slide' }>; role: 'live' | 'armed' }
  /** B1 (`picture-contract.ts` StandInMeta, Q129 a): draw a cue's stand-in for one layer, text and colours only. */
  | { t: 'standIn'; job: Extract<AssetJob, { kind: 'slide' }>; meta: StandInMeta }
  /**
   * Jobs (and warm jobs) that were superseded: a queued one is dropped, a running one stops at its next step
   * and sends nothing. The link has already forgotten them (no answer comes).
   */
  | { t: 'cancel'; keys: string[] }
  | { t: 'resize'; width: number; height: number }
  /**
   * (main → asset) Track H (review live-1): the prepare worker died; requests waiting on it fall back to the asset
   * thread at once (apps/output/src/prepare-away.ts `AwayClient.gone`) and none is sent again.
   */
  | { t: 'prepareGone' }
  /** Drop cached image bitmaps not in `keep` (manifest changed). */
  | { t: 'prune'; keep: string[] }
  /**
   * (main → asset) The window's answer to an `AssetToMain` 'svgRaster' request: the SVG drawn at
   * `svgRasterSizeFor`, or why it could not be (design/14 "Pictures").
   */
  | { t: 'svgRaster'; id: number; bitmap?: ImageBitmap; error?: string }
  /**
   * B1: the link's answer to a `want`: `stored` when the fill's download of `hash` has just
   * been stored (read it from OPFS), false when no download of it is in flight or it failed (fetch it).
   */
  | { t: 'wanted'; n: number; hash: string; stored: boolean }
  /**
   * (main → asset) B1 C1-int: the host's chaos hooks for the e2e arms, from the main thread only and
   * honoured only in test mode (as `stall`); a respawned worker starts without them. `pictureDelay` holds a picture
   * `ms` before its decode ('decode': a cancel meanwhile drops it; the job has not started), after its start and
   * before its decode ('run': a started decode that makes no progress, the watchdog's HUNG input, O15) or after it,
   * before the bitmap goes to the renderer
   * ('deliver': the finished result, no cancel reaches it); `pictureFail` fails the decode of `key` ('*': every
   * picture) `atMs` after it starts; `fallbackDelay` starts each fallback draw `ms` late; `fallbackFail` makes each
   * fallback draw fail (E-arms S7d, a picture AND its fallback failing). A field given replaces that
   * hook (ms 0 or null clears it).
   */
  | {
      t: 'chaos';
      pictureDelay?: { ms: number; stage: 'decode' | 'run' | 'deliver' };
      pictureFail?: { key: string; atMs: number } | null;
      fallbackDelay?: number;
      fallbackFail?: boolean;
    }
  /** (main → asset) B1 test mode: read the bitmap counters; answered by a 'bitmapCounts'. */
  | { t: 'bitmapCounts'; id: number }
  /** B1 pictures (`picture-contract.ts`): a picture job, the heartbeat and spans, rerank, admit, the stall hook, the watchdog's ping (Q146). */
  | ToAssetPicture;

/**
 * Asset worker → the output window (its main thread), beside the supervisor's heartbeats: draw an SVG the
 * worker cannot decode (`createImageBitmap` has no SVG decoder) and answer with a 'svgRaster' `ToAsset`.
 */
export type AssetToMain =
  | { t: 'svgRaster'; id: number; hash: string; blob: Blob }
  /**
   * B1 test mode: this worker's bitmap counters (all zero outside test mode) and `cached`, the
   * bitmaps its caches hold (decoded images and geometry units), counted from the caches themselves.
   */
  | {
      t: 'bitmapCounts';
      id: number;
      counts: BitmapCountsMsg;
      cached: number;
      /** Track H (H2): the prepare worker's requests (absent: none started), and the picture slices run here. */
      away?: { sent: number; done: number; fallback: number; late: number; timeouts: number };
      pictureSlices?: { first: number; band: number };
      /** C2 track M: the memory hunt's detail (test mode). */
      detail?: AssetDetail;
    };

/**
 * C2 track M, test mode only (never parsed by the hub): what the asset worker's memory hunt reads beside the bitmap
 * counters. `sprites`: the sprite cache's evictions by `kind:how` ('closed', or 'gc': no close, left to the garbage
 * collector), sets refused during a raster, its high-water and current bytes. `warp`: bent texts' pictures made, made
 * and refused by the cache yet left open (`refusedOpen`), and the pictures a job held only for its draw (`transient*`).
 * `composites`: the B2 composites' draw turns (ms; the last 1024).
 */
export type AssetDetail = {
  sprites: { evicted: Record<string, number>; refused: number; highWater: number; bytes: number };
  warp: { made: number; refusedOpen: number; transientMade: number; transientClosed: number };
  composites: { n: number; p50: number; p95: number; max: number };
};

/** B1 test mode (apps/output/src/bitmap-count.ts): one worker's ImageBitmap counters. */
export type BitmapCountsMsg = { created: number; received: number; closed: number; transferred: number };

// ---- asset -> link (port) ----
export type FromAsset =
  | {
      t: 'done';
      layer: number;
      key: string;
      /** B1 (`picture-contract.ts`): the asset generation and job number of a fallback (its `fallback` ids). */
      gen?: number;
      job?: number;
      /** From the job's arrival to its picture sent: reads and decodes included. */
      ms: number;
      /**
       * The job's synchronous draw on the worker's thread, from the surface to the picture taken (pictures
       * already prepared): what health reports as slide `rasterMs` (design/27 §13).
       */
      rasterMs?: number;
      /**
       * A slide job whose content the drawing estimate puts past the raster budget at the job's size
       * (`heavySlide`, design/27 §13): health counts its time, the `raster` alarm leaves it out.
       */
      heavy?: boolean;
      /** Font families the job asked for that are not loaded; drawn in the fallback font. */
      fontFallbacks?: string[];
      /**
       * Characters the job drew that no face of the worker covers, drawn by the machine's own fallback face
       * (design/27 §10, `GlyphCoverage`): in code point order, at most 32.
       */
      uncovered?: string;
      /** Images left out because the cue's decoded-bitmap budget was exhausted. */
      skippedImages?: number;
      /**
       * Hashes of the slide's images whose file could not be read (not cached, hub did not serve it): the
       * slide was drawn without them. The link re-plans the key once such a file arrives.
       */
      missingImages?: string[];
      /**
       * The raster lane the job ran in and its timing there (design/27 §7.5): the time it waited (queue,
       * fonts, turns), the time its synchronous slices ran on the worker's thread (pictures prepared in
       * bands and the draw: `busyMs` ≥ `rasterMs`), and the longest slice.
       */
      lane?: 'interactive' | 'bulk';
      waitMs?: number;
      busyMs?: number;
      longestMs?: number;
      /**
       * B1 slice cap (Q128 a, O1; diagnostics): the label of the job's longest slice (its step), how many of its
       * slices ran longer than SLICE_CAP_MS, and the asset worker's beat-timer lateness since its last report.
       */
      longestLabel?: string;
      overCap?: number;
      lateMs?: number;
      /**
       * B1 (diagnostics, expected never): how many times this worker's shared drawing canvas was used
       * outside a draw turn, or a draw turn ended with a picture on it not yet taken (a draw split across turns, where
       * another job's draw could land on it). Cumulative since the worker started; absent while 0.
       */
      canvasOutsideTurn?: number;
      /**
       * Units of the slide's plan the job drew as legacy copies because it did not wait (a live or hurried
       * job): a late job makes them and `unitsReady` says when (design/14 "Late units").
       */
      unitsLeft?: number;
      /** Units this worker has made so far, and the bytes its unit cache holds now (health). */
      unitsMade?: number;
      unitCacheBytes?: number;
      /**
       * The underlay frames (`frame.ts`) of this worker so far: made, dropped past their time budget (design 29
       * D12, `framesOver`), and the bytes of the frames in progress (`frameWorkBytes`): telemetry and diagnostics.
       */
      frames?: { made: number; over: number; workBytes: number };
    }
  /**
   * Units a slide was drawn without are made (`keys`; `left` still to make): the link draws the slide again,
   * fading them in while it is on screen (`refreshFadeMs`). Once all are made, or at most once per
   * `refreshFadeMs` while some remain; never with `?late=next`. `keys` also names a part found unmakeable (its
   * unit could not be drawn: a decoration is then drawn directly, renderer units.ts `unitUnmade`). `ended`: the
   * late job's last report (a late job that is not cancelled ends with one; a later draw that leaves parts
   * queues another), `left` then the parts it did not make; the link no longer waits for them (repair 3).
   * `stopped` (with `ended` and `left`): the job stopped before making them, its hold taken by another slide's
   * draw on the layer's live chain (that slide is on screen now, as far as the worker knows); a draw of this
   * slide makes them in a new late job, which the link sends if this slide is on screen all the same (repair 4).
   */
  | {
      t: 'unitsReady';
      layer: number;
      slideKey: string;
      keys: string[];
      left: number;
      ended?: true;
      stopped?: true;
    }
  /** The drawing switches the worker applied from its `init` (diagnostics). */
  | { t: 'drawing'; switches: DrawingSwitches }
  /** Warm-up made (or found) the units of the playlist's cue `cueIndex` (`ready` of the plan's `units`). */
  | {
      t: 'unitsWarmed';
      key: string;
      cueIndex: number;
      units: number;
      ready: number;
      /** Warm-up stopped: at two thirds of the unit cache (`full`), or past the last slide. */
      stopped?: 'full' | 'done';
      unitCacheBytes: number;
      /** Units this worker has made so far (health `unitsMade`): the warm-up makes units no slide job reports. */
      unitsMade?: number;
    }
  /** A warm job is done (its pictures are in the cache): its lane timing and the decodes it made. */
  | {
      t: 'warmed';
      key: string;
      ms: number;
      waitMs: number;
      busyMs: number;
      longestMs: number;
      decodes: number;
    }
  | {
      t: 'error';
      layer: number;
      key: string;
      error: string;
      /** The file that failed to decode and where it was read from (an OPFS copy may be corrupt). */
      hash?: string;
      source?: 'opfs' | 'network';
      /**
       * `unavailable`: a file could not be read (not cached yet and the hub did not serve it): retried
       * with backoff, never quarantined. `invalid` (default): the content itself failed (decode, raster).
       */
      /** `missing`: the hub answered 404/410 for the file (retried slowly, logged once). */
      cause?: 'unavailable' | 'invalid' | 'missing';
      /**
       * B1 (O12): a picture's fallback draw that failed echoes its generation and job number (as its `done` would),
       * so the link counts and logs it; absent on any other job's error.
       */
      gen?: number;
      job?: number;
    }
  | {
      t: 'fonts';
      loaded: number;
      failed: string[];
      /**
       * Families (lower-case) whose faces became available with this message, after a font was added or a
       * failed load was retried: slides drawn in a fallback font for them are drawn again.
       */
      ready?: string[];
    }
  /**
   * B1: a read missed OPFS; if the link's fill is downloading `hash`, the worker waits for it
   * (a short while) instead of a second GET. `n` pairs the answer (`wanted`).
   */
  | { t: 'want'; hash: string; n: number }
  /** B1 pictures (`picture-contract.ts`): picture and stand-in reports, heartbeats, job spans, slices, the pong to a ping (Q146). */
  | FromAssetPicture;

/** The faces of `fonts` for the drawers: a font match's only while the family has no real face (`visibleFonts`). */
export function fontLoads(fonts: Font[]): FontLoad[] {
  return visibleFonts(fonts).map((f) => ({
    family: f.family,
    weight: f.weight,
    style: f.style,
    hash: f.file.hash,
    ...(f.unicodeRange ? { unicodeRange: f.unicodeRange } : {}),
    ...(f.scope ? { scope: f.scope } : {}),
    ...standInFields(f),
  }));
}
