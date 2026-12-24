import type { Rgba } from '@ordo/domain';
import type { ReactNode } from 'react';
import { ColorPill } from './ColorPicker.tsx';
import { Field } from './fields.tsx';

/**
 * A colour pill with an optional label. Its own module (not components/fields.tsx): ColorPicker brings the
 * paint stops, colour maths and deck swatches, which the number and text fields of every dialog do not need
 * (design/28 §3.1 "Code split").
 */
export function ColorField(props: { label?: ReactNode; value: Rgba; onChange: (c: Rgba) => void }) {
  const el = (
    <ColorPill
      value={props.value}
      onChange={props.onChange}
      ariaLabel={typeof props.label === 'string' ? props.label : undefined}
    />
  );
  return props.label ? (
    <Field group label={props.label}>
      {el}
    </Field>
  ) : (
    el
  );
}
