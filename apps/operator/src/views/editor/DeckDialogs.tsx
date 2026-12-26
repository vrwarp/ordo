import { linkedSlide, SLIDE_LINK, safeLink, type SlideObject, slideWords } from '@ordo/domain';
import { useEffect, useState } from 'react';
import { Dialog } from '../../components/Dialog.tsx';
import { CHARACTERS, findCharacters } from './characters.ts';
import { currentObjects, useEditor } from './editorStore.ts';
import { shortcutList } from './shortcutList.ts';
import { linkPlace, setLink, setOnObject } from './textCommands.ts';

/** "Link…": to a page, a mail address or a slide of this deck, for the selected words or thing. */
export function LinkDialog({ onClose }: { onClose: () => void }) {
  const [place] = useState(linkPlace);
  const deck = useEditor((s) => s.draft);
  const slides = deck?.sections.flatMap((s) => s.slides) ?? [];
  const was = place?.link ?? '';
  const [slide, setSlide] = useState(was.startsWith(SLIDE_LINK) ? was : '');
  const [url, setUrl] = useState(slide ? '' : was);
  const [wrong, setWrong] = useState(false);
  useEffect(() => {
    if (!place) onClose();
  }, [place, onClose]);
  if (!place || !deck) return null;
  const words = place.words?.o.text.slice(place.words.start, place.words.end);
  const save = (to: string) => {
    if (setLink(place, to)) onClose();
    else setWrong(true);
  };
  return (
    <Dialog
      title="Link"
      onClose={onClose}
      width={480}
      footer={
        <>
          {was && (
            <button type="button" className="danger" onClick={() => save('')}>
              Remove link
            </button>
          )}
          <span className="spacer" />
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="primary"
            disabled={!slide && !url.trim()}
            onClick={() => save(slide || url)}
          >
            Link
          </button>
        </>
      }
    >
      <form
        className="deck-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (slide || url.trim()) save(slide || url);
        }}
      >
        {words && <p className="muted small">“{words.length > 80 ? `${words.slice(0, 80)}…` : words}”</p>}
        <label className="field">
          <span>Web or email address</span>
          <input
            autoFocus
            value={url}
            placeholder="ourchurch.org/kids"
            aria-invalid={wrong}
            onChange={(e) => {
              setUrl(e.target.value);
              setSlide('');
              setWrong(false);
            }}
          />
        </label>
        {wrong && <p className="error-text">This isn’t a valid web or email address.</p>}
        <label className="field">
          <span>Or a slide in this deck</span>
          <select
            value={slide}
            onChange={(e) => {
              setSlide(e.target.value);
              setUrl('');
              setWrong(false);
            }}
          >
            <option value="">None</option>
            {slide && !linkedSlide(deck, slide) && <option value={slide}>A slide that is gone</option>}
            {slides.map((s, i) => (
              <option key={s.id} value={`${SLIDE_LINK}${s.id}`}>
                {`${i + 1}. ${slideWords(s).slice(0, 60) || 'No text'}`}
              </option>
            ))}
          </select>
        </label>
        {safeLink(was)?.startsWith('http') && (
          <a href={safeLink(was)} target="_blank" rel="noreferrer noopener">
            Open the link
          </a>
        )}
        <p className="muted small">Clicking it while presenting opens the link.</p>
      </form>
    </Dialog>
  );
}

/** "Description…": what a picture shows, for people who cannot see it. */
export function AltDialog({ onClose }: { onClose: () => void }) {
  const [o] = useState<SlideObject | undefined>(() => currentObjects()[0]);
  const [text, setText] = useState(o?.alt ?? '');
  if (!o) return null;
  return (
    <Dialog
      title="Description"
      onClose={onClose}
      width={460}
      footer={
        <>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="primary"
            onClick={() => {
              setOnObject(o.id, (x) => withAlt(x, text));
              onClose();
            }}
          >
            Save
          </button>
        </>
      }
    >
      <label className="field deck-form">
        <span>What it shows, for people who cannot see it</span>
        <textarea
          autoFocus
          rows={4}
          maxLength={2000}
          value={text}
          placeholder="Children planting trees behind the church"
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      <p className="muted small">
        Read aloud by screen readers in a shared link and in a downloaded PowerPoint file.
      </p>
    </Dialog>
  );
}

export function withAlt(o: SlideObject, text: string): SlideObject {
  const { alt: _was, ...rest } = o;
  const alt = text.trim();
  return (alt ? { ...rest, alt } : rest) as SlideObject;
}

/** "Special characters and emoji": put at the caret, or on the slide as a box of their own. */
export function CharactersDialog({
  onInsert,
  onClose,
}: {
  onInsert: (c: string) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState('');
  const [group, setGroup] = useState(0);
  const [put, setPut] = useState('');
  const items = q.trim() ? findCharacters(q) : CHARACTERS[group]!.items;
  return (
    <Dialog
      title="Special characters and emoji"
      onClose={onClose}
      width={620}
      footer={
        <>
          <span className="muted grow" aria-live="polite">
            {put ? `Inserted ${put}` : ''}
          </span>
          <button type="button" className="primary" onClick={onClose}>
            Done
          </button>
        </>
      }
    >
      <div className="characters">
        <input
          autoFocus
          type="search"
          aria-label="Search characters"
          placeholder="Search: heart, arrow, dove…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        {!q.trim() && (
          <div className="characters-groups" role="group" aria-label="Kinds">
            {CHARACTERS.map((g, i) => (
              <button
                key={g.name}
                type="button"
                className={`small${i === group ? ' on' : ' ghost'}`}
                aria-pressed={i === group}
                onClick={() => setGroup(i)}
              >
                {g.name}
              </button>
            ))}
          </div>
        )}
        <div className="characters-grid">
          {items.map(([c, names]) => (
            <button
              key={c}
              type="button"
              title={names}
              aria-label={names}
              onClick={() => {
                onInsert(c);
                setPut((p) => `${p}${c}`.slice(-24));
              }}
            >
              {c}
            </button>
          ))}
          {!items.length && <span className="muted">Nothing found.</span>}
        </div>
      </div>
    </Dialog>
  );
}

export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  return (
    <Dialog title="Keyboard shortcuts" onClose={onClose} width={760}>
      <div className="shortcuts">
        {shortcutList().map((g) => (
          <section key={g.name}>
            <h4>{g.name}</h4>
            <dl>
              {g.keys.map(([keys, what]) => (
                <div key={what}>
                  <dt>{what}</dt>
                  <dd>
                    <kbd>{keys}</kbd>
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Dialog>
  );
}
