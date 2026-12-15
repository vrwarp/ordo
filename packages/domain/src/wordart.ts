/**
 * B3 WordArt (design/27 M8 `prstTxWarp`): text drawn bent along its preset. The one switch of the feature, read by
 * the converter's version (`@ordo/pptx-scene` `converterVersion`), the warp painter's loader and the picture key.
 * A compile-time constant like `PRERENDER_ON`: on since the WordArt track's switch commit (B3). Off gives today's
 * behaviour exactly: the converter holds 'warp' back (residual: LibreOffice's art, or plain text; version without
 * WordArt), the warp painter is neither loaded nor applied (a stored warp draws flat), and the picture key leaves a
 * warp out (`prerender.ts` `drawnPart`). Every reader takes it as an injected default (`opts.wordart ?? WORDART_ON`)
 * and is tested both ways; a test never edits it.
 */
export const WORDART_ON = true;

/**
 * The 40 WordArt presets ordo draws bent (ECMA-376 ST_TextShapeType without textNoShape), the same list as the
 * schema's `TEXT_WARPS` (`schemas.ts`, pinned equal by `wordart.test.ts`). Here so that the converter, which reads
 * only pure domain modules (`@ordo/pptx-scene` `purity.test.ts`), can tell a preset it writes from a name it
 * leaves residual.
 */
const PRESETS: ReadonlySet<string> = /* @__PURE__ */ new Set([
  'textPlain',
  'textStop',
  'textTriangle',
  'textTriangleInverted',
  'textChevron',
  'textChevronInverted',
  'textRingInside',
  'textRingOutside',
  'textArchUp',
  'textArchDown',
  'textCircle',
  'textButton',
  'textArchUpPour',
  'textArchDownPour',
  'textCirclePour',
  'textButtonPour',
  'textCurveUp',
  'textCurveDown',
  'textCanUp',
  'textCanDown',
  'textWave1',
  'textWave2',
  'textDoubleWave1',
  'textWave4',
  'textInflate',
  'textDeflate',
  'textInflateBottom',
  'textDeflateBottom',
  'textInflateTop',
  'textDeflateTop',
  'textDeflateInflate',
  'textDeflateInflateDeflate',
  'textFadeRight',
  'textFadeLeft',
  'textFadeUp',
  'textFadeDown',
  'textSlantUp',
  'textSlantDown',
  'textCascadeUp',
  'textCascadeDown',
]);

/** Whether `name` is one of the 40 WordArt presets (a deck string: compared, never used as a key). */
export function isWordArtPreset(name: unknown): boolean {
  return typeof name === 'string' && PRESETS.has(name);
}

/** The presets, in the schema's order (for the test that pins them to `TEXT_WARPS`). */
export function wordArtPresets(): string[] {
  return [...PRESETS];
}
