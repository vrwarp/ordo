import {
  type Box,
  newId,
  placeCells,
  type ShapeObject,
  type SlideObject,
  type TextObject,
} from '@ordo/domain';
import type { EmittedSlide } from '@ordo/pptx-scene';
import { clampBox } from '../sanitize.ts';

/*
 * The texts of a slide's objects.
 */

/** The text of a picture-class slide kept for search (`MAX.text` of `@ordo/domain`). */
export const ART_TEXT_CHARS = 20_000;

/** A text body of a slide: its text, where it is, and its size in px when it has one. */
type TextBody = { text: string; box: Box; size?: number };

/**
 * The text bodies of a slide's objects as M6 wrote them: each text object, and (M9 `tables-conv`) each
 * non-empty cell of a table object at the cell's place, as the cell was a text object of the M6 group.
 * Never throws on a malformed object (a rescue reads objects the schema refused). At most 1,000.
 */
function textBodies(objects: readonly SlideObject[]): TextBody[] {
  const out: TextBody[] = [];
  for (const o of objects) {
    if (out.length >= 1_000) break;
    if (o?.type === 'text') {
      if (typeof o.text === 'string' && o.text.trim())
        out.push({ text: o.text, box: o.box, size: o.style?.fontSizePx });
    } else if (o?.type === 'shape' && o.table && typeof o.table === 'object') cellBodies(o, out);
  }
  return out.slice(0, 1_000);
}

/** The non-empty cells of table object `o` as text bodies, each at its cell's box (`placeCells`). */
function cellBodies(o: ShapeObject, out: TextBody[]): void {
  const t = o.table!;
  const sums = (list: unknown) => {
    const a = Array.isArray(list) ? list : [];
    const s = [0];
    for (const v of a)
      s.push(s[s.length - 1]! + (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0));
    return s;
  };
  const xs = sums(t.cols);
  const ys = sums(t.rows);
  const cells = Array.isArray(t.cells) ? t.cells : [];
  const { anchors } = placeCells(t);
  const box = o.box ?? { x: 0, y: 0, w: 0, h: 0, rotation: 0 };
  const size = t.base?.fontSizePx;
  for (let i = 0; i < cells.length && out.length < 1_000; i++) {
    const c = cells[i];
    const a = anchors[i];
    if (!a || typeof c?.text !== 'string' || !c.text.trim()) continue;
    const x = xs[a.col] ?? 0;
    const y = ys[a.row] ?? 0;
    out.push({
      text: c.text,
      box: {
        x: box.x + x,
        y: box.y + y,
        w: (xs[a.col + a.cols] ?? x) - x,
        h: (ys[a.row + a.rows] ?? y) - y,
        rotation: box.rotation,
      },
      size,
    });
  }
}

/** The text of a slide's text bodies (`textBodies`), for search and labels (`pptx.artText`). */
export function textOfObjects(objects: readonly SlideObject[]): string {
  const out: string[] = [];
  let n = 0;
  for (const b of textBodies(objects)) {
    out.push(b.text);
    n += b.text.length + 1;
    if (n > ART_TEXT_CHARS) break;
  }
  return out.join('\n').slice(0, ART_TEXT_CHARS);
}

/**
 * The text of an emitted slide's text bodies: its text objects and its tables' cells (`textBodies`), then the
 * text baked into its art.
 */
export function bodyTexts(s: Pick<EmittedSlide, 'slide' | 'art'>): string[] {
  const out = textBodies(s.slide.objects).map((b) => b.text);
  if (s.art?.text?.trim()) out.push(s.art.text);
  return out;
}

/** `bodyTexts` with where each body is (the art's text at the art's box). */
export function bodyBoxes(s: Pick<EmittedSlide, 'slide' | 'art'>): { text: string; box: Box }[] {
  const out = textBodies(s.slide.objects).map(({ text, box }) => ({ text, box }));
  if (s.art?.text?.trim()) out.push({ text: s.art.text, box: { ...s.art.box, rotation: 0 } });
  return out;
}

/** `s` cut to at most `n` UTF-16 units, never inside a surrogate pair. */
export function cutText(s: string, n: number): string {
  if (s.length <= n) return s;
  const c = s.charCodeAt(n - 1);
  return s.slice(0, c >= 0xd800 && c <= 0xdbff ? n - 1 : n);
}

/**
 * The text objects of a slide the schema refused even minimal, each rebuilt from its text and box alone in a
 * plain style (the last of M9's rescues: the words stay, editable).
 */
export function rescuedTexts(objects: readonly SlideObject[]): TextObject[] {
  const out: TextObject[] = [];
  for (const b of textBodies(objects)) {
    const size = b.size;
    out.push({
      id: newId(),
      type: 'text',
      box: clampBox(b.box),
      text: cutText(b.text, ART_TEXT_CHARS),
      style: {
        fontFamily: 'Calibri',
        fontWeight: 400,
        fontStyle: 'normal',
        fontSizePx: typeof size === 'number' && size >= 4 && size <= 1000 ? size : 40,
        color: { r: 0, g: 0, b: 0, a: 1 },
        align: 'left',
        valign: 'top',
        lineHeight: 1.2,
        letterSpacing: 0,
        padding: 0,
        transform: 'none',
      },
      opacity: 1,
      origin: { src: 'pptx', role: 'text' },
    });
  }
  return out;
}
