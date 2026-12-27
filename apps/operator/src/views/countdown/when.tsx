import { COUNTDOWN_MAX_MS } from '@ordo/domain';
import { useState } from 'react';
import { NumberField, SegmentedControl } from '../../components/fields.tsx';
import { isTimeOfDay } from '../../lib/countdownStyle.ts';

/** What a countdown counts: a length from the moment it comes up, or to a time of day. */
export type When = { lengthMs: number; timeOfDay?: undefined } | { timeOfDay: string; lengthMs?: undefined };

export const FIVE_MINUTES: When = { lengthMs: 300_000 };

/** The next time of day a service would start at: the next full half hour, at least five minutes away. */
export function nextHalfHour(now = new Date()): string {
  const at = new Date(now.getTime() + 5 * 60_000);
  at.setMinutes(at.getMinutes() > 30 ? 60 : at.getMinutes() > 0 ? 30 : 0, 0, 0);
  return `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
}

export const sameWhen = (a: When, b: When) => a.lengthMs === b.lengthMs && a.timeOfDay === b.timeOfDay;

/** Minutes and seconds, or a time of day, with the switch between the two. */
export function WhenField(props: {
  value: When;
  onChange: (w: When) => void;
  disabled?: boolean;
  /** Without the switch: what it counts is chosen elsewhere. */
  lengthOnly?: boolean;
}) {
  const { value, disabled } = props;
  // 0:00 on the way to 0:30 is nothing to count yet: it stays in the fields, unsaid, until one of them has a number.
  // Left like that, they show the length it still has.
  const [empty, setEmpty] = useState(false);
  const [left, setLeft] = useState(0);
  const ms = empty ? 0 : (value.lengthMs ?? 0);
  const min = Math.floor(ms / 60_000);
  const sec = Math.round((ms % 60_000) / 1000);
  const length = (m: number, s: number) => {
    const next = Math.min(COUNTDOWN_MAX_MS, m * 60_000 + s * 1000);
    setEmpty(next === 0);
    if (next > 0) props.onChange({ lengthMs: next });
  };
  return (
    <div className="cd-when" data-countdown-when={value.lengthMs === undefined ? 'time' : 'length'}>
      {!props.lengthOnly && (
        <SegmentedControl
          size="xs"
          ariaLabel="What it counts"
          value={value.lengthMs === undefined ? 'time' : 'length'}
          options={[
            { value: 'length', label: 'For a length', disabled },
            { value: 'time', label: 'To a time of day', disabled },
          ]}
          onChange={(k) => {
            if (k === 'time' && value.lengthMs !== undefined) props.onChange({ timeOfDay: nextHalfHour() });
            else if (k === 'length' && value.lengthMs === undefined) props.onChange(FIVE_MINUTES);
          }}
        />
      )}
      {value.lengthMs === undefined ? (
        <input
          type="time"
          aria-label="Time it counts down to"
          title="In the venue’s time zone"
          value={value.timeOfDay}
          disabled={disabled}
          style={{ width: 'auto', minWidth: 118 }}
          // An emptied or half-typed time is no change: it keeps the time it had.
          onChange={(e) => isTimeOfDay(e.target.value) && props.onChange({ timeOfDay: e.target.value })}
        />
      ) : (
        <span
          key={left}
          className="row"
          style={{ gap: 6 }}
          onBlur={(e) => {
            if (e.currentTarget.contains(e.relatedTarget)) return;
            const typed = [...e.currentTarget.querySelectorAll('input')].every((i) => Number(i.value) === 0);
            if (!typed) return;
            setEmpty(false);
            setLeft((n) => n + 1);
          }}
        >
          <NumberField
            ariaLabel="Minutes"
            value={min}
            min={0}
            max={24 * 60}
            width={56}
            suffix="min"
            disabled={disabled}
            onChange={(m) => length(Math.floor(m), sec)}
          />
          <NumberField
            ariaLabel="Seconds"
            value={sec}
            min={0}
            max={59}
            width={56}
            suffix="s"
            disabled={disabled}
            onChange={(s) => length(min, Math.floor(s))}
          />
        </span>
      )}
    </div>
  );
}
