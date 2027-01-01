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

/** The times of the practice that runs, as of now. */
function usePracticeTimes(slideId?: string) {
  const run = usePractice((s) => s.run);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, []);
  if (!run) return undefined;
  // The slide may have come after the last tick.
  const at = Math.max(now, run.since ?? 0);
  const total = totalTime(run, at);
  return {
    paused: !!run.paused,
    total,
    left: run.target === undefined ? undefined : run.target - total,
    slide: slideTime(run, slideId, at),
  };
}

const Total = ({ ms }: { ms: number }) => (
  <span className="total" data-practice-total>
    {formatDuration(ms)}
  </span>
);
const Paused = () => (
  <b className="paused" role="status">
    Paused
  </b>
);
const Left = ({ ms }: { ms: number | undefined }) =>
  ms === undefined ? null : (
    <span className={ms < 0 ? 'left over' : 'left'} data-practice-left>
      {ms < 0 ? `${formatDuration(-ms)} over` : `${formatDuration(Math.ceil(ms / 1000) * 1000)} left`}
    </span>
  );
const ThisSlide = ({ ms }: { ms: number }) => (
  <span className="muted" data-practice-slide>
    This slide {formatDuration(ms)}
  </span>
);
const PauseButton = ({ paused }: { paused: boolean }) => (
  <button
    type="button"
    className={paused ? 'primary' : ''}
    onClick={press(paused ? resumePractice : pausePractice)}
  >
    {paused ? 'Resume' : 'Pause'}
  </button>
);
const StartOverButton = () => (
  <button type="button" onClick={press(startOver)}>
    Start over
  </button>
);

/** The clock of a practice: the whole time, what is left of the target, and this slide's own. */
export function PracticeBar({ slideId, children }: { slideId?: string; children?: ReactNode }) {
  const times = usePracticeTimes(slideId);
  useScreenOn();
  if (!times) return null;
  return (
    <section className="practice-clock" aria-label="Time" data-paused={times.paused || undefined}>
      <div className="row">
        <Total ms={times.total} />
        {times.paused && <Paused />}
        <Left ms={times.left} />
        <ThisSlide ms={times.slide} />
        {children}
      </div>
      <div className="row">
        <PauseButton paused={times.paused} />
        <StartOverButton />
      </div>
    </section>
  );
}

/** The whole time in the narrow presenter's top bar. "Paused" takes the place of "Practice", so nothing moves. */
export function MobilePracticeTotal() {
  const times = usePracticeTimes();
  useScreenOn();
  if (!times) return <div className="mp-clock" />;
  return (
    <section className="mp-clock practice" aria-label="Time" data-paused={times.paused || undefined}>
      <Total ms={times.total} />
      {times.paused ? <Paused /> : <span className="mp-practice-dot">Practice</span>}
    </section>
  );
}

/** The rest of the clock, in a row of its own below that bar: as high with a target, paused or with a video as without. */
export function MobilePracticeBar({ slideId, children }: { slideId?: string; children?: ReactNode }) {
  const times = usePracticeTimes(slideId);
  if (!times) return null;
  return (
    <section className="mp-practice" aria-label="Practice" data-paused={times.paused || undefined}>
      <div className="mp-practice-times">
        <div>
          <Left ms={times.left} />
          {children}
        </div>
        <ThisSlide ms={times.slide} />
      </div>
      <StartOverButton />
      <PauseButton paused={times.paused} />
    </section>
  );
}
