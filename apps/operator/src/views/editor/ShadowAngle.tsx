import type { Shadow } from '@ordo/domain';
import { type ComponentProps, useRef } from 'react';
import { ColorPill } from '../../components/ColorPicker.tsx';
import { Icon } from '../../components/Icons.tsx';
import {
  ANGLE_CHIPS,
  MAX_EFFECT_PX,
  shadowDistanceWrite,
  shadowPolar,
  withShadowPolar,
  withShadowSoftness,
} from './effects.ts';
import { SliderField } from './SliderField.tsx';

/**
 * ed1 EO-3 (`SHADOW_ANGLE_ON`): a shadow's Distance (slider 0..60 px, field to `MAX_EFFECT_PX`), Angle (0..359°,
 * slider + field, the four diagonal chips as shortcuts), Softness and Colour, one model for text and objects
 * (`shadowPolar`, `withShadowPolar`). The readouts are the derived values rounded (distance 0.1 px, angle 1°); a
 * commit equal to the readout writes nothing, so an imported dx/dy is never rewritten by being shown.
 */
export function ShadowAngleControls(props: {
  id: string;
  slideId: string;
  /** The stored shadow (none: the controls start from `base()`). */
  shadow: Shadow | null | undefined;
  base: () => Shadow;
  disabled: boolean;
  /** Undo key of a control (`softness`, `distance`, `angle`, `colour`). */
  undoKey: (control: 'softness' | 'distance' | 'angle' | 'colour') => string;
  write: (s: Shadow, key: string | undefined) => void;
  swatches?: ComponentProps<typeof ColorPill>['swatches'];
  softnessMax?: number;
  /** ed1 EO-2b: the four diagonal chips (default); the text options panel leaves them out (the Angle field stays). */
  chips?: boolean;
  /** ed1 EO-2b: the colour pill as a swatch only (hex and alpha in its popover), in the text options panel. */
  swatchOnly?: boolean;
}) {
  const s = props.shadow ?? props.base();
  const p = shadowPolar(s);
  const distance = Math.round(p.distance * 10) / 10;
  const angle = Math.round(p.angle) % 360;
  // Review editor-4: the last angle shown with a distance, so Distance taken to 0 and back keeps it.
  const lastAngle = useRef<number | undefined>(undefined);
  if (p.distance > 0) lastAngle.current = p.angle;
  // The write compares against what is shown: a value equal to the readout writes nothing.
  const cur = () => props.shadow ?? props.base();
  return (
    <div className="col shadow-angle" style={{ gap: 6 }} data-shadow-angle>
      <SliderField
        id={props.id}
        slideId={props.slideId}
        label="Distance"
        value={distance}
        min={0}
        max={MAX_EFFECT_PX}
        sliderMin={0}
        sliderMax={60}
        step={0.1}
        suffix="px"
        disabled={props.disabled}
        undoKey={props.undoKey('distance')}
        write={(v, k) => {
          if (v === distance && props.shadow) return;
          props.write(shadowDistanceWrite(cur(), v, lastAngle.current), k);
        }}
      />
      <SliderField
        id={props.id}
        slideId={props.slideId}
        label="Angle"
        value={angle}
        min={0}
        max={359}
        sliderMin={0}
        sliderMax={359}
        suffix="°"
        disabled={props.disabled}
        undoKey={props.undoKey('angle')}
        write={(v, k) => {
          if (v === angle && props.shadow) return;
          const c = cur();
          const d = shadowPolar(c).distance || 6;
          props.write(withShadowPolar(c, { distance: d, angle: v }), k);
        }}
      />
      {props.chips !== false && (
        <div className="fx-dirs" role="group" aria-label="Shadow direction">
          {ANGLE_CHIPS.map((c) => (
            <button
              key={c.id}
              type="button"
              className={`fx-dir${props.shadow && p.distance > 0 && angle === c.angle ? ' on' : ''}`}
              data-dir={c.id}
              aria-label={c.label}
              title={c.label}
              aria-pressed={!!props.shadow && p.distance > 0 && angle === c.angle}
              disabled={props.disabled}
              onClick={() => {
                const base = cur();
                props.write(
                  withShadowPolar(base, { distance: shadowPolar(base).distance || 6, angle: c.angle }),
                  undefined,
                );
              }}
            >
              <Icon name="arrowUp" style={{ transform: `rotate(${c.angle + 90}deg)` }} />
            </button>
          ))}
        </div>
      )}
      <SliderField
        id={props.id}
        slideId={props.slideId}
        label="Softness"
        value={Math.round(s.blur * 10) / 10}
        min={0}
        max={MAX_EFFECT_PX}
        sliderMin={0}
        sliderMax={props.softnessMax ?? 60}
        suffix="px"
        disabled={props.disabled}
        undoKey={props.undoKey('softness')}
        write={(v, k) => props.write(withShadowSoftness(cur(), v), k)}
      />
      <span className="fx-colour" data-fx-colour="shadow">
        <ColorPill
          value={s.color}
          swatches={props.swatches}
          disabled={props.disabled}
          ariaLabel="Shadow color"
          swatchOnly={props.swatchOnly}
          onChange={(color) => props.write({ ...cur(), color }, props.undoKey('colour'))}
        />
      </span>
    </div>
  );
}
