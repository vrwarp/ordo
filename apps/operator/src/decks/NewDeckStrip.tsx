import type { Slide } from '@ordo/domain';
import { useMemo } from 'react';
import { Icon } from '../components/Icons.tsx';
import { useMediaLookup, useVisible } from '../hooks.ts';
import { useThumb } from '../services/thumbs.ts';
import { newDeck } from './actions.ts';
import { STARTERS, starterDeck } from './starters.ts';

/** The cards drawn at first; "Show more" adds as many again. */
export const PAGE = 24;

function StarterPic({ slide }: { slide: Slide }) {
  const media = useMediaLookup();
  const [ref, visible] = useVisible<HTMLSpanElement>();
  const url = useThumb(slide, { isSong: false, media, width: 320 }, visible);
  return (
    <span ref={ref} className="slide-pic">
      {url && <img src={url} alt="" draggable={false} />}
    </span>
  );
}

/**
 * "Start a new deck": a blank one, or a starting point, as pictures of their first slides. Beside it the way in for a
 * room computer that somebody is signed in on: what "Present on another computer" asks for.
 */
export function NewDeckStrip({
  folderId,
  team,
  note,
  guest = false,
}: {
  folderId?: string;
  /** Whose a deck in no folder is (`newIn`). */
  team?: string;
  note?: string;
  /** Someone in Guest Decks has the sign-in screen's button for a code. */
  guest?: boolean;
}) {
  const tiles = useMemo(() => STARTERS.map((s) => ({ ...s, slide: starterDeck(s.id).slides[0]! })), []);
  return (
    <section className="decks-start" aria-label="Start a new deck">
      <div>
        <div className="decks-start-head">
          <h2>Start a new deck</h2>
          {!guest && (
            <a
              className="btn"
              href="#/pair"
              data-pair-open
              title="Show a deck on this computer with the code from the speaker’s device"
            >
              Open with presentation code
            </a>
          )}
        </div>
        {note && (
          <p className="muted decks-start-note ellipsis" title={note}>
            {note}
          </p>
        )}
        <div className="decks-starters">
          {tiles.map((s) => (
            <button
              key={s.id}
              type="button"
              className="starter"
              title={s.what}
              aria-label={s.name}
              onClick={() => void newDeck(s.id, folderId, team)}
            >
              {s.id === 'blank' ? (
                <span className="slide-pic starter-blank">
                  <Icon name="plus" size={40} />
                </span>
              ) : (
                <StarterPic slide={s.slide} />
              )}
              {/* A soft hyphen: on a phone the longest name breaks there. */}
              <span>{s.name.replace('Announcem', 'Announce\u00adm')}</span>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
