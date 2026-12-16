import { parseSectionLabel } from './lyrics.ts';
import { readableText } from './readable.ts';
import { hasHiddenParas, revealedObject, revealedText } from './reveal.ts';
import type { Presentation, Section, Slide, TextObject } from './schemas.ts';
import { joinText } from './textEdit.ts';

/*
 * B4 song tools, the pure parts (spec-b4-songs.md §4, §5; owner OQ3/OQ4, narrow scope): the bilingual band of an
 * imported translation box, the audience-facing lyric-only band of a reveal step, and Convert to song. Read behind
 * `SONG_TOOLS_ON` (songtools.ts), which every caller passes as an injected default. Nothing here stores a new field.
 */

/** The origin role the converter gives the second box of a bilingual slide (and the editor can give or take). */
export const TRANSLATION_ROLE = 'translation';
/** The most characters a lyric-only band's text has (the schema's `TextObject.text` bound). */
export const BAND_TEXT_MAX = 20_000;

type BandSlide = Pick<Slide, 'objects' | 'lyricObjectId'>;

/**
 * The text object a slide's lyric-only band reads, as `firstText` (cues.ts) picks it: the lyric object when it is
 * a text with text, else the first text object. Undefined for a slide whose text is only in a picture, a table or
 * a chart (`firstText` reads those, and the band shows them as before).
 */
export function bandLyricBox(slide: BandSlide): TextObject | undefined {
  if (!slide.objects.some((x) => x.type === 'text' && x.text)) return undefined;
  if (slide.lyricObjectId) {
    const o = slide.objects.find((x) => x.id === slide.lyricObjectId);
    if (o?.type === 'text' && o.text) return o;
  }
  const t = slide.objects.find((x): x is TextObject => x.type === 'text');
  return t?.text ? t : undefined;
}

/**
 * A slide's translation box: its first text object of origin role 'translation' with text, never its lyric box
 * (owner OQ4: an imported box, which the converter marks and the editor can re-mark). Undefined for most slides.
 */
export function translationObject(slide: BandSlide): TextObject | undefined {
  const lyric = bandLyricBox(slide);
  for (const o of slide.objects)
    if (o.type === 'text' && o.origin?.role === TRANSLATION_ROLE && o !== lyric && o.text.trim()) return o;
  return undefined;
}

/** What a lyric-only band shows of a slide when B4 changes it: its text, and the object drawn with its runs. */
export type BandParts = { text: string; object?: TextObject };

const bandMemo = new WeakMap<object, BandParts | null>();

/**
 * The lyric-only band of a slide when B4 changes it, else undefined (the band shows `strapText` as today):
 * - a reveal step (`TextPara.hidden` in the lyric box): only the lines revealed (`revealedText`);
 * - a slide with a translation box (`translationObject`): the lyric and the translation, in reading order (the
 *   left of two side by side, else the upper: the converter's rule), each without its hidden lines.
 * `object` is the joined text object (runs and paragraph styles kept) when its readable text is `text`; else the
 * band draws `text` plainly. Bounded by `BAND_TEXT_MAX`. Memoised per slide object.
 */
export function bandParts(slide: BandSlide): BandParts | undefined {
  const hit = bandMemo.get(slide);
  if (hit !== undefined) return hit ?? undefined;
  const out = computeBand(slide);
  bandMemo.set(slide, out ?? null);
  return out;
}

function computeBand(slide: BandSlide): BandParts | undefined {
  const lyric = bandLyricBox(slide);
  if (!lyric) return undefined;
  const tr = slide.objects.some((o) => o.origin?.role === TRANSLATION_ROLE)
    ? translationObject(slide)
    : undefined;
  if (!tr && !hasHiddenParas(lyric)) return undefined;
  const boxes = tr ? readingOrder(lyric, tr) : [lyric];
  const shown = boxes
    .map((o) => ({ text: revealedText(o), object: revealedObject(o) }))
    .filter((x) => x.text.trim());
  const text = shown.map((x) => x.text).join('\n');
  if (text.length > BAND_TEXT_MAX) return { text: text.slice(0, BAND_TEXT_MAX) };
  if (!shown.length) return { text };
  const object = shown.length === 2 ? joinText(shown[0]!.object, shown[1]!.object) : shown[0]!.object;
  return readableText(object) === text ? { text, object } : { text };
}

/** Two boxes in reading order: side by side, the left first; else the upper first (the converter's `bilingual`). */
function readingOrder(a: TextObject, b: TextObject): [TextObject, TextObject] {
  const A = a.box;
  const B = b.box;
  const overlap = Math.min(A.y + A.h, B.y + B.h) - Math.max(A.y, B.y);
  const sideBySide = overlap > 0.5 * Math.min(A.h, B.h);
  const aFirst = sideBySide ? A.x <= B.x : A.y <= B.y;
  return aFirst ? [a, b] : [b, a];
}

// ── Convert to song ─────────────────────────────────────────────────────────────────────────────────────────

/** Sections a presentation holds at most (the schema's `Presentation.sections`). */
const MAX_SECTIONS = 2000;
/** Section ids an arrangement holds at most (the schema's `Arrangement.sectionIds`). */
const MAX_ARRANGEMENT_IDS = 10_000;

/** One section of a conversion: an original section's id kept, or a new one; its label; its slides' ids. */
export type PlannedSection = {
  keepId?: string;
  from: string;
  label: string;
  short: string;
  slideIds: string[];
};

/**
 * The section label a slide starts, if any: a text object other than its lyric box whose whole text is a label
 * (a title such as 'Chorus'), else the first line of its lyric box ('Verse 1' over the words). The text is never
 * changed. `parseSectionLabel` bounds its input.
 */
export function slideSectionLabel(
  slide: Pick<Slide, 'objects' | 'lyricObjectId'>,
): { label: string; short: string } | null {
  const lyric = bandLyricBox(slide);
  for (const o of slide.objects) {
    if (o.type !== 'text' || o === lyric || !o.text || o.text.length > 200) continue;
    const l = parseSectionLabel(o.text);
    if (l) return { label: l.label, short: l.short };
  }
  if (lyric) {
    const nl = lyric.text.indexOf('\n');
    const first = nl < 0 ? lyric.text : lyric.text.slice(0, nl);
    if (first.length <= 200) {
      const l = parseSectionLabel(first);
      if (l) return { label: l.label, short: l.short };
    }
  }
  return null;
}

/**
 * The sections Convert to song makes (pure, no id made): slides in authoring order, a new section at each slide
 * that starts a label (`slideSectionLabel`) other than the one of the slide before it, unlabelled slides (and
 * slides repeating the label before them) continuing the section before them. Each original
 * section's first part keeps its id (`keepId`: playlist arrangements, per-service section overrides and hidden
 * slides keep resolving) and takes the label of its first slide when that has one. Repeated sections stay sections
 * of their own (no slide is ever dropped). Past `MAX_SECTIONS` the slides stay in the section before.
 */
export function sectionPlan(p: Pick<Presentation, 'sections'>): PlannedSection[] {
  const out: PlannedSection[] = [];
  let room = MAX_SECTIONS - p.sections.length;
  for (const sec of p.sections) {
    const first: PlannedSection = {
      keepId: sec.id,
      from: sec.id,
      label: sec.label,
      short: sec.short,
      slideIds: [],
    };
    out.push(first);
    let cur = first;
    let prev: string | undefined;
    for (const sl of sec.slides) {
      const found = slideSectionLabel(sl);
      // A slide repeating the label of the slide before it continues that section (the steps of a reveal, a
      // chorus over two slides each titled 'Chorus').
      const l = found && found.label !== prev ? found : null;
      prev = found?.label;
      if (l && cur === first && !first.slideIds.length) {
        first.label = l.label;
        first.short = l.short;
      } else if (l && room > 0) {
        room--;
        cur = { from: sec.id, label: l.label, short: l.short, slideIds: [] };
        out.push(cur);
      }
      cur.slideIds.push(sl.id);
    }
  }
  return out;
}

/**
 * Convert to song: kind 'song', sections from `sectionPlan`. Slides are moved, never copied or changed (their
 * ids, objects, pre-render records, MIDI and notes stay); every arrangement has each original section id expanded
 * to its parts in order (at most `MAX_ARRANGEMENT_IDS`); no arrangement stays none (authoring order). Theme, meta,
 * source, `lyricObjectId` and `linesPerSlide` untouched: the PowerPoint look stays. Only a 'slides' presentation
 * converts: anything else is returned as it is.
 */
export function convertToSong(p: Presentation, makeId: () => string): Presentation {
  if (p.kind !== 'slides') return p;
  const plan = sectionPlan(p);
  const byId = new Map<string, Slide>();
  for (const sec of p.sections) for (const sl of sec.slides) byId.set(sl.id, sl);
  const orig = new Map(p.sections.map((s) => [s.id, s]));
  const parts = new Map<string, string[]>();
  const sections: Section[] = plan.map((ps) => {
    const id = ps.keepId ?? makeId();
    const base = orig.get(ps.from)!;
    const section: Section = ps.keepId
      ? { ...base, label: ps.label, short: ps.short, slides: [] }
      : { id, label: ps.label, short: ps.short, slides: [] };
    section.slides = ps.slideIds.map((sid) => byId.get(sid)!);
    let list = parts.get(ps.from);
    if (!list) parts.set(ps.from, (list = []));
    list.push(id);
    return section;
  });
  const arrangements = p.arrangements.map((a) => {
    const ids: string[] = [];
    for (const id of a.sectionIds) {
      for (const x of parts.get(id) ?? [id]) if (ids.length < MAX_ARRANGEMENT_IDS) ids.push(x);
    }
    return { ...a, sectionIds: ids };
  });
  return { ...p, kind: 'song', sections, arrangements };
}

/** Treat as slides: a song made from a deck goes back to kind 'slides' (sections and arrangements kept). */
export function convertToSlides(p: Presentation): Presentation {
  return p.kind === 'song' ? { ...p, kind: 'slides' } : p;
}

/** Whether Convert to song has anything to do: a 'slides' presentation with at least one slide. */
export function canConvertToSong(p: Pick<Presentation, 'kind' | 'sections'>): boolean {
  return p.kind === 'slides' && p.sections.some((s) => s.slides.length > 0);
}

/** Section ids a playlist item's per-service order holds at most (the schema's `PlaylistItem.sections`). */
const MAX_SERVICE_SECTIONS = 500;

/**
 * How a save split the sections of a presentation (Convert to song), read from the presentation before and after it
 * (pure; nothing stored records it): each section of `before` still in `after`, mapped to its id followed by the new
 * sections after it in `after` (up to the next section of `before`) that are its parts. A new section is a part when
 * it holds a slide of that section, or only slides no section of `before` held (slides added in the same draft); a
 * new section holding only slides of other sections (moved in the draft) is not, and does not end the run. Only
 * sections split into two or more parts are listed.
 */
export function sectionSplits(
  before: Pick<Presentation, 'sections'>,
  after: Pick<Presentation, 'sections'>,
): Map<string, string[]> {
  const owner = new Map<string, string>();
  for (const sec of before.sections) for (const sl of sec.slides) owner.set(sl.id, sec.id);
  const old = new Set(before.sections.map((s) => s.id));
  const out = new Map<string, string[]>();
  let cur: { id: string; parts: string[] } | undefined;
  for (const sec of after.sections) {
    if (old.has(sec.id)) {
      cur = { id: sec.id, parts: [sec.id] };
      continue;
    }
    if (!cur || !sec.slides.length) continue;
    const id = cur.id;
    const own = sec.slides.some((sl) => owner.get(sl.id) === id);
    if (own || sec.slides.every((sl) => !owner.has(sl.id))) {
      cur.parts.push(sec.id);
      out.set(id, cur.parts);
    }
  }
  return out;
}

/**
 * A per-service section order (`PlaylistItem.sections`) with every split section (`sectionSplits`) expanded to its
 * parts, so the service shows the same slides in the same order; at most `MAX_SERVICE_SECTIONS` ids. The same array
 * when it names no split section.
 */
export function remapSectionIds(
  ids: readonly string[],
  splits: ReadonlyMap<string, readonly string[]>,
): string[] {
  if (!ids.some((id) => splits.has(id))) return ids as string[];
  // A part the order already names is not added again (a redo of Convert to song saves the same parts).
  const named = new Set(ids);
  const out: string[] = [];
  for (const id of ids) {
    const parts = splits.get(id);
    const xs = parts ? parts.filter((x) => x === id || !named.has(x)) : [id];
    for (const x of xs) if (out.length < MAX_SERVICE_SECTIONS) out.push(x);
  }
  if (out.length === ids.length && out.every((x, i) => x === ids[i])) return ids as string[];
  return out;
}
