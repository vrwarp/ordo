import type { MouseEvent } from 'react';

/**
 * The views of a presentation, the same two buttons in the same place on every bar: a song's Lyric Script or a
 * deck's Speaker Notes (every slide in one list), and the slide canvas.
 */
export function ModeSwitch({
  song,
  script,
  onPick,
}: {
  song: boolean;
  script: boolean;
  onPick(script: boolean): void;
}) {
  const list = song
    ? { label: 'Script', name: 'Lyric script', title: 'Lyric script: every slide’s lyrics in one list' }
    : { label: 'Notes', name: 'Speaker notes', title: 'Speaker notes: every slide’s notes in one list' };
  // After a click the keys are the view's again (Tab, Delete and the arrows on the canvas), not the button's.
  const pick = (script: boolean) => (e: MouseEvent<HTMLButtonElement>) => {
    if (e.detail > 0) e.currentTarget.blur();
    onPick(script);
  };
  return (
    <div className="ed-mode-switch" role="group" aria-label="View">
      <button
        type="button"
        className={`small ${script ? 'on' : 'ghost'}`}
        aria-label={list.name}
        aria-pressed={script}
        title={list.title}
        onClick={pick(true)}
      >
        {list.label}
      </button>
      <button
        type="button"
        className={`small ${script ? 'ghost' : 'on'}`}
        aria-label="Slide canvas"
        aria-pressed={!script}
        title="Slide canvas: one slide at a time"
        onClick={pick(false)}
      >
        Canvas
      </button>
    </div>
  );
}
