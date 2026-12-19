/**
 * 0.16.0 HD-3 (`PPTX_SHEETS`, `decor-sheets`): a slide's picture sheets resolved before it is stored. A sheet the hub
 * made (`applySheet` over its decoded cells on the pool, stored as an ordinary media file) replaces its
 * `pptxmedia:sheet<n>` placeholder by its media id; a sheet it could not make (a cell that does not decode, a budget)
 * puts its member pictures back as the converter recorded them (`EmittedSlide.sheets[].objects`). Never a dangling
 * placeholder: `danglingSheets` is the invariant the import checks.
 */
import type { ImageObject, SlideObject } from '@ordo/domain';

/** The prefix of a sheet's placeholder media id (`@ordo/pptx-scene` `SHEET_PREFIX`). */
export const SHEET_PLACEHOLDER = 'pptxmedia:sheet';

export type SlideSheet = { id: string; uses: string[]; objects: ImageObject[] };

/**
 * `objects` with every sheet of `sheets` resolved: made (`made.get(id)` is its media id) or put back (the objects drawn
 * from it replaced, in its first use's place, by the recorded members).
 */
export function resolveSheets(
  objects: readonly SlideObject[],
  sheets: readonly SlideSheet[],
  made: ReadonlyMap<string, string>,
): SlideObject[] {
  let out = [...objects];
  for (const sh of sheets) {
    const media = made.get(sh.id);
    if (media) {
      out = out.map((o) =>
        o.type === 'image' && o.mediaId === sh.id ? ({ ...o, mediaId: media } as SlideObject) : o,
      );
      continue;
    }
    const uses = new Set(sh.uses);
    const at = out.findIndex((o) => uses.has(o.id));
    if (at < 0) continue;
    const rest = out.filter((o) => !uses.has(o.id));
    const before = out.slice(0, at).filter((o) => !uses.has(o.id)).length;
    out = [...rest.slice(0, before), ...sh.objects, ...rest.slice(before)];
  }
  return out;
}

/** The objects still naming a sheet placeholder (none, for a slide the import stores). */
export function danglingSheets(objects: readonly SlideObject[]): string[] {
  return objects
    .filter(
      (o) => o.type === 'image' && typeof o.mediaId === 'string' && o.mediaId.startsWith(SHEET_PLACEHOLDER),
    )
    .map((o) => o.id);
}
