import {
  type BibleVerse,
  editText,
  joinText,
  newId,
  type Passage,
  passageBox,
  newLabels,
  passageLabel,
  passageMade,
  passageRef,
  parseBibleRef,
  type Presentation,
  replaceText,
  type Slide,
  type TextObject,
  type TextRun,
  type VerseMark,
  verseSpan,
} from '@ordo/domain';
import { cloneSlide, findSlide } from '../ops.ts';
import { withSlide } from './common.ts';
import { slideOf } from './layouts.ts';
import { boxFitter, type Measure, planSplit, type SplitBy, type SplitPlan } from './verseSplit.ts';

/*
 * Bible verses in a deck (design/33): a box that becomes a verse, a reading made into slides, and its split changed
 * afterwards. Slides are joined and cut again, never fetched again, so changed words and formatting stay. Pure.
 */

export type Verses = {
  /** "ESV", "web-protestant". */
  translation: string;
  book: string;
  provider: string;
  verses: readonly BibleVerse[];
};
/** Widths of words in the font of box `o`, at its own size. */
export type MeasureFor = (o: TextObject) => Measure;
type VerseBox = TextObject & { passage: Passage };

// ---- Words ---------------------------------------------------------------------------------------------

/** The run that styles most of the letters of `o`, when one styles more than half of them. */
export function mainRun(o: TextObject): Partial<TextRun> {
  let best: TextRun | undefined;
  for (const r of o.runs ?? [])
    if ((r.baseline ?? 0) === 0 && (!best || r.end - r.start > best.end - best.start)) best = r;
  if (!best || (best.end - best.start) * 2 <= o.text.length) return {};
  const { start: _s, end: _e, link: _l, ...style } = best;
  return style;
}

/** `verses` as the words of a box with their marks. The numbers show when `numbers`. */
function wordsOf(v: Verses, numbers: boolean): { text: string; marks: VerseMark[] } {
  let text = '';
  const marks = v.verses.map((x, i): VerseMark => {
    // Poetry goes on its own line; prose runs on.
    if (i) text += x.text.includes('\n') || v.verses[i - 1]!.text.includes('\n') ? '\n' : ' ';
    const n = numbers && x.verse ? String(x.verse) : '';
    const at = text.length;
    text += `${n && `${n} `}${x.text}`;
    return {
      at,
      digits: n.length,
      chapter: x.chapter,
      verse: x.verse,
      ...(x.para ? { para: x.para } : {}),
    };
  });
  return { text, marks };
}

/** `runs` with `add`'s style over its range. */
export function styled(runs: readonly TextRun[], add: TextRun): TextRun[] {
  const out: TextRun[] = [];
  let at = add.start;
  const { start: _s, end: _e, ...style } = add;
  for (const r of runs) {
    if (r.end <= add.start || r.start >= add.end) {
      out.push(r);
      continue;
    }
    if (r.start < add.start) out.push({ ...r, end: add.start });
    if (r.start > at) out.push({ ...style, start: at, end: r.start });
    out.push({ ...r, ...style, start: Math.max(r.start, add.start), end: Math.min(r.end, add.end) });
    at = Math.min(r.end, add.end);
    if (r.end > add.end) out.push({ ...r, start: add.end });
  }
  if (at < add.end) out.push({ ...style, start: at, end: add.end });
  return out.sort((a, b) => a.start - b.start);
}

/** Box `o` holding `text` in its own look, the numbers of `marks` small and raised. */
function dress(o: TextObject, text: string, marks: readonly VerseMark[], base = mainRun(o)): TextObject {
  const runs: TextRun[] = Object.keys(base).length && text ? [{ ...base, start: 0, end: text.length }] : [];
  const raised = marks
    .filter((m) => m.digits)
    .reduce(
      (all, m) =>
        styled(all, {
          start: m.at,
          end: m.at + m.digits,
          sizeScale: (base.sizeScale ?? 1) * 0.6,
          baseline: 0.3,
        }),
      runs,
    );
  const { runs: _r, paras, passage: _p, ...rest } = o;
  // A verse is not a list, whatever the box was.
  const { bullet: _b, indentPx: _i, firstLinePx: _f, soft: _so, level: _l, ...para } = paras?.[0] ?? {};
  const { fitScale: _fs, fitHold: _fh, ...style } = o.style;
  return {
    ...rest,
    style,
    text,
    ...(raised.length ? { runs: raised } : {}),
    ...(Object.keys(para).length ? { paras: text.split('\n').map(() => para) } : {}),
  };
}

export function verseWords(
  o: TextObject,
  v: Verses,
  opts: { numbers: boolean; now: string; id?: string },
): VerseBox {
  const { text, marks } = wordsOf(v, opts.numbers);
  return {
    ...dress(o, text, marks),
    passage: {
      id: opts.id ?? newId(),
      translation: v.translation,
      book: v.book,
      provider: v.provider,
      fetchedAt: opts.now,
      made: passageMade(text),
      end: text.length,
      marks,
    },
  };
}

/** `words` with `tail` on a line of its own after them, not part of the passage. */
function withTail(words: VerseBox, tail: TextObject): VerseBox {
  return { ...joinText(words, tail), passage: words.passage };
}

/** Box `o` turned into the verses, their reference under them. One verse has no number. */
export function verseInBox(o: TextObject, v: Verses, now: string): VerseBox {
  const words = verseWords(o, v, { numbers: v.verses.length > 1, now });
  return withTail(words, dress(o, `— ${passageLabel(words.passage)}`, []));
}

/** Whether nobody has changed the words since they were added. */
const asMade = (o: VerseBox) => o.passage.made === passageMade(o.text.slice(0, o.passage.end));

/** A verse box as its words alone and what stands after them: its own reference line, or nothing. */
function apart(o: VerseBox): { words: VerseBox; tail?: TextObject } {
  const after = o.text.slice(o.passage.end);
  if (!after.trim()) return { words: cut(o, 0, o.passage.end) as VerseBox };
  const own =
    newLabels(after)
      .replace(/^\s*[—–-]?\s*/, '')
      .trim() === passageLabel(o.passage);
  // Words somebody added after the passage belong to it from now on: they are never dropped.
  if (!own) return { words: { ...o, passage: { ...o.passage, end: o.text.length } } };
  const { passage: _, ...tail } = replaceText(
    o,
    0,
    o.passage.end + (/^\s*/.exec(after)?.[0].length ?? 0),
    '',
  );
  return { words: cut(o, 0, o.passage.end) as VerseBox, tail };
}

const cut = (o: TextObject, from: number, to: number): TextObject =>
  replaceText(replaceText(o, to, o.text.length, ''), 0, from, '');

/** `o` in two at `at`, the space between them gone. */
function cutAt(o: TextObject, at: number): [VerseBox, VerseBox] {
  const end = o.text.slice(0, at).trimEnd().length;
  const start = at + (/^\s*/.exec(o.text.slice(at))?.[0].length ?? 0);
  return [cut(o, 0, end) as VerseBox, cut(o, start, o.text.length) as VerseBox];
}

function pieces(o: VerseBox, cuts: readonly number[]): VerseBox[] {
  const out: VerseBox[] = [];
  let rest = o;
  for (const c of [...cuts].reverse()) {
    const [a, b] = cutAt(rest, c);
    out.unshift(b);
    rest = a;
  }
  return [rest, ...out];
}

function joined(a: VerseBox, b: VerseBox): VerseBox {
  if (!a.text.trim()) return b;
  if (!b.text.trim()) return a;
  const last = a.passage.marks[a.passage.marks.length - 1]!;
  const first = b.passage.marks[0]!;
  const goesOn = !first.digits && first.chapter === last.chapter && first.verse === last.verse;
  const j = joinText(a, b);
  const line = !goesOn && (a.text.includes('\n') || b.text.includes('\n'));
  return (line ? j : replaceText(j, a.text.length, a.text.length + 1, ' ')) as VerseBox;
}

// ---- Slides --------------------------------------------------------------------------------------------

/** The box of a reading's slide: undefined for a verse in someone's own box. */
export function readingBox(s: Slide | undefined): VerseBox | undefined {
  const o = s && passageBox(s);
  return o?.passage.reading ? o : undefined;
}

function scriptureField(p: Passage, text: string): Pick<Slide, 'scripture'> {
  const first = p.marks[0]!;
  const last = p.marks[p.marks.length - 1]!;
  if (!p.book || !first.verse) return {};
  return {
    scripture: {
      ref: {
        translation: p.translation,
        book: p.book,
        chapter: first.chapter,
        verseFrom: first.verse,
        ...(last.verse > first.verse ? { verseTo: last.verse } : {}),
      },
      text,
      fetchedAt: p.fetchedAt,
      provider: p.provider,
      follows: true,
    },
  };
}

/** `s` with its box `id` holding `words`; what named the old verses there names the new ones. */
function withWords(s: Slide, id: string, words: VerseBox, was?: string): Slide {
  const label = passageLabel(words.passage);
  const objects = s.objects.map((o) => {
    if (o.type !== 'text') return o;
    if (o.id === id) {
      const { runs: _r, paras: _p, ...rest } = o;
      const { fitScale: _f, fitHold: _h, ...style } = o.style;
      const tail = o.passage && apart(o as VerseBox).tail;
      const next: VerseBox = {
        ...rest,
        style,
        text: words.text,
        ...(words.runs ? { runs: words.runs } : {}),
        ...(words.paras ? { paras: words.paras } : {}),
        passage: words.passage,
      };
      return tail ? withTail(next, editText(tail, newLabels(tail.text).replace(was ?? '\0', label))) : next;
    }
    return was && newLabels(o.text).trim() === was ? editText(o, label) : o;
  });
  const { scripture: _, ...rest } = s;
  return { ...rest, objects, ...scriptureField(words.passage, words.text) };
}

/** A copy of `s` for more of the same passage: its look without what belongs to that one slide. */
function another(s: Slide): Slide {
  const {
    notes: _n,
    hidden: _h,
    secondOf: _s,
    audio: _a,
    midi: _m,
    midiCues: _mc,
    onShow: _w,
    label: _l,
    hotKey: _k,
    durationMs: _d,
    bottomThirdText: _b,
    scripture: _sc,
    ...rest
  } = cloneSlide(s);
  return rest;
}

/** The look of a passage's slides: a slide that holds one, its box for the words and the one for the reference. */
export type VersePattern = { slide: Slide; box: string; ref?: string; tail?: string };

/** "Romans 8:28-39 (NIV)", "John 3:16 ESV": a reference and nothing else, whatever the translation. */
const bareRef = (t: string) => {
  const parts = t
    .trim()
    .replace(/[\s,]+\(?[A-Za-z][A-Za-z-]{1,5}\d?\)?$/, '')
    .split(',');
  return !!parseBibleRef(parts[0]!) && parts.slice(1).every((x) => /^\s*\d+(\s*[-–]\s*\d+)?\s*$/.test(x));
};

/** How many lines of its own size a box holds. A line of a point with a reference typed under it is no passage. */
const linesIn = ({ box, style }: TextObject) => box.h / (style.fontSizePx * style.lineHeight);

/** How a slide shows scripture: one made here, or any with a box of words and a box with only their reference. */
export function versePattern(s: Slide): VersePattern | undefined {
  if (s.imported || s.prerender || s.pptx?.class === 'picture') return undefined;
  const texts = s.objects.filter((o): o is TextObject => o.type === 'text' && !!o.text.trim());
  const own = readingBox(s);
  if (own) {
    const ref = texts.find((o) => o !== own && newLabels(o.text).trim() === passageLabel(own.passage));
    return {
      slide: s,
      box: own.id,
      ...(ref ? { ref: ref.id } : {}),
      ...(apart(own).tail ? { tail: '— ' } : {}),
    };
  }
  const ref = texts.find((o) => bareRef(o.text));
  if (!ref) return undefined;
  const words = texts
    .filter((o) => o !== ref && !o.paras?.some((p) => p?.bullet) && linesIn(o) >= 2.5)
    .sort((a, b) => b.text.length - a.text.length)[0];
  return words && words.text.length >= 40 ? { slide: s, box: words.id, ref: ref.id } : undefined;
}

/** The slides of the deck a new passage can look like, one of each reading, by their place in the deck. */
export function versePatterns(p: Presentation): { pattern: VersePattern; number: number }[] {
  const seen = new Set<string>();
  return p.sections
    .flatMap((s) => s.slides)
    .flatMap((s, i) => {
      const pattern = versePattern(s);
      const id = readingBox(s)?.passage.id;
      if (!pattern || (id && seen.has(id))) return [];
      if (id) seen.add(id);
      return [{ pattern, number: i + 1 }];
    });
}

/** The deck's own quote layout, for a deck with no scripture slide yet. */
export function plainPattern(deck: Presentation): VersePattern {
  const slide = slideOf(deck, 'quote', { body: 'x', caption: 'y' });
  const texts = slide.objects.filter((o): o is TextObject => o.type === 'text');
  const at = (t: string) => texts.find((o) => o.text === t)?.id;
  const box = at('x') ?? texts[0]?.id;
  if (!box) return { slide, box: '' };
  const ref = at('y');
  return { slide, box, ...(ref ? { ref } : {}) };
}

export type MadePassage = {
  slides: Slide[];
  plan: SplitPlan;
  /** Whether splitting by paragraph (or by words, when that is on) gives other slides. */
  differs: boolean;
};

/** Slides of a passage that look like `pattern`, each naming its own verses and the translation. */
export function passageSlides(
  v: Verses,
  pattern: VersePattern,
  measureFor: MeasureFor,
  opts: { want?: number; by?: SplitBy; numbers: boolean; now: string },
): MadePassage | undefined {
  const from = pattern.slide.objects.find((o): o is TextObject => o.id === pattern.box && o.type === 'text');
  if (!from || !v.verses.length) return undefined;
  const by = opts.by ?? 'words';
  const fresh = verseWords(from, v, { numbers: opts.numbers, now: opts.now });
  const all: VerseBox = {
    ...fresh,
    // A passage has to fit whatever the box it is modelled on did.
    style: { ...fresh.style, autofit: 'shrink' },
    passage: { ...fresh.passage, reading: true, ...(by === 'paragraphs' ? { split: by } : {}) },
  };
  const fit = boxFitter(all, measureFor(all), mainRun(from).sizeScale);
  const plan = planSplit(all, fit, { want: opts.want, by });
  const other = planSplit(all, fit, { want: plan.slides, by: by === 'words' ? 'paragraphs' : 'words' });
  const slides = pieces(all, plan.cuts).map((words) => {
    const s = another(pattern.slide);
    const boxAt = s.objects[pattern.slide.objects.indexOf(from)]!;
    const refAt = s.objects[pattern.slide.objects.findIndex((o) => o.id === pattern.ref)];
    const label = passageLabel(words.passage);
    const made = { ...words, passage: { ...words.passage, made: passageMade(words.text) } };
    const objects = s.objects.map((o) => {
      if (o === boxAt) {
        const box: VerseBox = { ...made, id: o.id };
        return pattern.tail ? withTail(box, dress(from, `${pattern.tail}${label}`, [])) : box;
      }
      return o === refAt && o.type === 'text' ? dress(o, label, []) : o;
    });
    return { ...s, objects, ...scriptureField(made.passage, made.text) };
  });
  return { slides, plan, differs: other.cuts.join() !== plan.cuts.join() };
}

// ---- The split of a reading that is in the deck -----------------------------------------------------------

export type Reading = { si: number; from: number; slides: Slide[]; at: number };

/** The slides of the reading slide `slideId` is one of: those side by side with the same passage. */
export function readingOf(p: Presentation, slideId: string | undefined): Reading | undefined {
  const pos = slideId ? findSlide(p, slideId) : null;
  if (!pos) return undefined;
  const all = p.sections[pos.si]!.slides;
  const id = readingBox(all[pos.i])?.passage.id;
  if (!id) return undefined;
  const same = (i: number) => readingBox(all[i])?.passage.id === id;
  let from = pos.i;
  let to = pos.i;
  while (from > 0 && same(from - 1)) from--;
  while (to < all.length - 1 && same(to + 1)) to++;
  return { si: pos.si, from, slides: all.slice(from, to + 1), at: pos.i - from };
}

const partsOf = (r: Reading) => r.slides.map((s) => apart(readingBox(s)!).words);
const whole = (r: Reading) => partsOf(r).reduce(joined);

/** `p` with the reading's slides replaced by `slides`. */
function withSlides(p: Presentation, r: Reading, slides: readonly Slide[]): Presentation {
  return {
    ...p,
    sections: p.sections.map((s, k) =>
      k === r.si
        ? {
            ...s,
            slides: [...s.slides.slice(0, r.from), ...slides, ...s.slides.slice(r.from + r.slides.length)],
          }
        : s,
    ),
  };
}

const alike = (a: Passage, b: Passage) => {
  const say = (p: Passage) => JSON.stringify(Object.entries(p).sort(([x], [y]) => (x < y ? -1 : 1)));
  return say(a) === say(b);
};

/** The reading's words shared as `parts`: its slides keep their place, more are made like them, or some go. */
function share(p: Presentation, r: Reading, parts: readonly VerseBox[]): Presentation {
  const { id } = readingBox(r.slides[r.at])!.passage;
  const kept = r.slides.every((s) => asMade(readingBox(s)!));
  const slides = parts.map((words, i): Slide => {
    const s = r.slides[i] ?? another(r.slides[r.slides.length - 1]!);
    const box = readingBox(s)!;
    const { made: _, ...passage } = words.passage;
    const next = {
      ...words,
      passage: {
        ...passage,
        id,
        reading: true,
        ...(kept ? { made: passageMade(words.text) } : {}),
      },
    };
    if (r.slides[i] && box.text.slice(0, box.passage.end) === words.text && alike(box.passage, next.passage))
      return s;
    return withWords(s, box.id, next, passageLabel(box.passage));
  });
  return withSlides(p, r, slides);
}

/** How the reading of slide `slideId` can be spread: what "− 4 slides +" says. */
export function readingPlan(
  r: Reading,
  measureFor: MeasureFor,
  want?: number,
  by?: SplitBy,
): SplitPlan & { by: SplitBy } {
  const all = whole(r);
  const how = by ?? all.passage.split ?? 'words';
  const fit = boxFitter(all, measureFor(all), mainRun(all).sizeScale);
  return { ...planSplit(all, fit, { want, by: how }), by: how };
}

/** The whole reading spread again over `want` slides. */
export function respread(
  p: Presentation,
  slideId: string,
  want: number,
  m: MeasureFor,
  by?: SplitBy,
): Presentation {
  const r = readingOf(p, slideId);
  if (!r) return p;
  const plan = readingPlan(r, m, want, by);
  const all = whole(r);
  const { split: _, ...passage } = all.passage;
  const next = { ...all, passage: { ...passage, ...(plan.by === 'paragraphs' ? { split: plan.by } : {}) } };
  return share(p, r, pieces(next as VerseBox, plan.cuts));
}

/** The last verse of the slide to the next one, which is made when there is none. */
export function verseOn(p: Presentation, slideId: string): Presentation {
  const r = readingOf(p, slideId);
  if (!r) return p;
  const parts = partsOf(r);
  const { marks } = parts[r.at]!.passage;
  if (marks.length < 2) return p;
  const [a, b] = cutAt(parts[r.at]!, marks[marks.length - 1]!.at);
  const next = parts[r.at + 1];
  parts.splice(r.at, next ? 2 : 1, a, next ? joined(b, next) : b);
  return share(p, r, parts);
}

/** The first verse of the next slide here; a slide left with none goes. */
export function verseBack(p: Presentation, slideId: string): Presentation {
  const r = readingOf(p, slideId);
  const parts = r && partsOf(r);
  const next = parts?.[r!.at + 1];
  if (!r || !parts || !next) return p;
  const at = next.passage.marks[1]?.at;
  const [a, b] = at ? cutAt(next, at) : [next, undefined];
  parts.splice(r.at, 2, joined(parts[r.at]!, a), ...(b ? [b] : []));
  if (b) return share(p, r, parts);
  // The slide that goes is the next one, not the reading's last: those after it keep their notes.
  const slides = r.slides.filter((_, i) => i !== r.at + 1);
  return share(withSlides(p, r, slides), { ...r, slides }, parts);
}

/** Where the cursor would split: the start of its word, never between a number and its verse. Undefined at an end. */
export function splitPoint(o: TextObject, caret: number): number | undefined {
  const p = o.passage;
  if (!p?.reading) return undefined;
  let at = Math.min(caret, p.end);
  while (at > 0 && /\S/.test(o.text[at - 1]!) && /\S/.test(o.text[at] ?? ' ')) at--;
  const m = p.marks.find((x) => x.digits && at > x.at && at <= x.at + x.digits + 1);
  if (m) at = m.at;
  return o.text.slice(0, at).trim() && o.text.slice(at, p.end).trim() ? at : undefined;
}

/** The words from `at` on to a new slide after this one. */
export function splitReading(p: Presentation, slideId: string, at: number): Presentation {
  const r = readingOf(p, slideId);
  if (!r) return p;
  const parts = partsOf(r);
  const here = r.slides[r.at]!;
  const [a, b] = cutAt(parts[r.at]!, at);
  parts.splice(r.at, 1, a, b);
  const slides = [...r.slides];
  // The new slide stands beside this one and looks like it; those after it are not written again.
  slides.splice(r.at + 1, 0, another(here));
  return share(withSlides(p, r, slides), { ...r, slides }, parts);
}

/** The slide's words back on the one before it: what Backspace at their start does. `caret`: where they begin there. */
export function rejoinReading(
  p: Presentation,
  slideId: string,
): { p: Presentation; slideId: string; objectId: string; caret: number } | undefined {
  const r = readingOf(p, slideId);
  if (!r?.at) return undefined;
  const parts = partsOf(r);
  const before = parts[r.at - 1]!;
  parts.splice(r.at - 1, 2, joined(before, parts[r.at]!));
  const slides = r.slides.filter((_, i) => i !== r.at);
  const to = r.slides[r.at - 1]!;
  return {
    p: share(withSlides(p, r, slides), { ...r, slides, at: r.at - 1 }, parts),
    slideId: to.id,
    objectId: readingBox(to)!.id,
    caret: before.text.length,
  };
}

// ---- Another translation -----------------------------------------------------------------------------------

/** What to look up for the verses of `marks`: "Hebrews 11:8–10, 17–19". Undefined when they have no reference. */
export function askFor(p: Passage): string | undefined {
  return p.book && p.marks.every((m) => m.verse) ? passageRef(p.book, p.marks) : undefined;
}

/** `next`'s words, with the formatting of `old` on the same words; `lost`: some were not there. */
function carried(old: VerseBox, next: VerseBox): { o: VerseBox; lost: boolean } {
  const base = JSON.stringify(mainRun(old));
  let runs = next.runs ?? [];
  let lost = false;
  for (const r of old.runs ?? []) {
    const { start, end, ...style } = r;
    if (r.baseline || JSON.stringify(style) === base || start >= old.passage.end) continue;
    const words = old.text.slice(start, Math.min(end, old.passage.end)).trim();
    if (!words) continue;
    // The same words, the same time round.
    let nth = 0;
    for (let i = old.text.indexOf(words); i >= 0 && i < start; i = old.text.indexOf(words, i + 1)) nth++;
    let at = next.text.indexOf(words);
    for (; nth > 0 && at >= 0; nth--) at = next.text.indexOf(words, at + 1);
    if (at < 0 || at + words.length > next.passage.end) lost = true;
    else runs = styled(runs, { ...style, start: at, end: at + words.length });
  }
  return { o: runs.length ? { ...next, runs } : next, lost };
}

export type Translated = { p: Presentation; lost: boolean; changed: boolean };

/**
 * The verse box `objectId` in another translation, or the whole reading its slide is part of, over as many slides.
 * `lost`: some formatting had no such words; `changed`: words somebody had changed were replaced.
 */
export function translated(
  p: Presentation,
  slideId: string,
  objectId: string,
  v: Verses,
  now: string,
  m: MeasureFor,
): Translated | undefined {
  const r = readingOf(p, slideId);
  if (r && readingBox(r.slides[r.at])!.id === objectId) {
    const old = whole(r);
    const { made: _, ...passage } = old.passage;
    const fresh = verseWords(old, v, {
      numbers: old.passage.marks.some((x) => x.digits),
      now,
      id: old.passage.id,
    });
    const { o, lost } = carried(old, {
      ...fresh,
      passage: {
        ...fresh.passage,
        reading: true,
        ...(passage.split ? { split: passage.split } : {}),
      },
    });
    const fit = boxFitter(o, m(o), mainRun(o).sizeScale);
    const plan = planSplit(o, fit, { want: r.slides.length, by: passage.split ?? 'words' });
    const changed = !r.slides.every((s) => asMade(readingBox(s)!));
    // The new words are nobody's yet, so the slides are as made whatever the old ones were.
    const clean = r.slides.map((s) => {
      const b = readingBox(s)!;
      const made = passageMade(b.text.slice(0, b.passage.end));
      return {
        ...s,
        objects: s.objects.map((x) => (x === b ? { ...b, passage: { ...b.passage, made } } : x)),
      };
    });
    return { p: share(p, { ...r, slides: clean }, pieces(o, plan.cuts)), lost, changed };
  }
  let out: Omit<Translated, 'p'> | undefined;
  const next = withSlide(p, slideId, (s) => ({
    ...s,
    objects: s.objects.map((x) => {
      if (x.id !== objectId || x.type !== 'text' || !x.passage) return x;
      const old = x as VerseBox;
      const { words, tail } = apart(old);
      const was = passageLabel(old.passage);
      const fresh = verseWords(old, v, { numbers: v.verses.length > 1, now, id: old.passage.id });
      const { o, lost } = carried(words, fresh);
      out = { lost, changed: !asMade(old) };
      return tail
        ? withTail(o, editText(tail, newLabels(tail.text).replace(was, passageLabel(o.passage))))
        : withTail(o, dress(old, `— ${passageLabel(o.passage)}`, []));
    }),
  }));
  return out && { p: next, ...out };
}

/** The verses of a box as they stand, words somebody changed included: for a slide of their own. */
export function versesIn(o: TextObject): Verses | undefined {
  const p = o.passage;
  if (!p) return undefined;
  return {
    translation: p.translation,
    book: p.book,
    provider: p.provider,
    verses: p.marks.map((m, i) => {
      const s = verseSpan(p, i);
      return {
        chapter: m.chapter,
        verse: m.verse,
        text: o.text.slice(s.start, s.end).trim(),
        ...(m.para ? { para: m.para } : {}),
      };
    }),
  };
}
