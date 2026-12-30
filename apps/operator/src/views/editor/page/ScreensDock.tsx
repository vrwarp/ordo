import type { Look } from '@ordo/domain';
import type { Dispatch, SetStateAction } from 'react';
import { Icon } from '../../../components/Icons.tsx';
import { LOOKS_OPEN_KEY, setStageLens } from './editorUi.ts';

/** What the pane above shows (the canvas, or the slide on one screen), and the button for every screen. */
export function ScreensDock({
  looksShown,
  setLooksOpen,
  shownLooks,
  stageLens,
}: {
  looksShown: boolean;
  setLooksOpen: Dispatch<SetStateAction<boolean | null>>;
  shownLooks: Look[];
  stageLens: string;
}) {
  return (
    <div className="ed-lens-dock">
      <div className="ed-lens-pills" role="tablist" aria-label="Stage view lens">
        <button
          type="button"
          role="tab"
          aria-selected={stageLens === 'canvas'}
          className={`ed-lens-pill${stageLens === 'canvas' ? ' on' : ''}`}
          onClick={() => setStageLens('canvas')}
        >
          Editing
        </button>
        {shownLooks.map((look) => (
          <button
            key={look.id}
            type="button"
            role="tab"
            aria-selected={stageLens === look.id}
            className={`ed-lens-pill${stageLens === look.id ? ' on' : ''}`}
            onClick={() => setStageLens(stageLens === look.id ? 'canvas' : look.id)}
          >
            {look.name}
          </button>
        ))}
      </div>
      <button
        type="button"
        className={`small ghost ed-all-looks-btn${looksShown ? ' on' : ''}`}
        aria-expanded={looksShown}
        onClick={() => {
          const next = !looksShown;
          setLooksOpen(next);
          try {
            localStorage.setItem(LOOKS_OPEN_KEY, next ? '1' : '0');
          } catch {
            /* private mode */
          }
        }}
      >
        All {shownLooks.length} screens
        <Icon name={looksShown ? 'chevronDown' : 'chevronRight'} size={12} />
      </button>
    </div>
  );
}
