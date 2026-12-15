import { WORDART_ON } from '@ordo/domain/wordart.ts';
import { registerGlyphPainterLoader } from './painterLoaders.ts';

/**
 * Register the warp painter's loader (`text/warp.ts`, imported the first time a slide holds a warped text) while
 * WordArt is on (`on`, default `WORDART_ON`); with it off nothing is loaded and a warp draws flat. Called by the
 * drawing entries that bend WordArt: the outputs' asset worker, the editor canvas, the bake (`bake.ts`) and the
 * operator's desktop thumbnail worker (`thumbBent.worker.ts`). Not by the renderer's index: the thumbnail worker a
 * phone runs (`thumb.worker.ts`) must never load the 40-preset table (`apps/operator/src/pageSets.ts`
 * COMPACT_FORBIDDEN), so a phone's thumbnails draw a warp flat. Returns its unregistration.
 */
export function registerWordArtLoader(on: boolean = WORDART_ON): () => void {
  return on ? registerGlyphPainterLoader('warp', () => import('./warp.ts')) : () => undefined;
}
