/**
 * B5 Part B: a picture's reflection and inner shadow from PowerPoint. The one switch of the feature, read by the
 * converter's version (`@ordo/pptx-scene` `converterVersion`) and its held-back M9 fields (`picReflection`,
 * `picInnerShadow`), the drawer and the picture key. A compile-time constant like `PRERENDER_ON`: false until the
 * track's switch commit, so this scaffolding changes nothing. Readers take it as an injected default and are tested
 * both ways; a test never edits it.
 */
export const PICTURE_FX_ON = false;
