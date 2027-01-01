import { safeLink, type Slide, type SlideObject, type TextObject } from '@ordo/domain';
import { isRichText, selectionRects } from '@ordo/renderer';

/** Where a click follows a link, in the slide's own 1920 x 1080. */
export type LinkArea = { x: number; y: number; w: number; h: number; link: string };

type Rect = { x: number; y: number; w: number; h: number };

/** The upright box round `r` of a box, turned with it. */
function turned(o: SlideObject, r: Rect): Rect {
  const deg = o.box.rotation ?? 0;
  if (!deg) return r;
  const cx = o.box.x + o.box.w / 2;
  const cy = o.box.y + o.box.h / 2;
  const a = (deg * Math.PI) / 180;
  const at = [
    [r.x, r.y],
    [r.x + r.w, r.y],
    [r.x, r.y + r.h],
    [r.x + r.w, r.y + r.h],
  ].map(([x, y]) => [
    cx + (x! - cx) * Math.cos(a) - (y! - cy) * Math.sin(a),
    cy + (x! - cx) * Math.sin(a) + (y! - cy) * Math.cos(a),
  ]);
  const xs = at.map((p) => p[0]!);
  const ys = at.map((p) => p[1]!);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

let measuring: CanvasRenderingContext2D | null | undefined;
function measure(): CanvasRenderingContext2D | null {
  if (measuring === undefined) measuring = document.createElement('canvas').getContext('2d');
  return measuring;
}

function wordAreas(o: TextObject): LinkArea[] {
  const runs = (o.runs ?? []).flatMap((r) => {
    const link = safeLink(r.link);
    return link ? [{ start: r.start, end: r.end, link }] : [];
  });
  const ctx = runs.length ? measure() : null;
  if (!ctx) return [];
  // Rich text is laid out where its box is, plain text from its box's corner (SlideCanvas).
  const rich = isRichText(o);
  const flat = { ...o, box: { ...o.box, ...(rich ? {} : { x: 0, y: 0 }), rotation: 0 } };
  const dx = rich ? 0 : o.box.x;
  const dy = rich ? 0 : o.box.y;
  return runs.flatMap((r) =>
    selectionRects(ctx, flat, r.start, r.end).map((q) => ({
      ...turned(o, { x: q.x + dx, y: q.y + dy, w: q.w, h: q.h }),
      link: r.link,
    })),
  );
}

/** What a QR code opens, when that is an address. */
function qrLink(o: SlideObject): string | undefined {
  return o.type === 'shape' && o.qr && /^(https?|mailto|tel):/i.test(o.qr) ? safeLink(o.qr) : undefined;
}

/**
 * The links of a slide as it is shown, the topmost last. `codes`: a QR code is a link too, for someone who reads the
 * deck on the phone they would scan it with. Not while presenting: a click there goes on to the next slide.
 */
export function linkAreas(s: Pick<Slide, 'objects'>, codes = false): LinkArea[] {
  return s.objects.flatMap((o) => {
    const own = safeLink(o.link) ?? (codes ? qrLink(o) : undefined);
    const { x, y, w, h } = o.box;
    return [
      ...(own ? [{ ...turned(o, { x, y, w, h }), link: own }] : []),
      ...(o.type === 'text' ? wordAreas(o) : []),
    ];
  });
}
