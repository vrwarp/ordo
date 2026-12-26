import { NoteText } from '../components/NoteText.tsx';
import { dressedSlide, type Presentation, withoutFrames } from '@ordo/domain';
import { useEffect, useState } from 'react';
import { Icon } from '../components/Icons.tsx';
import { useMediaLookup } from '../hooks.ts';
import { drawSlide, shownSlides } from '../services/slidePictures.ts';
import { useLibrary } from '../state/library.ts';
import { errorText } from '../state/toasts.ts';
import { editHash } from './route.ts';

/**
 * A deck on paper, or as a PDF through the browser's print dialog (design/31 W6, J12): a slide a page, or with its
 * notes under it as text.
 */
export function PrintPage({ id }: { id: string }) {
  const deck = useLibrary((s) => s.data.presentations.find((p) => p.id === id));
  const accounts = useLibrary((s) => !!s.data.access);
  if (!deck)
    return (
      <div className="center">
        {accounts
          ? 'This deck is no longer available. It was deleted or is no longer shared with you.'
          : 'This deck wasn’t found.'}
      </div>
    );
  return <Pages key={deck.id} deck={deck} />;
}

function Pages({ deck: now }: { deck: Presentation }) {
  // As it is when the page opens: a save elsewhere does not start the drawing again.
  const [deck] = useState(now);
  const media = useMediaLookup();
  const [withNotes, setWithNotes] = useState(false);
  const [pictures, setPictures] = useState<string[]>([]);
  const [problem, setProblem] = useState('');
  const slides = shownSlides(deck);
  // biome-ignore lint/correctness/useExhaustiveDependencies: drawn once for the deck as opened
  useEffect(() => {
    let alive = true;
    const made: string[] = [];
    void (async () => {
      for (const s of slides) {
        const url = URL.createObjectURL(
          await drawSlide(withoutFrames(dressedSlide(deck, s)), deck, media, 1600),
        );
        if (!alive) {
          URL.revokeObjectURL(url);
          return;
        }
        made.push(url);
        setPictures([...made]);
      }
    })().catch((e) => alive && setProblem(errorText(e)));
    return () => {
      alive = false;
      for (const u of made) URL.revokeObjectURL(u);
    };
  }, []);
  // The file name a browser suggests for the PDF.
  useEffect(() => {
    const was = document.title;
    document.title = deck.title;
    return () => {
      document.title = was;
    };
  }, [deck.title]);
  const ready = pictures.length === slides.length;
  return (
    <div className={`print ${withNotes ? 'with-notes' : ''}`}>
      <style>{`@page { margin: 0; size: ${withNotes ? 'portrait' : '13.333in 7.5in'}; }`}</style>
      <div className="print-bar">
        <a href={editHash(deck.id)}>
          <Icon name="chevronLeft" size={13} /> Back to deck
        </a>
        <label className="check">
          <input type="checkbox" checked={withNotes} onChange={(e) => setWithNotes(e.target.checked)} />
          With notes
        </label>
        <button type="button" className="primary" disabled={!ready} onClick={() => window.print()}>
          {ready ? 'Print or save as PDF' : `Preparing slide ${pictures.length} of ${slides.length}…`}
        </button>
        <span className="muted small">For a PDF, choose “Save as PDF” as the printer.</span>
        {problem && <span className="tag red">{problem}</span>}
      </div>
      {slides.map((s, i) => (
        <section key={s.id} className="print-page">
          {pictures[i] ? <img src={pictures[i]} alt={`Slide ${i + 1}`} /> : <div className="ph" />}
          {withNotes && (
            <div className="print-notes">
              <b>{i + 1}</b>
              <p>
                <NoteText notes={(s.notes ?? '').trim()} />
              </p>
            </div>
          )}
        </section>
      ))}
    </div>
  );
}
