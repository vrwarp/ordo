import { type Presentation, shownBackground } from '@ordo/domain';
import { useMemo, useState } from 'react';
import { ErrorBoundary } from '../components/ErrorBoundary.tsx';
import { Icon } from '../components/Icons.tsx';
import { useMediaLookup, useVisible } from '../hooks.ts';
import { matches } from '../lib/deckSearch.ts';
import { samplePicture } from '../lib/samplePicture.ts';
import { useLibrary } from '../state/library.ts';
import { capOf, useSession } from '../state/session.ts';
import { stillHash, useThumb } from '../services/thumbs.ts';
import { newDeck } from './actions.ts';
import { coverSlide } from './deckList.ts';
import { ask } from './dialogs.ts';
import { ORDO_TEMPLATES, ordoTemplate } from './ordoTemplates.ts';
import { PhoneImport } from './pages.tsx';
import { STARTERS, starterToSee } from './starters.ts';
import { templatesIn } from './templates.ts';
import { byLastUsed, lastUsed } from './templateUse.ts';

/** The cards drawn at first; "Show more" adds as many again. */
export const PAGE = 24;
/** The church's templates that come before ordo's own simple starts, as long as nobody has used any. */
const SHOWN = 3;
/** The cards of the strip, the blank one among them: one row where there is room. */
const CARDS = 7;
/** And once it is opened: four rows. What is over that is found better by searching "All templates". */
const CARDS_OPEN = 28;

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

/** A card of the strip: a template of the church, or one of ordo's own. */
type Tile = { id: string; name: string; what: string; see: () => Presentation; church?: true };

const STARTER_TILES: readonly Tile[] = STARTERS.filter((s) => s.id !== 'blank').map((s) => ({
  id: `starter-${s.id}`,
  name: s.name,
  what: s.what,
  see: () => starterToSee(s.id),
}));
const ORDO_TILES: readonly Tile[] = ORDO_TEMPLATES.map((t) => ({
  id: `ordo-${t.id}`,
  name: t.name,
  what: t.what,
  see: () => ordoTemplate(t.id),
}));

/** What the strip offers beside the blank deck: what was used last comes first, then some of each kind. */
export function tilesOf(church: readonly Presentation[], used: ReadonlyMap<string, string>): Tile[] {
  const ours = church
    .filter((p) => coverSlide(p))
    .map(
      (p): Tile => ({
        id: p.id,
        name: p.title,
        what: `The template “${p.title}”`,
        see: () => p,
        church: true,
      }),
    );
  return byLastUsed(
    [...ours.slice(0, SHOWN), ...STARTER_TILES, ...ours.slice(SHOWN), ...ORDO_TILES],
    used,
    (t) => t.id,
  );
}

/** Its first slide. Not the editor's `SlidePic`, which would bring the editor along to Home. */
function TilePic({ tile }: { tile: Tile }) {
  const media = useMediaLookup();
  const deck = tile.see();
  const slide = useMemo(() => {
    const cover = coverSlide(deck);
    return cover && samplePicture(deck, cover);
  }, [deck]);
  const bg = slide && shownBackground(deck, slide);
  const [ref, visible] = useVisible<HTMLSpanElement>();
  const url = useThumb(
    slide,
    {
      isSong: false,
      media,
      width: 320,
      presentationId: deck.id,
      bg: bg ? stillHash(media(bg)) : undefined,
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
  phone = false,
}: {
  folderId?: string;
  /** Whose a deck in no folder is (`newIn`). */
  team?: string;
  note?: string;
  /** Someone in Guest Decks has the sign-in screen's button for a code, and ordo's simple starts only. */
  guest?: boolean;
  /** A phone has no Import in its top bar, and nothing can be dropped on it. */
  phone?: boolean;
}) {
  const mayImport = useSession((s) => phone && !guest && capOf(s.me) !== 'view');
  const [importing, setImporting] = useState(false);
  const presentations = useLibrary((s) => s.data.presentations);
  const access = useLibrary((s) => s.data.access);
  const tiles = useMemo(() => {
    const used = lastUsed({ presentations, access });
    return guest ? byLastUsed(STARTER_TILES, used, (t) => t.id) : tilesOf(templatesIn(presentations), used);
  }, [presentations, access, guest]);
  const [open, setOpen] = useState(false);
  const shown = tiles.slice(0, (open ? CARDS_OPEN : CARDS) - 1);
  const left = open ? tiles.length - shown.length : 0;
  return (
    <section className="decks-start" aria-label="Start a new deck">
      {importing && (
        <ErrorBoundary name="phone import" fallback={() => null}>
          <PhoneImport to={{ folderId, team }} onClose={() => setImporting(false)} />
        </ErrorBoundary>
      )}
      <div>
        <div className="decks-start-head">
          <h2>Start a new deck</h2>
          {!guest && (
            <span className="row wrap" style={{ gap: 8 }}>
              {mayImport && (
                <button type="button" onClick={() => setImporting(true)} data-phone-import-open>
                  <Icon name="upload" size={16} />
                  Import
                </button>
              )}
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
        <div className="decks-starters" id="decks-starters">
          <button
            type="button"
            className="starter"
            title="One title slide"
            aria-label="Blank deck"
            onClick={() => void newDeck('blank', folderId, team)}
          >
            <span className="slide-pic starter-blank">
              <Icon name="plus" size={40} />
            </span>
            <span>Blank deck</span>
          </button>
          {shown.map((t) => (
            <button
              key={t.id}
              type="button"
              className="starter"
              title={t.what}
              aria-label={t.name}
              aria-haspopup="dialog"
              data-starter-template={t.church && t.id}
              onClick={() => ask({ do: 'look', id: t.id, folder: folderId, team })}
            >
              <TilePic tile={t} />
              {/* A soft hyphen: on a phone the longest name breaks there. */}
              <span>{t.name.replace('Announcem', 'Announce\u00adm')}</span>
            </button>
          ))}
        </div>
        {tiles.length > CARDS - 1 && (
          <div className="decks-starters-more">
            <button
              type="button"
              className="ghost"
              aria-expanded={open}
              aria-controls="decks-starters"
              data-more-templates
              onClick={() => setOpen(!open)}
            >
              {open ? 'Show fewer' : 'Show more templates'}
              <Icon name="chevronDown" size={16} />
            </button>
            {left > 0 && (
              <a className="share-link" href="#/templates">
                {left} more in All templates
              </a>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
