/**
 * Embedded OLE objects (design/27 §15 M9, `metafiles-ole.md` §4.5): an OLE graphic frame is drawn as its preview
 * picture (`p:oleObj/p:pic`), what PowerPoint shows until the object is opened. The object itself is never read.
 *
 * Only a preview a browser draws (PNG, JPEG, …) is read. A frame with a metafile preview (EMF, WMF), a legacy VML one
 * or none stays a residual element: LibreOffice's art, or `missing: ['ole']` without LibreOffice.
 *
 * Pure.
 */
import type { SlideCtx, Source } from './context.ts';
import type { ElementBase, PictureElement } from './ir.ts';
import { PREPARED_EXTENSIONS, extensionOf, readPicture } from './picture.ts';
import { path, type XNode } from './xml.ts';

/** The preview picture of an OLE graphic frame, or undefined when it has none ordo draws. */
export function readOle(
  ctx: SlideCtx,
  frame: XNode,
  _from: Source,
  base: ElementBase,
): PictureElement | undefined {
  if (ctx.olePreview === false) return undefined;
  // `markup.ts` leaves the branch of an `mc:AlternateContent` that ordo reads: the fallback, which holds the picture.
  const data = path(frame, 'a:graphic', 'a:graphicData');
  const pic =
    path(data, 'p:oleObj', 'p:pic') ??
    path(data, 'mc:AlternateContent', 'mc:Fallback', 'p:oleObj', 'p:pic') ??
    path(data, 'mc:AlternateContent', 'mc:Choice', 'p:oleObj', 'p:pic');
  const read = pic && readPicture(ctx, pic, base);
  if (read?.kind !== 'picture' || PREPARED_EXTENSIONS.has(extensionOf(read.picture.part))) return undefined;
  return read;
}
