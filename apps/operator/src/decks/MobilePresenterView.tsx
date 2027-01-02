import { formatDuration, type Media, type Presentation, type Slide } from '@ordo/domain';
import { videoRemainingText } from '@ordo/renderer';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../components/Icons.tsx';
import { Menu } from '../components/Menu.tsx';
import { NoteText } from '../components/NoteText.tsx';
import { useHubNow } from '../hooks.ts';
import { formatTime } from '../i18n/index.ts';
import { chooseTv } from '../services/castShow.ts';
import { controller } from '../services/controller.ts';
import { reopen, showScreens, useShow } from '../services/show.ts';
import { useLibrary } from '../state/library.ts';
import { useLive } from '../state/live.ts';
import { useNextPlays } from '../state/mediaClick.ts';
import { MobilePracticeBar, MobilePracticeTotal, useScreenOn } from './PracticeClock.tsx';
import {
  type MobilePresenterFocus,
  type PresenterPrefs,
  readMobilePresenterFocus,
  saveMobilePresenterFocus,
  stepNotes,
} from './presenterPrefs.ts';
import { gridGroups } from './songGrid.ts';

export type MobilePresenterTab = MobilePresenterFocus | 'grid';

type CueItem = ReturnType<typeof useLive.getState>['state']['cues'][number];

const whatItIs = (p: Presentation): string =>
  JSON.stringify({ ...p, rev: 0, updatedAt: undefined, folderId: undefined });

/**
 * Mobile presenter view (<= 760px / phone):
 * - Fixed top bar (one-tap End, compact clock·elapsed, slide counter, ⋯ menu for Black / Hide text)
 * - In Practice, a fixed row below it: time left, this slide's time, Start over, Pause / Resume
 * - Non-shifting floating overlay pills for Cast/disconnect/update notices
 * - Fixed-height middle region with 3 views: Slides (remote), Notes (podium), and Grid (all slides)
 * - Fixed bottom region across all views: asymmetric Back (28%) / Next (72%) thumb dock ABOVE the 3-mode tab bar
 */
export function MobilePresenterView(props: {
  id: string;
  practice: boolean;
  onTv: boolean;
  onPair: boolean;
  windowClosed: boolean;
  /** The room computer has not been heard for a while. */
  pairAway: boolean;
  tvSilent: boolean;
  tvPlainer: boolean;
  tvLoops: number;
  deck?: Presentation;
  heldDeck?: Presentation;
  slides: Slide[];
  cues: CueItem[];
  all: CueItem[];
  at: number;
  live?: number;
  slideId?: string;
  slide?: Slide;
  newer?: Slide;
  onScreen?: Slide;
  next?: Slide;
  nextCue?: CueItem;
  later: CueItem[];
  clicks: number;
  made: number;
  byClick: boolean;
  black: boolean;
  wordsOff: boolean;
  media: (id: string) => Media | undefined;
  prefs: PresenterPrefs;
  setPref: (patch: Partial<PresenterPrefs>) => void;
  onEnd: () => void;
  onJump: (c: CueItem) => void;
  renderSlide: (slide: Slide, deck: Presentation, alt: string, width?: number) => React.ReactNode;
  renderGridSlide: (p: {
    slide: Slide;
    deck: Presentation;
    n: number;
    state: 'now' | 'next' | '';
    hidden: boolean;
    onPick: () => void;
  }) => React.ReactNode;
}) {
  const {
    id,
    practice,
    onTv,
    onPair,
    windowClosed,
    pairAway,
    tvSilent,
    tvPlainer,
    tvLoops,
    deck,
    heldDeck,
    slides,
    cues,
    all,
    at,
    live,
    slideId,
    slide,
    newer,
    onScreen,
    next,
    nextCue,
    later,
    clicks,
    made,
    byClick,
    black,
    wordsOff,
    prefs,
    setPref,
    onEnd,
    onJump,
    renderSlide,
    renderGridSlide,
  } = props;

  const [tab, setTab] = useState<MobilePresenterTab>(() => readMobilePresenterFocus());
  const [dismissed, setDismissed] = useState<string>();
  const swipeStart = useRef<{ x: number; y: number }>(undefined);

  const chooseTab = (nextTab: MobilePresenterTab) => {
    setTab(nextTab);
    if (nextTab === 'slides' || nextTab === 'notes') saveMobilePresenterFocus(nextTab);
  };

  // Deck-changed check for floating Update pill
  const saved = useLibrary((s) => s.data.presentations.find((p) => p.id === id));
  const changed = useMemo(
    () => !practice && !!deck && !!saved && saved.rev !== deck.rev && whatItIs(saved) !== whatItIs(deck),
    [practice, deck, saved],
  );
  const held = useLive((s) => s.state.held);
  const waits = useMemo(
    () => !practice && !!held && !!newer && JSON.stringify(slide) !== JSON.stringify(newer),
    [practice, held, slide, newer],
  );

  const soundBlocked = useShow((s) => !s.windowClosed && !!s.soundBlocked);
  const nextPlays = useNextPlays();

  // Floating status notice (highest priority first; never shifts layout)
  const notice:
    | {
        key: string;
        tone: 'amber' | 'info';
        text: string;
        action?: { label: string; onClick: () => void };
        dismissible?: boolean;
      }
    | undefined = useMemo(() => {
    if (windowClosed) {
      return {
        key: `closed:${onTv ? 'tv' : onPair ? 'pair' : 'win'}`,
        tone: 'amber',
        text: onTv
          ? 'TV disconnected. The show goes on here.'
          : onPair
            ? 'Room computer disconnected.'
            : 'Slide window was closed.',
        action: onPair
          ? undefined
          : {
              label: onTv ? 'Reconnect' : 'Reopen',
              onClick: () => {
                void (async () => {
                  if (onTv) return void (await chooseTv());
                  const ctl = controller();
                  if (ctl) reopen(ctl, await showScreens());
                })();
              },
            },
        dismissible: false,
      };
    }
    if (pairAway) {
      return {
        key: 'pair-away',
        tone: 'amber',
        text: 'Room computer can’t be reached. It catches up once the connection is back.',
        dismissible: false,
      };
    }
    if (tvSilent) {
      return {
        key: 'tv-silent',
        tone: 'amber',
        text: 'TV is not answering. Unplug and replug Chromecast to resume.',
        dismissible: true,
      };
    }
    if (changed) {
      return {
        key: `changed:${saved?.rev ?? 0}`,
        tone: 'info',
        text: 'Deck changed since this show started.',
        action: {
          label: 'Update',
          onClick: () => controller()?.updateShow(id),
        },
        dismissible: true,
      };
    }
    if (waits) {
      return {
        key: `waits:${slideId ?? ''}`,
        tone: 'info',
        text: 'Updated version ready for this slide.',
        action: {
          label: 'Show now',
          onClick: () => {
            const ctl = controller();
            if (!ctl) return;
            const item = useLive.getState().state.cues.filter((c) => c.kind === 'slide');
            const n = item.findIndex((c) => c.index === live) + 1;
            if (n) ctl.dispatch({ id: 'goToSlideItem', arg: n });
          },
        },
        dismissible: true,
      };
    }
    if (tvPlainer) {
      return {
        key: `plainer:${slideId ?? ''}`,
        tone: 'info',
        text: 'Animations paused on TV while video plays.',
        dismissible: true,
      };
    }
    if (soundBlocked) {
      return {
        key: 'sound',
        tone: 'amber',
        text: onPair
          ? 'The browser on the room computer blocked the sound. Click the slides there.'
          : 'The browser blocked the sound. Tap the slides once.',
        dismissible: true,
      };
    }
    if (tvLoops > 0) {
      return {
        key: `loops:${tvLoops}`,
        tone: 'info',
        text:
          tvLoops === 1
            ? 'Preparing moving background for TV…'
            : `Preparing ${tvLoops} moving backgrounds for TV…`,
        dismissible: true,
      };
    }
    return undefined;
  }, [
    windowClosed,
    onTv,
    onPair,
    pairAway,
    tvSilent,
    changed,
    saved?.rev,
    id,
    waits,
    slideId,
    live,
    tvPlainer,
    tvLoops,
    soundBlocked,
  ]);

  const showNotice = notice && (!notice.dismissible || dismissed !== notice.key);
  const screenBadge = black ? 'BLACK' : wordsOff ? 'TEXT HIDDEN' : '';
  const nextIndex = nextCue ? all.findIndex((c) => c.index === nextCue.index) : -1;
  const nextNumLabel = nextPlays
    ? `Plays the ${nextPlays}`
    : byClick
      ? `Click ${made + 1} of ${clicks}`
      : nextIndex >= 0
        ? `Slide ${nextIndex + 1}`
        : 'Last slide';

  const swipeHandlers = {
    onTouchStart: (e: React.TouchEvent<HTMLDivElement>) => {
      const t = e.touches[0];
      swipeStart.current = e.touches.length === 1 && t ? { x: t.clientX, y: t.clientY } : undefined;
    },
    onTouchEnd: (e: React.TouchEvent<HTMLDivElement>) => {
      const from = swipeStart.current;
      swipeStart.current = undefined;
      const t = e.changedTouches[0];
      if (!from || !t) return;
      const dx = t.clientX - from.x;
      if (Math.abs(dx) > 60 && Math.abs(dx) > 2 * Math.abs(t.clientY - from.y)) {
        controller()?.dispatch({ id: dx < 0 ? 'next' : 'prev' });
      }
    },
  };

  const act = (a: 'next' | 'prev') => (e: React.MouseEvent<HTMLButtonElement>) => {
    e.currentTarget.blur();
    controller()?.dispatch({ id: a });
  };

  const activeDeck = heldDeck ?? deck;

  return (
    <div className="m-presenter" data-mobile-presenter={tab}>
      {/* Fixed top bar: one-tap End | compact clock·elapsed | slide count + ⋯ screen menu */}
      <header className="mp-top">
        <button
          type="button"
          className="mp-end"
          aria-label={practice ? 'End practice' : 'End show'}
          onClick={onEnd}
        >
          <Icon name="stop" size={14} />
          <span>End</span>
        </button>

        {practice ? <MobilePracticeTotal /> : <MobileClock />}

        <div className="mp-top-right">
          <span className="mp-count" data-count>
            {`${at < 0 ? '–' : at + 1} / ${all.length}`}
          </span>
          <Menu
            label="Screen options"
            icon="moreHorizontal"
            align="right"
            on={black || wordsOff}
            items={[
              {
                label: 'Black screen',
                checked: black,
                toggle: true,
                onSelect: () => controller()?.dispatch({ id: 'toggleBlack' }),
              },
              {
                label: 'Hide text',
                checked: wordsOff,
                toggle: true,
                onSelect: () => controller()?.dispatch({ id: 'toggleBlankText' }),
              },
            ]}
          />
        </div>
      </header>

      {practice && (
        <MobilePracticeBar slideId={slideId}>
          <MobileVideoLeft />
        </MobilePracticeBar>
      )}

      {/* Non-shifting floating notice overlay */}
      {showNotice && (
        <div
          className={`mp-float ${notice.tone === 'amber' ? 'amber' : ''}`}
          role="status"
          data-window-closed={windowClosed ? '' : undefined}
          data-pair-away={pairAway ? '' : undefined}
          data-tv-silent={tvSilent ? '' : undefined}
          data-tv-plainer={tvPlainer && !tvSilent ? '' : undefined}
          data-tv-loops={tvLoops > 0 && !tvSilent ? '' : undefined}
        >
          <span className="mp-float-text">{notice.text}</span>
          {notice.action && (
            <button type="button" className="primary small" onClick={notice.action.onClick}>
              {notice.action.label}
            </button>
          )}
          {notice.dismissible && (
            <button
              type="button"
              className="ghost mp-float-close"
              aria-label="Dismiss notice"
              onClick={() => setDismissed(notice.key)}
            >
              <Icon name="close" size={16} />
            </button>
          )}
        </div>
      )}

      {/* Fixed-height middle region (zero shift between slides) */}
      <main className="mp-body">
        {tab === 'slides' && (
          <div className="mp-view-slides">
            <div className="mp-section">
              <div className="mp-label-row">
                <span className="mp-label">On screen</span>
                <div className="mp-label-tags">
                  {clicks > 0 && (
                    <span className="mp-build-tag" data-clicks={`${made}/${clicks}`}>
                      click {made} of {clicks}
                    </span>
                  )}
                  {screenBadge && <span className="mp-state-tag">{screenBadge}</span>}
                </div>
              </div>
              <div className="mp-slide-lg slide-pic" data-live-slide={slideId} {...swipeHandlers}>
                {onScreen && activeDeck ? (
                  renderSlide(onScreen, activeDeck, 'The slide on screen', 1280)
                ) : (
                  <span className="ph" />
                )}
              </div>
            </div>

            <div className="mp-section">
              <div className="mp-label-row">
                <span className="mp-label accent">{byClick ? 'Next click' : 'Next'}</span>
                <span className="mp-sub-label">{nextNumLabel}</span>
              </div>
              <div className="mp-next-strip">
                <span className="slide-pic mp-next-primary" data-next-slide={next?.id ?? ''}>
                  {next && deck ? (
                    renderSlide(next, deck, byClick ? 'After the next click' : 'The next slide', 640)
                  ) : (
                    <span className="last">Last slide</span>
                  )}
                </span>
                {later.slice(0, 2).map((c) => {
                  const s = slides.find((x) => x.id === c.slideId);
                  return (
                    s &&
                    deck && (
                      <span key={c.index} className="slide-pic mp-next-later">
                        {renderSlide(s, deck, '', 480)}
                      </span>
                    )
                  );
                })}
              </div>
            </div>

            <section className="mp-notes-peek" aria-label="Notes preview">
              <div className="mp-label-row">
                <span className="mp-label">Notes</span>
                <button type="button" className="mp-expand" onClick={() => chooseTab('notes')}>
                  Expand →
                </button>
              </div>
              <div className="mp-notes-peek-body">
                {slide?.notes?.trim() ? (
                  <NoteText key={slide.id} notes={slide.notes} highlights />
                ) : (
                  <span className="muted">No notes on this slide.</span>
                )}
              </div>
            </section>
          </div>
        )}

        {tab === 'notes' && (
          <div className="mp-view-notes">
            <div className="mp-podium-pair">
              <div className="mp-pair-now">
                <div className="mp-label-row">
                  <span className="mp-label">On screen</span>
                  {clicks > 0 && (
                    <span className="mp-build-tag" data-clicks={`${made}/${clicks}`}>
                      {made}/{clicks}
                    </span>
                  )}
                </div>
                <div className="slide-pic" data-live-slide={slideId} {...swipeHandlers}>
                  {onScreen && activeDeck ? (
                    renderSlide(onScreen, activeDeck, 'The slide on screen', 640)
                  ) : (
                    <span className="ph" />
                  )}
                </div>
              </div>
              <div className="mp-pair-next">
                <div className="mp-label-row">
                  <span className="mp-label accent">{byClick ? 'Next click' : 'Next'}</span>
                  {screenBadge && <span className="mp-state-tag">{screenBadge}</span>}
                </div>
                <span className="slide-pic mp-next-primary" data-next-slide={next?.id ?? ''}>
                  {next && deck ? (
                    renderSlide(next, deck, byClick ? 'After the next click' : 'The next slide', 640)
                  ) : (
                    <span className="last">Last slide</span>
                  )}
                </span>
              </div>
            </div>

            <section className="mp-notes-full" aria-label="Notes">
              <header className="mp-notes-head">
                <span className="mp-label">Speaker notes</span>
                <div className="mp-font-btns">
                  {([-1, 1] as const).map((step) => (
                    <button
                      key={step}
                      type="button"
                      aria-label={step < 0 ? 'Smaller notes' : 'Larger notes'}
                      aria-disabled={stepNotes(prefs.notes, step) === prefs.notes || undefined}
                      onClick={(e) => {
                        e.currentTarget.blur();
                        setPref({ notes: stepNotes(prefs.notes, step) });
                      }}
                    >
                      {step < 0 ? 'A−' : 'A+'}
                    </button>
                  ))}
                </div>
              </header>
              <div className="mp-notes-scroll" style={{ fontSize: prefs.notes }}>
                {slide?.notes?.trim() ? (
                  <NoteText key={slide.id} notes={slide.notes} highlights />
                ) : (
                  <span className="muted">No notes on this slide.</span>
                )}
              </div>
            </section>
          </div>
        )}

        {tab === 'grid' && deck && (
          <div className="mp-view-grid">
            <div className="presenter-grid mp-grid">
              {gridGroups(cues, slides).map((g) => {
                const tiles = (of: typeof g.tiles) =>
                  of.map(({ cue: c, slide: s, n }) =>
                    renderGridSlide({
                      slide: s,
                      deck,
                      n,
                      hidden: !!c.hidden,
                      state: c.index === live ? 'now' : c.index === nextCue?.index ? 'next' : '',
                      onPick: () => onJump(c),
                    }),
                  );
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
          </div>
        )}
      </main>

      {/* Fixed bottom region: Back/Next thumb dock ABOVE the 3-mode bottom tab bar */}
      <footer className="mp-foot">
        <div className="mp-dock">
          <button type="button" className="mp-back" aria-label="Back" onClick={act('prev')}>
            <Icon name="chevronLeft" size={18} />
            <span>Back</span>
          </button>
          <button type="button" className="primary mp-next" aria-label="Next" onClick={act('next')}>
            <span>{byClick ? `Next · ${made + 1}/${clicks}` : 'Next'}</span>
            <Icon name="chevronRight" size={20} />
          </button>
        </div>

        <div className="mp-tabs" role="tablist" aria-label="Presenter view mode">
          {(
            [
              ['slides', 'Slides'],
              ['notes', 'Notes'],
              ['grid', 'Grid'],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={tab === value}
              className={tab === value ? 'on' : undefined}
              onClick={() => chooseTab(value)}
            >
              {label}
            </button>
          ))}
        </div>
      </footer>
    </div>
  );
}

/** What is left of a playing video. */
function MobileVideoLeft() {
  const state = useLive((s) => s.state);
  const left = videoRemainingText(state, useHubNow(250));
  if (!left) return null;
  return (
    <span className="mp-video" data-video-left>
      <Icon name="play" size={12} />
      {left}
    </span>
  );
}

/** Compact clock + elapsed time (and video remaining if playing), keeping screen awake via Wake Lock. */
function MobileClock() {
  useScreenOn();
  const startedAt = useShow((s) => s.startedAt);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>;
    const tick = () => {
      const at = Date.now();
      setNow(at);
      t = setTimeout(tick, 1000 - ((((at - (startedAt ?? 0)) % 1000) + 1000) % 1000));
    };
    tick();
    return () => clearTimeout(t);
  }, [startedAt]);

  return (
    <div className="mp-clock" aria-label="Time">
      <time data-clock>{formatTime(now)}</time>
      {startedAt !== undefined && (
        <>
          <span className="mp-dot" aria-hidden="true">
            ·
          </span>
          <span className="mp-elapsed" data-elapsed>
            {formatDuration(Math.max(0, now - startedAt))}
          </span>
        </>
      )}
      <MobileVideoLeft />
    </div>
  );
}
