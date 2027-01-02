import type { ShapeObject } from '@ordo/domain';
import { NumberField } from '../../components/fields.tsx';
import { drawnLine, lineOnSlide, type Pt, withLength } from './lineCurve.ts';

const tenth = (n: number): number => Math.round(n * 10) / 10;

/**
 * Where a line is, in Decks' Position and size: where it starts and ends, and a straight one's length. A line has no
 * width, height or turn of its own to set: those of its box say nothing to whoever drew it from one place to another.
 */
export function LinePlace(props: { o: ShapeObject; disabled: boolean; onChange: (o: ShapeObject) => void }) {
  const { o, disabled } = props;
  const at = lineOnSlide(o);
  if (!at) return null;
  const [a, b] = at;
  const put = (from: Pt, to: Pt) => {
    const next = drawnLine(o, from, to);
    if (next) props.onChange(next);
  };
  const field = (label: string, value: number, write: (n: number) => void) => (
    <NumberField label={label} value={tenth(value)} disabled={disabled} onChange={write} />
  );
  return (
    <div className="ed-box-grid" data-line-place>
      {field('Start X', a.x, (x) => put({ ...a, x }, b))}
      {field('Start Y', a.y, (y) => put({ ...a, y }, b))}
      {field('End X', b.x, (x) => put(a, { ...b, x }))}
      {field('End Y', b.y, (y) => put(a, { ...b, y }))}
      {!o.geom?.preset?.startsWith('bent') &&
        field('Length', Math.hypot(b.x - a.x, b.y - a.y), (n) => props.onChange(withLength(o, n)))}
    </div>
  );
}
