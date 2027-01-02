import type { ShapeObject, SlideObject } from '@ordo/domain';
import { isCurveGeom } from './lineCurve.ts';
import { geomInfo } from './ObjectShapeFields.tsx';
import { isLocked } from './ops/group.ts';
import { tileOf } from './ops/shapes.ts';
import { shapeLabel } from './shapeCatalog.ts';

/** What every part of the editor calls an object that PowerPoint drew and ordo cannot edit. */
export const LOCKED_LABEL = 'From PowerPoint (not editable)';

/** A shape's name as its gallery has it ('5-point star'), 'Freeform' for stored paths. */
export function shapeName(o: ShapeObject): string {
  const info = geomInfo(o);
  if (info?.kind === 'custom') return o.shape === 'line' && isCurveGeom(o.geom) ? 'Curve' : 'Freeform';
  return shapeLabel(info?.kind === 'unknown' ? o.shape : (tileOf(o) ?? o.shape));
}

/** What an object is, in one or two words: the panel's title, the floating bar's pill, the start of a list entry. */
export function objectName(o: SlideObject): string {
  if (o.type === 'text') return 'Text box';
  if (o.type === 'image') return o.play ? 'Video' : 'Image';
  if (o.table) return 'Table';
  if (o.chart) return 'Chart';
  if (o.qr) return 'QR code';
  if (o.decor) return 'Decoration';
  return shapeName(o);
}

/** An object in a list of several: its kind, with a text box's words, and whether it is one PowerPoint drew. */
export function objectLabel(o: SlideObject, opts: { inSentence?: boolean } = {}): string {
  // In a sentence the kind word is lowercased ('the text “…”'); the volunteer's own text keeps its letters.
  const kind = (w: string) => (opts.inSentence ? w.toLowerCase() : w);
  if (o.type === 'text') {
    const t = o.text.replace(/\s+/g, ' ').trim();
    return t ? `${kind('Text')} “${t.length > 28 ? `${t.slice(0, 28)}…` : t}”` : kind('Text (empty)');
  }
  return `${kind(objectName(o))}${isLocked(o) ? ' (from PowerPoint)' : ''}`;
}
