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
