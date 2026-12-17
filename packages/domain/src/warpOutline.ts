/**
 * C3 X2 (B3a-c1): WordArt drawn from glyph outlines mapped point by point through the warp (the outline stroke
 * follows the warp at a constant width, no slice seams) and the line-box rule measured against LibreOffice
 * (`@ordo/renderer` `text/warp.ts`). Applies only while `WORDART_ON` too. Read by the warp painter (injected default)
 * and the picture key (`prerender.ts` `drawnPart` adds `warpDraw: 2` to warped text while both are on). Off gives
 * 0.14.0's sliced drawing exactly. A compile-time constant like `WORDART_ON`; readers take it as an injected default
 * and are tested both ways; a test never edits it.
 */
export const WARP_OUTLINE_ON = false;
