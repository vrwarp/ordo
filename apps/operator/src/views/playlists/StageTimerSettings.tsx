import type { StageTimerSpec } from '@ordo/domain';
import { sameWhen, type When, WhenField } from '../countdown/when.tsx';
import { Check, Select } from '../../components/fields.tsx';

/** The slides that can start it, by name. */
export type StartSlides = { id: string; label: string }[];

const whenOf = (t: StageTimerSpec): When =>
  t.timeOfDay !== undefined ? { timeOfDay: t.timeOfDay } : { lengthMs: t.lengthMs ?? 0 };

/** The timer for the speaker and crew on a playlist item (design/16). The audience's countdown is set elsewhere. */
export function StageTimerSettings(props: {
  value: StageTimerSpec | undefined;
  /** What it is when it is turned on. */
  first: StageTimerSpec;
  slides?: StartSlides;
  disabled: boolean;
  onChange: (t: StageTimerSpec | undefined) => void;
}) {
  const { value: t, disabled, slides } = props;
  const set = (patch: Partial<StageTimerSpec>) => {
    const next = { ...t, ...patch };
    for (const k of Object.keys(next) as (keyof StageTimerSpec)[]) if (next[k] === undefined) delete next[k];
    props.onChange(next);
  };
  return (
    <div className="col" style={{ gap: 6 }} data-stage-timer-settings>
      <span className="muted small">Stage timer. Only the stage screens show it.</span>
      <Check
        label="For the speaker and crew"
        value={!!t}
        disabled={disabled}
        onChange={(on) => props.onChange(on ? props.first : undefined)}
      />
      {t && (
        <>
          <WhenField
            value={whenOf(t)}
            disabled={disabled}
            onChange={(w) => {
              if (sameWhen(w, whenOf(t))) return;
              set({
                lengthMs: w.lengthMs,
                timeOfDay: w.timeOfDay,
                ...(w.timeOfDay !== undefined ? { startSlideId: undefined } : {}),
              });
            }}
          />
          {t.lengthMs !== undefined && slides && slides.length > 1 && (
            <Select
              ariaLabel="It starts on"
              value={t.startSlideId ?? ''}
              disabled={disabled}
              missing="Starts on a slide that is gone: the first one"
              options={[
                { value: '', label: 'Starts on the first slide' },
                ...slides.slice(1).map((s) => ({ value: s.id, label: `Starts on ${s.label}` })),
              ]}
              onChange={(v) => set({ startSlideId: v || undefined })}
            />
          )}
          <Check
            label="Counts on past zero, in red"
            value={t.pastZero !== false}
            disabled={disabled}
            onChange={(on) => set({ pastZero: on ? undefined : false })}
          />
          <Check
            label="Turns amber near the end"
            value={t.warn === true}
            disabled={disabled}
            onChange={(on) => set({ warn: on ? true : undefined })}
          />
        </>
      )}
    </div>
  );
}
