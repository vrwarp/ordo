import type { Media, Presentation, Slide } from '@ordo/domain';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useMediaLookup } from '../hooks.ts';
import { linkAreas } from '../lib/linkAreas.ts';
import { controller } from '../services/controller.ts';
import { onFontsChanged } from '../services/fonts.ts';
import {
  endShow,
  listenToWindow,
  reopen,
  showKey,
  showLinks,
  showScreens,
  useShow,
} from '../services/show.ts';
import { stillHash, useThumb } from '../services/thumbs.ts';
import { useLive } from '../state/live.ts';
import { selectSlide } from '../views/editor/editorStore.ts';
import { startPresenting } from './PresentDialog.tsx';
import { editHash } from './route.ts';

function ShownSlide({
  slide,
  deck,
  media,
}: {
  slide: Slide;
  deck: Presentation;
  media: (id: string) => Media | undefined;
}) {
  const bg = slide.backgroundMediaId ?? deck.backgroundMediaId;
  const url = useThumb(
    slide,
    { isSong: false, presentationId: deck.id, media, bg: bg ? stillHash(media(bg)) : undefined, width: 1280 },
    true,
  );
  return url ? <img src={url} alt="The slide on screen" draggable={false} /> : <span className="ph" />;
}

/** `**words**` in the notes stand out, as on the church's stage screen. */
const marked = (notes: string) =>
  // biome-ignore lint/suspicious/noArrayIndexKey: the pieces of one text, in order
  notes.split('**').map((t, i) => (i % 2 ? <mark key={i}>{t}</mark> : t));

/**
 * The speaker's own screen during a show (design/31 W5, the simple view): the slide on screen, its notes, where
 * they are, and Back, Next and End show. The next slide, the clock and the rest come with W7.
 */
export function PresenterView({ id }: { id: string }) {
  const { deckId, windowClosed } = useShow();
  const cues = useLive((s) => s.state.cues);
  const live = useLive((s) => s.state.live);
  const deck = useLive((s) => s.state.resolved?.presentations[id]);
  const media = useMediaLookup();
  const running = deckId === id;
  const ending = useRef(false);

  const slideId = live === undefined ? undefined : cues[live]?.slideId;
  const slides = useMemo(() => deck?.sections.flatMap((s) => s.slides) ?? [], [deck]);
  const slide = slides.find((s) => s.id === slideId);
  const shown = useMemo(() => cues.filter((c) => c.kind === 'slide' && !c.hidden), [cues]);
  const at = shown.findIndex((c) => c.index === live);

  const [fonts, setFonts] = useState(0);
  useEffect(() => onFontsChanged(() => setFonts((n) => n + 1)), []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a font that arrives moves the words; a window opened again asks
  useEffect(() => {
    if (running) showLinks(slide ? linkAreas(slide) : []);
  }, [running, slide, fonts, windowClosed]);

  const last = useRef<string | undefined>(undefined);
  last.current = slideId ?? last.current;
  const end = () => {
    const ctl = controller();
    if (!ctl || ending.current) return;
    ending.current = true;
    endShow(ctl);
    // Back in the editor, on the slide shown last.
    const back = last.current;
    location.hash = editHash(id);
    if (back) setTimeout(() => selectSlide(back), 0);
  };
  const endRef = useRef(end);
  endRef.current = end;

  useEffect(() => {
    if (!running) return;
    const ctl = controller();
    if (!ctl) return;
    const off = listenToWindow(ctl, () => endRef.current());
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || (e.target as Element | null)?.closest?.('[data-keys="off"], input, textarea'))
        return;
      const a = showKey(e);
      // A clicker's start button sends F5 or Escape: neither reloads nor ends a show.
      if (!a) {
        if (e.key === 'F5' || e.key === 'Escape') e.preventDefault();
        return;
      }
      // Space and Enter on a focused button press that button.
      if ((e.key === ' ' || e.key === 'Enter') && (e.target as Element | null)?.closest?.('button, a'))
        return;
      e.preventDefault();
      if (!e.repeat) ctl.dispatch({ id: a }, 'keyboard');
    };
    window.addEventListener('keydown', onKey);
    return () => {
      off();
      window.removeEventListener('keydown', onKey);
    };
  }, [running]);

  if (!running)
    return (
      <div className="center">
        <div className="col" style={{ gap: 12, alignItems: 'center' }}>
          <span>This deck is not being presented.</span>
          <div className="row" style={{ gap: 8 }}>
            <button type="button" className="primary" onClick={() => startPresenting(id)}>
              Present
            </button>
            <a className="btn" href={editHash(id)}>
              Edit
            </a>
          </div>
        </div>
      </div>
    );
  const act = (a: 'next' | 'prev') => (e: React.MouseEvent<HTMLButtonElement>) => {
    e.currentTarget.blur();
    controller()?.dispatch({ id: a });
  };
  return (
    <div className="presenter">
      {windowClosed && (
        <div className="banner amber row" data-window-closed>
          <span className="grow">The window with the slides was closed. The audience sees nothing.</span>
          <button
            type="button"
            className="primary"
            onClick={() =>
              void (async () => {
                const ctl = controller();
                if (ctl) reopen(ctl, await showScreens());
              })()
            }
          >
            Open it again
          </button>
        </div>
      )}
      <div className="presenter-main">
        <div className="presenter-slide" data-live-slide={slideId}>
          {slide && deck ? <ShownSlide slide={slide} deck={deck} media={media} /> : <span className="ph" />}
        </div>
        <aside className="presenter-notes" aria-label="Notes">
          <h2>Notes</h2>
          {slide?.notes?.trim() ? (
            <div className="notes-text">{marked(slide.notes)}</div>
          ) : (
            <span className="muted">No notes on this slide.</span>
          )}
        </aside>
      </div>
      <footer className="presenter-bar">
        <span className="count" data-count>
          {at >= 0 ? `${at + 1} / ${shown.length}` : `– / ${shown.length}`}
        </span>
        <span className="spacer" />
        <button type="button" onClick={act('prev')}>
          ‹ Back
        </button>
        <button type="button" className="primary next" onClick={act('next')}>
          Next ›
        </button>
        <span className="spacer" />
        <button type="button" className="danger" onClick={end}>
          End show
        </button>
      </footer>
    </div>
  );
}
