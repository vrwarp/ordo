import { api } from '@ordo/client';
import { bibleRefText, type BibleVerse, type DeckLook, parseBibleRef, type Presentation } from '@ordo/domain';
import { useEffect, useMemo, useState } from 'react';
import { Dialog } from '../../components/Dialog.tsx';
import { errorText, toast } from '../../state/toasts.ts';
import { SlidePic } from './DeckTools.tsx';
import { change, selectSlide, useEditor } from './editorStore.ts';
import { type Measure, overQuoted, passageSlides, pastedVerses, QUOTE } from './ops/bible.ts';
import { pasteSlides } from './ops/clipboard.ts';
import { getSlide } from './ops.ts';
import { deckThemeOf, inThemeOf, newSlideLook } from './ops/deckLook.ts';

type Status = {
  configured: { esv: boolean; apiBible: boolean };
  translations: { id: string; name: string; by: 'esv' | 'apiBible' }[];
  problem?: string;
};
type Passage = {
  translation: string;
  reference: string;
  verses: BibleVerse[];
  copyright: string;
  provider: string;
};

const LAST = 'decks.translation';

function measureIn(look: DeckLook): Measure {
  const g = document.createElement('canvas').getContext('2d');
  if (!g) return (t) => t.length * QUOTE.sizePx * 0.5;
  g.font = `400 ${QUOTE.sizePx}px "${look.bodyFont}", sans-serif`;
  return (t) => g.measureText(t).width;
}

function lastTranslation(): string {
  try {
    return localStorage.getItem(LAST) ?? '';
  } catch {
    return '';
  }
}

/** "Bible passage…" (design/31 W12, J15): look one up, or paste its words; it comes as slides that fit. */
export function BibleDialog({ p, onClose }: { p: Presentation; onClose: () => void }) {
  const [status, setStatus] = useState<Status>();
  const [failed, setFailed] = useState('');
  const [translation, setTranslation] = useState(lastTranslation);
  const [typed, setTyped] = useState('');
  const [pasting, setPasting] = useState(false);
  const [words, setWords] = useState('');
  const [numbers, setNumbers] = useState(true);
  const [found, setFound] = useState<Passage>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api<Status>('/bible').then(
      (s) => {
        setStatus(s);
        setTranslation((t) => (s.translations.some((x) => x.id === t) ? t : (s.translations[0]?.id ?? t)));
        if (!s.translations.length) setPasting(true);
      },
      (e) => {
        setFailed(errorText(e));
        setPasting(true);
      },
    );
  }, []);
  const ref = useMemo(() => parseBibleRef(typed), [typed]);
  // They come after the open slide, so they are in its theme.
  const slideId = useEditor((s) => s.slideId);
  const { deck, look, theme } = useMemo(() => {
    const after = getSlide(p, slideId);
    return { deck: inThemeOf(p, after), look: newSlideLook(p, after), theme: deckThemeOf(p, after)?.id };
  }, [p, slideId]);
  const by = status?.translations.find((t) => t.id === translation)?.by;

  const lookUp = async () => {
    if (!ref || busy) return;
    setBusy(true);
    setFailed('');
    try {
      const q = new URLSearchParams({ translation, ref: bibleRefText(ref) });
      setFound(await api<Passage>(`/bible/passage?${q}`));
      try {
        localStorage.setItem(LAST, translation);
      } catch {
        /* private mode */
      }
    } catch (e) {
      setFound(undefined);
      setFailed(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const made = useMemo(() => {
    const opts = { numbers, measure: measureIn(look), fetchedAt: new Date().toISOString() };
    if (pasting) {
      const verses = pastedVerses(words, ref?.chapter, ref?.verse ?? (ref ? 1 : undefined));
      if (!verses.length) return [];
      return passageSlides(
        { translation: translation.trim(), book: ref?.book.name ?? typed.trim(), verses, provider: 'pasted' },
        deck,
        opts,
      );
    }
    if (!found) return [];
    return passageSlides(
      {
        translation: found.translation,
        book: parseBibleRef(found.reference)?.book.name ?? found.reference,
        verses: found.verses,
        provider: found.provider,
      },
      deck,
      opts,
    );
  }, [found, words, pasting, numbers, ref, typed, translation, look, deck]);
  const slides = useMemo(() => (theme ? made.map((s) => ({ ...s, theme })) : made), [made, theme]);

  const add = () => {
    let ids: string[] = [];
    let full = false;
    change((d) => {
      const r = pasteSlides(d, useEditor.getState().slideId, slides);
      ids = r.ids;
      full = !!r.full;
      return r.p;
    });
    if (full) toast('This section is full. Add the slides to another one.', 'warn');
    if (ids[0]) selectSlide(ids[0]);
    const after = useEditor.getState().draft;
    const over = after && overQuoted(after);
    if (over)
      toast(
        `This deck now quotes ${over}. That is past what publishers usually allow without asking them.`,
        'warn',
        12_000,
      );
    onClose();
  };

  return (
    <Dialog
      title="Bible passage"
      onClose={onClose}
      width={780}
      footer={
        <>
          <label className="check" style={{ marginRight: 'auto' }}>
            <input type="checkbox" checked={numbers} onChange={(e) => setNumbers(e.target.checked)} />
            Verse numbers
          </label>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="primary" disabled={!slides.length} onClick={add}>
            {slides.length > 1 ? `Add ${slides.length} slides` : 'Add slide'}
          </button>
        </>
      }
    >
      <form
        className="bible-ask"
        onSubmit={(e) => {
          e.preventDefault();
          if (!pasting) void lookUp();
        }}
      >
        <label className="field grow">
          <span>Passage</span>
          <input
            autoFocus
            placeholder="John 3:16-18"
            value={typed}
            onChange={(e) => {
              setTyped(e.target.value);
              setFound(undefined);
            }}
          />
        </label>
        <label className="field">
          <span>Translation</span>
          {pasting ? (
            <input
              value={translation}
              maxLength={20}
              placeholder="ESV"
              onChange={(e) => setTranslation(e.target.value)}
              style={{ width: 90 }}
            />
          ) : (
            <select
              value={translation}
              onChange={(e) => {
                setTranslation(e.target.value);
                setFound(undefined);
              }}
            >
              {status?.translations.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.id} · {t.name}
                </option>
              ))}
            </select>
          )}
        </label>
        {!pasting && (
          <button type="submit" className="primary" disabled={!ref || busy || !translation}>
            {busy ? 'Looking…' : 'Look up'}
          </button>
        )}
      </form>
      <span className="muted small" data-bible-ref>
        {typed.trim() ? (ref ? bibleRefText(ref) : 'Write it like “John 3:16-18” or “Psalm 23”.') : ' '}
      </span>
      {pasting && (
        <textarea
          aria-label="The words"
          placeholder="Paste the words here. They are shared out over as many slides as they need."
          rows={6}
          value={words}
          onChange={(e) => setWords(e.target.value)}
          style={{ width: '100%' }}
        />
      )}
      {(failed || status?.problem) && (
        <div className="banner" role="alert">
          {failed || status?.problem}
        </div>
      )}
      {status && !status.translations.length && !status.problem && (
        <span className="muted small">
          To look passages up here, someone with the booth PIN adds the church's Bible keys in ordo: Settings,
          General.
        </span>
      )}
      <div className="bible-slides">
        {slides.map((s) => (
          <SlidePic key={s.id} slide={s} deck={p} />
        ))}
      </div>
      {found && !pasting && <p className="muted small">{found.copyright}</p>}
      <div className="row small" style={{ gap: 12 }}>
        {!!status?.translations.length && (
          <button type="button" className="small ghost" onClick={() => setPasting((v) => !v)}>
            {pasting ? 'Look it up instead' : 'Paste the words instead'}
          </button>
        )}
        <span className="spacer" />
        {!!status?.translations.length && (
          <a href="#/copyright" target="_blank" rel="noreferrer">
            Copyright
          </a>
        )}
        {!pasting && by === 'apiBible' && (
          <a href="https://api.bible" target="_blank" rel="noreferrer">
            Bible text from API.Bible
          </a>
        )}
        {!pasting && by === 'esv' && (
          <a href="https://www.esv.org" target="_blank" rel="noreferrer">
            esv.org
          </a>
        )}
      </div>
    </Dialog>
  );
}
