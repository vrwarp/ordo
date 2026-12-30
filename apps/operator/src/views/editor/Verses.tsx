import {
  type BibleRef,
  bibleRefText,
  namesToOffer,
  parseBibleRef,
  passageLabel,
  passageRef,
  type Presentation,
  readTypedRef,
  replaceText,
  type Slide,
  type TextObject,
  translationLabel,
  typedRefText,
  type VerseMark,
  WEB_PROTESTANT,
} from '@ordo/domain';
import {
  type CSSProperties,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { fmtShortcut, isMac } from '../../components/ContextMenu.tsx';
import { Icon } from '../../components/Icons.tsx';
import { onFontsChanged } from '../../services/fonts.ts';
import { errorText } from '../../state/toasts.ts';
import {
  chosenTranslation,
  type Found,
  loadBible,
  lookUp,
  rememberTranslation,
  typedNames,
  typedTranslation,
  useBible,
} from './bibleText.ts';
import { change, selectObject, selectSlide, stopInlineEditing, useEditor } from './editorStore.ts';
import { pastedVerses } from './ops/bible.ts';
import { inThemeOf } from './ops/deckLook.ts';
import {
  mainRun,
  passageSlides,
  plainPattern,
  readingBox,
  readingOf,
  readingPlan,
  respread,
  splitPoint,
  verseBack,
  verseInBox,
  verseOn,
  versePatterns,
  type Verses,
} from './ops/verses.ts';
import { boxFitter, type SplitBy, TIGHT } from './ops/verseSplit.ts';
import { getSlide, updateObject } from './ops.ts';
import { paintTextRaster, textRasterFrame } from './textRaster.ts';
import {
  addVerseSlides,
  boxToSlide,
  faded,
  inTheme,
  measureFor,
  now,
  retranslate,
  sayOverQuoted,
  setOfferKeys,
  showDraft,
  showHover,
  slidesFor,
  splitHere,
  usualPattern,
  useVerses,
  withoutWords,
} from './verseTools.ts';

/*
 * Bible verses in Decks (design/33): the offer on a box that holds only a reference, the frame of a box that holds a
 * verse, the row that puts a long passage on slides, and the bar that changes where one splits.
 */

/** Counts the fonts that came: words measured before theirs did are measured again. */
function useFontTick(): number {
  const [n, setN] = useState(0);
  useEffect(() => onFontsChanged(() => setN((x) => x + 1)), []);
  return n;
}

const keep = (e: { preventDefault(): void }) => e.preventDefault();
const NEW_SLIDE = isMac ? '⌘↵' : 'Ctrl+Enter';

/** Boxes a layout keeps for something else than a passage. */
const NOT_FOR_VERSES = /^(title|subtitle|body:ref)/;
export const takesVerse = (o: TextObject) =>
  !o.passage && !o.locked && !NOT_FOR_VERSES.test(o.origin?.ph ?? '') && o.text.length < 80;

/** Words drawn as the slide draws them, at `y` px of the box: what Tab would put there. */
function Ghost({ o, y, scale }: { o: TextObject; y: number; scale: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [m, setM] = useState({ l: 0, t: 0 });
  useLayoutEffect(() => {
    const c = ref.current;
    const g = c?.getContext('2d');
    if (!c || !g) return;
    const f = textRasterFrame(o, scale * (window.devicePixelRatio || 1), true);
    c.width = f.width;
    c.height = f.height;
    c.style.width = `${(f.width / f.density) * scale}px`;
    c.style.height = `${(f.height / f.density) * scale}px`;
    paintTextRaster(g, o, f, true);
    setM({ l: f.margins.l * scale, t: f.margins.t * scale });
  }, [o, scale]);
  return <canvas ref={ref} className="verse-ghost" aria-hidden style={{ left: -m.l, top: y - m.t }} />;
}

const over = (o: TextObject, scale: number): CSSProperties => ({
  left: o.box.x * scale,
  top: o.box.y * scale,
  width: o.box.w * scale,
  height: o.box.h * scale,
  transform: o.box.rotation ? `rotate(${o.box.rotation}deg)` : undefined,
});
/** Where a label goes: on the frame, or under a box that is narrow or at the top of the slide. */
const placeOf = (o: TextObject, scale: number) =>
  o.box.w * scale < 240 ? ' under free' : o.box.y * scale < 34 ? ' under' : '';

/** The typed line of a box, in slide units from the box's corner. */
export type TypedLine = { from: number; to: number; top: number; h: number };

/** Room for the tag and the list, in px. */
const TAG_W = 116;
const LIST_W = 200;

/** `parts` in `translation`, asked for while there is one. */
function useFound(
  translation: string | undefined,
  parts: readonly BibleRef[] | undefined,
): { found?: Found; error?: string } {
  const key = translation && parts ? `${translation}|${typedRefText(parts)}` : undefined;
  const [got, setGot] = useState<{ key: string; found?: Found; error?: string }>();
  useEffect(() => {
    if (!key || !translation || !parts) return;
    let off = false;
    lookUp(translation, parts).then(
      (found) => !off && setGot({ key, found }),
      (e) => !off && setGot({ key, error: errorText(e) }),
    );
    return () => {
      off = true;
    };
  }, [key, translation, parts]);
  return key && got?.key === key ? got : {};
}

/**
 * The offer on box `o`, being typed in, while it holds only a reference: its words faintly below the typing, and what
 * Tab and Ctrl+Enter do. The cursor does not move and typing goes on as usual. The faint words are only ever the
 * Bible that comes with ordo, and a tag says so: a service's lookups are few, so a translation of theirs is looked up
 * on Tab, and the label names it (design/33 §3, §9).
 */
export function VerseOffer({
  p,
  o,
  scale,
  line,
}: {
  p: Presentation;
  o: TextObject;
  scale: number;
  line: TypedLine;
}) {
  const bible = useBible();
  const { status } = bible;
  const fonts = useFontTick();
  const slideId = useEditor((s) => s.slideId);
  const text = o.text.trim();
  const maybe = /\d/.test(text) && !text.includes('\n') && takesVerse(o);
  useEffect(() => {
    if (maybe) void loadBible();
  }, [maybe]);
  const names = useMemo(() => typedNames(status), [status]);
  const typed = useMemo(() => (maybe ? readTypedRef(text, names, true) : undefined), [maybe, text, names]);
  // Pressed for these words only: one of the list, or the World English Bible where a service gave nothing.
  const [pick, setPick] = useState<{ text: string; id: string; once?: true }>();
  const picked = pick?.text === text ? pick : undefined;
  const own = status?.translations.some((t) => t.id === WEB_PROTESTANT) ? WEB_PROTESTANT : '';
  const translation =
    picked?.id ||
    (typed?.translation && typedTranslation(status, typed.translation)) ||
    chosenTranslation(bible);
  const free = translation === WEB_PROTESTANT;
  const [quiet, setQuiet] = useState<string>();
  const ref = typed && typedRefText(typed.parts);
  const key = ref && translation ? `${translation}|${ref}` : undefined;
  // What was pressed before the words had come: done when they have, if the box still says the same.
  const [wanted, setWanted] = useState<{ key: string; text: string; what: 'take' | 'slide' }>();
  const hurry = !!key && wanted?.key === key && wanted.text === text;
  useEffect(() => setWanted((w) => (w && w.text !== text ? undefined : w)), [text]);

  const parts = quiet === text ? undefined : typed?.parts;
  const shown = useFound(own, parts);
  const got = useFound(!free && hurry ? translation : undefined, parts);
  const here = free ? shown : got;

  // biome-ignore lint/correctness/useExhaustiveDependencies: `fonts`: measured again in the font that came
  const fit = useCallback(
    (found: Found) => {
      let box = verseInBox(o, found, now());
      const run = mainRun(o);
      const size = boxFitter(box, measureFor(box), run.sizeScale)(box.text);
      if (size < 1 && box.style.autofit === 'none')
        box = { ...box, style: { ...box.style, autofit: 'shrink' } };
      const slides = slidesFor(p, slideId, found);
      return { box, size, slides, many: size < TIGHT, name: passageRef(found.book, box.passage.marks) };
    },
    [o, p, slideId, fonts],
  );
  const preview = useMemo(() => shown.found && fit(shown.found), [shown.found, fit]);
  const paid = useMemo(() => got.found && fit(got.found), [got.found, fit]);
  const made = free ? preview : paid;

  const ghost = useMemo(() => {
    if (!preview || preview.many) return undefined;
    const { passage: _, ...all } = preview.box;
    // Under a label that names another version, the reference stands without this one's name.
    const box = free ? all : replaceText(all, all.text.lastIndexOf(' ('), all.text.length, '');
    const { fontSizePx, insets, padding } = o.style;
    return {
      top: line.top + line.h - (insets?.t ?? padding),
      o: {
        ...box,
        box: { ...o.box, h: 1080, rotation: 0 },
        style: { ...o.style, fontSizePx: fontSizePx * preview.size, valign: 'top', autofit: 'none' },
      } as TextObject,
    };
  }, [preview, free, o, line.top, line.h]);

  const act = {
    take: () => {
      if (!made || !slideId) {
        if (key) setWanted({ key, text, what: 'take' });
        return;
      }
      if (made.many) {
        act.slide(true);
        return;
      }
      if (!picked?.once) rememberTranslation(translation);
      change((q) => updateObject(q, slideId, o.id, () => made.box));
      stopInlineEditing();
      selectObject(o.id);
      sayOverQuoted();
    },
    /** A slide of its own; the box is emptied when the words were too long for it. */
    slide: (empty = false) => {
      if (!made || !slideId) {
        if (key) setWanted({ key, text, what: 'slide' });
        return;
      }
      if (!picked?.once) rememberTranslation(translation);
      stopInlineEditing();
      const id = o.id;
      addVerseSlides(made.slides, 0, (q) => (empty ? withoutWords(q, slideId, id) : q));
    },
    dismiss: () => setQuiet(text),
  };
  const live = !!key && quiet !== text && !here.error;
  const latest = useRef(act);
  latest.current = act;
  useLayoutEffect(() => {
    if (!live) return;
    setOfferKeys({
      objectId: o.id,
      text: o.text,
      take: () => latest.current.take(),
      slide: () => latest.current.slide(),
      dismiss: () => latest.current.dismiss(),
    });
    return () => setOfferKeys(undefined);
  }, [live, o.id, o.text]);
  const due = made && hurry ? wanted?.what : undefined;
  useEffect(() => {
    if (!due) return;
    setWanted(undefined);
    latest.current[due]();
  }, [due]);
  useEffect(() => () => showDraft(undefined), []);

  if (!key || quiet === text) return null;
  if (here.error) {
    return (
      <div className="verse-over" style={over(o, scale)}>
        <div className="verse-say" role="status">
          <span>{here.error}</span>
          {own && !free && (
            <button
              type="button"
              className="small"
              onMouseDown={keep}
              onClick={() => setPick({ text, id: own, once: true })}
            >
              Use the {translationLabel(WEB_PROTESTANT)}
            </button>
          )}
        </div>
      </div>
    );
  }
  if (!made && free) return null;
  const n = made?.slides.length ?? 1;
  const many = !!(made ?? preview)?.many;
  // The version is its own part: a narrow box may cut the reference short, never the version.
  const label = translationLabel(translation);
  const [what, version] = !made
    ? [`${hurry ? 'Looking up' : 'Look up'} ${ref}`, `in the ${label}${many ? ': Make slides' : ''}`]
    : many
      ? [made.name, `(${label}): Make ${n === 1 ? 'a slide' : `${n} slides`}`]
      : [`Turn into ${made.name}`, `(${label})`];
  const point = () => made && showDraft({ after: slideId, slides: made.slides, at: -1 });
  const offered = names.length > 1 && !hurry ? namesToOffer(o.text, names) : [];
  const right = (1920 - o.box.x) * scale;
  const end = line.to * scale;
  return (
    <>
      <div className="verse-over" style={over(o, scale)}>
        {ghost && (
          <>
            <Ghost o={ghost.o} y={ghost.top * scale} scale={scale} />
            <span
              className="verse-tag"
              aria-hidden
              style={{
                top: (line.top + line.h / 2) * scale,
                ...(end + TAG_W <= right
                  ? { left: end + 10 }
                  : { right: (o.box.w - line.from) * scale + 10 }),
              }}
            >
              {translationLabel(WEB_PROTESTANT)} preview
            </span>
          </>
        )}
        <div className={`verse-label${placeOf(o, scale)}`} role="group" aria-label="Bible verse">
          <button
            type="button"
            onMouseDown={keep}
            onClick={() => act.take()}
            {...(many ? { onPointerEnter: point, onPointerLeave: () => showDraft(undefined) } : {})}
          >
            <span>{what}</span>
            <span className="version">{version}</span>
            <kbd>Tab</kbd>
          </button>
          {!many && (
            <button
              type="button"
              className="alt"
              onMouseDown={keep}
              onPointerEnter={point}
              onPointerLeave={() => showDraft(undefined)}
              onClick={() => act.slide()}
            >
              <span>{n > 1 ? `${n} new slides` : 'New slide'}</span>
              <kbd>{NEW_SLIDE}</kbd>
            </button>
          )}
        </div>
        {offered.length > 0 && (
          <div
            className="verse-names"
            role="group"
            aria-label="Bible versions"
            style={{
              top: (line.top + line.h) * scale + 4,
              left: Math.min(end, right - LIST_W - 4),
              width: LIST_W,
            }}
          >
            {offered.map((name) => {
              const id = typedTranslation(status, name)!;
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={id === translation}
                  onMouseDown={keep}
                  onClick={() => {
                    setPick({ text, id });
                    setWanted({ key: `${id}|${ref}`, text, what: 'take' });
                  }}
                >
                  <b>{name}</b>
                  <span>
                    add <i>{name.toLowerCase().replace('-', '')}</i>
                  </span>
                  {id === translation && <kbd>Tab</kbd>}
                </button>
              );
            })}
          </div>
        )}
      </div>
      <span className="sr-only" role="status">
        {`${what} ${version}: Tab.${many ? '' : ` New slide: ${NEW_SLIDE}.`}${
          offered.length ? ` Or add ${offered.join(', ')}.` : ''
        }`}
      </span>
    </>
  );
}

/** The frame of a selected box that holds a verse: its translations, and a slide of its own. */
export function VerseFrame({ o, scale }: { o: TextObject; scale: number }) {
  const status = useBible((s) => s.status);
  const [busy, setBusy] = useState('');
  const [failed, setFailed] = useState('');
  useEffect(() => void loadBible(), []);
  const { passage } = o;
  if (!passage) return null;
  const known = passage.marks.every((m) => m.verse) && !!parseBibleRef(`${passage.book} 1`);
  const all = known ? (status?.translations ?? []) : [];
  if (all.length < 2 && passage.reading) return null;
  const pick = async (id: string) => {
    if (id === passage.translation || busy) return;
    setBusy(id);
    setFailed('');
    try {
      await retranslate(o, id);
      rememberTranslation(id);
    } catch (e) {
      setFailed(errorText(e));
    } finally {
      setBusy('');
    }
  };
  return (
    <div className="verse-over" style={over(o, scale)}>
      <div className="verse-label under frame free" role="group" aria-label={passageLabel(passage)}>
        {all.length > 1 &&
          all.map((t) => (
            <button
              key={t.id}
              type="button"
              title={t.name}
              aria-pressed={t.id === passage.translation}
              disabled={!!busy}
              onMouseDown={keep}
              onClick={() => void pick(t.id)}
            >
              {translationLabel(t.id)}
            </button>
          ))}
        {!passage.reading && (
          <button type="button" onMouseDown={keep} onClick={() => boxToSlide(o)}>
            Make it a slide
          </button>
        )}
        {failed && <span role="alert">{failed}</span>}
      </div>
    </div>
  );
}

function Count({
  n,
  least,
  most,
  onChange,
  point,
}: {
  n: number;
  least: number;
  most: number;
  onChange: (n: number) => void;
  point?: (n: number | undefined) => void;
}) {
  const button = (by: 1 | -1) => (
    <button
      type="button"
      className="small ghost icon-btn"
      aria-label={by > 0 ? 'More slides' : 'Fewer slides'}
      title={by > 0 ? 'More slides' : 'Fewer slides'}
      disabled={by > 0 ? n >= most : n <= least}
      onMouseDown={keep}
      onClick={() => onChange(n + by)}
      {...(point ? { onPointerEnter: () => point(n + by), onPointerLeave: () => point(undefined) } : {})}
    >
      <Icon name={by > 0 ? 'plus' : 'minus'} size={14} />
    </button>
  );
  return (
    <span className="verse-count" role="group" aria-label="Number of slides">
      {button(-1)}
      <output aria-live="polite">{n === 1 ? '1 slide' : `${n} slides`}</output>
      {button(1)}
    </span>
  );
}

/** "Bible passage": a row under the slide; the new slides show dashed in the list, one of them on the canvas. */
export function PassageRow({ p, onClose }: { p: Presentation; onClose: () => void }) {
  const bible = useBible();
  const fonts = useFontTick();
  const { status } = bible;
  const [typed, setTyped] = useState('');
  const [pasting, setPasting] = useState(false);
  const [words, setWords] = useState('');
  const [other, setOther] = useState('');
  const [numbers, setNumbers] = useState(true);
  const [want, setWant] = useState<number>();
  const [by, setBy] = useState<SplitBy>('words');
  const [like, setLike] = useState<string>();
  const [got, setGot] = useState<{ key: string; found?: Found; error?: string }>();
  const field = useRef<HTMLInputElement>(null);
  const slideId = useEditor((s) => s.slideId);
  useEffect(() => {
    void loadBible();
    selectObject(undefined);
    field.current?.focus();
    return () => showDraft(undefined);
  }, []);

  const read = useMemo(() => readTypedRef(typed, typedNames(status), true), [typed, status]);
  const [instead, setInstead] = useState<string>();
  const named = read?.translation && typedTranslation(status, read.translation);
  const translation = instead === typed ? WEB_PROTESTANT : named || chosenTranslation(bible);
  const ref = read && typedRefText(read.parts);
  const key = !pasting && ref && translation ? `${translation}|${ref}` : undefined;
  // Typing alone never asks a service with a monthly limit: picking the translation or Enter does.
  const [asked, setAsked] = useState<{ key: string }>();
  const free = translation === WEB_PROTESTANT || asked?.key === key;
  // biome-ignore lint/correctness/useExhaustiveDependencies: asked again after a failure
  useEffect(() => {
    if (!key || !read || !free) return;
    let off = false;
    lookUp(translation, read.parts).then(
      (found) => !off && setGot({ key, found }),
      (e) => !off && setGot({ key, error: errorText(e) }),
    );
    return () => {
      off = true;
    };
  }, [key, read, translation, free, asked]);
  const here = got?.key === key ? got : undefined;

  const verses = useMemo((): Verses | undefined => {
    if (!pasting) return here?.found;
    const first = read?.parts[0];
    const all = pastedVerses(words, first?.chapter, first ? (first.verse ?? 1) : undefined);
    return all.length
      ? { translation: other.trim(), book: first?.book.name ?? typed.trim(), verses: all, provider: 'pasted' }
      : undefined;
  }, [pasting, here, words, read, typed, other]);

  const patterns = useMemo(() => versePatterns(p), [p]);
  const chosen = useMemo(() => {
    if (like === 'plain') return plainPattern(inThemeOf(p, getSlide(p, slideId)));
    return patterns.find((x) => x.pattern.slide.id === like)?.pattern ?? usualPattern(p, slideId);
  }, [like, patterns, p, slideId]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `fonts`: measured again in the font that came
  const made = useMemo(() => {
    if (!verses) return undefined;
    const r = passageSlides(verses, chosen, measureFor, { want, by, numbers, now: now() });
    return r && { ...r, slides: inTheme(p, slideId, r.slides) };
  }, [verses, chosen, want, by, numbers, p, slideId, fonts]);
  const at = Math.max(
    0,
    useVerses((s) => s.draft?.at ?? 0),
  );
  useEffect(() => {
    const keepAt = useVerses.getState().draft?.at ?? 0;
    showDraft(
      made && {
        after: slideId,
        slides: made.slides,
        at: Math.min(Math.max(0, keepAt), made.slides.length - 1),
      },
    );
  }, [made, slideId]);
  // Another passage starts again from the usual number of slides.
  const again = () => {
    setWant(undefined);
    setBy('words');
    useVerses.setState((s) => (s.draft ? { draft: { ...s.draft, at: 0 } } : s));
  };

  const n = made?.slides.length ?? 0;
  const toAsk = !!key && !here?.found && (!free || !!here?.error);
  const add = () => {
    if (toAsk) setAsked({ key });
    if (!made) return;
    if (!pasting && instead !== typed) rememberTranslation(translation);
    const slides = made.slides;
    showDraft(undefined);
    if (addVerseSlides(slides, at)) onClose();
  };
  const service = status?.translations.find((t) => t.id === translation)?.by;
  const keyed = !!status && (status.configured.esv || status.configured.apiBible);
  const say =
    here?.error ??
    bible.failed ??
    (typed.trim() && !read && !pasting ? 'Write it like “John 3:16-18” or “Psalm 23”.' : status?.problem);
  const web = here?.error && translation !== WEB_PROTESTANT;
  return (
    <form
      className="verse-row"
      aria-label="Bible passage"
      onSubmit={(e) => {
        e.preventDefault();
        add();
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }}
    >
      <input
        ref={field}
        aria-label="Passage"
        className="verse-ask"
        placeholder="John 3:16-18"
        autoComplete="off"
        value={typed}
        onChange={(e) => {
          setTyped(e.target.value);
          again();
        }}
      />
      {pasting ? (
        <input
          aria-label="Translation"
          value={other}
          maxLength={20}
          placeholder="Translation"
          onChange={(e) => setOther(e.target.value)}
          style={{ width: 110 }}
        />
      ) : (
        <select
          aria-label="Translation"
          value={translation}
          onChange={(e) => {
            setInstead(undefined);
            rememberTranslation(e.target.value);
            if (ref) setAsked({ key: `${e.target.value}|${ref}` });
            again();
            field.current?.focus();
          }}
        >
          {status?.translations.map((t) => (
            <option key={t.id} value={t.id}>
              {translationLabel(t.id)} · {t.name}
            </option>
          ))}
        </select>
      )}
      <select
        aria-label="Look"
        value={like ?? patternValue(patterns, chosen.slide)}
        onChange={(e) => {
          setLike(e.target.value);
          field.current?.focus();
        }}
      >
        {patterns.map((x) => (
          <option key={x.pattern.slide.id} value={x.pattern.slide.id}>
            Like slide {x.number}
          </option>
        ))}
        <option value="plain">Plain</option>
      </select>
      {made && (
        <>
          <Count n={n} least={made.plan.least} most={made.plan.most} onChange={setWant} />
          {(made.differs || by === 'paragraphs') && (
            <button
              type="button"
              className="small"
              aria-pressed={by === 'paragraphs'}
              onMouseDown={keep}
              onClick={() => {
                setWant(n);
                setBy(by === 'words' ? 'paragraphs' : 'words');
              }}
            >
              By paragraph
            </button>
          )}
        </>
      )}
      <label className="check small">
        <input type="checkbox" checked={numbers} onChange={(e) => setNumbers(e.target.checked)} />
        Verse numbers
      </label>
      <span className="spacer" />
      <button type="button" className="small ghost" onClick={onClose}>
        Cancel
      </button>
      <button type="submit" className="small primary" disabled={!made && !toAsk}>
        {toAsk ? `Look up in the ${translationLabel(translation)}` : n > 1 ? `Add ${n} slides` : 'Add slide'}
      </button>
      {pasting && (
        <textarea
          aria-label="The words"
          placeholder="Paste the text here. It will be split across as many slides as needed."
          rows={4}
          value={words}
          onChange={(e) => {
            setWords(e.target.value);
            again();
          }}
        />
      )}
      <div className="verse-more small muted">
        <span role="status" data-bible-ref>
          {say ?? (ref ? (read.parts.length > 1 ? ref : bibleRefText(read.parts[0]!)) : '')}
        </span>
        {web && (
          <button type="button" className="small" onClick={() => setInstead(typed)}>
            Use the {translationLabel(WEB_PROTESTANT)}
          </button>
        )}
        {!pasting && here?.found?.copyright && <span>{here.found.copyright}</span>}
        <span className="spacer" />
        <button
          type="button"
          className="small ghost"
          onClick={() => {
            setPasting((v) => !v);
            again();
          }}
        >
          {pasting ? 'Look it up instead' : 'Paste the words instead'}
        </button>
        {keyed && (
          <a href="#/copyright" target="_blank" rel="noreferrer">
            Copyright
          </a>
        )}
        {!pasting && service === 'apiBible' && (
          <a href="https://api.bible" target="_blank" rel="noreferrer">
            Bible text from API.Bible
          </a>
        )}
        {!pasting && service === 'esv' && (
          <a href="https://www.esv.org" target="_blank" rel="noreferrer">
            esv.org
          </a>
        )}
      </div>
    </form>
  );
}

const patternValue = (all: ReturnType<typeof versePatterns>, s: Slide) =>
  all.some((x) => x.pattern.slide.id === s.id) ? s.id : 'plain';

const named = (m: VerseMark) => (m.verse ? `verse ${m.verse}` : 'the last words');

/** With a slide of a longer passage open: more or fewer slides, one verse over or back, a split at the cursor. */
export function SplitBar({ p, slide }: { p: Presentation; slide: Slide }) {
  const fonts = useFontTick();
  const r = useMemo(() => readingOf(p, slide.id), [p, slide.id]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `fonts`: measured again in the font that came
  const plan = useMemo(() => r && readingPlan(r, measureFor, r.slides.length), [r, fonts]);
  const box = readingBox(slide);
  const typing = useEditor((s) => !!box && s.inlineEditingId === box.id);
  const caret = useEditor((s) => (typing ? s.textRange.end : 0));
  useEffect(() => () => showHover(undefined), []);
  if (!r || !plan || !box) return null;
  const { marks } = box.passage;
  const next = r.slides[r.at + 1];
  const nextBox = readingBox(next);
  const at = typing ? splitPoint(box, caret) : undefined;
  const had = new Set(marks.map((m) => `${m.chapter}:${m.verse}`));
  const isNew = (c: number, v: number) => !had.has(`${c}:${v}`);
  const last = marks[marks.length - 1]!;
  const n = r.slides.length;
  if (n === 1 && plan.most < 2 && at === undefined) return null;

  const show = (q: Presentation, going = isNew) => {
    const s = getSlide(q, slide.id);
    showHover(s && faded(s, going));
  };
  const act = (fn: (q: Presentation) => Presentation) => {
    showHover(undefined);
    change(fn);
    // Fewer slides: the open one may have gone.
    const after = useEditor.getState().draft!;
    if (!getSlide(after, slide.id)) {
      const end = readingOf(after, r.slides[0]!.id)?.slides.pop();
      if (end) selectSlide(end.id);
    }
  };
  const tool = (label: string, run: () => void, point: () => void, hint?: string) => (
    <button
      type="button"
      className="small"
      onMouseDown={keep}
      onClick={() => {
        showHover(undefined);
        run();
      }}
      onPointerEnter={(e) => e.pointerType !== 'touch' && point()}
      onPointerLeave={() => showHover(undefined)}
      title={hint}
    >
      {label}
    </button>
  );
  const rest = at === undefined ? [] : box.text.slice(at, box.passage.end).trim().split(/\s+/);
  return (
    <div className="verse-row verse-fix" role="toolbar" aria-label="Where the passage splits">
      <Count
        n={n}
        least={plan.least}
        most={Math.max(plan.most, n)}
        onChange={(k) => act((q) => respread(q, slide.id, k, measureFor))}
        point={(k) => (k ? show(respread(p, slide.id, k, measureFor)) : showHover(undefined))}
      />
      {marks.length > 1 &&
        tool(
          `Move ${named(last)} to ${next ? 'the next' : 'a new'} slide`,
          () => act((q) => verseOn(q, slide.id)),
          () => showHover(faded(slide, (c, v) => c === last.chapter && v === last.verse)),
        )}
      {nextBox &&
        tool(
          `Bring ${named(nextBox.passage.marks[0]!)} here`,
          () => act((q) => verseBack(q, slide.id)),
          () => show(verseBack(p, slide.id)),
        )}
      {at !== undefined &&
        tool(
          `Split before “${rest
            .slice(0, 2)
            .join(' ')
            .replace(/[^\p{L}\p{N}]+$/u, '')}${rest.length > 2 ? '…' : ''}”`,
          () => splitHere(box, caret),
          () => showHover(faded(slide, () => false, at)),
          fmtShortcut('Enter'),
        )}
    </div>
  );
}
