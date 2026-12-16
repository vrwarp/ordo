/**
 * B5 Part B: a picture's reflection and inner shadow from PowerPoint. The one switch of the feature, read by the
 * converter's version (`@ordo/pptx-scene` `converterVersion`: +4 while on) and its held-back M9 fields
 * (`picReflection`, `picInnerShadow`), the drawers (`@ordo/renderer` `pictureShape` ignores the stored fields while
 * off) and the picture key (`prerender.ts` `drawnPart` leaves them out while off, B2-B5 plan §4.2 fix 6, so a picture
 * baked with them never pairs with a plain live draw, nor stands in, once the switch is turned off). A compile-time
 * constant like `PRERENDER_ON`; readers take it as an injected default and are tested both ways; a test never edits it.
 * On since the B5 track's switch commit.
 */
export const PICTURE_FX_ON = true;
