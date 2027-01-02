import { formatDuration, type Media, type Presentation, type Slide, slideAtStep } from '@ordo/domain';
import { shownBackground } from '@ordo/domain';
import { videoRemainingText } from '@ordo/renderer';
import { type RefObject, useEffect, useMemo, useRef, useState } from 'react';
import { NoteText } from '../components/NoteText.tsx';
import { Icon } from '../components/Icons.tsx';
import { useHubNow, useMediaLookup, useVisible } from '../hooks.ts';
import { formatTime } from '../i18n/index.ts';
import { capabilities, isManualWindowBrowser } from '../lib/capabilities.ts';
import { thisIsPhone } from '../lib/layout.ts';
import { chooseTv } from '../services/castShow.ts';
import { type Controller, controller } from '../services/controller.ts';
import { dismissShowManualBanner, reopen, showScreens, slideCount, useShow } from '../services/show.ts';
import { stillHash, useThumb } from '../services/thumbs.ts';
import { useLibrary } from '../state/library.ts';
import { useLive } from '../state/live.ts';
import { useNextPlays } from '../state/mediaClick.ts';
import { openAtSlide } from '../views/editor/editorStore.ts';
import { MobilePresenterView } from './MobilePresenterView.tsx';
import { PracticeBar, useScreenOn } from './PracticeClock.tsx';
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
import { editHash, practiceHash } from './route.ts';
import { gridGroups } from './songGrid.ts';
import { useShowRun } from './useShowRun.ts';

export function ShownSlide({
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
  const bg = shownBackground(deck, slide);
  const url = useThumb(
    slide,
    {
      isSong: false,
      presentationId: deck.id,
      media,
      bg: bg ? stillHash(media(bg)) : undefined,
      width,
    },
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
  const windowClosed = useShow((s) => s.windowClosed);
  const manualBanner = useShow((s) => !!s.manualBanner && !s.windowClosed);
  const practice = useShow((s) => s.where === 'practice');
  const onTv = useShow((s) => s.where === 'tv');
  const onPair = useShow((s) => s.where === 'pair');
  const pairAway = useShow((s) => s.where === 'pair' && !s.windowClosed && !!s.pairAway);
  const tvSilent = useShow((s) => s.where === 'tv' && !s.windowClosed && !!s.tvSilent);
  const tvPlainer = useShow((s) => s.where === 'tv' && !s.windowClosed && !!s.tvPlainer);
  const soundBlocked = useShow((s) => !s.windowClosed && !!s.soundBlocked);
  const nextPlays = useNextPlays();
  const tvLoops = useShow((s) => (s.where === 'tv' && !s.windowClosed ? (s.tvLoops ?? 0) : 0));
  const every = useLive((s) => s.state.cues);
  const held = useLive((s) => s.state.held);
  // A slide the deck has no longer is up until the speaker moves on, but is no slide to go to.
  const cues = useMemo(() => (held?.gone === undefined ? every : every.slice(0, -1)), [every, held]);
  const live = useLive((s) => s.state.live);
  const media = useMediaLookup();
  const wordsOff = useLive((s) => !!s.state.blankText);
  const black = useLive((s) => !!s.state.blackout);
  const { running, deck, slides, slideId, slide, onScreen, clicks, made, end } = useShowRun(id, (last) => {
    if (practice) {
      location.hash = practiceHash(id);
      return;
    }
    // Back in the editor, on the slide shown last.
    if (last) openAtSlide(id, last);
    location.hash = editHash(id);
  });
  // After Update show, what that slide is in the newer deck.
  const newer = slides.find((s) => s.id === slideId);
  const shown = useMemo(() => cues.filter((c) => c.kind === 'slide' && !c.hidden), [cues]);
  // The hidden ones count, as in the grid and the editor: the number to type for a slide is the one seen here.
  const all = useMemo(() => cues.filter((c) => c.kind === 'slide'), [cues]);
  const at = all.findIndex((c) => c.index === live);
  // After a hidden slide that was jumped to, the next one is the first that is not hidden, as Next has it.
  const from = held?.gone !== undefined ? held.gone - 1 : live;
  const nextCue = from === undefined ? shown[0] : shown.find((c) => c.index > from);
  const nextWhole = slides.find((s) => s.id === nextCue?.slideId);
  // The clicks within the slide (design/36): what one more click brings.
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
  const swipeStart = useRef<{ x: number; y: number }>(undefined);
  const mobile = useMobilePresenter();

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
  // What follows the next slide, as many as the row has room for.
  const later = nextCue
    ? shown.filter((c) => (byClick ? c.index >= nextCue.index : c.index > nextCue.index)).slice(0, 5)
    : [];
  if (mobile) {
    return (
      <MobilePresenterView
        id={id}
        practice={practice}
        onTv={onTv}
        onPair={onPair}
        windowClosed={windowClosed}
        pairAway={pairAway}
        tvSilent={tvSilent}
        tvPlainer={tvPlainer}
        tvLoops={tvLoops}
        deck={deck}
        heldDeck={held?.deck}
        slides={slides}
        cues={cues}
        all={all}
        at={at}
        live={live}
        slideId={slideId}
        slide={slide}
        newer={newer}
        onScreen={onScreen}
        next={next}
        nextCue={nextCue}
        later={later}
        clicks={clicks}
        made={made}
        byClick={byClick}
        black={black}
        wordsOff={wordsOff}
        media={media}
        prefs={prefs}
        setPref={setPref}
        onEnd={end}
        onJump={jumpTo}
        renderSlide={(s, d, alt, width) => (
          <ShownSlide slide={s} deck={d} media={media} alt={alt} width={width} />
        )}
        renderGridSlide={(p) => (
          <GridSlide
            key={p.n}
            slide={p.slide}
            deck={p.deck}
            media={media}
            n={p.n}
            hidden={p.hidden}
            state={p.state}
            onPick={p.onPick}
          />
        )}
      />
    );
  }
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
  return (
    <div className="presenter">
      {practice && (
        <div className="banner" data-practice>
          <b>Practice</b> · Only you can see this.
        </div>
      )}
      {manualBanner && (
        <div
          className="banner row wrap"
          data-manual-display-banner
          role="status"
          style={{ gap: 8, alignItems: 'center' }}
        >
          <span className="grow">
            Drag the slides tab into its own window, move it to your external display, and tap Full Screen.
          </span>
          <button type="button" className="small" onClick={dismissShowManualBanner}>
            Got it
          </button>
        </div>
      )}
      {windowClosed && (
        <div className="banner amber row" data-window-closed>
          <span className="grow">
            {onTv
              ? 'The TV is not connected. The show goes on here.'
              : onPair
                ? 'The room computer disconnected. The show goes on here.'
                : 'The slide window was closed. The audience currently sees nothing.'}
          </span>
          {!onPair && (
            <button
              type="button"
              className="primary"
              onClick={() => {
                if (onTv) return void chooseTv();
                const ctl = controller();
                if (!ctl) return;
                if (isManualWindowBrowser(capabilities())) {
                  reopen(ctl);
                  return;
                }
                void showScreens().then((s) => reopen(ctl, s));
              }}
            >
              {onTv ? 'Connect to a TV' : 'Reopen window'}
            </button>
          )}
        </div>
      )}
      {pairAway && (
        <div className="banner amber row" data-pair-away role="status">
          <span className="grow">
            The room computer can’t be reached and may show an older slide. The show goes on here, and it
            takes up the current slide once the connection is back.
          </span>
        </div>
      )}
      {soundBlocked && (
        <div className="banner amber row" data-sound-blocked role="status">
          <span className="grow">
            {onPair
              ? 'The browser on the room computer blocked the sound. Click once on the slides there to hear it.'
              : 'The browser blocked the sound. Click once on the slides to hear it.'}
          </span>
        </div>
      )}
      {tvSilent && (
        <div className="banner amber row" data-tv-silent role="status">
          <span className="grow">
            The TV does not answer. It may have frozen: unplug the Chromecast and plug it in again. The show
            goes on here, and the TV takes it up at the same slide.
          </span>
        </div>
      )}
      {tvPlainer && !tvSilent && (
        <div className="banner row" data-tv-plainer>
          <span className="grow">
            Because a video plays behind or on it, the TV shows this slide without its animations.
          </span>
        </div>
      )}
      {tvLoops > 0 && !tvSilent && (
        <div className="banner row" data-tv-loops role="status">
          <span className="grow">
            {tvLoops === 1
              ? 'A moving background is being made ready for the TV. Until then it stands still there.'
              : `${tvLoops} moving backgrounds are being made ready for the TV. Until then they stand still there.`}
          </span>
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
                          {x.hidden && <span> · not in the arrangement</span>}
                        </h4>
                        <div>{tiles(x.tiles)}</div>
                      </div>
                    ))}
                  </section>
                );
              })}
            </div>
          ) : (
            <div
              className="presenter-slide"
              data-live-slide={slideId}
              onTouchStart={(e) => {
                const t = e.touches[0];
                swipeStart.current = e.touches.length === 1 && t ? { x: t.clientX, y: t.clientY } : undefined;
              }}
              onTouchEnd={(e) => {
                const from = swipeStart.current;
                swipeStart.current = undefined;
                const t = e.changedTouches[0];
                if (!from || !t) return;
                const dx = t.clientX - from.x;
                if (Math.abs(dx) > 60 && Math.abs(dx) > 2 * Math.abs(t.clientY - from.y)) {
                  controller()?.dispatch({ id: dx < 0 ? 'next' : 'prev' });
                }
              }}
            >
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
            <button type="button" className="pb-back" title="Back" onClick={act('prev')}>
              <Icon name="chevronLeft" size={16} />
              <span className="pb-label">Back</span>
            </button>
            <button type="button" className="primary next pb-next" title="Next" onClick={act('next')}>
              <span className="pb-label">Next</span>
              <Icon name="chevronRight" size={16} />
            </button>
            <div className="presenter-status">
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
              {nextPlays && (
                <span className="clicks" data-next-plays={nextPlays}>
                  <Icon name={nextPlays === 'video' ? 'video' : 'audio'} size={14} />
                  Next plays the {nextPlays}
                </span>
              )}
              <TypedNumber />
            </div>
            <button
              type="button"
              className={`pb-black${black ? ' words-off' : ''}`}
              aria-pressed={black}
              title={black ? 'Show the slide (B)' : "Black — the key B, or a clicker's blank button"}
              onClick={(e) => {
                e.currentTarget.blur();
                controller()?.dispatch({ id: 'toggleBlack' });
              }}
            >
              <Icon name={black ? 'monitor' : 'monitorOff'} size={16} />
              <span className="pb-label">{black ? 'Show the slide' : 'Black'}</span>
            </button>
            <button
              type="button"
              className={`pb-text${wordsOff ? ' words-off' : ''}`}
              aria-pressed={wordsOff}
              title={wordsOff ? 'Show text (W)' : 'Hide text (W)'}
              onClick={(e) => {
                e.currentTarget.blur();
                controller()?.dispatch({ id: 'toggleBlankText' });
              }}
            >
              <Icon name={wordsOff ? 'eye' : 'eyeOff'} size={16} />
              <span className="pb-label steady-label" data-widest="Show text">
                {wordsOff ? 'Show text' : 'Hide text'}
              </span>
            </button>
            <button
              type="button"
              className="pb-grid"
              aria-pressed={prefs.grid}
              title="All slides"
              onClick={(e) => {
                e.currentTarget.blur();
                setPref({ grid: !prefs.grid });
              }}
            >
              <Icon name="grid" size={16} />
              <span className="pb-label">All slides</span>
            </button>
            <button
              type="button"
              className="danger pb-end"
              title={practice ? 'End practice' : 'End show'}
              onClick={end}
            >
              <Icon name="stop" size={16} />
              <span className="pb-label">{practice ? 'End practice' : 'End show'}</span>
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
          {practice ? (
            <PracticeBar slideId={slideId}>
              <VideoLeft />
            </PracticeBar>
          ) : (
            <ShowClock>
              <VideoLeft />
              <ShowUpdate id={id} deck={deck} slide={slide} newer={newer} />
            </ShowClock>
          )}
          {prefs.grid && (
            <div className="presenter-previews">
              <figure>
                <figcaption>On screen{wordsOff && ' · Text hidden'}</figcaption>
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

/** A deck without what a save and a move to another folder change by themselves. */
const whatItIs = (p: Presentation): string =>
  JSON.stringify({ ...p, rev: 0, updatedAt: undefined, folderId: undefined });

/** The deck was changed since the show has it: **Update show**, and then when the slide on air changes too. */
function ShowUpdate(props: { id: string; deck?: Presentation; slide?: Slide; newer?: Slide }) {
  const { id, deck, slide, newer } = props;
  const saved = useLibrary((s) => s.data.presentations.find((p) => p.id === id));
  // A show made from a draft without the hub (design/43) has already what is saved later.
  const changed = useMemo(
    () => !!deck && !!saved && saved.rev !== deck.rev && whatItIs(saved) !== whatItIs(deck),
    [deck, saved],
  );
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
      {changed ? (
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
  useScreenOn();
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
      aria-label="Resize slide and notes panes"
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

const MOBILE_MEDIA = '(max-width: 760px)';
function useMobilePresenter(): boolean {
  const [narrow, setNarrow] = useState(
    () => thisIsPhone() || (typeof window !== 'undefined' && window.matchMedia(MOBILE_MEDIA).matches),
  );
  useEffect(() => {
    if (thisIsPhone() || typeof window === 'undefined') return;
    const mq = window.matchMedia(MOBILE_MEDIA);
    const update = () => setNarrow(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);
  return narrow;
}
