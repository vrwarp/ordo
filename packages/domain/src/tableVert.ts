/**
 * 0.16.0 HD-2 (roadmap 0.22): vertical text in table cells. With the switch, a cell whose `vert` is `vert` or
 * `vert270` draws its text turned a quarter (as a text box's `writing` does) and the converter keeps such a table
 * as the table object instead of residual art; `eaVert` keeps its horizontal drawing. Off: 0.15.0 (residual). On in
 * 0.16.0 (owner 2026-12-21T08:40Z, the track's recommendation): the converter version carries bit 32
 * (`VERSION_BIT_TABLE_VERT`), so slides stored by an older converter re-import as designed.
 */
export const TABLE_VERT_ON = true;
