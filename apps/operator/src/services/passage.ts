import {
  DEFAULT_FONT,
  DEFAULT_THEME,
  newId,
  passageBox,
  passageRef,
  type Slide,
  type TextObject,
  type TextStyle,
  translationLabel,
  type VerseMark,
} from '@ordo/domain';
import { create } from 'zustand';
import { measureFor } from '../views/editor/ops/measure.ts';
import {
  type MeasureFor,
  passageSlides,
  type VersePattern,
  type Verses,
} from '../views/editor/ops/verses.ts';
import { useLibrary } from '../state/library.ts';
import { useLive } from '../state/live.ts';

/*
 * A Bible passage for the screens (design/49): looked up, split over as many parts as it needs to be read, and kept for as long
 * as the service runs. Nothing of it is saved in the library.
 */

/** One verse, by where it is. */
export type VerseAt = Pick<VerseMark, 'chapter' | 'verse'>;
export type MadePassage = {
  /** The one on the screens says it (`LivePassage.id`). */
  id: string;
  /** "Romans 8:28–39", and the translation its words are of. */
  ref: string;
  translation: string;
  slides: Slide[];
  /** What each part begins with, and what it is called: "28–30", over chapters "8:38–9:2". */
  starts: VerseAt[];
  names: string[];
  copyright?: string;
};

/** "Romans 8:28–39 (ESV)" */
export const passageTitle = (p: Pick<MadePassage, 'ref' | 'translation'>): string =>
  `${p.ref} (${translationLabel(p.translation)})`;

/** A live message the hub takes is 64 KB at most (apps/hub ws.ts). */
const SEND_MAX_BYTES = 60_000;

/** The words as a song's are, over whatever background runs: no backdrop of their own. */
export function passagePattern(style: TextStyle): VersePattern {
  const box = (y: number, h: number, text: string, more: Partial<TextStyle>): TextObject => ({
    id: newId(),
    type: 'text',
    box: { x: 130, y, w: 1660, h, rotation: 0 },
    text,
    style: { ...style, align: 'center', valign: 'middle', autofit: 'shrink', ...more },
    opacity: 1,
  });
  const words = box(80, 810, 'x', {});
  const ref = box(905, 100, 'y', { fontSizePx: Math.round(style.fontSizePx * 0.55) });
  return { slide: { id: newId(), objects: [words, ref] }, box: words.id, ref: ref.id };
}

/** The church's own words' look; in a font the screens of this service do not have, ordo's. */
function wordsStyle(): TextStyle {
  const { themes, settings, fonts } = useLibrary.getState().data;
  const theme = themes.find((t) => t.id === settings.general.defaultThemeId) ?? DEFAULT_THEME;
  const { fontFamily } = theme.text;
  const has = (list: readonly { family: string; source: string }[]) =>
    list.some((f) => f.family === fontFamily && f.source !== 'bundled');
  const there = !has(fonts) || has(useLive.getState().state.resolved?.fonts ?? []);
  return there ? theme.text : { ...theme.text, fontFamily: DEFAULT_FONT };
}

/** `v` in parts. Undefined when there are no verses; throws when it is more than the screens are sent at once. */
export function makePassage(
  v: Verses & { copyright?: string },
  ref: string,
  style: TextStyle = wordsStyle(),
  measure: MeasureFor = measureFor,
): MadePassage | undefined {
  const made = passageSlides(v, passagePattern(style), measure, {
    numbers: v.verses.length > 1,
    now: new Date().toISOString(),
  });
  if (!made) return undefined;
  const marks = made.slides.map((s) => passageBox(s)!.passage.marks);
  const one = new Set(v.verses.map((x) => x.chapter)).size === 1;
  // What only an editor of slides reads stays here.
  const slides = made.slides.map(({ scripture: _, ...s }) => ({
    ...s,
    objects: s.objects.map((o) => {
      if (o.type !== 'text') return o;
      const { passage: _p, ...rest } = o;
      return rest;
    }),
  }));
  if (new TextEncoder().encode(JSON.stringify(slides)).length > SEND_MAX_BYTES)
    throw new Error('That is too long to show at once. Ask for fewer verses.');
  return {
    id: newId(),
    ref,
    translation: v.translation,
    slides,
    starts: marks.map((m) => ({ chapter: m[0]!.chapter, verse: m[0]!.verse })),
    names: marks.map((m) => {
      const said = passageRef('', m);
      return one ? said.replace(/^\d+:/, '') : said;
    }),
    ...(v.copyright ? { copyright: v.copyright } : {}),
  };
}

/** The part verse `at` is on. */
export function partOfVerse(p: Pick<MadePassage, 'starts'>, at: VerseAt): number {
  const i = p.starts.findLastIndex(
    (s) => s.chapter < at.chapter || (s.chapter === at.chapter && s.verse <= at.verse),
  );
  return Math.max(0, i);
}

// ---- The last one shown, until End service ----

/** What was typed, what was shown for it, and the part that was up last. */
export type ShownPassage = { typed: string; made: MadePassage; at: number; service: string };

const KEY = 'ordo.bible.last';
/** Which service runs: the same playlist may go live again. */
const service = (): string | undefined => {
  const { mode, resolved } = useLive.getState().state;
  return mode === 'live' ? resolved?.playlist.id : undefined;
};

export const useLastPassage = create<{ last?: ShownPassage }>(() => {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (raw) return { last: JSON.parse(raw) as ShownPassage };
  } catch {
    /* private mode, or none */
  }
  return {};
});

export function keepPassage(typed: string, made: MadePassage, at: number): void {
  const id = service();
  if (id) store({ typed, made, at, service: id });
}
function store(last: ShownPassage | undefined): void {
  useLastPassage.setState({ last });
  try {
    if (last) sessionStorage.setItem(KEY, JSON.stringify(last));
    else sessionStorage.removeItem(KEY);
  } catch {
    /* private mode */
  }
}
/** The one of the service that runs now. */
export function lastPassage(): ShownPassage | undefined {
  const { last } = useLastPassage.getState();
  return last && last.service === service() ? last : undefined;
}

// It follows the screens, whoever turns the parts, and ends with the service.
useLive.subscribe(({ state }, { state: was }) => {
  if (was.mode === 'live' && state.mode === 'idle') return store(undefined);
  const p = state.passage;
  const { last } = useLastPassage.getState();
  if (p && last && p.id === last.made.id && p.index !== last.at) store({ ...last, at: p.index });
});
