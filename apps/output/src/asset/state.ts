/** The asset worker's state: its ports, the window's size and switches, and its file store. */
import { OpfsStore } from '@ordo/cache';
import type { AssetJob, DrawingSwitches, FromAsset, ToAsset, WarmUnitsJob } from '@ordo/renderer';
import type { AwayClient } from '../prepare-away.ts';
import { type BitmapCounter, noCount } from '../bitmap-count.ts';

/**
 * Asset worker: OPFS reads, image decoding, font loading and text rasterization at output resolution.
 * Each job produces one ImageBitmap that goes straight to the render worker (a slide whose video plays in
 * its box: a scene, a base and an optional over bitmap with the video's plane): a tight sprite of what it
 * draws at its offset in the frame, or full-frame where that saves nothing (design/27 §7.3, `drawSprite`).
 * A full-frame bitmap known to be opaque (a cover-fitted JPEG, the props logo) says so. Jobs arrive from
 * the link worker on a port and results go back on it (design/25); the main thread only sends `init` and
 * the channel ends (`ports`). Supervised: heartbeat every 250 ms to the main thread; once the link sends `watch`
 * (B1), a heartbeat to the link every `beatMs` and between two pieces of work, and a span per job (design/29 §1.6 (B1)
 * §1.3, picture-decode.ts).
 *
 * B1 pictures (picture-decode.ts, design/29 §1.6 (B1)): a picture job reads a 1920 PNG or WebP and decodes it in the
 * picture decode pool, never in the general one (`decodePoolOf`), and sends it to the render worker; it and the
 * fallbacks that stand in for pictures wait in one queue by rank, so no decode for a later cue starts while a
 * live job waits. A row above 1920x1080 is refused undecoded.
 *
 * Jobs run in raster lanes (lanes.ts, design/27 §7.5): props first, then the live cue's layers, then the
 * armed cue's, then late work, and bulk work (the pictures of the cue after the armed one, the live playlist's
 * units warmed ahead) last. Each layer is a chain of its own; synchronous work runs in short turns (a picture
 * is prepared in bands), so a slide that decodes never holds a props flip up by more than one turn. A job the
 * link cancels stops at its next turn.
 *
 * A GO never waits for drawing (design/14 "Late units", owner decision 2026-11-13): a live slide job (a jump to
 * a cue neither armed nor warmed) and a re-draw never wait for geometry units, and an armed or warm job stops
 * waiting the moment the link says its cue went live (`hurry`). The slide is drawn with what is ready, the
 * units not ready as their legacy copies this time; a late job (RANK.late) makes them, pinned with the job's
 * own, and `unitsReady` tells the link, which draws the slide again with a fade (or, with `?late=next`, leaves
 * them to its next draw). When the link sends the live playlist (`warmUnits`), its slides' units are made ahead
 * in bulk work, in cue order from the live cue, until two thirds of the unit cache (`WARM_UNITS_BYTES`);
 * every live job stops that work and it goes on afterwards.
 */

export const scope = self as unknown as {
  postMessage(m: unknown): void;
  onmessage: ((ev: MessageEvent<ToAsset>) => void) | null;
  fonts?: FontFaceSet;
};

/** What changes while the worker runs, set by its messages. */
export const state: {
  /** Bitmaps go to the render worker here. */
  port: MessagePort | null;
  /** Jobs arrive and results go back here. */
  linkPort: MessagePort | null;
  width: number;
  height: number;
  token: string;
  apiPrefix: string;
  /**
   * The output's drawing switches (`init`, `DrawingSwitches`: `?late=next`, `?warm=off`, `?effects=base`, and in
   * test mode `?unitTurnMs=`). `effects: 'base'` turns effect units off in this worker (`setEffectUnits(false)`,
   * C6, in `applyDrawing`): effects and decorations drawn as 62a1c3a drew them.
   */
  drawing: DrawingSwitches;
  /**
   * B1 test mode: this worker's bitmap counters, installed by a test-mode `init` (production: none).
   * Its `createImageBitmap` calls look the global up when they run, so the patched one counts them.
   */
  bitmaps: BitmapCounter;
  chaos: AssetChaos;
  /**
   * The font loads sent so far, in order: a job waits for those sent before it (text never draws in a fallback
   * for a face that was on its way), a job sent earlier does not.
   */
  fonts$: Promise<unknown>;
  /**
   * Track H (H2): the prepare worker's client, while the window started one (`init.prepare`); absent: every target is
   * prepared here, as 0.14.0. Bitmaps it hands over are counted as received (test mode's balance).
   */
  away: AwayClient | undefined;
  /** The live playlist's units made ahead (`warmUnits`): the list, the next slide, and why it stopped. */
  warmList: { job: WarmUnitsJob; next: number; stopped?: 'full' | 'done' } | undefined;
  /** The page's test mode (`init`): gates the `stall` chaos hook. */
  testMode: boolean;
} = {
  port: null,
  linkPort: null,
  width: 1920,
  height: 1080,
  token: '',
  apiPrefix: '/api/v1',
  drawing: {},
  bitmaps: noCount,
  chaos: {},
  fonts$: Promise.resolve(),
  away: undefined,
  warmList: undefined,
  testMode: false,
};
export const store = new OpfsStore();

/** B1 C1-int: the host's test-mode chaos hooks (`ToAsset` 'chaos', main thread only); none in production. */
type AssetChaos = Omit<Extract<ToAsset, { t: 'chaos' }>, 't'>;

export function post(m: FromAsset): void {
  try {
    state.linkPort?.postMessage(m);
  } catch {
    /* link gone: it re-arms when it is back */
  }
}

export type SlideJob = Extract<AssetJob, { kind: 'slide' }>;
