/// <reference lib="webworker" />
/**
 * The thumbnail worker of a computer or a tablet (B3 WordArt; owner, 2026-12-15: "bent on desktop now"): the
 * thumbnail worker (`thumb.worker.ts`) with the warp painter's loader registered, so a warped text is drawn bent, as
 * the outputs draw it. The painter (`text/warp.ts`, with the 40-preset table) is loaded the first time a slide holds
 * one (the shape drawers prepare step); while WordArt is off nothing is registered and a warp draws flat.
 *
 * A phone runs `thumb.worker.ts` itself (services/thumbs.ts `thumbWorkerKind`): only that worker is in the compact
 * precache (pageSets.ts COMPACT_WORKERS), and it never names the painter, so a phone never loads the preset table
 * (COMPACT_FORBIDDEN textwarps.gen.ts).
 */
import { registerWordArtLoader } from '@ordo/renderer/text/warpLoader.ts';
import './thumb.worker.ts';

registerWordArtLoader();
