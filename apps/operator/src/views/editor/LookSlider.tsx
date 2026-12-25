import type { Shadow } from '@ordo/domain';
import { type ReactNode, useEffect, useState } from 'react';
import { Icon } from '../../components/Icons.tsx';
import { DIRECTIONS, type ShadowDirection, shadowDirection, within } from './effects.ts';
import { onLockEngage } from './lockedWrite.ts';
import { useSliderWriter } from './sliderWriter.ts';

/*
 * The slider of the Text look, the bends and the Effects, and their four shadow directions. It writes through the
 * panel's shared writer (sliderWriter.ts): once per frame, a drag being one undo step.
 */

const px = (v: number) => `${Math.round(v * 10) / 10} px`;

/** One slider of object `id` on slide `slideId`; the pending value is dropped when the object or slide changes. */
export function LookSlider({
  id,
  slideId,
  label,
  name = label,
  value,
  range: [lo, hi],
  step = 1,
  shown: show = px,
  heavy = false,
  disabled,
  title,
  undoKey,
  onValue,
}: {
  id: string;
  slideId: string;
  label: string;
  /** The slider's accessible name when its visible label is shared ("Size"). */
  name?: string;
  value: number;
  range: readonly [number, number];
  step?: number;
  /** The readout, in the control's unit (px when absent). */
  shown?: (v: number) => string;
  heavy?: boolean;
  disabled?: boolean;
  /** Why the slider is off. */
  title?: string;
  /** The control's undo key; a pointer drag writes it as one gesture. */
  undoKey: string;
  onValue(v: number, key: string | undefined): void;
}) {
  const w = useSliderWriter(id, slideId, undoKey, onValue, heavy);
  const [shown, setShown] = useState(value);
  useEffect(() => setShown(value), [value]);
  // The lock engaging mid-drag drops the pending write (the frame writer); the readout goes back to what is stored.
  useEffect(() => onLockEngage(() => setShown(value)), [value]);
  return (
    <label className="look-slider" title={title}>
      <span>{label}</span>
      <input
        type="range"
        min={lo}
        max={hi}
        step={step}
        // A stored value outside the range (an imported one) shows at the end; the readout shows it as it is.
        value={within(shown, lo, hi, lo)}
        disabled={disabled}
        aria-label={name}
        onPointerDown={() => w.begin()}
        onKeyDown={() => w.end()}
        onChange={(e) => {
          const v = within(Number(e.target.value), lo, hi, lo);
          setShown(v);
          w.push(v);
        }}
        onPointerUp={() => w.end()}
        onPointerCancel={() => w.end()}
        onKeyUp={() => w.flush()}
        onBlur={() => w.end()}
      />
      <output>{show(shown)}</output>
    </label>
  );
}

/** Which way a shadow falls: four arrows, then what the caller adds to the row (its colour). */
export function ShadowDirections({
  shadow,
  disabled,
  onPick,
  children,
}: {
  shadow: Shadow | undefined;
  disabled?: boolean;
  onPick(d: ShadowDirection): void;
  children?: ReactNode;
}) {
  const now = shadow && shadowDirection(shadow);
  return (
    <div className="fx-dirs" role="group" aria-label="Shadow direction">
      <span className="preset-label">Direction</span>
      {DIRECTIONS.map((d) => (
        <button
          key={d.id}
          type="button"
          className={`fx-dir${now === d.id ? ' on' : ''}`}
          data-dir={d.id}
          aria-label={d.label}
          title={d.label}
          aria-pressed={now === d.id}
          disabled={disabled}
          onClick={() => onPick(d.id)}
        >
          <Icon name="arrowUp" style={{ transform: `rotate(${d.turn}deg)` }} />
        </button>
      ))}
      {children}
    </div>
  );
}
