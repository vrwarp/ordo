import {
  type BibleRef,
  readTypedRef,
  type Slide,
  translationLabel,
  typedRefText,
  WEB_PROTESTANT,
} from '@ordo/domain';
import { normalizeCombo } from '@ordo/surfaces';
import {
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { Dialog } from '../../components/Dialog.tsx';
import { Kbd } from '../../components/fields.tsx';
import { Icon } from '../../components/Icons.tsx';
import { useCoarsePointer } from '../../components/pointer.ts';
import { useMediaLookup } from '../../hooks.ts';
import { onAirBackground } from '../../lib/lookPreviews.ts';
import { controller, dispatch } from '../../services/controller.ts';
import {
  keepPassage,
  lastPassage,
  type MadePassage,
  makePassage,
  partOfVerse,
  passageTitle,
} from '../../services/passage.ts';
import { stillHash, useThumb } from '../../services/thumbs.ts';
import { useLibrary } from '../../state/library.ts';
import { useLive } from '../../state/live.ts';
import { errorText } from '../../state/toasts.ts';
import {
  chosenTranslation,
  loadBible,
  lookUp,
  rememberTranslation,
  typedNames,
  typedTranslation,
  useBible,
} from '../editor/bibleText.ts';

/** What the carousel holds: the free words of what is typed, or the passage in the translation that was asked for. */
type Held = { made: MadePassage; parts: readonly BibleRef[] | string; preview: boolean };
/** How far a press moves before it is a drag, and a drag before it turns a part. */
const DRAG_PX = 6;
const TURN_PX = 50;

/**
 * A Bible passage in the place of the slide (design/49): typed, looked at in the World English Bible at once, taken in the
 * church's translation, and put on the screens by a click on one of its parts. Looking through the parts shows nothing. It
 * leaves the monitors in sight, and closing it brings the slide back.
 */
export function BibleDialog({ onClose }: { onClose: () => void }) {
  const [last] = useState(lastPassage);
  const coarse = useCoarsePointer();
  const bible = useBible();
  const keymap = useLibrary((s) => s.data.settings.keymap);
  const live = useLive((s) => s.state.passage);
  const [typed, setTyped] = useState(last?.typed ?? '');
  const [held, setHeld] = useState<Held | undefined>(
    last && { made: last.made, parts: last.made.ref, preview: false },
  );
  const [at, setAt] = useState(last?.at ?? 0);
  /** The translation that is being looked up. */
  const [asked, setAsked] = useState<string>();
  const [failed, setFailed] = useState<{ translation: string; why: string }>();
  /** The part to show once its words are there. */
  const toShow = useRef<number>(undefined);
  const [problem, setProblem] = useState<string>();
  /** Chosen here for this passage, over what is typed. */
  const [picked, setPicked] = useState<string | undefined>(last?.made.translation);
  /** What is asked for: an answer to something older is not taken. */
  const job = useRef(0);
  const field = useRef<HTMLInputElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const place = usePlace();

  const { status } = bible;
  const read = readTypedRef(typed, typedNames(status), true);
  const named = read?.translation && typedTranslation(status, read.translation);
  const wanted = picked ?? (named || chosenTranslation(bible) || WEB_PROTESTANT);
  const made = held?.made;
  const count = made?.slides.length ?? 0;
  const onAir = !!live && live.id === made?.id;
  const ready = !!held && !held.preview && !asked;
  const press = coarse ? 'Tap' : 'Click';

  useEffect(() => {
    void loadBible();
    // A keyboard on the screen would cover the parts that are there again.
    if (coarse && last) return;
    field.current?.focus();
    field.current?.select();
  }, [coarse, last]);

  /** The place of part `i` in the middle of the carousel. */
  const centre = useCallback((i: number, smooth: boolean) => {
    const t = track.current;
    const card = t?.children[i] as HTMLElement | undefined;
    if (!t || !card) return;
    const calm = !smooth || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const left = card.offsetLeft - t.offsetLeft - (t.clientWidth - card.offsetWidth) / 2;
    t.scrollTo({ left, behavior: calm ? 'instant' : 'smooth' });
  }, []);
  // Another passage, or the same in other words: at once. A part that Next turned: as it is seen to move.
  const shownId = useRef<string>(undefined);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the place is measured again when the room changes
  useLayoutEffect(() => {
    centre(at, shownId.current === made?.id);
    shownId.current = made?.id;
  }, [made?.id, at, centre, place]);

  // The screens' part is the one in the middle when somebody turns it.
  const liveIndex = onAir ? live.index : undefined;
  useEffect(() => {
    if (liveIndex !== undefined) setAt(liveIndex);
  }, [liveIndex]);

  const hold = (next: Held, verse = held?.made.starts[at]) => {
    const i = verse ? partOfVerse(next.made, verse) : 0;
    setHeld(next);
    setAt(i);
    return i;
  };

  const show = (m: MadePassage, index: number, words = typed) => {
    controller()?.showPassage({ id: m.id, title: passageTitle(m), slides: m.slides, index });
    keepPassage(words, m, index);
    rememberTranslation(m.translation);
    setAt(index);
    // Space and the arrows are the service's again, and a clicker's keys write nothing into the field.
    track.current?.focus({ preventScroll: true });
  };

  const type = (text: string) => {
    const my = ++job.current;
    setTyped(text);
    setAsked(undefined);
    setFailed(undefined);
    setProblem(undefined);
    setPicked(undefined);
    const r = readTypedRef(text, typedNames(status), true);
    if (!text.trim()) return setHeld(undefined);
    // What was found stays until the next thing is a passage.
    if (!r) return;
    const to = (r.translation && typedTranslation(status, r.translation)) || chosenTranslation(bible);
    void lookUp(WEB_PROTESTANT, r.parts).then(
      (v) => {
        if (job.current !== my) return;
        try {
          const m = makePassage(v, typedRefText(r.parts));
          if (m) hold({ made: m, parts: r.parts, preview: (to || WEB_PROTESTANT) !== WEB_PROTESTANT });
        } catch (e) {
          setHeld(undefined);
          setProblem(errorText(e));
        }
      },
      (e) => {
        if (job.current !== my) return;
        setHeld(undefined);
        setProblem(errorText(e));
      },
    );
  };

  // Typed before it was known which translations there are: "niv" says something now.
  // biome-ignore lint/correctness/useExhaustiveDependencies: for what was typed until then alone
  useEffect(() => {
    if (status && typed.trim() && !held) type(typed);
  }, [status]);

  /** The passage in `translation`; part `showPart` of what is there now goes on the screens with it. */
  const take = (translation: string, showPart?: number) => {
    if (!held) return;
    const my = ++job.current;
    const was = held;
    toShow.current = showPart;
    setAsked(translation);
    setFailed(undefined);
    lookUp(translation, was.parts)
      .then((v) => {
        if (job.current !== my) return;
        const m = makePassage(v, was.made.ref);
        if (!m) throw new Error('There are no verses there.');
        setAsked(undefined);
        hold({ made: m, parts: was.parts, preview: false });
        // On the screens in other words: the verse they are at, not the one looked at.
        const now = useLive.getState().state.passage;
        const up = now && now.id === was.made.id ? now.index : undefined;
        const from = toShow.current ?? up;
        if (from !== undefined) show(m, partOfVerse(m, was.made.starts[from]!));
      })
      .catch((e) => {
        if (job.current !== my) return;
        setAsked(undefined);
        setFailed({ translation, why: errorText(e) });
        if (!was.preview) setPicked(was.made.translation);
      });
  };

  /** A click on part `i`, or Enter: on the screens, in the translation that is wanted. */
  const go = (i: number) => {
    if (!made || (onAir && live.index === i)) return;
    if (asked) {
      toShow.current = i;
      return;
    }
    if (held?.preview) take(wanted, i);
    else show(made, i);
  };

  const look = (i: number) => {
    setAt(Math.min(count - 1, Math.max(0, i)));
    if (!coarse) track.current?.focus({ preventScroll: true });
  };

  const pick = (id: string) => {
    setPicked(id);
    rememberTranslation(id);
    if (!held) return;
    if (held.preview && id !== WEB_PROTESTANT) return;
    take(id);
  };

  const drag = useDrag(track, {
    at,
    count,
    look: setAt,
    settle: centre,
  });

  const onKeyDown = (e: React.KeyboardEvent) => {
    const t = e.target as HTMLElement;
    const typing = t === field.current || t.tagName === 'SELECT';
    if (t === field.current && e.key === 'Enter') {
      e.preventDefault();
      if (!e.nativeEvent.isComposing) go(at);
      return;
    }
    if (t === field.current && e.key === 'Tab' && !e.shiftKey && held?.preview && !asked) {
      e.preventDefault();
      take(wanted);
      return;
    }
    const arrow = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (arrow && !typing) {
      e.preventDefault();
      look(at + arrow);
      return;
    }
    if (e.key === 'Enter' && t === track.current) {
      e.preventDefault();
      go(at);
      return;
    }
    // The keys of the service that mean something with a passage up act here too; a field keeps what is written in it.
    const a = keymap[normalizeCombo(e.nativeEvent)];
    if (!a || e.key === 'Escape' || (typing && !/^F\d+$/.test(e.key) && !/^Page/.test(e.key))) return;
    if (!LIVE_KEYS.has(a.id)) return;
    e.preventDefault();
    if (!e.repeat) dispatch(a.arg === undefined ? { id: a.id } : { id: a.id, arg: a.arg }, 'keyboard');
  };

  const label = translationLabel(wanted);
  const many = count > 1;
  const inIt = held?.preview ? ` in the ${label}` : '';
  const instead = live && !onAir ? `, in place of ${live.title}` : '';
  const typedOn = !!made && !!typed.trim() && !read;
  const translations = status?.translations ?? [];
  return (
    <Dialog
      title="Bible passage"
      onClose={onClose}
      place={{ className: 'bible-place', style: place }}
      onKeyDown={onKeyDown}
    >
      <div className="bible-find">
        <input
          ref={field}
          type="text"
          className="find-box"
          placeholder="John 3:16, or rom 8 28-39"
          aria-label="Bible passage"
          autoComplete="off"
          spellCheck={false}
          value={typed}
          onChange={(e) => type(e.target.value)}
          data-bible-typed
        />
        {translations.length > 1 && (
          <label className="row" style={{ gap: 6 }}>
            <span className="muted">Show in</span>
            <select value={wanted} onChange={(e) => pick(e.target.value)} data-bible-translation>
              {translations.map((t) => (
                <option key={t.id} value={t.id} title={t.name}>
                  {translationLabel(t.id)}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {made ? (
        <>
          <h4 className="bible-title" data-bible-title>
            {made.ref}{' '}
            <span>
              (
              {asked
                ? translationLabel(asked)
                : held?.preview
                  ? `${translationLabel(made.translation)} preview`
                  : translationLabel(made.translation)}
              )
            </span>
          </h4>
          <div className="bible-hint" role="status" data-bible-hint>
            {failed ? (
              <>
                <span className="bad">
                  {translationLabel(failed.translation)}: {failed.why}
                </span>
                {failed.translation !== WEB_PROTESTANT &&
                  (held?.preview || made.translation !== WEB_PROTESTANT) && (
                    <button
                      type="button"
                      className="small"
                      data-bible-web
                      onClick={() => {
                        setPicked(WEB_PROTESTANT);
                        take(WEB_PROTESTANT, toShow.current);
                      }}
                    >
                      Use the {translationLabel(WEB_PROTESTANT)}
                    </button>
                  )}
              </>
            ) : asked ? (
              <span className="muted">Looking it up… The screens stay as they are.</span>
            ) : typedOn ? (
              <span className="muted">Keep typing, like “John 3:16”.</span>
            ) : onAir ? (
              <>
                <b className="air">On air{many && `: v${made.names[live.index]}`}</b>
                {many && <span>{press} another card to switch</span>}
              </>
            ) : (
              <>
                <span>
                  {press} {many ? 'a' : 'the'} card to go live{inIt}
                  {instead}
                </span>
                {!coarse && <Kbd>Enter</Kbd>}
              </>
            )}
          </div>
          <div
            ref={track}
            className={`bible-track${many ? ' many' : ''}`}
            role="group"
            aria-label="Parts of the passage"
            tabIndex={-1}
            data-bible-track
            {...drag}
          >
            {made.slides.map((s, i) => (
              <Part
                key={s.id}
                slide={s}
                name={made.names[i]!}
                middle={i === at}
                preview={!ready}
                air={onAir && live.index === i}
                says={`${press} to go live${inIt}`}
                onClick={() => go(i)}
              />
            ))}
          </div>
          {many && (
            <div className="bible-nav">
              {!coarse && (
                <button
                  type="button"
                  className="icon-btn"
                  disabled={at === 0}
                  aria-label="Look at the part before"
                  title="Look at the part before. The screens do not change."
                  onClick={() => look(at - 1)}
                >
                  <Icon name="chevronLeft" size={16} />
                </button>
              )}
              <div className="bible-parts">
                {made.names.map((name, i) => (
                  <button
                    type="button"
                    key={made.slides[i]!.id}
                    className={`small${onAir && live.index === i ? ' air' : ''}`}
                    aria-current={i === at || undefined}
                    title="Look at this part. The screens do not change."
                    onClick={() => look(i)}
                    data-bible-part={name}
                  >
                    {onAir && live.index === i && <i aria-hidden="true">●</i>}v{name}
                  </button>
                ))}
              </div>
              {!coarse && (
                <button
                  type="button"
                  className="icon-btn"
                  disabled={at === count - 1}
                  aria-label="Look at the next part"
                  title="Look at the next part. The screens do not change."
                  onClick={() => look(at + 1)}
                >
                  <Icon name="chevronRight" size={16} />
                </button>
              )}
            </div>
          )}
        </>
      ) : (
        <p className={problem || bible.failed ? 'error' : 'muted'} role="status" data-bible-hint>
          {problem ?? bible.failed ?? 'Type a passage: its words show here first, and only you see them.'}
        </p>
      )}
      <div className="bible-foot">
        <span className="grow">
          {live && !onAir ? (
            <b className="air">On air: {live.title}</b>
          ) : (
            <span className="muted small">{made?.copyright}</span>
          )}
        </span>
        {live && (
          <button type="button" onClick={onClose} data-bible-back>
            Back to slide
          </button>
        )}
      </div>
    </Dialog>
  );
}

/** What the service's own keys may do while this is open: all that bears on what the screens show over the slide. */
const LIVE_KEYS: ReadonlySet<string> = new Set([
  'go',
  'next',
  'prev',
  'clearSlide',
  'toggleBlankText',
  'toggleBlack',
  'clearAll',
  'biblePassage',
]);

/** One part as the screens have it, over the background that runs. */
function Part(props: {
  slide: Slide;
  name: string;
  middle: boolean;
  preview: boolean;
  air: boolean;
  says: string;
  onClick: () => void;
}) {
  const media = useMediaLookup();
  const bg = useLive((s) => onAirBackground(s.state).mediaId);
  const url = useThumb(
    props.slide,
    { isSong: false, media, bg: bg ? stillHash(media(bg)) : undefined, width: 960 },
    true,
  );
  return (
    <button
      type="button"
      className={`bible-card${props.middle ? ' middle' : ''}${props.air ? ' air' : ''}${props.preview ? ' preview' : ''}`}
      // The arrows go from one to the next, and Enter shows it.
      tabIndex={-1}
      aria-label={props.air ? `Verses ${props.name}, on air` : `Show verses ${props.name} on the screens`}
      onClick={props.onClick}
      data-bible-card={props.name}
    >
      <span className="bible-pic">
        {url ? <img src={url} alt="" draggable={false} /> : <span className="ph">{props.name}</span>}
      </span>
      {props.air ? <span className="bible-air">On air</span> : <span className="bible-go">{props.says}</span>}
    </button>
  );
}

/** Beside the monitors and above the console: what the screens show stays in sight, and its buttons can be pressed. */
function usePlace(): CSSProperties | undefined {
  const [place, setPlace] = useState<CSSProperties>();
  useLayoutEffect(() => {
    const main = document.querySelector('.op-main-split');
    const rail = document.querySelector('.op-right-rail');
    if (!main || !rail) return;
    const measure = () => {
      const m = main.getBoundingClientRect();
      const r = rail.getBoundingClientRect();
      const room = r.left - m.left;
      const right = room > 520 ? window.innerWidth - r.left : 0;
      setPlace((was) => {
        const now = { top: m.top, left: m.left, right, bottom: window.innerHeight - m.bottom };
        return was && JSON.stringify(was) === JSON.stringify(now) ? was : now;
      });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(main);
    ro.observe(rail);
    return () => ro.disconnect();
  }, []);
  return place;
}

/** A finger scrolls the carousel by itself; a mouse drags it. Letting go of a drag is not a click on a card. */
function useDrag(
  track: React.RefObject<HTMLDivElement | null>,
  o: {
    at: number;
    count: number;
    look: (i: number) => void;
    settle: (i: number, smooth: boolean) => void;
  },
) {
  const from = useRef<{ x: number; left: number; id: number }>(undefined);
  const moved = useRef(false);
  const quiet = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(quiet.current), []);
  const up = (e: ReactPointerEvent) => {
    const start = from.current;
    from.current = undefined;
    const t = track.current;
    if (!start || !moved.current || !t) return;
    // It snaps again once it has come to rest.
    setTimeout(() => t.classList.remove('dragging'), 600);
    const dx = e.clientX - start.x;
    const width = (t.firstElementChild as HTMLElement).offsetWidth;
    const by = Math.max(Math.abs(dx) > TURN_PX ? 1 : 0, Math.round(Math.abs(dx) / width));
    const to = Math.min(o.count - 1, Math.max(0, o.at - Math.sign(dx) * by));
    o.look(to);
    if (to === o.at) o.settle(to, true);
  };
  return {
    onPointerDown: (e: ReactPointerEvent) => {
      moved.current = false;
      if (e.pointerType === 'mouse' && e.button === 0 && o.count > 1 && track.current)
        from.current = { x: e.clientX, left: track.current.scrollLeft, id: e.pointerId };
    },
    onPointerMove: (e: ReactPointerEvent) => {
      const start = from.current;
      const t = track.current;
      if (!start || !t) return;
      const dx = e.clientX - start.x;
      if (!moved.current) {
        if (Math.abs(dx) < DRAG_PX) return;
        moved.current = true;
        t.setPointerCapture(start.id);
        t.classList.add('dragging');
      }
      t.scrollLeft = start.left - dx;
    },
    onPointerUp: up,
    onPointerCancel: up,
    onClickCapture: (e: React.MouseEvent) => {
      if (!moved.current) return;
      moved.current = false;
      e.stopPropagation();
      e.preventDefault();
    },
    onScroll: () => {
      clearTimeout(quiet.current);
      quiet.current = setTimeout(() => {
        const t = track.current;
        if (!t || from.current) return;
        const middle = t.getBoundingClientRect().left + t.clientWidth / 2;
        let best = 0;
        let near = Number.POSITIVE_INFINITY;
        for (const [i, c] of [...t.children].entries()) {
          const r = c.getBoundingClientRect();
          const d = Math.abs(r.left + r.width / 2 - middle);
          if (d < near) {
            near = d;
            best = i;
          }
        }
        o.look(best);
      }, 140);
    },
  };
}
