/**
 * Embedded OLE objects (design/27 §15 M9, `metafiles-ole.md` §4.5): an OLE graphic frame is drawn as its preview
 * picture, what PowerPoint shows until the object is opened. The object itself is never read.
 *
 * The preview is the frame's own (`p:oleObj/p:pic`), else, in a file converted from the old format, the one the slide's
 * legacy drawing holds under the object's shape id (`p:oleObj spid`, `v:shape/v:imagedata`; `METAFILE_ON`). It is read
 * when it is a picture a browser draws (PNG, JPEG, …) or a metafile ordo draws (`SlideCtx.metafile`). A frame with
 * another metafile, or no preview, stays a residual element: LibreOffice's art, or `missing: ['ole']` without
 * LibreOffice.
 *
 * Pure.
 */
import { partOf, type SlideCtx, type Source } from './context.ts';
import type { ElementBase, Insets, PictureElement, PictureFill } from './ir.ts';
import { relType } from './opc.ts';
import { METAFILE_EXTENSIONS, PREPARED_EXTENSIONS, extensionOf, readPicture, sizeOf } from './picture.ts';
import { path, type XNode } from './xml.ts';

/** The preview picture of an OLE graphic frame, or undefined when it has none ordo draws. */
export function readOle(
  ctx: SlideCtx,
  frame: XNode,
  from: Source,
  base: ElementBase,
): PictureElement | undefined {
  if (ctx.olePreview === false) return undefined;
  // `markup.ts` leaves the branch of an `mc:AlternateContent` that ordo reads: the fallback, which holds the picture.
  const data = path(frame, 'a:graphic', 'a:graphicData');
  const objects = [
    path(data, 'p:oleObj'),
    path(data, 'mc:AlternateContent', 'mc:Fallback', 'p:oleObj'),
    path(data, 'mc:AlternateContent', 'mc:Choice', 'p:oleObj'),
  ].filter((o) => o !== undefined);
  const pic = objects.map((o) => path(o, 'p:pic')).find((p) => p !== undefined);
  if (pic) {
    const read = readPicture(ctx, pic, base);
    if (read?.kind !== 'picture' || PREPARED_EXTENSIONS.has(extensionOf(read.picture.part))) return undefined;
    return read;
  }
  const spid = objects.map((o) => o.attrs.spid).find((s) => s);
  const source = partOf(ctx, from);
  const picture = ctx.metafile && spid && source !== undefined ? legacyPreview(ctx, source, spid) : undefined;
  return picture && { ...base, kind: 'picture', picture, geom: 'rect' };
}

/** The picture of the shape `spid` of a part's legacy drawings (VML). */
function legacyPreview(ctx: SlideCtx, source: string, spid: string): PictureFill | undefined {
  for (const rel of ctx.pkg.rels(source)) {
    if (rel.external || relType(rel.type) !== 'vmlDrawing' || !ctx.pkg.has(rel.target)) continue;
    let root: XNode | undefined;
    try {
      root = ctx.pkg.xml(rel.target);
    } catch {
      continue; // not XML, or past the reader's bounds: the object has no preview ordo reads
    }
    const data = root && imageDataOf(root, spid);
    const id = data && attr(data, 'relid');
    const image = id ? ctx.pkg.rel(rel.target, id) : undefined;
    if (!data || !image || image.external || !ctx.pkg.has(image.target)) continue;
    const out: PictureFill = { part: image.target };
    const crop = cropOf(data);
    if (crop) out.crop = crop;
    sizeOf(ctx, out);
    const ext = extensionOf(out.part);
    if ((METAFILE_EXTENSIONS.has(ext) && !out.metafile) || PREPARED_EXTENSIONS.has(ext)) return undefined;
    return out;
  }
  return undefined;
}

const local = (name: string) => name.slice(name.indexOf(':') + 1).toLowerCase();
/** An attribute by its local name (`o:relid`): VML is written with more than one prefix. */
function attr(n: XNode, name: string): string | undefined {
  for (const k in n.attrs) if (local(k) === name) return n.attrs[k];
  return undefined;
}

/** The `v:imagedata` of the shape with this id. */
function imageDataOf(root: XNode, spid: string): XNode | undefined {
  const stack = [root];
  while (stack.length) {
    const n = stack.pop()!;
    if (n.attrs.id === spid || attr(n, 'spid') === spid) {
      const data = n.children.find((c) => local(c.name) === 'imagedata');
      if (data) return data;
    }
    for (const c of n.children) stack.push(c);
  }
  return undefined;
}

/** `cropleft` and the like: a share of the picture, plain or in 1/65,536 (`6554f`). */
function cropOf(data: XNode): Insets | undefined {
  const f = (name: string) => {
    const m = /^\s*(-?[\d.]{1,20})(f?)\s*$/.exec(attr(data, name) ?? '');
    const v = m ? Number(m[1]) / (m[2] ? 65_536 : 1) : 0;
    return Number.isFinite(v) ? Math.min(1, Math.max(-1, v)) : 0;
  };
  const out = { l: f('cropleft'), t: f('croptop'), r: f('cropright'), b: f('cropbottom') };
  return out.l || out.t || out.r || out.b ? out : undefined;
}
