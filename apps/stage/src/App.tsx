import { hubNow } from '@ordo/client';
import {
  parseStageNoteLine,
  type PropBox,
  rgbaCss,
  STAGE_TIMER_COLORS,
  type StageTimerTone,
  type TextStyle,
} from '@ordo/domain';
import {
  type CSSProperties,
  Fragment,
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { Following } from './Following.tsx';
import type { StageHost } from './host.ts';
import {
  boxCss,
  MESSAGE_FADE_MS,
  reconcileMessages,
  type ShownMessage,
  type StageText,
  paragraphDirs,
  stageParagraphs,
  textCss,
} from './model.ts';

const LecternView = lazy(() => import('./LecternView.tsx'));

function initialLecternMode(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return new URLSearchParams(window.location.search).get('view') === 'lectern';
  } catch {
    return false;
  }
}

/** Scale the 1920x1080 logical stage to fit the window, letterboxed. */
function useStageScale(): number {
  const [scale, setScale] = useState(1);
  useEffect(() => {
    const update = () => setScale(Math.min(window.innerWidth / 1920, window.innerHeight / 1080));
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);
  return scale;
}

/**
 * Shrink the text inside `ref` until it fits its box (down to 40 % of the style size). Re-runs when the
 * text, the base size or the loaded fonts change.
 */
function useFitText(ref: React.RefObject<HTMLDivElement | null>, baseSize: number, key: string) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` changes whenever the content or fonts change
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const inner = el.firstElementChild as HTMLElement | null;
    if (!inner) return;
    let lo = Math.max(8, Math.floor(baseSize * 0.4));
    let hi = baseSize;
    inner.style.fontSize = `${hi}px`;
    if (inner.scrollHeight <= el.clientHeight + 1 && inner.scrollWidth <= el.clientWidth + 1) return;
    // Binary search on whole pixels.
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      inner.style.fontSize = `${mid}px`;
      if (inner.scrollHeight <= el.clientHeight + 1 && inner.scrollWidth <= el.clientWidth + 1) lo = mid;
      else hi = mid - 1;
    }
    inner.style.fontSize = `${lo}px`;
  }, [ref, baseSize, key]);
}

/**
 * Stage text drawn paragraph by paragraph (design/27 §6 "Bands, stage and readable text"): each paragraph
 * is its own block with `dir="auto"` and `unicode-bidi: plaintext` (styles.css `.para`), so it takes its
 * direction from its own first strong character whatever the look's style says; a paragraph the slide marks right to
 * left (0.16.0 SO-4) is `dir="rtl"` with `unicode-bidi: isolate` (`.para[dir="rtl"]`). A '\n' between the blocks
 * keeps the text content as the text (collapsed between blocks, so it draws no extra line).
 */
export function Paragraphs(props: {
  text: string;
  className?: string;
  richNotes?: boolean;
  /** 0.16.0 SO-4: the slide's explicit right-to-left paragraphs (`StageText.rtl`). */
  rtl?: readonly boolean[];
}) {
  const dirs = paragraphDirs(props.text, props.rtl);
  return (
    <div className={props.className}>
      {stageParagraphs(props.text).map((p, i) => {
        if (props.richNotes) {
          const parsed = parseStageNoteLine(p);
          if (!parsed.plain) {
            return (
              // biome-ignore lint/suspicious/noArrayIndexKey: paragraphs are positional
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
          }
        }
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: paragraphs are positional
          <Fragment key={i}>
            {i > 0 ? '\n' : null}
            <div className="para" dir={dirs[i] ?? 'auto'}>
              {p}
            </div>
          </Fragment>
        );
      })}
    </div>
  );
}

export function TextRegion(props: {
  box: { x: number; y: number; w: number; h: number; rotation: number };
  style: TextStyle;
  text: StageText | null;
  section?: TextStyle | null;
  fontsVersion: number;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const t = props.text;
  useFitText(
    ref,
    props.style.fontSizePx,
    `${t?.text}|${t?.label}|${t?.position}|${props.box.w}x${props.box.h}|${props.fontsVersion}`,
  );
  const css = textCss(props.style);
  const { justifyContent, padding, background, borderRadius, ...font } = css;
  const outer: CSSProperties = {
    ...boxCss(props.box),
    justifyContent: justifyContent as string,
    padding: padding as string,
    background: background as string | undefined,
    borderRadius: borderRadius as string | undefined,
  };
  return (
    <div ref={ref} className={`region ${props.className ?? ''}`} style={outer}>
      <div className="region-inner" style={font as CSSProperties}>
        {t?.label && props.section ? (
          <div className="kicker" style={kickerCss(props.section)}>
            {t.label}
            {t.position ? <span className="pos">{t.position}</span> : null}
          </div>
        ) : null}
        {t?.text ? <Paragraphs className="lyrics" text={t.text} rtl={t.rtl} /> : null}
      </div>
    </div>
  );
}

function kickerCss(style: TextStyle): CSSProperties {
  return {
    fontFamily: `"${style.fontFamily}", Inter, system-ui, sans-serif`,
    fontWeight: style.fontWeight,
    // Relative to the region's (fitted) font size so the kicker shrinks with the lyrics.
    fontSize: '0.5em',
    color: rgbaCss(style.color),
    letterSpacing: '0.04em',
  };
}

/**
 * The live slide's speaker notes (`PropsRule.notes`, design/27 §11 item 13), in their box, which
 * the layout keeps off the current lyrics. Long notes are cut to the box, never shrunk: their start stays
 * in view whatever the vertical alignment (`safe`), and the last line fades out when something is cut.
 */
export function NotesRegion(props: {
  prop: PropBox;
  text: string;
  fontsVersion: number;
  scrollable?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const { justifyContent, padding, background, borderRadius, ...font } = textCss(props.prop);
  const sig = `${props.text}|${props.fontsVersion}|${props.scrollable ? '1' : '0'}|${JSON.stringify(props.prop)}`;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `sig` changes whenever the text, box or fonts do
  useLayoutEffect(() => {
    const clip = ref.current;
    const inner = clip?.firstElementChild as HTMLElement | null;
    if (!clip || !inner) return;
    if (props.scrollable) {
      clip.dataset.cut = '';
      return;
    }
    clip.dataset.cut = inner.scrollHeight > clip.clientHeight + 1 ? '1' : '';
  }, [sig]);
  const outer: CSSProperties = {
    ...boxCss(props.prop.box),
    padding: padding as string,
    background: background as string | undefined,
    borderRadius: borderRadius as string | undefined,
  };
  return (
    <div className={`region notes${props.scrollable ? ' notes-scrollable' : ''}`} style={outer}>
      <div
        ref={ref}
        className="notes-clip"
        style={{ ...(font as CSSProperties), justifyContent: `safe ${justifyContent as string}` }}
      >
        <Paragraphs className="notes-text" text={props.text} richNotes />
      </div>
    </div>
  );
}

/** The box in the colour of the speaker's timer: nothing else about it changes. */
function toned(prop: PropBox, tone: StageTimerTone | undefined): PropBox {
  const color = tone && STAGE_TIMER_COLORS[tone];
  return color ? { ...prop, color } : prop;
}

function PropText(props: { prop: PropBox; children: React.ReactNode; className?: string; dim?: boolean }) {
  const css = textCss(props.prop);
  return (
    <div
      className={`region prop ${props.className ?? ''}`}
      style={{ ...boxCss(props.prop.box), ...(css as CSSProperties), opacity: props.dim ? 0.6 : 1 }}
    >
      <div className="prop-inner">{props.children}</div>
    </div>
  );
}

function Messages(props: { prop: PropBox; shown: ShownMessage[] }) {
  const { justifyContent: _j, padding, background, borderRadius, ...font } = textCss(props.prop);
  const card: CSSProperties = {
    ...(font as CSSProperties),
    padding: padding as string,
    background: background as string | undefined,
    borderRadius: borderRadius as string | undefined,
  };
  // Newest first, stacked from the bottom of the box; overflow drops the oldest.
  return (
    <div className="region messages" style={boxCss(props.prop.box)}>
      {props.shown.map((m) => (
        <MessageCard key={m.id} m={m} style={card} />
      ))}
    </div>
  );
}

function MessageCard(props: { m: ShownMessage; style: CSSProperties }) {
  // Start transparent, then fade to the phase's opacity on the next frame (CSS transition, 1 s).
  const [entered, setEntered] = useState(false);
  useEffect(() => {
    const r = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(r);
  }, []);
  const opacity = props.m.phase === 'out' || !entered ? 0 : 1;
  return (
    <div
      className="message"
      dir="auto"
      style={{ ...props.style, opacity, transitionDuration: `${MESSAGE_FADE_MS}ms` }}
    >
      {props.m.text}
    </div>
  );
}

/**
 * The stage, drawn from the view model the link worker posts (design/16, design/25). Nothing here reads
 * the live state: text, timers and the clock arrive computed; only layout fitting and message fades run
 * on this thread.
 */
export function App(props: { host: StageHost }) {
  const h = props.host;
  const snap = useSyncExternalStore(h.subscribe, h.getSnapshot);
  const scale = useStageScale();
  const v = snap.view;
  const { layout } = v;

  const [lectern, setLectern] = useState(initialLecternMode);
  const [hudAwake, setHudAwake] = useState(false);
  const [notesZoom, setNotesZoom] = useState(1);
  const [notesScroll, setNotesScroll] = useState(false);
  const hudTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const setLecternMode = (on: boolean) => {
    setLectern(on);
    try {
      const url = new URL(window.location.href);
      if (on) url.searchParams.set('view', 'lectern');
      else url.searchParams.delete('view');
      window.history.replaceState(null, '', url.toString());
    } catch {
      /* ignore */
    }
  };

  const wakeHud = () => {
    setHudAwake(true);
    clearTimeout(hudTimer.current);
    hudTimer.current = setTimeout(() => setHudAwake(false), 4000);
  };

  useEffect(() => () => clearTimeout(hudTimer.current), []);

  // Messages: reconcile with the active list so new ones fade in and removed ones fade out.
  const [shownMsgs, setShownMsgs] = useState<ShownMessage[]>([]);
  const activeSig = v.messages.map((m) => `${m.id}:${m.text}`).join('|');
  const [fadeTick, setFadeTick] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: activeSig captures the active list
  useEffect(() => {
    setShownMsgs((prev) => {
      const nextList = reconcileMessages(prev, v.messages, hubNow());
      const same = nextList.length === prev.length && nextList.every((m, i) => m === prev[i]);
      return same ? prev : nextList;
    });
  }, [activeSig, fadeTick]);
  // Drop faded-out messages once their fade has run.
  useEffect(() => {
    if (!shownMsgs.some((m) => m.phase === 'out')) return;
    const t = setTimeout(() => setFadeTick((x) => x + 1), MESSAGE_FADE_MS + 20);
    return () => clearTimeout(t);
  }, [shownMsgs]);

  if (lectern) {
    return (
      <Suspense fallback={<div className="viewport" style={{ background: '#0b0d12' }} />}>
        <LecternView
          view={v}
          shownMessages={shownMsgs}
          linkDown={snap.linkDown}
          onExitLectern={() => setLecternMode(false)}
        />
        <Following host={h} bus={v.bus} />
      </Suspense>
    );
  }

  const stageStyle: CSSProperties = {
    transform: `translate(-50%, -50%) scale(${scale})`,
    background: rgbaCss(layout.clearColor),
  };
  const { countdown, elapsed, remaining } = v;
  const scaledNotesProp: PropBox | null = layout.notes
    ? notesZoom === 1
      ? layout.notes
      : { ...layout.notes, fontSizePx: Math.round(layout.notes.fontSizePx * notesZoom) }
    : null;

  return (
    <div
      className={`viewport${hudAwake ? ' hud-awake' : ''}`}
      style={{ background: rgbaCss(layout.clearColor) }}
      onPointerDown={wakeHud}
    >
      <div className="stage" style={stageStyle}>
        {/* Under the lyrics in the stacking order too, although the layout keeps it off them. */}
        {scaledNotesProp && v.notes ? (
          <NotesRegion
            prop={scaledNotesProp}
            text={v.notes}
            fontsVersion={snap.fontsVersion}
            scrollable={notesScroll}
          />
        ) : null}
        {layout.current ? (
          <TextRegion
            className="current"
            box={layout.current.box}
            style={layout.current.style}
            text={v.current}
            section={layout.section}
            fontsVersion={snap.fontsVersion}
          />
        ) : null}
        {layout.next && v.next ? (
          <TextRegion
            className="next"
            box={layout.next.box}
            style={layout.next.style}
            text={v.next}
            section={layout.section}
            fontsVersion={snap.fontsVersion}
          />
        ) : null}
        {layout.clock ? (
          <PropText prop={layout.clock} className="clock">
            {v.clock}
          </PropText>
        ) : null}
        {layout.countdown && countdown ? (
          <PropText prop={layout.countdown} className="countdown">
            <span className="timer-label">{countdown.label}</span> {countdown.value}
          </PropText>
        ) : null}
        {layout.elapsed && elapsed ? (
          <PropText
            prop={toned(layout.elapsed, elapsed.tone)}
            className={elapsed.tone ? `stage-timer ${elapsed.tone}` : 'elapsed'}
            dim={!elapsed.running}
          >
            {elapsed.label ? <span className="timer-label">{elapsed.label}</span> : null} {elapsed.value}
          </PropText>
        ) : null}
        {layout.mediaRemaining && remaining ? (
          <PropText
            prop={layout.mediaRemaining}
            className={`media-remaining${remaining.overdue ? ' overdue' : ''}`}
            dim={!remaining.running}
          >
            <span className="timer-label">{remaining.label}</span> {remaining.value}
          </PropText>
        ) : null}
        {layout.messages ? <Messages prop={layout.messages} shown={shownMsgs} /> : null}
        {v.bus === 'none' || snap.linkDown ? (
          <div
            className="offline-dot"
            title={snap.linkDown ? 'Starting again…' : 'Not connected to the hub'}
          />
        ) : null}
      </div>

      <Following host={h} bus={v.bus} />

      {/* The stage screen's own controls: there for a few seconds after a tap or click. */}
      {hudAwake && (
        <div
          className="stage-hud-pill"
          role="toolbar"
          aria-label="Stage screen controls"
          onPointerDown={(e) => {
            e.stopPropagation();
            wakeHud();
          }}
        >
          {layout.notes ? (
            <>
              <button
                type="button"
                aria-label="Smaller notes text"
                title="Smaller notes text"
                onClick={() => setNotesZoom((z) => Math.max(0.7, Math.round((z - 0.15) * 100) / 100))}
              >
                A−
              </button>
              <button
                type="button"
                className="hud-size"
                aria-label="Reset notes text size"
                title="Reset notes text size"
                onClick={() => setNotesZoom(1)}
              >
                {Math.round(notesZoom * 100)}%
              </button>
              <button
                type="button"
                aria-label="Larger notes text"
                title="Larger notes text"
                onClick={() => setNotesZoom((z) => Math.min(1.6, Math.round((z + 0.15) * 100) / 100))}
              >
                A+
              </button>
              <span className="hud-sep" />
              <button
                type="button"
                className={notesScroll ? 'on' : ''}
                aria-pressed={notesScroll}
                title="Scroll long notes instead of cutting them off."
                onClick={() => setNotesScroll((s) => !s)}
              >
                Scroll long notes
              </button>
              <span className="hud-sep" />
            </>
          ) : null}
          <button type="button" className="primary" onClick={() => setLecternMode(true)}>
            Lectern
          </button>
        </div>
      )}
    </div>
  );
}
