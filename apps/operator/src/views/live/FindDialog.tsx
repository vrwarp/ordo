import {
  type Presentation,
  readTypedRef,
  translationLabel,
  typedRefText,
  WEB_PROTESTANT,
} from '@ordo/domain';
import { shownBackground } from '@ordo/domain';
import { useEffect, useMemo, useState } from 'react';
import { Dialog } from '../../components/Dialog.tsx';
import { Icon } from '../../components/Icons.tsx';
import { useMediaLookup } from '../../hooks.ts';
import { foundLine } from '../../lib/search.ts';
import { hubAway } from '../../services/away.ts';
import { useSearch } from '../../services/search.ts';
import { showOnce, storedVerse, verseDeck, verseTitle } from '../../services/showOnce.ts';
import { useLibrary } from '../../state/library.ts';
import { errorText } from '../../state/toasts.ts';
import {
  chosenTranslation,
  loadBible,
  lookUp,
  typedNames,
  typedTranslation,
  useBible,
} from '../editor/bibleText.ts';
import { SlideThumb } from './SlideThumb.tsx';

const NOT_LIVE = { live: false, armed: false };

/** Finds a song by its words, or a passage of the Bible, and puts it on the screens over the item that is up (design/42 step 8). */
export function FindDialog({ onClose }: { onClose: () => void }) {
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const presentations = useLibrary((s) => s.data.presentations);
  const byId = useMemo(() => new Map(presentations.map((p) => [p.id, p])), [presentations]);
  const hits = useSearch(q.trim(), { kind: 'presentation', limit: 40 });
  const verse = useVerse(q);
  const found: Presentation[] = q.trim()
    ? hits.flatMap((h) => {
        const p = byId.get(h.id);
        return p?.sections.some((s) => s.slides.length) ? [p] : [];
      })
    : [];
  const all = [...(verse.deck ? [verse.deck] : []), ...found];
  const now = all.find((p) => p.id === picked) ?? all[0];

  const move = (by: number) => {
    const i = now ? all.indexOf(now) : -1;
    setPicked(all[Math.min(all.length - 1, Math.max(0, i + by))]?.id);
  };
  const show = async (p: Presentation) => {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      showOnce(p === verse.deck ? await storedVerse(p) : p.id);
      onClose();
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };

  return (
    <Dialog
      title="Find a song or a verse"
      width={860}
      onClose={onClose}
      footer={
        <>
          <span className="muted small grow">
            It goes on the screens now. After its last slide the service goes on where it is.
          </span>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="primary"
            data-find-show
            disabled={!now || busy}
            onClick={() => now && void show(now)}
          >
            Show it now
          </button>
        </>
      }
    >
      <input
        type="search"
        autoFocus
        className="find-box"
        placeholder="Words of a song, or John 3:16"
        aria-label="Words of a song, or a Bible passage"
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setPicked(undefined);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            move(e.key === 'ArrowDown' ? 1 : -1);
          } else if (e.key === 'Enter' && now) {
            e.preventDefault();
            void show(now);
          }
        }}
      />
      {(error || verse.problem) && (
        <p className="error" role="alert" data-find-problem>
          {error ?? verse.problem}
        </p>
      )}
      <div className="find-both">
        <div className="find-list" role="listbox" aria-label="Found">
          {all.map((p) => (
            <button
              type="button"
              role="option"
              aria-selected={p === now}
              key={p.id}
              className={`find-hit${p === now ? ' on' : ''}`}
              data-find-hit={p.title}
              onClick={() => setPicked(p.id)}
              onDoubleClick={() => void show(p)}
            >
              <Icon name={p.kind === 'song' ? 'music' : 'slides'} size={14} />
              <span className="col grow">
                <b className="ellipsis">{p.title}</b>
                <span className="muted small ellipsis">
                  {p === verse.deck ? verse.first : foundLine(p, q)?.line}
                </span>
              </span>
            </button>
          ))}
          {q.trim() && !all.length && (
            <div className="muted">{verse.asking ? 'Looking it up…' : 'Nothing found on this computer.'}</div>
          )}
        </div>
        <div className="find-slides">{now && <Slides p={now} />}</div>
      </div>
    </Dialog>
  );
}

/** The passage that was typed, as slides, once it is looked up. */
function useVerse(q: string): { deck?: Presentation; first?: string; problem?: string; asking?: boolean } {
  const bible = useBible();
  const [got, setGot] = useState<{ q: string; deck?: Presentation; first?: string; problem?: string }>();
  useEffect(() => {
    void loadBible();
  }, []);
  const ref = readTypedRef(q, typedNames(bible.status));
  // A chapter alone may be the start of "John 3:16", and nobody shows one whole.
  const parts = ref?.parts[0]?.verse ? ref.parts : undefined;
  const text = parts && typedRefText(parts);
  // Only the one that comes with ordo is on this computer.
  const translation =
    (hubAway()
      ? WEB_PROTESTANT
      : ref?.translation
        ? typedTranslation(bible.status, ref.translation)
        : chosenTranslation(bible)) || WEB_PROTESTANT;
  const asked = text && `${text}|${translation}`;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `asked` says what is asked for
  useEffect(() => {
    if (!asked || !text) return;
    let on = true;
    // Not at every key: other translations count each lookup.
    const t = setTimeout(
      () =>
        void lookUp(translation, text).then(
          (v) => {
            const deck = verseDeck(v);
            deck.title = verseTitle(text, translation);
            if (on) setGot({ q: asked, deck, first: v.verses[0]?.text });
          },
          (e) =>
            on &&
            setGot({ q: asked, problem: `${text} (${translationLabel(translation)}): ${errorText(e)}` }),
        ),
      200,
    );
    return () => {
      on = false;
      clearTimeout(t);
    };
  }, [asked]);
  if (!asked) return {};
  return got?.q === asked ? got : { asking: true };
}

function Slides({ p }: { p: Presentation }) {
  const media = useMediaLookup();
  return (
    <div className="slide-grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(148px, 1fr))' }}>
      {p.sections.flatMap((sec) =>
        sec.slides.map((s, i) => (
          <SlideThumb
            key={s.id}
            slide={s}
            presentationId={p.id}
            isSong={p.kind === 'song'}
            bgMediaId={shownBackground(p, s)}
            media={media}
            label={sec.label}
            number={i + 1}
            marks={NOT_LIVE}
            width={148}
          />
        )),
      )}
    </div>
  );
}
