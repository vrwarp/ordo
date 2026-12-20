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
