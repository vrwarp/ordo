import {
  backgroundOf,
  type Box,
  buildFor,
  joinText,
  parseSectionLabel,
  type Slide,
  type SlideObject,
  type TextObject,
  TRANSLATION_ROLE,
} from '@ordo/domain';
import { cloneSlide, lyricObject, textPiece } from '../ops.ts';

/*
 * Lines per slide of a song in a deck (design/31 §4.8): the slides of one section cut anew. Booth's re-flow of a
 * library song (`reflowSong`) is stricter on purpose, since labels, hot keys and the stream's text count there. Pure.
 */

/** `origin.role` of the credits on a song's first slide. */
export const CREDITS_ROLE = 'songCredits';
export const isCredits = (o: SlideObject) => o.origin?.role === CREDITS_ROLE;

/** What keeps a section's slides from being cut anew. */
export type LinesWhy =
  // Settings: "Change anyway" gives the whole section its first slide's.
  | 'transition'
  | 'background'
  | 'timing'
  | 'animation'
  | 'layout'
  // Content, which would be lost or come beside the wrong words.
  | 'picture'
  | 'video'
  | 'shape'
  | 'text'
  | 'sound'
  | 'other'
  | 'languages'
  | 'unsure'
  | 'reveal'
  | 'hidden'
  | 'long';

const SETTINGS = ['transition', 'background', 'timing', 'animation', 'layout'] as const;
type Setting = (typeof SETTINGS)[number];
export const onlySettings = (why: LinesWhy): boolean => (SETTINGS as readonly string[]).includes(why);

/**
 * Every field of a slide, and what it means for a song's slide in a deck. A new field of the schema has to be placed here.
 * `dropped`: nothing in a deck reads it, and it would be wrong beside other words, so a slide cut anew has none.
 */
const FIELDS: Record<keyof Slide, 'words' | 'own' | 'setting' | 'content' | 'harmless' | 'dropped'> = {
  id: 'own',
  song: 'own',
  secondOf: 'own',
  // Joined where their slides are (`CutSlide.from`).
  notes: 'own',
  hidden: 'own',
  objects: 'words',
  lyricObjectId: 'words',
  transition: 'setting',
  durationMs: 'setting',
  build: 'setting',
  layout: 'setting',
  theme: 'setting',
  backgroundMediaId: 'setting',
  backgroundFromNext: 'setting',
  // A song's slide without a background clears it with or without this (`expandCues`).
  clearBackground: 'harmless',
  // What to put back when a countdown goes: it belongs to the background.
  backgroundBefore: 'harmless',
  // Plays from its slide on: a later one's would be lost.
  audio: 'content',
  // The slide is a page's picture, or its objects stand in for a file's; or words quoted from a Bible passage.
  imported: 'content',
  prerender: 'content',
  scripture: 'content',
  // Where the slide came from. One that shows its picture instead of its objects is content (`showsPicture`).
  pptx: 'harmless',
  // The same picture, drawn here or there.
  draw: 'harmless',
  // An import's report, said when a service starts.
  cut: 'harmless',
  // A name from ProPresenter, which only Booth's grid shows. Kept by a slide that keeps its words (`cutSection`).
  label: 'dropped',
  hotKey: 'dropped',
  bottomThirdText: 'dropped',
  overrides: 'dropped',
};
const fieldsOf = (kind: (typeof FIELDS)[keyof Slide]) =>
  (Object.keys(FIELDS) as (keyof Slide)[]).filter((k) => FIELDS[k] === kind);
const CONTENT = fieldsOf('content').filter((k) => k !== 'audio');
const DROPPED = fieldsOf('dropped');

const showsPicture = (s: Slide) => s.pptx?.show === 'picture';
const bare = ({ id: _id, ...o }: SlideObject) => JSON.stringify(o);

// ---- which text boxes hold the words ----

const near = (a: Box, b: Box) =>
  a.rotation === b.rotation &&
  Math.abs(a.x + a.w / 2 - b.x - b.w / 2) < 40 &&
  Math.abs(a.y + a.h / 2 - b.y - b.h / 2) < 40;

const linesIn = (text: string) => text.split('\n').filter((l) => l.trim()).length;
const textsOf = (s: Slide): TextObject[] =>
  s.objects.filter((o): o is TextObject => o.type === 'text' && !isCredits(o) && !!o.text.trim());

/** The slides of a song, section by section, each section once. */
export type SongSlides = readonly (readonly Slide[])[];

/**
 * What a slide's text box is: words of the song (`words`), such as a second language, or the same on its slides whatever is
 * sung (`still`): the church's name, "Verse 1". Judged from the boxes at the same place in the whole song; `unsure` when
 * that does not tell.
 */
function kindOf(o: TextObject, song: SongSlides): 'words' | 'still' | 'unsure' {
  if (o.origin?.role === TRANSLATION_ROLE) return 'words';
  const sections = song
    .map((slides) =>
      slides.flatMap((s) => {
        const texts = textsOf(s);
        return texts
          .filter((t) => near(t.box, o.box))
          .map((t) => ({
            text: t.text,
            lines: linesIn(t.text),
            beside: Math.max(0, ...texts.filter((x) => x !== t).map((x) => linesIn(x.text))),
          }));
      }),
    )
    .filter((found) => found.length);
  const all = sections.flat();
  if (all.every((t) => parseSectionLabel(t.text))) return 'still';
  if (sections.some((found) => new Set(found.map((t) => t.text)).size > 1)) return 'words';
  const inStep = all.every((t) => t.lines === t.beside);
  if (sections.length > 1) {
    if (new Set(all.map((t) => t.text)).size === 1) return 'still';
    if (inStep) return 'words';
    // A translation would change within a section.
    if (sections.some((found) => found.length > 1)) return 'still';
    return all.every((t) => t.lines * 4 <= t.beside) ? 'still' : 'words';
  }
  if (all.length > 1) return inStep ? 'unsure' : 'still';
  return all[0]!.lines < 2 ? 'still' : inStep ? 'words' : 'unsure';
}

type Boxes = { words: TextObject[]; unsure: boolean };
function boxesOf(s: Slide, song: SongSlides): Boxes {
  const texts = textsOf(s);
  if (texts.length < 2) return { words: texts, unsure: false };
  const lyric = lyricObject(s);
  const kinds = new Map(texts.map((o) => [o, kindOf(o, song)]));
  const others = texts.filter((o) => o !== lyric && kinds.get(o) === 'words');
  // An import can take the church's name for the lyrics, when the words are in the other boxes.
  const still = !!lyric && kinds.get(lyric) === 'still' && others.length > 0 && song.length > 1;
  return {
    words: texts.filter((o) => (o === lyric ? !still : others.includes(o))),
    unsure: texts.some((o) => o !== lyric && kinds.get(o) === 'unsure'),
  };
}

/** The box the words of a slide are in: its lyric box, unless the song shows that it is none. */
export const wordsBox = (s: Slide, song: SongSlides): TextObject | undefined => {
  const { words } = boxesOf(s, song);
  const lyric = lyricObject(s);
  return words.find((o) => o === lyric) ?? words[0];
};

/** The most lines a slide of the song has in one box: what "Lines per slide" starts at. */
export const linesOf = (song: SongSlides): number =>
  Math.max(1, ...song.flat().flatMap((s) => boxesOf(s, song).words.map((o) => linesIn(o.text))));

// ---- cutting ----

/** Lines that stay together: one of the words, with those of the other languages that go with it. */
type Unit = { slide: number; first: boolean; lines: number[] };

/** The slide's words as units; `odd`: its boxes' lines do not go into each other, so it is one unit. */
function unitsOf(words: readonly TextObject[], slide: number): { units: Unit[]; odd: boolean } {
  const counts = words.map((o) => linesIn(o.text));
  const n = Math.min(...counts);
  if (counts.some((c) => c % n)) return { units: [{ slide, first: true, lines: counts }], odd: true };
  const lines = counts.map((c) => c / n);
  return { units: Array.from({ length: n }, (_, i) => ({ slide, first: i === 0, lines })), odd: false };
}

/**
 * Units put on slides, each with at most `n` lines in a box. One line for one and one line for two do not share a slide: which
 * of them go together could not be told afterwards.
 */
function groupsOf(units: readonly Unit[], n: number): Unit[][] {
  const out: Unit[][] = [];
  let sums: number[] = [];
  for (const u of units) {
    const next = u.lines.map((c, i) => c + (sums[i] ?? 0));
    const alike = out.at(-1)?.[0]?.lines.join() === u.lines.join();
    if (alike && Math.max(...next) <= n) {
      out.at(-1)!.push(u);
      sums = next;
    } else {
      out.push([u]);
      sums = u.lines;
    }
  }
  return out;
}

/** `text` cut after so many lines each; empty lines stay with the line before them. */
function piecesOf(text: string, counts: readonly number[]): [number, number][] {
  const starts: number[] = [];
  let at = 0;
  for (const l of text.split('\n')) {
    if (l.trim()) starts.push(at);
    at += l.length + 1;
  }
  let line = 0;
  return counts.map((c) => {
    const from = line === 0 ? 0 : starts[line]!;
    line += c;
    return [from, line < starts.length ? starts[line]! - 1 : text.length];
  });
}

/** The slide's setting as text, `''` for none; what it is set to is the same when the text is. */
function setting(s: Slide, k: Setting): string {
  const of = (...v: unknown[]) => (v.every((x) => x === undefined) ? '' : JSON.stringify(v));
  switch (k) {
    case 'transition':
      return of(s.transition);
    case 'timing':
      return of(s.durationMs);
    case 'layout':
      return of(s.layout, s.theme);
    case 'background': {
      const under = backgroundOf(s);
      return of(
        under.length ? under.map(bare) : undefined,
        s.backgroundMediaId,
        s.backgroundMediaId ? undefined : s.backgroundFromNext,
      );
    }
    case 'animation': {
      const place = new Map(s.objects.map((o, i) => [o.id, i]));
      return of(
        s.build?.length
          ? s.build.map((e) => ({
              ...e,
              target: e.target && [place.get(e.target.objectId), e.target.paras],
            }))
          : undefined,
      );
    }
  }
}

/** Settings that are of one moment: on the section's first slide alone they stay there. */
const MOMENTS: readonly Setting[] = ['transition', 'timing', 'animation'];

const FIELDS_OF: Record<Setting, readonly (keyof Slide)[]> = {
  transition: ['transition'],
  timing: ['durationMs'],
  animation: ['build'],
  layout: ['layout', 'theme'],
  background: ['backgroundMediaId', 'backgroundFromNext', 'clearBackground', 'backgroundBefore'],
};

const kindOfObject = (o: SlideObject): LinesWhy =>
  o.type === 'text' ? 'text' : o.type === 'shape' ? 'shape' : o.play ? 'video' : 'picture';

/** What the slides show beside the words that they do not have in common. */
function different(slides: readonly Slide[], words: readonly Boxes[]): LinesWhy | undefined {
  const rest = slides.map((s, i) => {
    const under = new Set(backgroundOf(s));
    return s.objects.filter((o) => !under.has(o) && !words[i]!.words.includes(o as TextObject));
  });
  const had = rest[0]!.map(bare);
  for (const objects of rest.slice(1)) {
    const own = objects.map(bare);
    const extra =
      objects.find((_, i) => !had.includes(own[i]!)) ?? rest[0]!.find((_, i) => !own.includes(had[i]!));
    if (extra) return kindOfObject(extra);
    // The same ones in another order, or one twice.
    if (own.join() !== had.join())
      return own.length === had.length ? 'layout' : kindOfObject(objects[0] ?? rest[0]![0]!);
  }
  return undefined;
}

/** Each slide's boxes in the order of the first slide's, by their places; nothing when they are not the same boxes. */
function inOrder(words: readonly Boxes[]): TextObject[][] | undefined {
  const first = words[0]!.words;
  const out: TextObject[][] = [];
  for (const { words: own } of words) {
    if (own.length !== first.length) return undefined;
    if (own.length === 1) {
      out.push(own);
      continue;
    }
    const far = (a: Box, b: Box) => Math.hypot(a.x + a.w / 2 - b.x - b.w / 2, a.y + a.h / 2 - b.y - b.h / 2);
    const matched = first.map((f) => [...own].sort((a, b) => far(a.box, f.box) - far(b.box, f.box))[0]!);
    if (new Set(matched).size !== own.length) return undefined;
    out.push(matched);
  }
  return out;
}

/** The schema's bound on a text (`TextObject.text`). */
const TEXT_MAX = 20_000;

/** A slide after the cut, without the credits. */
export type CutSlide = {
  slide: Slide;
  /** The slide it takes the place of; absent for one more. */
  at?: number;
  /** The slides that start on it: their notes are its notes. */
  from: number[];
};

/**
 * Slides one after the other that all have words. Where something keeps them from sharing their lines, but the lines asked for
 * need no sharing (from 4 to 2), each is cut for itself: its parts have what it had.
 */
function cutRun(
  slides: readonly Slide[],
  start: number,
  n: number,
  song: SongSlides,
  anyway: boolean,
): CutSlide[] | LinesWhy | undefined {
  const made = cutTogether(slides, start, n, song, anyway);
  if (typeof made !== 'string' || slides.length < 2) return made;
  const units = slides.map((s, i) => unitsOf(boxesOf(s, song).words, i).units);
  const apart = units.reduce((sum, u) => sum + groupsOf(u, n).length, 0);
  if (apart === slides.length || apart > groupsOf(units.flat(), n).length) return made;
  const out: CutSlide[] = [];
  for (const [i, slide] of slides.entries()) {
    const own = cutTogether([slide], start + i, n, song, anyway);
    if (typeof own === 'string') return own;
    out.push(...(own ?? [{ slide, at: start + i, from: [start + i] }]));
  }
  return out;
}

function cutTogether(
  slides: readonly Slide[],
  start: number,
  n: number,
  song: SongSlides,
  anyway: boolean,
): CutSlide[] | LinesWhy | undefined {
  const words = slides.map((s) => boxesOf(s, song));
  const made = words.map((b, i) => unitsOf(b.words, i));
  const units = made.flatMap((x) => x.units);
  const groups = groupsOf(units, n);
  const asTheyAre = (made: readonly Unit[][]) =>
    made.length === slides.length && made.every((g, i) => g.every((u) => u.slide === i));
  if (asTheyAre(groups)) {
    // How the other languages' lines go with them can be all that keeps the words from the slides asked for.
    const alone = units.flatMap((u) =>
      Array.from({ length: Math.max(...u.lines) }, (): Unit => ({ ...u, lines: [1] })),
    );
    return asTheyAre(groupsOf(alone, n)) ? undefined : 'languages';
  }

  // The words first: whether they can be cut at all.
  if (words.some((b) => b.unsure)) return 'unsure';
  const boxes = inOrder(words);
  if (!boxes) {
    // A box that other slides of the section have too is a language that is missing here; else it is one of its own.
    const all = words.flatMap((b) => b.words);
    const shared = (o: TextObject) => all.filter((x) => near(x.box, o.box)).length > 1;
    const most = Math.max(...words.map((b) => b.words.length));
    return words.filter((b) => b.words.length === most).every((b) => b.words.every(shared))
      ? 'languages'
      : 'text';
  }
  if (made.some((x) => x.odd)) return 'languages';
  if (slides.some((s) => s.objects.some((o) => o.type === 'text' && o.paras?.some((x) => x?.hidden))))
    return 'reveal';
  if (slides.some((s) => showsPicture(s) || CONTENT.some((k) => s[k] !== undefined))) return 'other';
  if (slides.slice(1).some((s) => s.audio)) return 'sound';
  const extra = different(slides, words);
  if (extra && !onlySettings(extra)) return extra;

  const first = slides[0]!;
  /** Settings that only the first slide after the cut has. */
  const once = new Set<Setting>();
  for (const k of SETTINGS) {
    const own = slides.map((s) => setting(s, k));
    // Effects on single lines are about one slide's lines.
    const onLines =
      k === 'animation' && slides.length > 1 && slides.some((s) => s.build?.some((e) => e.target?.paras));
    if (own.every((x) => x === own[0]) && !onLines) continue;
    if (MOMENTS.includes(k) && own.slice(1).every((x) => !x)) once.add(k);
    else if (!anyway) return k;
  }
  if (extra && !anyway) return extra;

  const joined = boxes[0]!.map((o, i) => boxes.slice(1).reduce((a, b) => joinText(a, b[i]!), o));
  if (joined.some((o) => o.text.length > TEXT_MAX)) return 'long';
  const places = boxes[0]!.map((o) => first.objects.indexOf(o));
  const pieces = joined.map((o, i) =>
    piecesOf(
      o.text,
      groups.map((g) => g.reduce((sum, u) => sum + u.lines[i]!, 0)),
    ),
  );
  return groups.map((g, k): CutSlide => {
    const like: Slide = { ...(k ? cloneSlide(first) : first) };
    for (const f of DROPPED) delete like[f];
    if (k) {
      delete like.audio;
      for (const s of once) for (const f of FIELDS_OF[s]) delete like[f];
    }
    like.objects = like.objects.map((o, i) => {
      const box = places.indexOf(i);
      if (box < 0) return o;
      const made = { ...textPiece(joined[box]!, ...pieces[box]![k]!), id: o.id };
      // A box made for fewer lines: smaller words rather than words past the edge of the screen.
      const most = Math.max(...boxes.map((b) => linesIn(b[box]!.text)));
      return linesIn(made.text) > most
        ? { ...made, style: { ...made.style, autofit: 'shrink' as const } }
        : made;
    });
    if (like.build) like.build = buildFor(like);
    const from = g.filter((u) => u.first).map((u) => u.slide);
    const own = g[0]!.first ? g[0]!.slide : undefined;
    // All of one slide and nothing else: still the slide its label names.
    const whole =
      own !== undefined && from.length === 1 && g.length === units.filter((u) => u.slide === own).length;
    if (whole && slides[own]!.label !== undefined) like.label = slides[own]!.label;
    return {
      slide: like,
      ...(own === undefined ? {} : { at: start + own }),
      from: from.map((i) => start + i),
    };
  });
}

/**
 * A section's slides (without the credits) cut every `n` lines; `undefined` when that is how they are. A slide without words
 * stays where it is, with the words before and after it on their own sides. Otherwise what is in the way, which `anyway`
 * passes over when it is only a setting. `song`: all its sections, to tell words from what every slide shows.
 */
export function cutSection(
  slides: readonly Slide[],
  n: number,
  song: SongSlides,
  anyway = false,
): CutSlide[] | LinesWhy | undefined {
  const out: CutSlide[] = [];
  let changed = false;
  const whys: LinesWhy[] = [];
  for (let i = 0; i < slides.length; ) {
    let end = i;
    while (end < slides.length && textsOf(slides[end]!).length) end++;
    if (end === i) {
      out.push({ slide: slides[i]!, at: i, from: [i] });
      i++;
      continue;
    }
    const run = slides.slice(i, end);
    const cut = cutRun(run, i, n, song, anyway);
    if (typeof cut === 'string') whys.push(cut);
    if (Array.isArray(cut)) changed = true;
    out.push(
      ...(Array.isArray(cut) ? cut : run.map((slide, k): CutSlide => ({ slide, at: i + k, from: [i + k] }))),
    );
    i = end;
  }
  // What "Change anyway" cannot do is what there is to say.
  const why = whys.find((w) => !onlySettings(w)) ?? whys[0];
  if (why) return why;
  return changed ? out : undefined;
}

// ---- saying it ----

export type LinesLeft = { code: string; label: string; why: LinesWhy };

/** What one slide of a section has. */
const HAS: Partial<Record<LinesWhy, string>> = {
  transition: 'a transition of its own',
  background: 'a background of its own',
  timing: 'a time of its own before the next slide',
  animation: 'an animation of its own',
  layout: 'a layout of its own',
  picture: 'a picture of its own',
  video: 'a video of its own',
  shape: 'a shape of its own',
  text: 'a text box of its own',
  sound: 'a sound of its own',
};
const IS: Partial<Record<LinesWhy, [one: string, many: string]>> = {
  languages: [
    'its two languages don’t have matching lines on every slide',
    'their two languages don’t have matching lines on every slide',
  ],
  unsure: [
    'it isn’t clear which lines of its two text boxes belong together',
    'it isn’t clear which lines of their two text boxes belong together',
  ],
  reveal: ['its lines appear one by one', 'their lines appear one by one'],
  hidden: ['only some of its slides are hidden', 'only some of their slides are hidden'],
  other: [
    'one of its slides is a picture or a Bible passage',
    'some of their slides are pictures or Bible passages',
  ],
  long: ['it has too many words', 'they have too many words'],
};
/** What the person can do, where "Change anyway" cannot. */
const DO: Partial<Record<LinesWhy, string>> = {
  picture: 'Delete the picture or put it on every slide of the section, then try again.',
  video: 'Delete the video or put it on every slide of the section, then try again.',
  shape: 'Delete the shape or put it on every slide of the section, then try again.',
  text: 'Delete that text box or put it on every slide of the section, then try again.',
  sound: 'Remove the sound or put it on the section’s first slide, then try again.',
  languages: 'Give both languages the same number of lines on each slide, then try again.',
  hidden: 'Show the hidden slides or delete them, then try again.',
};
/** What "Change anyway" takes from the first slide. */
const TAKES: Record<Setting, string> = {
  transition: 'transition',
  background: 'background',
  timing: 'time',
  animation: 'animation',
  layout: 'layout',
};
const byHand = 'Its slides can be changed by hand.';

const because = (why: LinesWhy, many: boolean): string =>
  HAS[why]
    ? many
      ? `some of their slides have ${HAS[why]!.replace('its own', 'their own')}`
      : `one of its slides has ${HAS[why]}`
    : IS[why]![many ? 1 : 0];

function names(labels: readonly string[]): string {
  const unique = [...new Set(labels)];
  const shown = unique.length > 3 ? unique.slice(0, 2) : unique;
  const more = unique.length - shown.length;
  const all = more ? [...shown, `${more} more`] : shown;
  return all.length > 1 ? `${all.slice(0, -1).join(', ')} and ${all.at(-1)}` : all[0]!;
}

/** The message about the sections left as they are, and whether "Change anyway" would change any of them. */
export function linesLeftText(left: readonly LinesLeft[]): { text: string; anyway: boolean } | undefined {
  if (!left.length) return undefined;
  const settings = left.filter((x) => onlySettings(x.why));
  const content = left.filter((x) => !onlySettings(x.why));
  const say = (some: readonly LinesLeft[]) => {
    const many = new Set(some.map((x) => x.label)).size > 1;
    const were = many ? 'were left as they are' : 'was left as it is';
    const whys = new Set(some.map((x) => x.why));
    const { why, label } = some[0]!;
    if (whys.size === 1) return `${names(some.map((x) => x.label))} ${were}: ${because(why, many)}.`;
    return `${names(some.map((x) => x.label))} ${were}. In ${label}, ${because(why, false)}.`;
  };
  const text: string[] = [];
  if (content.length) {
    text.push(
      say(content),
      DO[content[0]!.why] ?? (content.length > 1 ? 'Their slides can be changed by hand.' : byHand),
    );
  }
  if (settings.length) {
    const many = new Set(settings.map((x) => x.label)).size > 1;
    const whys = new Set(settings.map((x) => x.why));
    const what = whys.size === 1 ? TAKES[settings[0]!.why as Setting] : 'settings';
    text.push(say(settings), `“Change anyway” gives ${many ? 'each' : 'it'} the ${what} of its first slide.`);
  }
  return { text: text.join(' '), anyway: settings.length > 0 };
}
