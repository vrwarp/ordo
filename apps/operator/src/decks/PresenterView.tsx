import { formatDuration, type Media, type Presentation, type Slide, slideAtStep } from '@ordo/domain';
import { videoRemainingText } from '@ordo/renderer';
import { type RefObject, useEffect, useMemo, useRef, useState } from 'react';
import { NoteText } from '../components/NoteText.tsx';
import { Icon } from '../components/Icons.tsx';
import { useHubNow, useMediaLookup, useVisible } from '../hooks.ts';
import { formatTime } from '../i18n/index.ts';
import { linkAreas } from '../lib/linkAreas.ts';
import { type Controller, controller } from '../services/controller.ts';
import { onFontsChanged } from '../services/fonts.ts';
import {
  endShow,
  forgetNumber,
  listenToWindow,
  reopen,
  showKey,
  showLinks,
  showScreens,
  slideCount,
  typeNumber,
  useShow,
} from '../services/show.ts';
import { stillHash, useThumb } from '../services/thumbs.ts';
import { useLibrary } from '../state/library.ts';
import { useLive } from '../state/live.ts';
import { selectSlide } from '../views/editor/editorStore.ts';
import { startPresenting } from './present.ts';
import {
  cleanPrefs,
  MAX_SPLIT,
  MIN_SPLIT,
  type PresenterPrefs,
  readPresenterPrefs,
  savePresenterPrefs,
  stepNotes,
} from './presenterPrefs.ts';
import { editHash } from './route.ts';
import { gridGroups } from './songGrid.ts';

function ShownSlide({
  slide,
  deck,
  media,
  alt,
  width = 1280,
  visible = true,
}: {
  slide: Slide;
  deck: Presentation;
  media: (id: string) => Media | undefined;
  alt: string;
  width?: number;
  visible?: boolean;
}) {
  const bg = slide.backgroundMediaId ?? deck.backgroundMediaId;
  const url = useThumb(
    slide,
    { isSong: false, presentationId: deck.id, media, bg: bg ? stillHash(media(bg)) : undefined, width },
    visible,
  );
  return url ? <img src={url} alt={alt} draggable={false} /> : <span className="ph" />;
}

/** One slide of the grid; a click shows it to the audience. */
function GridSlide(props: {
  slide: Slide;
  deck: Presentation;
  media: (id: string) => Media | undefined;
  n: number;
  state: 'now' | 'next' | '';
  hidden: boolean;
  onPick: () => void;
}) {
  const [ref, visible] = useVisible<HTMLButtonElement>();
  const on = props.state === 'now';
  // The slide on screen stays in sight as the show goes on.
  useEffect(() => {
    if (on) ref.current?.scrollIntoView({ block: 'nearest' });
  }, [on, ref]);
  return (
    <button
      ref={ref}
      type="button"
      className={`presenter-tile ${props.state}`}
      aria-label={`Show slide ${props.n}${props.hidden ? ' (hidden)' : ''}`}
      aria-current={on || undefined}
      onClick={(e) => {
        e.currentTarget.blur();
        props.onPick();
      }}
    >
      <span className="slide-pic">
        <ShownSlide
          slide={props.slide}
          deck={props.deck}
          media={props.media}
          alt=""
          width={480}
          visible={visible}
        />
        {props.hidden && (
          <span className="ed-hidden-eye">
            <Icon name="eyeOff" size={18} />
          </span>
        )}
      </span>
      <span className="n">
        {props.n}
        {props.state === 'next' ? ' · Next' : ''}
      </span>
    </button>
  );
}

/**
 * The speaker's own screen during a show (design/31 W5, W7): the slide on screen with Back, Next and End show under
 * it and what comes next, or every slide to jump by; beside that the notes. The line between them moves. This browser
 * remembers the split, the grid and the size of the notes.
 */
export function PresenterView({ id }: { id: string }) {
  const { deckId, windowClosed } = useShow();
  const every = useLive((s) => s.state.cues);
  const held = useLive((s) => s.state.held);
  // A slide the deck has no longer is up until the speaker moves on, but is no slide to go to.
  const cues = useMemo(() => (held?.gone === undefined ? every : every.slice(0, -1)), [every, held]);
  const live = useLive((s) => s.state.live);
  const deck = useLive((s) => s.state.resolved?.presentations[id]);
  const media = useMediaLookup();
  const wordsOff = useLive((s) => !!s.state.blankText);
  const black = useLive((s) => !!s.state.blackout);
  const running = deckId === id;
  const ending = useRef(false);

  const slideId = live === undefined ? undefined : every[live]?.slideId;
  const slides = useMemo(() => deck?.sections.flatMap((s) => s.slides) ?? [], [deck]);
  const newer = slides.find((s) => s.id === slideId);
  const slide = held ? held.deck.sections[0]?.slides[0] : newer;
  const shown = useMemo(() => cues.filter((c) => c.kind === 'slide' && !c.hidden), [cues]);
  // The hidden ones count, as in the grid and the editor: the number to type for a slide is the one seen here.
  const all = useMemo(() => cues.filter((c) => c.kind === 'slide'), [cues]);
  const at = all.findIndex((c) => c.index === live);
  // After a hidden slide that was jumped to, the next one is the first that is not hidden, as Next has it.
  const from = held?.gone !== undefined ? held.gone - 1 : live;
  const nextCue = from === undefined ? shown[0] : shown.find((c) => c.index > from);
  const nextWhole = slides.find((s) => s.id === nextCue?.slideId);
  // The clicks within the slide (design/36): the slide is seen as the audience has it, and what one more click brings.
  const clicks = (live === undefined ? undefined : every[live]?.clicks) ?? 0;
  const made = useLive((s) => s.state.step?.n) ?? 0;
  const onScreen = useMemo(() => slide && (clicks ? slideAtStep(slide, made) : slide), [slide, clicks, made]);
  const byClick = clicks > made;
  const next = useMemo(
    () => (byClick && slide ? slideAtStep(slide, made + 1) : nextWhole),
    [byClick, slide, made, nextWhole],
  );
  const [prefs, setPrefs] = useState(readPresenterPrefs);
  const setPref = (patch: Partial<PresenterPrefs>) =>
    setPrefs((was) => {
      const now = cleanPrefs({ ...was, ...patch });
      savePresenterPrefs(now);
      return now;
    });
  const main = useRef<HTMLDivElement>(null);

  const [fonts, setFonts] = useState(0);
  useEffect(() => onFontsChanged(() => setFonts((n) => n + 1)), []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a font that arrives moves the words; a window opened again asks
  useEffect(() => {
    if (running) showLinks(onScreen ? linkAreas(onScreen) : []);
  }, [running, onScreen, fonts, windowClosed]);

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
      // A number, then Enter: before a button that has the focus takes the Enter.
      if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat && typeNumber(ctl, e.key)) {
        e.preventDefault();
        return;
      }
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
      forgetNumber();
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
  const jumpTo = (c: (typeof cues)[number]) => {
    const item = cues.filter((x) => x.itemIndex === c.itemIndex);
    controller()?.dispatch({ id: 'goToSlideItem', arg: item.indexOf(c) + 1 });
  };
  const act = (a: 'next' | 'prev') => (e: React.MouseEvent<HTMLButtonElement>) => {
    e.currentTarget.blur();
    controller()?.dispatch({ id: a });
  };
  const nextPicture = (
    <span className="slide-pic" data-next-slide={next?.id ?? ''}>
      {next && deck ? (
        <ShownSlide
          slide={next}
          deck={deck}
          media={media}
          alt={byClick ? 'After the next click' : 'The next slide'}
          width={640}
        />
      ) : (
        <span className="last">Last slide</span>
      )}
    </span>
  );
  // What follows the next slide, as many as the row has room for.
  const later = nextCue
    ? shown.filter((c) => (byClick ? c.index >= nextCue.index : c.index > nextCue.index)).slice(0, 5)
    : [];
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
      <div
        className={`presenter-main ${prefs.grid ? 'grid' : ''}`}
        ref={main}
        style={{ '--split': `${prefs.split}%` } as React.CSSProperties}
      >
        <section className="presenter-left" aria-label={prefs.grid ? 'All slides' : 'On screen'}>
          {prefs.grid && deck ? (
            <div className="presenter-grid">
              {gridGroups(cues, slides).map((g) => {
                const tiles = (of: typeof g.tiles) =>
                  of.map(({ cue: c, slide: s, n }) => (
                    <GridSlide
                      key={c.index}
                      slide={s}
                      deck={deck}
                      media={media}
                      n={n}
                      hidden={!!c.hidden}
                      state={c.index === live ? 'now' : c.index === nextCue?.index ? 'next' : ''}
                      onPick={() => jumpTo(c)}
                    />
                  ));
                if (!g.song) return tiles(g.tiles);
                return (
                  <section key={g.key} className="presenter-song" aria-label={g.song}>
                    <h3>{g.song}</h3>
                    {g.parts.map((x) => (
                      <div
                        key={x.key}
                        className={`presenter-part${x.hidden ? ' spare' : ''}${x.tiles.some((t) => t.cue.index === live) ? ' now' : ''}`}
                      >
                        <h4>
                          {x.label}
                          {x.hidden && <span> · not in the plan</span>}
                        </h4>
                        <div>{tiles(x.tiles)}</div>
                      </div>
                    ))}
                  </section>
                );
              })}
            </div>
          ) : (
            <div className="presenter-slide" data-live-slide={slideId}>
              {(black || wordsOff) && (
                <span className="words-tag">{black ? 'The screen is black' : 'Words hidden'}</span>
              )}
              {onScreen && deck ? (
                <ShownSlide
                  slide={onScreen}
                  deck={held?.deck ?? deck}
                  media={media}
                  alt="The slide on screen"
                />
              ) : (
                <span className="ph" />
              )}
            </div>
          )}
          <div className="presenter-bar">
            <button type="button" onClick={act('prev')}>
              ‹ Back
            </button>
            <button type="button" className="primary next" onClick={act('next')}>
              Next ›
            </button>
            <span className="count" data-count>
              {`${at < 0 ? '–' : at + 1} / ${all.length}`}
            </span>
            {clicks > 0 && (
              <span className="clicks" data-clicks={`${made}/${clicks}`}>
                {clicks <= 12 && (
                  <span aria-hidden="true">
                    {Array.from({ length: clicks }, (_, i) => i + 1).map((n) => (
                      <i key={n} className={n <= made ? 'made' : undefined} />
                    ))}
                  </span>
                )}
                click {made} of {clicks}
              </span>
            )}
            <TypedNumber />
            <span className="spacer" />
            <button
              type="button"
              className={black ? 'words-off' : ''}
              title="The key B, or a clicker's blank button"
              onClick={(e) => {
                e.currentTarget.blur();
                controller()?.dispatch({ id: 'toggleBlack' });
              }}
            >
              <span className="steady-label" data-widest="Show the slide">
                {black ? 'Show the slide' : 'Black'}
              </span>
            </button>
            <button
              type="button"
              className={wordsOff ? 'words-off' : ''}
              title="The key W"
              onClick={(e) => {
                e.currentTarget.blur();
                controller()?.dispatch({ id: 'toggleBlankText' });
              }}
            >
              <span className="steady-label" data-widest="Show words">
                {wordsOff ? 'Show words' : 'Hide words'}
              </span>
            </button>
            <button
              type="button"
              aria-pressed={prefs.grid}
              onClick={(e) => {
                e.currentTarget.blur();
                setPref({ grid: !prefs.grid });
              }}
            >
              <Icon name="grid" size={16} /> All slides
            </button>
            <button type="button" className="danger" onClick={end}>
              End show
            </button>
          </div>
          {!prefs.grid && (
            <div className="presenter-coming">
              <h2>{byClick ? 'Next click' : clicks ? 'Next slide' : 'Next'}</h2>
              <div>
                {nextPicture}
                {later.map((c) => {
                  const s = slides.find((x) => x.id === c.slideId);
                  return (
                    s &&
                    deck && (
                      <span key={c.index} className="slide-pic later">
                        <ShownSlide slide={s} deck={deck} media={media} alt="" width={480} />
                      </span>
                    )
                  );
                })}
              </div>
            </div>
          )}
        </section>
        <Splitter main={main} value={prefs.split} onChange={(split) => setPref({ split })} />
        <aside className="presenter-side">
          <ShowClock>
            <VideoLeft />
            <ShowUpdate id={id} rev={deck?.rev} slide={slide} newer={newer} />
          </ShowClock>
          {prefs.grid && (
            <div className="presenter-previews">
              <figure>
                <figcaption>On screen{wordsOff && ' · words hidden'}</figcaption>
                <span className="slide-pic" data-live-slide={slideId}>
                  {onScreen && deck && (
                    <ShownSlide
                      slide={onScreen}
                      deck={deck}
                      media={media}
                      alt="The slide on screen"
                      width={640}
                    />
                  )}
                </span>
              </figure>
              <figure>
                <figcaption>{byClick ? 'Next click' : 'Next'}</figcaption>
                {nextPicture}
              </figure>
            </div>
          )}
          <section className="presenter-notes" aria-label="Notes">
            <header>
              <h2>Notes</h2>
              {([-1, 1] as const).map((step) => (
                <button
                  key={step}
                  type="button"
                  aria-label={step < 0 ? 'Smaller notes' : 'Larger notes'}
                  title={step < 0 ? 'Smaller notes' : 'Larger notes'}
                  aria-disabled={stepNotes(prefs.notes, step) === prefs.notes || undefined}
                  onClick={(e) => {
                    e.currentTarget.blur();
                    setPref({ notes: stepNotes(prefs.notes, step) });
                  }}
                >
                  {step < 0 ? 'A−' : 'A+'}
                </button>
              ))}
            </header>
            {slide?.notes?.trim() ? (
              <div className="notes-text" style={{ fontSize: prefs.notes }}>
                <NoteText key={slide.id} notes={slide.notes} highlights />
              </div>
            ) : (
              <span className="muted">No notes on this slide.</span>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}

/** The number being typed, and what Enter will do with it. */
function TypedNumber() {
  const typed = useShow((s) => s.typed);
  const count = slideCount();
  return (
    <span className="typed" role="status" data-typed>
      {typed && (Number(typed) <= count ? `Slide ${typed}: press Enter` : `No slide ${typed}`)}
    </span>
  );
}

/** How long the slide's video still plays. */
function VideoLeft() {
  const state = useLive((s) => s.state);
  const left = videoRemainingText(state, useHubNow(250));
  if (!left) return null;
  return (
    <span className="video-left" title="Time left of the video">
      <Icon name="play" />
      <span data-video-left>{left}</span>
    </span>
  );
}

/** The deck was changed since the show has it: **Update show**, and then when the slide on air changes too. */
function ShowUpdate(props: { id: string; rev?: number; slide?: Slide; newer?: Slide }) {
  const { id, rev, slide, newer } = props;
  const saved = useLibrary((s) => s.data.presentations.find((p) => p.id === id)?.rev);
  const held = useLive((s) => s.state.held);
  const live = useLive((s) => s.state.live);
  const waits = useMemo(
    () => !!held && !!newer && JSON.stringify(slide) !== JSON.stringify(newer),
    [held, slide, newer],
  );
  const press = (act: (ctl: Controller) => void) => (e: React.MouseEvent<HTMLButtonElement>) => {
    e.currentTarget.blur();
    const ctl = controller();
    if (ctl) act(ctl);
  };
  return (
    <span className="show-update" role="status">
      {rev !== undefined && saved !== undefined && saved !== rev ? (
        <>
          <span>Deck changed</span>
          <button
            type="button"
            className="primary"
            title="The next slides are the new version. The slide on screen stays until you move on."
            onClick={press((ctl) => ctl.updateShow(id))}
          >
            Update show
          </button>
        </>
      ) : held?.gone !== undefined ? (
        <span>This slide was deleted. It stays until you move on.</span>
      ) : (
        waits && (
          <button
            type="button"
            title="The slide on screen has changed too. It shows the new version when you come back to it, or now."
            onClick={press((ctl) => {
              const item = useLive.getState().state.cues.filter((c) => c.kind === 'slide');
              const n = item.findIndex((c) => c.index === live) + 1;
              if (n) ctl.dispatch({ id: 'goToSlideItem', arg: n });
            })}
          >
            Show the new version now
          </button>
        )
      )}
    </span>
  );
}

/** The time, and how long the show has been on. */
function ShowClock({ children }: { children?: React.ReactNode }) {
  const startedAt = useShow((s) => s.startedAt);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>;
    // At each full second of the show, so that none is left out.
    const tick = () => {
      const at = Date.now();
      setNow(at);
      t = setTimeout(tick, 1000 - ((((at - (startedAt ?? 0)) % 1000) + 1000) % 1000));
    };
    tick();
    return () => clearTimeout(t);
  }, [startedAt]);
  return (
    <section className="presenter-clock" aria-label="Time">
      <time data-clock>{formatTime(now)}</time>
      {children}
      {startedAt !== undefined && (
        <span title="Since the show began" data-elapsed>
          {formatDuration(Math.max(0, now - startedAt))}
        </span>
      )}
    </section>
  );
}

/** The line between the two columns: dragged, or moved with the arrow keys while it has the focus. */
function Splitter(props: {
  main: RefObject<HTMLDivElement | null>;
  value: number;
  onChange: (v: number) => void;
}) {
  const dragging = useRef(false);
  return (
    <div
      className="presenter-split"
      role="separator"
      tabIndex={0}
      aria-label="Width of the slide"
      aria-orientation="vertical"
      aria-valuemin={MIN_SPLIT}
      aria-valuemax={MAX_SPLIT}
      aria-valuenow={Math.round(props.value)}
      data-keys="off"
      title="Drag to resize"
      onPointerDown={(e) => {
        if (e.button) return;
        // Not focused by a press: a clicker's keys go on turning the slides.
        e.preventDefault();
        dragging.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const r = dragging.current && props.main.current?.getBoundingClientRect();
        if (r) props.onChange(((e.clientX - r.left) / r.width) * 100);
      }}
      onPointerUp={() => {
        dragging.current = false;
      }}
      onPointerCancel={() => {
        dragging.current = false;
      }}
      onKeyDown={(e) => {
        const by = e.key === 'ArrowLeft' ? -2 : e.key === 'ArrowRight' ? 2 : 0;
        if (!by) return;
        e.preventDefault();
        props.onChange(props.value + by);
      }}
    />
  );
}
