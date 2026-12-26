import { partOf, type SlideCtx, type Source } from './context.ts';
import type { Fill } from './ir.ts';
import { child, type XNode } from './xml.ts';

/**
 * A link to a slide of the file, by its part: `slide:ppt/slides/slide4.xml`. Whoever stores the slides puts their ids
 * in place of the parts (importers `pptx-core.ts`).
 */
export const PART_LINK = 'slide:';
const MAX_LINK = 2000;

/** Where `a:hlinkClick` under `at` (a run's `a:rPr`, an element's `p:cNvPr`) leads: a web or mail address, or a slide. */
export function readLink(ctx: SlideCtx, at: XNode | undefined, from: Source): string | undefined {
  const id = child(at, 'a:hlinkClick')?.attrs['r:id'];
  const part = id ? partOf(ctx, from) : undefined;
  const rel = id && part ? ctx.pkg.rel(part, id) : undefined;
  if (!rel || rel.target.length > MAX_LINK) return undefined;
  if (rel.external) return /^(https?|mailto|tel):/i.test(rel.target.trim()) ? rel.target.trim() : undefined;
  return rel.type.endsWith('/slide') ? PART_LINK + rel.target : undefined;
}

/**
 * The colour PowerPoint draws a link's words in whatever their own fill: the theme's `hlink`. Undefined for words that are
 * no link, or a link told to keep the text's colour (`ahyp:hlinkClr val="tx"`).
 */
export function readLinkFill(ctx: SlideCtx, rPr: XNode | undefined): Fill | undefined {
  const link = child(rPr, 'a:hlinkClick');
  if (!link?.attrs['r:id']) return undefined;
  for (const ext of child(link, 'a:extLst')?.children ?? [])
    if (ext.children.some((n) => n.name.endsWith(':hlinkClr') && n.attrs.val === 'tx')) return undefined;
  const color = ctx.color.scheme.get(ctx.color.map.get('hlink') ?? 'hlink');
  return color && { kind: 'solid', color };
}
