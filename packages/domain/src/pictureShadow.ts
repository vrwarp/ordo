/**
 * C3 X1 (B5-c1): a picture's outer shadow and soft edge from PowerPoint (`ImageObject.shadow`, `softEdge`, stored
 * fields drawn since M6). The one switch of the feature, read by the converter's version (`@ordo/pptx-scene`
 * `converterVersion`: +8 while on) and its held-back M9 fields (`picShadow`, `picSoftEdge`). The drawers are
 * unchanged (they draw both fields for ProPresenter pictures since M6). Off gives 0.14.0's import exactly: a picture's
 * outer shadow is not written (and rates nothing) and its soft edge stays approx. A compile-time constant like
 * `PICTURE_FX_ON`; readers take it as an injected default and are tested both ways; a test never edits it.
 */
export const PICTURE_SHADOW_ON = false;
