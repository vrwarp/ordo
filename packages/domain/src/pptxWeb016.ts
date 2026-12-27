/**
 * 0.16.0 PowerPoint-for-the-web findings (the fidelity harness's `--reference pptweb` run): the converter's fixes, one
 * switch per finding. Each is a compile-time constant like `TABLE_VERT_ON`; `@ordo/pptx-scene` takes it as an injected
 * default (`ParseOptions`), is tested both ways, and gives it a bit of `converterVersion`, so a slide stored before the
 * fix is rebuilt by a Re-import. They are bug fixes and default on; off gives 0.15.0's import exactly.
 */

/**
 * N1: a shape whose own element carries a `p:style` reads its fill, outline and effects from its own `p:spPr`, then
 * that style (`a:fillRef`, `a:lnRef`, `a:effectRef`), then the inherited (layout, master) `p:spPr`. A slide title with
 * only a `p:style` draws its style's box over a master title whose `spPr` says `a:noFill` (edge-cases#95). A style
 * only on the layout or master keeps 0.15.0's place after every `p:spPr`. Off: 0.15.0, every inherited `spPr` before
 * the nearest style.
 */
export const OWN_STYLE_FIRST_ON = true;

/**
 * N3: the presentation's `p:defaultTextStyle` is the list style of text that is not in a placeholder. A placeholder's
 * paragraph chain stops at the master's titleStyle, bodyStyle or otherStyle, then the theme's defaults (18 pt, the
 * major or minor font, tx1), as PowerPoint draws it (general#98: italics on every defaultTextStyle level, upright in
 * PowerPoint). Text boxes and table cells keep it. Off: 0.15.0, placeholders read it after the master's style too.
 */
export const PLACEHOLDER_NO_DEFAULT_TEXT_ON = true;

/**
 * N2: a shape with `useBgFill="1"` over a gradient or picture slide background is filled with that background as a
 * window onto it (`@ordo/pptx-scene` `bgwindow.ts`): a full-slide shape takes it as it is, a smaller one the part
 * under it, as PowerPoint draws church#17 and church#18 (a Designer full-slide rectangle hiding the layout's
 * decorations behind the slide's gradient). Off: 0.15.0, such a shape draws no fill.
 */
export const BG_FILL_WINDOW_ON = true;

/**
 * N5: a run whose symbol face (its `a:sym` typeface, else its Latin one) is a symbol font (Symbol, Wingdings,
 * Webdings, ...) has its private-use characters U+F020-U+F0FF mapped to Unicode through the symbol table, as bullets
 * are (`bullets.ts` `symbolFontCode`), and drawn in a text face: general#97 shows `U+F0DE` with `a:sym` Symbol, a
 * double arrow in PowerPoint and a box before. A code the table does not know stays as it is. The Symbol table gains
 * its double arrows 0xDB-0xDF (`SYMBOL_ARROWS`), for bullets too. Off: 0.15.0, the characters stay as they are.
 */
export const SYMBOL_RUNS_ON = true;

/**
 * N6: a picture whose `a:blip` names no raster (`r:embed`/`r:link`) but an `asvg:svgBlip` part draws that SVG
 * (church#24: art with no PNG fallback, drawn by PowerPoint and LibreOffice, dropped before). The SVG is carried as
 * `image/svg+xml` and follows the SVG rules of design/14 "Pictures" (`svg.ts`): never decoded by the hub (an SVG
 * media item without a still, kept as it is), drawn by an output's window through an `<img>` (no script, no
 * fetches), one past `SVG_SCREEN_MAX_BYTES` not imported. Nothing is baked into it. A blip with a raster keeps it.
 * Off: 0.15.0, such a picture is missing.
 */
export const SVG_BLIP_ON = true;

/**
 * An embedded object (OLE) with a PNG or JPEG preview is drawn as that preview, as PowerPoint shows it (`ole.ts`), on
 * every hub. Off: LibreOffice draws it as a picture, and a hub without LibreOffice lists it as missing.
 */
export const OLE_PREVIEW_ON = true;

/**
 * A Windows metafile (EMF, EMF+, WMF) whose every record ordo knows is drawn by ordo, as an SVG picture or the bitmap it
 * holds (`@ordo/pptx-scene` `metafile/`), on every hub; also an embedded object's preview that is one, or that only the
 * slide's legacy drawing (VML) names. Off, and for a file with anything else in it: LibreOffice converts it, and a hub
 * without LibreOffice lists it as missing.
 */
export const METAFILE_ON = true;

/**
 * A colour whose modifiers take its saturation past 100% (`a:satMod val="200000"`, in most themes' gradients) keeps the
 * excess until it is drawn, and each channel is cut off then: PowerPoint's darker, purer colour. Off: saturation stops
 * at 100% at every modifier, as LibreOffice computes it. It has no version bit of its own: it was added with
 * `OLE_PREVIEW_ON`, whose bit marks the slides read with both.
 */
export const SAT_OVER_ON = true;

/**
 * N4 (owner decision "Match PowerPoint fully"): an imported shrink-to-fit box that nobody has edited is drawn at the
 * file's stored `normAutofit` scale (`TextStyle.fitScale`, else full size) even when its text overflows there, as
 * PowerPoint draws a file it opens (church#31/9, edge-cases#95/34). The converter marks such a box
 * `TextStyle.fitHold` (`@ordo/pptx-scene` `richtext.ts`, a converter version bit); the renderer draws it at the stored
 * scale without its fit check (`@ordo/renderer` `text/office.ts` `autofit`), and the editor drops the mark as soon as
 * the box's text, size or face is edited (`fitHold.ts` `releaseFitHolds`), so an edited box is fitted again as
 * before. The picture key (`prerender.ts` `drawnPart`) adds `fitHold: 1` to a marked text while on. Off: 0.16.0's
 * fit before N4 (the stored scale only while the text fits at it), and the converter writes no mark.
 */
export const STORED_FIT_HOLD_ON = true;

/**
 * N4 follow-up (check F5, owner answer "Keep stored scale"; ships off in 0.16.0, see below). On, a `fitHold` box is
 * drawn at its stored scale whatever face draws it, its own, a metric clone or a substitute (`@ordo/renderer`
 * `text/rich.ts` `storedFitHolds`); only an edit (which drops the mark) fits it again. Before, a marked box whose
 * family had no metric match (`FontEnv.metricMatch` false) was fitted again from full size as LibreOffice fits it, the
 * mark and the scale left out. An unmarked box with a stored scale (imported before N4, or edited) keeps that re-fit:
 * it is §6 step 10's own rule, not this decision. The drawer alone knows which faces it has, so the picture key adds
 * `fitHoldFace: 1` to every marked text while this and `STORED_FIT_HOLD_ON` are on (`prerender.ts` `drawnPart`, hub
 * `sigMarks`). Off: the re-fit on a substituted face as before, keys and pixels unchanged. No effect while
 * `STORED_FIT_HOLD_ON` is off.
 *
 * Ships OFF in 0.16.0 (owner answer "Turn it off"): re-scored against PowerPoint for the web (pptweb, native engine),
 * it moved 71 slides by more than 0.01 (48 down, 23 up), and 42 of them showed new overflow or collisions, the stand-in
 * faces being wider than the faces PowerPoint fitted with; the kept mean (blur) went from 0.8835 to 0.8816. Off, a
 * marked box drawn with a stand-in is fitted again from full size as at 0bd4be3b, and its key, pixels and hub sig are
 * those of 0bd4be3b (the hub sig carries the switch only while on, as `TABLE_VERT_ON`). The code, the switch and its
 * tests stay for a later release: turning it on needs the boxes' real faces (fonts uploaded), so the stored scale is
 * drawn with the widths it was computed with.
 */
export const FIT_HOLD_SUBSTITUTES_ON = false;

/**
 * Owner answer "Keep stored scale", review: 'Re-fit text' is the edit that fits an imported box again, so it is offered
 * for a `fitHold` box that stores no scale too (drawn at full size whatever face draws it, overflowing or not) and
 * drops the mark with the scale (`fitHold.ts` `canRefit`, operator `ops/text.ts` `refitText`; design/27 §11); the
 * overflow note of such a box names it (operator `textFit.ts` `fitMessage`). Editor only: nothing
 * changes until the button is pressed, and then the box is an edited one. Off: the button is offered only for a stored
 * scale, as before.
 */
export const REFIT_HELD_ON = true;

/**
 * N8: text taller than its box less the insets (a box narrower than its insets, as a `spAutoFit` box stored with
 * `cy="0"` and one-inch insets: edge-cases#96/1) overflows from the box's own anchor, as PowerPoint draws it: the
 * anchor is placed with the inner height as it is, negative included (`@ordo/renderer` `text/lines.ts`), so a
 * centred text is centred on the box and part of it may go above the slide. The picture key adds `insetAnchor: 1` to
 * such a text (inner height below zero, not top-anchored) while on. Off: 0.16.0, the inner height is taken as at
 * least 1 px, which moved such a text down by about half its insets.
 */
export const INSET_ANCHOR_ON = true;

/**
 * N4 verification note (church#14/6): when ordo's own fit runs (an edited box, or one without the mark), its spacing
 * scale never takes a proportionally spaced line below the smaller of single spacing and the paragraph's own spacing
 * (`@ordo/renderer` `text/office.ts` `officeLine`): an 80 % paragraph stays at 80 %, a 150 % one comes down to 100 %
 * at most. LibreOffice's k multiplied every proportional spacing (80 % × 80 % = 64 %), and the lines ran into each
 * other. PowerPoint's own stored reduction is drawn as before. The picture key adds `fitFloor: 1` to a shrink-to-fit
 * text drawn by ordo's fit while on. Off: LibreOffice's k on every proportional spacing.
 */
export const FIT_LINE_FLOOR_ON = true;
