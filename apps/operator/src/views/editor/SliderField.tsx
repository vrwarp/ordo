import type { ReactNode } from 'react';
import { SliderNumberField } from '../../components/fields.tsx';
import { lockedWrite } from './lockedWrite.ts';
import { useSliderWriter } from './sliderWriter.ts';

/**
 * ed1 EO-1: a panel slider field of one object (SliderNumberField with the shared writer, sliderWriter.ts): a
 * pointer drag is one undo step (`gestureKey`), keys merge under `undoKey` within 800 ms, one write per frame,
 * the lock engaging drops the pending write (the readout returns to the stored value with the next render). The
 * number field writes once on commit under the same key.
 */
export function SliderField(props: {
  id: string;
  slideId: string;
  label?: ReactNode;
  name?: string;
  value: number;
  min?: number;
  max?: number;
  sliderMin: number;
  sliderMax: number;
  step?: number;
  suffix?: string;
  disabled?: boolean;
  width?: number;
  undoKey: string;
  /** Write `v` (one history step per key; `key` is the drag's gesture key during a drag). */
  write: (v: number, key: string | undefined) => void;
  heavy?: boolean;
  field?: string;
}) {
  const w = useSliderWriter(props.id, props.slideId, props.undoKey, props.write, props.heavy);
  return (
    <SliderNumberField
      label={props.label}
      name={props.name}
      value={props.value}
      min={props.min}
      max={props.max}
      sliderMin={props.sliderMin}
      sliderMax={props.sliderMax}
      step={props.step}
      suffix={props.suffix}
      disabled={props.disabled}
      width={props.width}
      field={props.field}
      onDragStart={() => w.begin()}
      onValue={(v) => w.push(v)}
      onDragEnd={() => w.end()}
      onKeyUp={() => w.flush()}
      onCommit={(v) => {
        w.cancel();
        lockedWrite(() => props.write(v, props.undoKey));
      }}
    />
  );
}
