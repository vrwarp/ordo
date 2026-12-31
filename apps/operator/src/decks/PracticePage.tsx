import { formatDuration, type Media, type Presentation, type Slide } from '@ordo/domain';
import { useState } from 'react';
import { useMediaLookup, useVisible } from '../hooks.ts';
import { accessTo, mayEdit } from '../lib/access.ts';
import { useShow } from '../services/show.ts';
import { onBackLinkClick } from '../lib/useHistoryLayer.ts';
import { useLibrary } from '../state/library.ts';
import { openAtSlide } from '../views/editor/editorStore.ts';
import { beginPractice, keepTimes, type PracticeResult, remembered, usePractice } from './practice.ts';
import { readTarget, type SlideRow, summary, writeTarget } from './practiceTimes.ts';
import { PresenterView, ShownSlide } from './PresenterView.tsx';
import { editHash } from './route.ts';

/** Practice (prd/11 J10): ready, running, and what came of it. */
export function PracticePage({ id }: { id: string }) {
  const running = useShow((s) => s.deckId === id && s.where === 'practice');
  const deck = useLibrary((s) => s.data.presentations.find((p) => p.id === id));
  const result = usePractice((s) => (s.result?.deckId === id ? s.result : undefined));
  if (running) return <PresenterView id={id} />;
  if (!deck)
    return (
      <div className="center">
        <div className="col" style={{ gap: 12, alignItems: 'center' }}>
          <span>This deck is not here any more.</span>
          <a className="btn" href="#/" onClick={onBackLinkClick('#/')}>
            Back to decks
          </a>
        </div>
      </div>
    );
  return result ? <Result deck={deck} result={result} /> : <Ready deck={deck} />;
}

const day = (at: number) => new Date(at).toLocaleDateString('en-US', { month: 'long', day: 'numeric' });

function Ready({ deck }: { deck: Presentation }) {
  const [was] = useState(() => remembered(deck.id));
  const [text, setText] = useState(() => writeTarget(was.target));
  const [busy, setBusy] = useState(false);
  const target = readTarget(text);
  const wrong = !!text.trim() && !target;
  const start = async () => {
    if (wrong || busy) return;
    setBusy(true);
    await beginPractice(deck.id, target).finally(() => setBusy(false));
  };
  return (
    <div className="practice-page">
      <form
        className="practice-ready"
        onSubmit={(e) => {
          e.preventDefault();
          void start();
        }}
      >
        <h1>Practice “{deck.title}”</h1>
        <p>
          You see your slides, your notes, and a clock. Nobody else sees anything, even while a service is
          running at church.
        </p>
        <label htmlFor="practice-target">How long do you have? (optional)</label>
        <div className="row">
          <input
            id="practice-target"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            placeholder="25"
            value={text}
            aria-invalid={wrong || undefined}
            aria-describedby={wrong ? 'practice-wrong' : undefined}
            onChange={(e) => setText(e.target.value)}
          />
          <span>minutes</span>
        </div>
        {wrong && (
          <p id="practice-wrong" className="wrong" role="alert">
            Enter minutes, such as 25 or 7:30.
          </p>
        )}
        {was.last && (
          <p className="muted" data-last-practice>
            Last time, on {day(was.last.at)}: {formatDuration(was.last.ms)}
          </p>
        )}
        <div className="row">
          <button type="submit" className="primary" disabled={busy}>
            Start
          </button>
          <a className="btn" href={editHash(deck.id)} onClick={onBackLinkClick(editHash(deck.id))}>
            Back to the deck
          </a>
        </div>
      </form>
    </div>
  );
}

/** A difference under a second is none. */
const differs = (ms: number) => Math.abs(ms) >= 1000;

function Result({ deck, result }: { deck: Presentation; result: PracticeResult }) {
  const media = useMediaLookup();
  const editable = useLibrary((s) => mayEdit(accessTo(s.data, 'presentations', deck.id)));
  const [kept, setKept] = useState(false);
  const { total, rows, missed } = summary(result.ms, deck);
  const slides = new Map(deck.sections.flatMap((s) => s.slides.map((x) => [x.id, x] as const)));
  const longest = Math.max(1, ...rows.map((r) => r.ms));
  const off = result.target === undefined ? undefined : total - result.target;
  // Only two whole runs can be compared.
  const than = result.before && missed === 0 ? total - result.before.ms : undefined;
  return (
    <div className="practice-page">
      <div className="practice-result">
        <h1>{deck.title}</h1>
        <p className="practice-total" data-practice-result>
          {formatDuration(total)}
        </p>
        {off !== undefined && (
          <p className={differs(off) && off > 0 ? 'wrong' : undefined} data-practice-off>
            {differs(off)
              ? `${formatDuration(Math.abs(off))} ${off > 0 ? 'over' : 'under'} your ${writeTarget(result.target)} minutes`
              : `Right on your ${writeTarget(result.target)} minutes`}
          </p>
        )}
        {than !== undefined && (
          <p className="muted" data-practice-than>
            {differs(than)
              ? `${formatDuration(Math.abs(than))} ${than > 0 ? 'longer' : 'shorter'} than last time`
              : 'The same as last time'}
          </p>
        )}
        {missed > 0 && (
          <p className="muted" data-practice-missed>
            {missed === 1 ? '1 slide was not shown.' : `${missed} slides were not shown.`}
          </p>
        )}
        <div className="row">
          <button
            type="button"
            className="primary"
            onClick={() => usePractice.setState({ result: undefined })}
          >
            Practice again
          </button>
          <a className="btn" href={editHash(deck.id)} onClick={onBackLinkClick(editHash(deck.id))}>
            Back to the deck
          </a>
          {editable && rows.length > 0 && (
            <button
              type="button"
              disabled={kept}
              onClick={() => void keepTimes(result).then((done) => done && setKept(true))}
            >
              Use these times in the deck…
            </button>
          )}
        </div>
        <ol className="practice-rows">
          {rows.map((r) => (
            <Row
              key={r.id}
              row={r}
              share={r.ms / longest}
              deck={deck}
              slide={slides.get(r.id)!}
              media={media}
              editable={editable}
            />
          ))}
        </ol>
      </div>
    </div>
  );
}

function Row(props: {
  row: SlideRow;
  share: number;
  deck: Presentation;
  slide: Slide;
  media: (id: string) => Media | undefined;
  editable: boolean;
}) {
  const { row, share, deck, slide, media, editable } = props;
  const [ref, visible] = useVisible<HTMLLIElement>();
  return (
    <li ref={ref} className={share === 1 ? 'longest' : undefined} data-practice-row={row.n}>
      <span className="slide-pic">
        <ShownSlide slide={slide} deck={deck} media={media} alt="" width={480} visible={visible} />
      </span>
      <span className="n">Slide {row.n}</span>
      <span className="bar" aria-hidden="true">
        <i style={{ width: `${share * 100}%` }} />
      </span>
      <span className="time">{formatDuration(row.ms)}</span>
      <button
        type="button"
        aria-label={`${editable ? 'Edit' : 'Open'} slide ${row.n}`}
        onClick={() => {
          openAtSlide(deck.id, slide.id);
          location.hash = editHash(deck.id);
        }}
      >
        {editable ? 'Edit' : 'Open'}
      </button>
    </li>
  );
}
