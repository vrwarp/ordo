/**
 * The bounds of one import's embedded faces (B3, C4): the hub's (`apps/hub/src/pptx/embeddedFonts.ts`) and the
 * browser's (`pptx-embedded.ts`) are these, so an untrusted deck gets the same faces decoded on both or the browser
 * gives up. `parts` equals the hub's `PPTX_LIMITS.fonts` (a hub test pins it).
 */
const MiB = 1024 * 1024;

export const EMBEDDED_FONT_LIMITS = {
  /** Font parts one import reads at most (refs past it are not used). */
  parts: 64,
  /** Decoded bytes of one import's faces together: a hard bound (faces past it are skipped, a passing failure). */
  decodedBytes: 256 * MiB,
  /** Decodes at once on the hub's pool (the browser decodes one at a time). */
  concurrent: 2,
  /**
   * The bytes the hub spills of the deck's font parts at most (`Math.min(PPTX_LIMITS.spillBytes, parts × inBytes)`):
   * a part past it, in the zip's order, is not used ('size').
   */
  spillBytes: 1024 * MiB,
} as const;
