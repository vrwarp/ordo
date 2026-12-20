/**
 * 0.16.0 PowerPoint-for-the-web findings (the fidelity harness's `--reference pptweb` run): the converter's fixes, one
 * switch per finding. Each is a compile-time constant like `TABLE_VERT_ON`; `@ordo/pptx-scene` takes it as an injected
 * default (`ParseOptions`), is tested both ways, and gives it a bit of `converterVersion`, so a slide stored before the
 * fix is rebuilt by a Re-import. They are bug fixes and default on; off gives 0.15.0's import exactly.
 */

/**
 * N1: a shape's fill, outline and effects along its placeholder chain are read level by level, each level's own
 * `p:spPr` before its own `p:style` (`a:fillRef`, `a:lnRef`, `a:effectRef`), nearer levels first: own `spPr`, own
 * style, layout `spPr`, layout style, master `spPr`, master style. A slide title with only a `p:style` draws its
 * style's box over a master title whose `spPr` says `a:noFill` (edge-cases#95). Off: 0.15.0, every inherited `spPr`
 * before the nearest style.
 */
export const OWN_STYLE_FIRST_ON = true;
