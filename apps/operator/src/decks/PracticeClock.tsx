import { formatDuration } from '@ordo/domain';
import { type ReactNode, useEffect, useState } from 'react';
import { pausePractice, resumePractice, startOver, usePractice } from './practice.ts';
import { slideTime, totalTime } from './practiceTimes.ts';

type Sentinel = { release: () => Promise<void> };
/** The screen stays on, where the browser allows it. It lets go by itself when the page is hidden. */
export function useScreenOn(): void {
  useEffect(() => {
    let held: Sentinel | undefined;
    let left = false;
    const ask = () => {
      if (document.visibilityState !== 'visible') return;
      void navigator.wakeLock?.request('screen').then(
        (s) => {
          if (left) void s.release();
          else held = s;
        },
        () => undefined,
      );
    };
    ask();
    document.addEventListener('visibilitychange', ask);
    return () => {
      left = true;
      document.removeEventListener('visibilitychange', ask);
      void held?.release();
    };
  }, []);
}

const press = (fn: () => void) => (e: React.MouseEvent<HTMLButtonElement>) => {
  // A clicker's keys go on turning the slides.
  e.currentTarget.blur();
  fn();
};

/** The clock of a practice: the whole time, what is left of the target, and this slide's own. */
export function PracticeBar({ slideId, children }: { slideId?: string; children?: ReactNode }) {
  const run = usePractice((s) => s.run);
  const [now, setNow] = useState(Date.now);
  useScreenOn();
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, []);
  if (!run) return null;
  // The slide may have come after the last tick.
  const at = Math.max(now, run.since ?? 0);
  const total = totalTime(run, at);
  const left = run.target === undefined ? undefined : run.target - total;
  return (
    <section className="practice-clock" aria-label="Time" data-paused={run.paused || undefined}>
      <div className="row">
        <span className="total" data-practice-total>
          {formatDuration(total)}
        </span>
        {run.paused && (
          <b className="paused" role="status">
            Paused
          </b>
        )}
        {left !== undefined && (
          <span className={left < 0 ? 'left over' : 'left'} data-practice-left>
            {left < 0
              ? `${formatDuration(-left)} over`
              : `${formatDuration(Math.ceil(left / 1000) * 1000)} left`}
          </span>
        )}
        <span className="muted" data-practice-slide>
          This slide {formatDuration(slideTime(run, slideId, at))}
        </span>
        {children}
      </div>
      <div className="row">
        <button
          type="button"
          className={run.paused ? 'primary' : ''}
          onClick={press(run.paused ? resumePractice : pausePractice)}
        >
          {run.paused ? 'Resume' : 'Pause'}
        </button>
        <button type="button" onClick={press(startOver)}>
          Start over
        </button>
      </div>
    </section>
  );
}
