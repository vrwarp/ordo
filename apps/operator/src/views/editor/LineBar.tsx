import type { ShapeObject } from '@ordo/domain';
import { Menu } from '../../components/Menu.tsx';
import {
  ARROW_TYPES,
  type ArrowType,
  type EndSide,
  hasOpenOutline,
  type SetObject,
  withEnd,
} from './ObjectShapeFields.tsx';

/*
 * How thick an outline is and what is at a line's ends, in the shape's bar beside its colour and dash: what a line is
 * mostly changed by, so not a panel away. The panel's Outline has every width and each head's size.
 */

/** Widths one pick away (slide px). */
const WEIGHTS = [1, 2, 4, 6, 8, 12, 16, 24, 36];

function WeightSample({ width }: { width: number }) {
  return (
    <svg width="30" height="14" viewBox="0 0 30 14" aria-hidden="true">
      <line
        x1="1"
        y1="7"
        x2="29"
        y2="7"
        stroke="currentColor"
        strokeWidth={Math.min(12, Math.max(1, width / 2))}
      />
    </svg>
  );
}

const HEADS: Record<Exclude<ArrowType, 'none'>, string> = {
  triangle: 'M29 7 20 2.5v9z',
  stealth: 'M29 7 19 2.5 22 7l-3 4.5z',
  arrow: 'M22 2.5 28.5 7 22 11.5',
  oval: 'M28.5 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0z',
  diamond: 'M29 7l-4.5 4.5L20 7l4.5-4.5z',
};

/** A line with a head at one end, as the menu and its button show it. */
function HeadSample({ type, side }: { type: ArrowType; side: EndSide }) {
  return (
    <svg
      width="30"
      height="14"
      viewBox="0 0 30 14"
      aria-hidden="true"
      style={side === 'head' ? { transform: 'scaleX(-1)' } : undefined}
    >
      <line x1="1" y1="7" x2={type === 'none' ? 29 : 22} y2="7" stroke="currentColor" strokeWidth="1.6" />
      {type === 'arrow' ? (
        <path d={`${HEADS.arrow}M22 7h6`} fill="none" stroke="currentColor" strokeWidth="1.6" />
      ) : (
        type !== 'none' && <path d={HEADS[type]} fill="currentColor" />
      )}
    </svg>
  );
}

export function LineBar({ o, disabled, set }: { o: ShapeObject; disabled: boolean; set: SetObject }) {
  const width = o.stroke?.width;
  const name = o.shape === 'line' ? 'Line weight' : 'Outline weight';
  const weigh = (v: number) =>
    set((x) => (x.type === 'shape' && x.stroke ? { ...x, stroke: { ...x.stroke, width: v } } : x));
  return (
    <>
      <Menu
        label={name}
        face={<WeightSample width={width ?? 2} />}
        title={
          width === undefined
            ? `${name}: give the shape an outline first`
            : `${name}: ${Math.round(width)} px`
        }
        disabled={disabled || width === undefined}
        items={WEIGHTS.map((w) => ({
          label: (
            <>
              <WeightSample width={w} /> {w} px
            </>
          ),
          name: `${w} px`,
          checked: width === w,
          onSelect: () => weigh(w),
        }))}
      />
      {width !== undefined &&
        hasOpenOutline(o) &&
        (['head', 'tail'] as const).map((side) => (
          <Menu
            key={side}
            label={side === 'head' ? 'Line start' : 'Line end'}
            face={<HeadSample type={o.ends?.[side]?.type ?? 'none'} side={side} />}
            disabled={disabled}
            items={ARROW_TYPES.map((t) => ({
              label: (
                <>
                  <HeadSample type={t.value} side={side} /> {t.label}
                </>
              ),
              name: t.label,
              checked: (o.ends?.[side]?.type ?? 'none') === t.value,
              onSelect: () => set((x) => (x.type === 'shape' ? withEnd(x, side, { type: t.value }) : x)),
            }))}
          />
        ))}
    </>
  );
}
