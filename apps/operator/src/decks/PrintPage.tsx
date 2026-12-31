import { NoteText } from '../components/NoteText.tsx';
import { dressedSlide, type Presentation, withoutFrames } from '@ordo/domain';
import { useEffect, useState } from 'react';
import { Icon } from '../components/Icons.tsx';
import { useMediaLookup } from '../hooks.ts';
import { drawSlide, shownSlides } from '../services/slidePictures.ts';
import { useLibrary } from '../state/library.ts';
import { onBackLinkClick } from '../lib/useHistoryLayer.ts';
import { errorText } from '../state/toasts.ts';
import { editHash } from './route.ts';

/**
 * A deck on paper, or as a PDF through the browser's print dialog (design/31 W6, J12): a slide a page, with its notes
 * under it as text, or as a handout: three slides to a sheet with lines to write on, or six (J12.1 to J12.3). A
 * handout goes to the people listening, so it never has the notes.
 */
type Layout = 'slides' | 'notes' | '3' | '6';
const LAYOUTS: [Layout, string][] = [
  ['slides', 'Slides'],
  ['notes', 'With notes'],
  ['3', 'Handout, 3 per page'],
  ['6', 'Handout, 6 per page'],
];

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
  const [layout, setLayout] = useState<Layout>('slides');
  const withNotes = layout === 'notes';
  const perSheet = layout === '3' || layout === '6' ? Number(layout) : 0;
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
      <style>{`@page { margin: 0; size: ${layout === 'slides' ? '13.333in 7.5in' : 'portrait'}; }`}</style>
      <div className="print-bar">
        <a href={editHash(deck.id)} onClick={onBackLinkClick(editHash(deck.id))}>
          <Icon name="chevronLeft" size={13} /> Back to deck
        </a>
        <div className="print-layouts" role="radiogroup" aria-label="What to print">
          {LAYOUTS.map(([id, label]) => (
            <label key={id} className="check">
              <input
                type="radio"
                name="print-layout"
                checked={layout === id}
                onChange={() => setLayout(id)}
              />
              {label}
            </label>
          ))}
        </div>
        <button type="button" className="primary" disabled={!ready} onClick={() => window.print()}>
          {ready ? 'Print or save as PDF' : `Preparing slide ${pictures.length} of ${slides.length}…`}
        </button>
        <span className="muted small">For a PDF, choose “Save as PDF” as the printer.</span>
        {problem && <span className="tag red">{problem}</span>}
      </div>
      {perSheet ? (
        <Handout title={deck.title} count={slides.length} pictures={pictures} perSheet={perSheet} />
      ) : (
        slides.map((s, i) => (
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
        ))
      )}
    </div>
  );
}

/** Several slides to a sheet, each sheet with the deck's title and its number: a dropped stack goes back in order. */
function Handout(p: { title: string; count: number; pictures: string[]; perSheet: number }) {
  const sheets = Math.ceil(p.count / p.perSheet);
  return Array.from({ length: sheets }, (_, sheet) => {
    const from = sheet * p.perSheet;
    return (
      // biome-ignore lint/suspicious/noArrayIndexKey: a sheet is its place
      <section key={sheet} className={`print-page handout per-${p.perSheet}`} data-sheet={sheet + 1}>
        <header>
          <b>{p.title}</b>
          <span>
            Page {sheet + 1} of {sheets}
          </span>
        </header>
        <div className="handout-slides">
          {Array.from({ length: Math.min(p.perSheet, p.count - from) }, (_, k) => {
            const n = from + k;
            return (
              <div key={n} className="handout-slide">
                <figure>
                  {p.pictures[n] ? (
                    <img src={p.pictures[n]} alt={`Slide ${n + 1}`} />
                  ) : (
                    <div className="ph" />
                  )}
                  <figcaption>{n + 1}</figcaption>
                </figure>
                {p.perSheet === 3 && (
                  <div className="handout-lines" aria-hidden="true">
                    {[1, 2, 3, 4, 5, 6].map((l) => (
                      <i key={l} />
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>
    );
  });
}
