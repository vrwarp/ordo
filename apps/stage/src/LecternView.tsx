import { formatStageNotesPlain, parseStageNoteLine } from '@ordo/domain';
import { Fragment, useEffect, useRef, useState } from 'react';
import { type ShownMessage, stageParagraphs } from './model.ts';
import type { LecternSlide, StageView } from './protocol.ts';

type LecternTheme = 'dark' | 'paper' | 'light';
type LecternFlow = 'slide' | 'manuscript';

const LS_FONT = 'ordo.lectern.fontPx';
const LS_THEME = 'ordo.lectern.theme';
const LS_FLOW = 'ordo.lectern.flow';
const FONT_MIN = 18;
const FONT_MAX = 56;

function readStored<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    if (v && (allowed as readonly string[]).includes(v)) return v as T;
  } catch {
    /* private mode */
  }
  return fallback;
}

function readFontPx(): number {
  try {
    const n = Number(localStorage.getItem(LS_FONT));
    if (Number.isFinite(n) && n >= FONT_MIN && n <= FONT_MAX) return n;
  } catch {
    /* private mode */
  }
  return 30;
}

export function FormattedNotes(props: { text: string; className?: string }) {
  return (
    <div className={props.className ?? 'notes-text'}>
      {stageParagraphs(props.text).map((p, i) => {
        const parsed = parseStageNoteLine(p);
        if (parsed.plain) {
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: positional paragraphs
            <Fragment key={i}>
              {i > 0 ? '\n' : null}
              <div className="para" dir="auto">
                {p}
              </div>
            </Fragment>
          );
        }
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: positional paragraphs
          <Fragment key={i}>
            {i > 0 ? '\n' : null}
            <div className={parsed.bullet ? 'para note-bullet' : 'para'} dir="auto">
              {parsed.bullet ? <span className="note-dot">{'• '}</span> : null}
              {parsed.tokens.map((tok, k) => {
                if (tok.kind === 'highlight') {
                  return (
                    // biome-ignore lint/suspicious/noArrayIndexKey: positional tokens
                    <strong key={k} className="note-hl">
                      {tok.text}
                    </strong>
                  );
                }
                if (tok.kind === 'cue') {
                  return (
                    // biome-ignore lint/suspicious/noArrayIndexKey: positional tokens
                    <span key={k} className="note-cue">
                      {tok.text}
                    </span>
                  );
                }
                // biome-ignore lint/suspicious/noArrayIndexKey: positional tokens
                return <Fragment key={k}>{tok.text}</Fragment>;
              })}
            </div>
          </Fragment>
        );
      })}
    </div>
  );
}

/** An arrow beside a button's word (the stage app has no icon set). */
function Chevron(props: { to: 'left' | 'right' }) {
  return (
    <svg className="lectern-chevron" viewBox="0 0 20 20" aria-hidden="true">
      <path d={props.to === 'left' ? 'M12.5 5l-5 5 5 5' : 'M7.5 5l5 5-5 5'} />
    </svg>
  );
}

/** Full screen only when the reader asks (main.tsx never forces it on this page); absent where it cannot work. */
function FullScreenButton() {
  const [on, setOn] = useState(() => !!document.fullscreenElement);
  useEffect(() => {
    const sync = () => setOn(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);
  if (!document.fullscreenEnabled) return null;
  return (
    <button
      type="button"
      className={`lectern-btn${on ? ' on' : ''}`}
      aria-pressed={on}
      onClick={() =>
        void (on ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(
          () => undefined,
        )
      }
    >
      Full screen
    </button>
  );
}

const NO_NOTES = 'No speaker notes on this slide.';
const NO_WORDS = '(no text on this slide)';

export default function LecternView(props: {
  view: StageView;
  shownMessages: ShownMessage[];
  linkDown: boolean;
  onExitLectern: () => void;
}) {
  const { view: v, shownMessages, linkDown, onExitLectern } = props;
  const slides: LecternSlide[] = v.lecternSlides ?? [];
  // By cue, not by slide: a chorus that comes back is the same slide again.
  const liveIndex = slides.findIndex((s) => s.cueIndex === v.activeCueIndex);

  const [theme, setTheme] = useState<LecternTheme>(() =>
    readStored(LS_THEME, ['dark', 'paper', 'light'] as const, 'dark'),
  );
  const [flow, setFlow] = useState<LecternFlow>(() =>
    readStored(LS_FLOW, ['slide', 'manuscript'] as const, 'slide'),
  );
  const [fontPx, setFontPx] = useState<number>(readFontPx);
  const [followLive, setFollowLive] = useState(true);
  const [peekIndex, setPeekIndex] = useState(0);
  const bodyRef = useRef<HTMLDivElement>(null);
  const liveCardRef = useRef<HTMLElement>(null);

  // Keep peekIndex synced when following live
  useEffect(() => {
    if (followLive && liveIndex >= 0) {
      setPeekIndex(liveIndex);
    }
  }, [followLive, liveIndex]);

  // Scroll smoothly when the live slide changes while following live
  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll on a new live slide or flow change
  useEffect(() => {
    if (!followLive) return;
    if (flow === 'manuscript' && liveCardRef.current) {
      liveCardRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else if (bodyRef.current) {
      bodyRef.current.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [v.activeCueIndex, followLive, flow]);

  const changeFont = (delta: number) => {
    setFontPx((prev) => {
      const next = Math.max(FONT_MIN, Math.min(FONT_MAX, prev + delta));
      try {
        localStorage.setItem(LS_FONT, String(next));
      } catch {
        /* private mode */
      }
      return next;
    });
  };

  const chooseTheme = (t: LecternTheme) => {
    setTheme(t);
    try {
      localStorage.setItem(LS_THEME, t);
    } catch {
      /* private mode */
    }
  };

  const chooseFlow = (f: LecternFlow) => {
    setFlow(f);
    try {
      localStorage.setItem(LS_FLOW, f);
    } catch {
      /* private mode */
    }
  };

  const shownIdx = followLive ? Math.max(0, liveIndex) : Math.min(peekIndex, Math.max(0, slides.length - 1));
  const activeSlide = slides[shownIdx];
  const nextSlide = slides[shownIdx + 1];
  const atLive = liveIndex >= 0 && shownIdx === liveIndex;
  // What follows the live slide in the service is not what follows a slide the reader only looks at.
  const upNext = nextSlide
    ? {
        label: `Up next · Slide ${nextSlide.number}`,
        text: nextSlide.text || NO_WORDS,
        notes: nextSlide.notes,
      }
    : v.next && (atLive || !slides.length)
      ? { label: v.next.label ?? 'Up next', text: v.next.text, notes: v.nextNotes }
      : null;

  const stepPeek = (delta: number) => {
    if (!slides.length) return;
    const target = Math.max(0, Math.min(slides.length - 1, shownIdx + delta));
    setPeekIndex(target);
    setFollowLive(target === liveIndex);
    bodyRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const activeWhispers = shownMessages.filter((m) => m.phase === 'in');

  return (
    <div className={`lectern lectern-${theme}`} data-lectern-view data-lectern-theme={theme}>
      {/* Clock, timers and controls */}
      <header className="lectern-hdr">
        <div className="lectern-telemetry">
          {v.clock ? <span className="lectern-clock">{v.clock}</span> : null}
          {v.elapsed ? (
            <span
              className={`lectern-timer ${v.elapsed.tone ? `stage-timer ${v.elapsed.tone}` : 'elapsed'}${v.elapsed.running ? '' : ' dim'}`}
            >
              {v.elapsed.label ? <small>{v.elapsed.label}</small> : null} {v.elapsed.value}
            </span>
          ) : null}
          {v.countdown ? (
            <span className={`lectern-timer countdown${v.countdown.overdue ? ' overdue' : ''}`}>
              <small>{v.countdown.label}</small> {v.countdown.value}
            </span>
          ) : null}
          {(v.bus === 'none' || linkDown) && (
            <span className="lectern-offline" title="Not connected to the hub">
              Offline
            </span>
          )}
        </div>

        <div className="lectern-controls">
          <button
            type="button"
            className={`lectern-btn${followLive ? ' on' : ' lectern-return-live'}`}
            aria-pressed={followLive}
            onClick={() => setFollowLive((x) => !x)}
            title={
              followLive
                ? 'This page follows the live slide. Press to stay on one slide.'
                : 'Go back to the live slide and follow it.'
            }
          >
            Follow live
          </button>

          <div className="lectern-seg" role="group" aria-label="Which notes to show">
            <button
              type="button"
              className={flow === 'slide' ? 'on' : ''}
              onClick={() => chooseFlow('slide')}
            >
              Current slide
            </button>
            <button
              type="button"
              className={flow === 'manuscript' ? 'on' : ''}
              onClick={() => chooseFlow('manuscript')}
            >
              All notes
            </button>
          </div>

          <div className="lectern-seg" role="group" aria-label="Text size">
            <button
              type="button"
              aria-label="Smaller text"
              title="Smaller text"
              disabled={fontPx <= FONT_MIN}
              onClick={() => changeFont(-4)}
            >
              A−
            </button>
            <span className="lectern-px" title="Text size">
              {fontPx} px
            </span>
            <button
              type="button"
              aria-label="Larger text"
              title="Larger text"
              disabled={fontPx >= FONT_MAX}
              onClick={() => changeFont(4)}
            >
              A+
            </button>
          </div>

          <div className="lectern-seg" role="group" aria-label="Page colors">
            <button
              type="button"
              className={theme === 'dark' ? 'on' : ''}
              onClick={() => chooseTheme('dark')}
            >
              Dark
            </button>
            <button
              type="button"
              className={theme === 'paper' ? 'on' : ''}
              onClick={() => chooseTheme('paper')}
            >
              Paper
            </button>
            <button
              type="button"
              className={theme === 'light' ? 'on' : ''}
              onClick={() => chooseTheme('light')}
            >
              Light
            </button>
          </div>

          <FullScreenButton />

          <button
            type="button"
            className="lectern-btn"
            onClick={onExitLectern}
            title="Show the stage screen in this window."
          >
            Stage screen
          </button>
        </div>
      </header>

      {/* Stage messages */}
      {activeWhispers.length > 0 && (
        <div className="lectern-whispers" role="status" aria-live="assertive">
          {activeWhispers.map((m) => (
            <div key={m.id} className="lectern-whisper-pill">
              <span className="lectern-whisper-tag">Message</span>
              <span>{m.text}</span>
            </div>
          ))}
        </div>
      )}

      {/* Look at another slide without changing the live one */}
      {slides.length > 0 && (
        <nav className="lectern-stepper" aria-label="Look at another slide">
          <button
            type="button"
            className="lectern-step-btn"
            disabled={shownIdx <= 0}
            onClick={() => stepPeek(-1)}
          >
            <Chevron to="left" />
            Peek back
          </button>
          <div className="lectern-step-meta">
            <strong>{v.presentationTitle ?? 'Presentation'}</strong>
            <span>
              Slide {shownIdx + 1} of {slides.length}
              {activeSlide?.section ? ` · ${activeSlide.section}` : ''}
              {!atLive && liveIndex >= 0 ? ` (live: slide ${liveIndex + 1})` : ''}
            </span>
          </div>
          <button
            type="button"
            className="lectern-step-btn"
            disabled={shownIdx >= slides.length - 1}
            onClick={() => stepPeek(1)}
          >
            Peek ahead
            <Chevron to="right" />
          </button>
        </nav>
      )}

      {/* The notes, scrollable */}
      <main ref={bodyRef} className="lectern-body" style={{ fontSize: `${fontPx}px` }}>
        {!slides.length && !v.current && !v.notes ? (
          <div className="lectern-empty">
            Nothing is on the screens. When a slide comes on, its text and your speaker notes appear here.
          </div>
        ) : flow === 'manuscript' && slides.length > 0 ? (
          <div className="lectern-manuscript" data-lectern-manuscript>
            {slides.map((sl, idx) => {
              const isLive = idx === liveIndex;
              return (
                <article
                  key={sl.cueIndex}
                  ref={isLive ? liveCardRef : undefined}
                  className={`lectern-card${isLive ? ' is-live' : ''}`}
                  onClick={() => {
                    setPeekIndex(idx);
                    if (idx !== liveIndex) setFollowLive(false);
                  }}
                >
                  <div className="lectern-card-head">
                    <span className="lectern-badge">
                      {isLive ? (v.audienceBlank ? 'Audience blank · ' : 'On screen now · ') : ''}Slide{' '}
                      {sl.number}
                      {sl.section ? ` · ${sl.section}` : ''}
                    </span>
                    {sl.text ? (
                      <span className="lectern-slide-excerpt">{sl.text.replace(/\n+/g, ' · ')}</span>
                    ) : null}
                  </div>
                  {sl.notes ? (
                    <FormattedNotes text={sl.notes} className="lectern-notes" />
                  ) : (
                    <p className="lectern-no-notes">{NO_NOTES}</p>
                  )}
                </article>
              );
            })}
          </div>
        ) : (
          <div className="lectern-single">
            {/* The slide's words */}
            {(activeSlide || v.current?.text) && (
              <section className="lectern-onscreen-ref">
                <div className="lectern-ref-label">
                  {activeSlide && !atLive
                    ? liveIndex >= 0
                      ? `Looking at slide ${activeSlide.number} · slide ${liveIndex + 1} is live`
                      : `Slide ${activeSlide.number} · not on the screens yet`
                    : v.audienceBlank
                      ? 'Audience blank · they don’t see this text'
                      : 'On the audience screen now'}
                </div>
                <div className="lectern-ref-text" dir="auto">
                  {(activeSlide ? activeSlide.text : v.current?.text) || NO_WORDS}
                </div>
              </section>
            )}

            {/* The slide's notes */}
            <section className="lectern-primary-notes" data-lectern-notes>
              {(activeSlide ? activeSlide.notes : v.notes) ? (
                <FormattedNotes
                  text={(activeSlide ? activeSlide.notes : v.notes) ?? ''}
                  className="lectern-notes"
                />
              ) : (
                <p className="lectern-no-notes">{NO_NOTES}</p>
              )}
            </section>

            {/* What comes next */}
            {upNext && (
              <section className="lectern-upnext">
                <div className="lectern-ref-label">{upNext.label}</div>
                {upNext.text && (
                  <div className="lectern-upnext-slide" dir="auto">
                    {upNext.text}
                  </div>
                )}
                {upNext.notes && (
                  <div className="lectern-upnext-notes" dir="auto">
                    {formatStageNotesPlain(upNext.notes).slice(0, 280)}
                  </div>
                )}
              </section>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
