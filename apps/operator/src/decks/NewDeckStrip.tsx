import { samplePicture } from '../lib/samplePicture.ts';
import { type Presentation, shownBackground, type Slide } from '@ordo/domain';
import { useMemo } from 'react';
import { Icon } from '../components/Icons.tsx';
import { useMediaLookup, useVisible } from '../hooks.ts';
import { stillHash, useThumb } from '../services/thumbs.ts';
import { matches } from '../lib/deckSearch.ts';
import { useLibrary } from '../state/library.ts';
import { newDeck } from './actions.ts';
import { coverSlide } from './deckList.ts';
import { startFrom, templatesIn } from './templates.ts';
import { STARTERS, starterDeck } from './starters.ts';

/** The cards drawn at first; "Show more" adds as many again. */
export const PAGE = 24;
/** The church's templates in the strip; the rest are behind "All templates". */
const SHOWN = 3;
/** All the cards of the strip: with templates of the church's own, ordo's last starters are behind "All templates" too. */
const CARDS = 7;

/** In a search for decks: that templates match too, and where they are. */
export function TemplatesFound({ words, guest }: { words: string; guest?: boolean }) {
  const all = useLibrary((s) => s.data.presentations);
  const n = useMemo(
    () => (guest ? 0 : templatesIn(all).filter((p) => matches(p, words)).length),
    [all, words, guest],
  );
  if (!n) return null;
  return (
    <p className="muted decks-also" data-templates-found>
      {n === 1 ? '1 template matches' : `${n} templates match`} too.{' '}
      <a className="share-link" href="#/templates">
        See all templates
      </a>
    </p>
  );
}

function StarterPic({ slide, deck }: { slide: Slide; deck?: Presentation }) {
  const media = useMediaLookup();
  const bg = deck && shownBackground(deck, slide);
  const [ref, visible] = useVisible<HTMLSpanElement>();
  const url = useThumb(
    slide,
    {
      isSong: false,
      media,
      width: 320,
      ...(deck ? { presentationId: deck.id, bg: bg ? stillHash(media(bg)) : undefined } : {}),
    },
    visible,
  );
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
  const [blank, ...starters] = useMemo(
    () => STARTERS.map((s) => ({ ...s, slide: starterDeck(s.id).slides[0]! })),
    [],
  );
  const all = useLibrary((s) => s.data.presentations);
  const ours = useMemo(
    () =>
      guest
        ? []
        : templatesIn(all)
            .slice(0, SHOWN)
            .flatMap((template) => {
              const slide = coverSlide(template);
              return slide ? [{ template, slide: samplePicture(template, slide) }] : [];
            }),
    [all, guest],
  );
  return (
    <section className="decks-start" aria-label="Start a new deck">
      <div>
        <div className="decks-start-head">
          <h2>Start a new deck</h2>
          {!guest && (
            <span className="row wrap" style={{ gap: 8 }}>
              <a className="btn" href="#/templates" data-all-templates>
                All templates
              </a>
              <a
                className="btn"
                href="#/pair"
                data-pair-open
                title="Show a deck on this computer with the code from the speaker’s device"
              >
                Open with presentation code
              </a>
            </span>
          )}
        </div>
        {note && (
          <p className="muted decks-start-note ellipsis" title={note}>
            {note}
          </p>
        )}
        <div className="decks-starters" data-many={ours.length ? '' : undefined}>
          {[blank!, ...ours, ...starters].slice(0, CARDS).map((s) =>
            'template' in s ? (
              <button
                key={s.template.id}
                type="button"
                className="starter"
                title={`Start a deck from the template “${s.template.title}”`}
                data-starter-template={s.template.id}
                onClick={() => void startFrom(s.template, folderId, team)}
              >
                <StarterPic slide={s.slide} deck={s.template} />
                <span>{s.template.title}</span>
              </button>
            ) : (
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
            ),
          )}
        </div>
      </div>
    </section>
  );
}
