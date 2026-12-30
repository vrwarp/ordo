import {
  buildFor,
  buildWithIds,
  type Box,
  editText,
  type GeneralSettings,
  type ImageObject,
  joinText,
  newId,
  type Presentation,
  replaceText,
  type Section,
  type ShapeObject,
  type Slide,
  type SlideObject,
  type TextObject,
  type TextStyle,
  type Theme,
  titleSectionId,
} from '@ordo/domain';
import { freeCode, insertSection, moveItem } from '../../lib/arrangement.ts';
import { defaultTheme } from '../../lib/defaultTheme.ts';
import { themedRuns } from './ops/text.ts';
import { fitTable } from './tableFit.ts';
import { WORDART_EDIT_ON } from './editorTools.ts';

/** Pure presentation editing operations used by the editor. Each returns a new presentation. */

export type SlidePos = { si: number; i: number };

export function findSlide(p: Presentation, slideId: string): SlidePos | null {
  for (let si = 0; si < p.sections.length; si++) {
    const i = p.sections[si]!.slides.findIndex((s) => s.id === slideId);
    if (i >= 0) return { si, i };
  }
  return null;
}

export function getSlide(p: Presentation, slideId: string | undefined): Slide | undefined {
  if (!slideId) return undefined;
  const pos = findSlide(p, slideId);
  if (pos) return p.sections[pos.si]!.slides[pos.i];
  // A layout of the deck is a slide on the canvas too.
  return p.meta.layouts?.find((l) => l.slide.id === slideId)?.slide;
}

function mapSection(p: Presentation, si: number, fn: (s: Section) => Section): Presentation {
  return { ...p, sections: p.sections.map((s, k) => (k === si ? fn(s) : s)) };
}

/** `fn` on the slide of one of the deck's layouts; `p` itself when there is none, or nothing changes. */
export function updateLayoutSlide(p: Presentation, slideId: string, fn: (s: Slide) => Slide): Presentation {
  const l = p.meta.layouts?.find((x) => x.slide.id === slideId);
  const slide = l && fn(l.slide);
  if (!l || !slide || slide === l.slide) return p;
  const layouts = p.meta.layouts!.map((x) => (x === l ? { ...l, slide } : x));
  return { ...p, meta: { ...p.meta, layouts } };
}

export function updateSlide(p: Presentation, slideId: string, fn: (s: Slide) => Slide): Presentation {
  const pos = findSlide(p, slideId);
  if (!pos) return updateLayoutSlide(p, slideId, fn);
  return mapSection(p, pos.si, (sec) => ({
    ...sec,
    slides: sec.slides.map((s, k) => (k === pos.i ? fn(s) : s)),
  }));
}

/**
 * Object `objectId` of slide `slideId` changed by `fn`. A table whose rows are fixed (imported) and whose box
 * the change resized (the canvas's Transformer, the Object panel's size fields) grows the rows the change left
 * its text short of by more than before: narrower columns, a shorter box (`tableFit.ts` `fitTable`).
 */
export function updateObject(
  p: Presentation,
  slideId: string,
  objectId: string,
  fn: (o: SlideObject) => SlideObject,
): Presentation {
  return updateSlide(p, slideId, (s) => ({
    ...s,
    objects: s.objects.map((o) => (o.id === objectId ? fitTable(o, fn(o)) : o)),
  }));
}

/** The theme of `p`: its own, else the one of new songs (General settings), as the hub reads it. */
export function themeOf(
  p: Presentation,
  themes: readonly Theme[],
  general: Pick<GeneralSettings, 'defaultThemeId'>,
): Theme {
  return themes.find((t) => t.id === p.themeId) ?? defaultTheme(themes, general);
}

export function newSlideFor(p: Presentation, theme: Theme, text = ''): Slide {
  if (p.kind === 'song') {
    const objId = newId();
    return {
      id: newId(),
      objects: [
        { id: objId, type: 'text', box: { ...theme.lyricBox }, text, style: { ...theme.text }, opacity: 1 },
      ],
      lyricObjectId: objId,
    };
  }
  return { id: newId(), objects: text ? [newText(theme, text)] : [] };
}

export function addSlide(
  p: Presentation,
  sectionId: string,
  theme: Theme,
  afterSlideId?: string,
): Presentation {
  const si = p.sections.findIndex((s) => s.id === sectionId);
  if (si < 0) return p;
  const slide = newSlideFor(p, theme);
  return mapSection(p, si, (sec) => {
    const at = afterSlideId ? sec.slides.findIndex((s) => s.id === afterSlideId) + 1 : sec.slides.length;
    const slides = [...sec.slides];
    slides.splice(at <= 0 ? slides.length : at, 0, slide);
    return { ...sec, slides };
  });
}

/**
 * A copy of `s` with ids of its own. Its Bible passage is another reading, so the two are never spread as one (design/33
 * §8); `readings` keeps slides copied together one reading.
 */
export function cloneSlide(s: Slide, readings = new Map<string, string>()): Slide {
  const idMap = new Map<string, string>();
  const objects = s.objects.map((o) => {
    const id = newId();
    idMap.set(o.id, id);
    const copy = { ...structuredClone(o), id };
    if (copy.type !== 'text' || !copy.passage) return copy;
    const reading = readings.get(copy.passage.id) ?? newId();
    readings.set(copy.passage.id, reading);
    return { ...copy, passage: { ...copy.passage, id: reading } };
  });
  const clone: Slide = {
    ...structuredClone(s),
    id: newId(),
    objects,
    lyricObjectId: s.lyricObjectId ? idMap.get(s.lyricObjectId) : undefined,
  };
  if (clone.build) clone.build = buildFor({ ...clone, build: buildWithIds(clone.build, idMap) });
  if (clone.pptx) {
    // A copy is not the slide the PowerPoint follow-up planned, and its objects are not version 1's: only a
    // picture slide's page (drawn from the deck slide alone) still comes to it; art does not.
    const { digest: _digest, ...pptx } = clone.pptx;
    if (pptx.class !== 'picture') delete pptx.pending;
    clone.pptx = pptx;
  }
  return clone;
}

export function duplicateSlide(p: Presentation, slideId: string): Presentation {
  const pos = findSlide(p, slideId);
  if (!pos) return p;
  return mapSection(p, pos.si, (sec) => {
    const slides = [...sec.slides];
    slides.splice(pos.i + 1, 0, cloneSlide(sec.slides[pos.i]!));
    return { ...sec, slides };
  });
}

export function deleteSlide(p: Presentation, slideId: string): Presentation {
  const pos = findSlide(p, slideId);
  if (!pos) return p;
  return mapSection(p, pos.si, (sec) => ({ ...sec, slides: sec.slides.filter((s) => s.id !== slideId) }));
}

const isTaggedSong = (s: Slide | undefined): s is Slide & { song: NonNullable<Slide['song']> } =>
  !!s?.song && !s.secondOf;

export function moveSlide(
  p: Presentation,
  slideId: string,
  toSectionId: string,
  toIndex: number,
): Presentation {
  const pos = findSlide(p, slideId);
  const ti = p.sections.findIndex((s) => s.id === toSectionId);
  if (!pos || ti < 0) return p;
  const slide = p.sections[pos.si]!.slides[pos.i]!;
  const hasSongSlides = p.sections.some((sec) => sec.slides.some(isTaggedSong));
  if (!hasSongSlides) {
    if (pos.si === ti)
      return mapSection(p, ti, (sec) => ({ ...sec, slides: moveItem(sec.slides, pos.i, toIndex) }));
    let out = deleteSlide(p, slideId);
    out = mapSection(out, ti, (sec) => {
      const slides = [...sec.slides];
      slides.splice(Math.max(0, Math.min(toIndex, slides.length)), 0, slide);
      return { ...sec, slides };
    });
    return out;
  }
  // Song stanzas (slides sharing `song.part`) are locked together: moving any slide of a stanza moves the whole
  // stanza, and nothing can land between two slides of another stanza.
  const part = isTaggedSong(slide) ? slide.song.part : undefined;
  const all = p.sections.flatMap((s) => s.slides);
  const block = part ? all.filter((s) => isTaggedSong(s) && s.song.part === part) : [slide];
  const moving = new Set(block.map((s) => s.id));
  const targetSec = p.sections[ti]!;
  const restOf = (slides: readonly Slide[]) => slides.filter((s) => !moving.has(s.id));
  const inPart = (s: Slide | undefined, targetPart: string) => isTaggedSong(s) && s.song.part === targetPart;
  let insertAt: number;
  if (pos.si === ti) {
    const clamped = Math.max(0, Math.min(toIndex, targetSec.slides.length - 1));
    const atSlide = targetSec.slides[clamped];
    if (!atSlide || moving.has(atSlide.id)) return p;
    const rest = restOf(targetSec.slides);
    const down = toIndex > pos.i;
    if (isTaggedSong(atSlide)) {
      const targetPart = atSlide.song.part;
      const first = rest.findIndex((s) => inPart(s, targetPart));
      let last = first;
      while (last + 1 < rest.length && inPart(rest[last + 1], targetPart)) last++;
      insertAt = down ? last + 1 : first;
    } else {
      const idx = rest.findIndex((s) => s.id === atSlide.id);
      insertAt = down ? idx + 1 : idx;
    }
  } else {
    const rest = restOf(targetSec.slides);
    let idx = Math.max(0, Math.min(toIndex, rest.length));
    const prev = rest[idx - 1];
    const next = rest[idx];
    if (isTaggedSong(prev) && isTaggedSong(next) && prev.song.part === next.song.part) {
      const targetPart = prev.song.part;
      while (idx < rest.length && inPart(rest[idx], targetPart)) idx++;
    }
    insertAt = idx;
  }
  const sections = p.sections.map((sec, si) => {
    const rest = restOf(sec.slides);
    if (si !== ti) return rest.length === sec.slides.length ? sec : { ...sec, slides: rest };
    const slides = [...rest.slice(0, insertAt), ...block, ...rest.slice(insertAt)];
    if (slides.length === sec.slides.length && slides.every((s, i) => s === sec.slides[i])) return sec;
    return { ...sec, slides };
  });
  return sections.every((sec, i) => sec === p.sections[i]) ? p : { ...p, sections };
}

export function lyricObject(s: Slide): TextObject | undefined {
  const o = s.lyricObjectId ? s.objects.find((x) => x.id === s.lyricObjectId) : undefined;
  if (o?.type === 'text') return o;
  return s.objects.find((x): x is TextObject => x.type === 'text');
}

/** Whether the slide's lyrics have two lines or more, so 'Split lyrics' has something to split. */
export function canSplitLyrics(s: Slide): boolean {
  return !!lyricObject(s)?.text.includes('\n');
}

/**
 * Split a slide's lyric text into two slides at line `atLine` (default: the middle). The new slide copies
 * the original's objects with fresh ids and takes the remaining lines.
 */
export function splitSlide(p: Presentation, slideId: string, atLine?: number): Presentation {
  const slide = getSlide(p, slideId);
  const lyric = slide && lyricObject(slide);
  if (!lyric) return p;
  const lines = lyric.text.split('\n');
  if (lines.length < 2) return p;
  const cut = Math.max(1, Math.min(lines.length - 1, atLine ?? Math.ceil(lines.length / 2)));
  // Cut at the line break: runs and paragraph styles go with their lines (design/27 §11).
  const at = lines.slice(0, cut).join('\n').length;
  return splitSlidePieces(p, slideId, [
    [0, at],
    [at + 1, lyric.text.length],
  ]).p;
}

/** A piece of a slide's lyric text: `[start, end)` UTF-16 offsets of its lyric object's text. */
export type TextPiece = readonly [start: number, end: number];

/**
 * `o` cut to text[start, end): its runs and paragraph styles go with their letters (`replaceText`), so bold
 * stays on its word and numbering stays a paragraph style.
 */
export function textPiece<T extends TextObject>(o: T, start: number, end: number): T {
  return replaceText(replaceText(o, end, o.text.length, ''), 0, start, '');
}

/**
 * A copy of `s` for a later piece of its split (`splitSlidePieces`): `cloneSlide`, without what fires or
 * reads once per slide of the song: its MIDI cues and lighting trigger (`midiCues`, `midi`: a lighting cue would fire
 * again on every piece, and a cue-stack GO run ahead), its Bottom-Third Stream text (the strap would show the first piece's words) and
 * its own sound (it would start again). Those stay on the first piece only.
 */
function splitCopy(s: Slide): Slide {
  const {
    midiCues: _cues,
    midi: _midi,
    onShow: _starts,
    bottomThirdText: _strap,
    audio: _sound,
    ...copy
  } = cloneSlide(s);
  return copy;
}

/**
 * Split a slide into slides holding `pieces` of its lyric object's text (in order, not overlapping; at most
 * `MAX_SPLIT_PIECES`). The first piece stays on the slide (its id kept, and everything the slide had); every
 * other goes on a copy of it (`splitCopy`: fresh ids, its other objects copied, but not its MIDI cues and
 * lighting trigger, Bottom-Third Stream text or own sound) right after it, the lyric object cut to that piece
 * (`textPiece`).
 * Used by 'Split lyrics' and by the Lyric Script's splits ('---', Split at cursor, Alt+Enter, Auto-split).
 * `p` itself, and no ids, without a lyric object or a second piece.
 */
export function splitSlidePieces(
  p: Presentation,
  slideId: string,
  pieces: readonly TextPiece[],
): { p: Presentation; ids: string[] } {
  const pos = findSlide(p, slideId);
  if (!pos || pieces.length < 2) return { p, ids: [] };
  const slide = p.sections[pos.si]!.slides[pos.i]!;
  const lyric = lyricObject(slide);
  if (!lyric) return { p, ids: [] };
  const cut = (s: Slide, o: TextObject, [start, end]: TextPiece): Slide => {
    const piece = textPiece(o, start, end);
    return { ...s, objects: s.objects.map((x) => (x.id === o.id ? piece : x)) };
  };
  // A section holds at most 5,000 slides (the schema's bound, `MAX_SECTION_SLIDES`): past it the hub would
  // refuse the save, so the last pieces stay together on the last slide made.
  const room = Math.min(MAX_SPLIT_PIECES, SECTION_SLIDES - p.sections[pos.si]!.slides.length + 1);
  if (room < 2) return { p, ids: [] };
  const kept: readonly TextPiece[] =
    room < pieces.length ? [...pieces.slice(0, room - 1), [pieces[room - 1]![0], pieces.at(-1)![1]]] : pieces;
  const out: Slide[] = [cut(slide, lyric, kept[0]!)];
  for (const piece of kept.slice(1)) {
    const copy = splitCopy(slide);
    out.push(cut(copy, lyricObject(copy)!, piece));
  }
  return {
    p: mapSection(p, pos.si, (sec) => {
      const slides = [...sec.slides];
      slides.splice(pos.i, 1, ...out);
      return { ...sec, slides };
    }),
    ids: out.slice(1).map((s) => s.id),
  };
}

/** Pieces one split makes at most. */
export const MAX_SPLIT_PIECES = 1000;
/** The schema's bound on a section's slides (`Section.slides`; `ops/slides.ts` `MAX_SECTION_SLIDES`). */
const SECTION_SLIDES = 5000;

/** The two slides 'Merge with next' would join: a slide with a text box and the slide after it in its section. */
export function mergePair(p: Presentation, slideId: string): [Slide, Slide] | undefined {
  const pos = findSlide(p, slideId);
  const a = pos && p.sections[pos.si]!.slides[pos.i]!;
  const b = pos && p.sections[pos.si]!.slides[pos.i + 1];
  return a && b && lyricObject(a) ? [a, b] : undefined;
}

/** What of `b` is on no slide any more once it is merged into `a`: its words and notes are kept. */
export function mergeDrops(a: Slide, b: Slide): string[] {
  const bare = ({ id: _id, ...o }: SlideObject) => JSON.stringify(o);
  const kept = new Set(a.objects.map(bare));
  const lyric = lyricObject(b);
  const out: string[] = [];
  if (b.objects.some((o) => o !== lyric && !kept.has(bare(o)))) out.push('other boxes');
  if (b.backgroundMediaId && b.backgroundMediaId !== a.backgroundMediaId) out.push('background');
  if (b.audio) out.push('sound');
  if (b.midi || b.midiCues?.length) out.push('lighting');
  if (b.onShow?.music) out.push('music');
  return out;
}

/** Merge a slide with the next slide of its section: lyric texts and notes joined, the next slide removed. */
export function mergeWithNext(p: Presentation, slideId: string): Presentation {
  const pos = findSlide(p, slideId);
  if (!pos) return p;
  const sec = p.sections[pos.si]!;
  const a = sec.slides[pos.i]!;
  const b = sec.slides[pos.i + 1];
  if (!b) return p;
  const la = lyricObject(a);
  const lb = lyricObject(b);
  if (!la) return p;
  const text = [la.text, lb?.text ?? ''].filter((t) => t.trim()).join('\n');
  // Both texts kept: the next slide's runs and paragraph styles move after this one's (design/27 §11).
  const joined = lb && la.text.trim() && lb.text.trim() ? joinText(la, lb) : editText(la, text);
  const notes = [a.notes, b.notes].filter((n) => n?.trim()).join('\n');
  const merged: Slide = {
    ...a,
    objects: a.objects.map((o) => (o.id === la.id ? joined : o)),
    ...(notes ? { notes } : {}),
  };
  return mapSection(p, pos.si, (s) => {
    const slides = [...s.slides];
    slides.splice(pos.i, 2, merged);
    return { ...s, slides };
  });
}

/** A new section with one empty slide, last in the slide list and last in the default (first) arrangement. */
export function addSection(p: Presentation, label: string, short: string, theme: Theme): Presentation {
  const section: Section = { id: newId(), label, short, slides: [newSlideFor(p, theme)] };
  const arrangements = p.arrangements.map((a, i) => (i === 0 ? insertSection(a, section.id) : a));
  return { ...p, sections: [...p.sections, section], arrangements };
}

export function renameSection(
  p: Presentation,
  sectionId: string,
  label: string,
  short: string,
): Presentation {
  return { ...p, sections: p.sections.map((s) => (s.id === sectionId ? { ...s, label, short } : s)) };
}

export function deleteSection(p: Presentation, sectionId: string): Presentation {
  return {
    ...p,
    sections: p.sections.filter((s) => s.id !== sectionId),
    arrangements: p.arrangements.map((a) => ({
      ...a,
      sectionIds: a.sectionIds.filter((id) => id !== sectionId),
    })),
  };
}

export function moveSection(p: Presentation, from: number, to: number): Presentation {
  return { ...p, sections: moveItem(p.sections, from, to) };
}

/** A copy of a section with its own code, after the original in the slide list and in the default arrangement. */
export function duplicateSection(p: Presentation, sectionId: string): Presentation {
  const si = p.sections.findIndex((s) => s.id === sectionId);
  if (si < 0) return p;
  const orig = p.sections[si]!;
  const readings = new Map<string, string>();
  const copy: Section = {
    id: newId(),
    label: `${orig.label} copy`,
    short: freeCode(orig.short, p),
    slides: orig.slides.map((s) => cloneSlide(s, readings)),
  };
  const sections = [...p.sections];
  sections.splice(si + 1, 0, copy);
  const arrangements = p.arrangements.map((a, i) => {
    if (i > 0) return a;
    const at = a.sectionIds.lastIndexOf(sectionId);
    return insertSection(a, copy.id, at < 0 ? undefined : at + 1);
  });
  return { ...p, sections, arrangements };
}

// ---- objects ----

export function newText(theme: Theme, text = 'Text'): TextObject {
  return {
    id: newId(),
    type: 'text',
    box: { x: 360, y: 390, w: 1200, h: 300, rotation: 0 },
    text,
    style: { ...theme.textBoxDefaults },
    opacity: 1,
  };
}

export function newImage(mediaId: string, box?: Box): ImageObject {
  return {
    id: newId(),
    type: 'image',
    box: box ?? { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 },
    mediaId,
    fit: 'contain',
    opacity: 1,
    radius: 0,
  };
}

export function newShape(shape: ShapeObject['shape']): ShapeObject {
  return {
    id: newId(),
    type: 'shape',
    box:
      shape === 'line'
        ? { x: 460, y: 530, w: 1000, h: 20, rotation: 0 }
        : { x: 660, y: 340, w: 600, h: 400, rotation: 0 },
    shape,
    fill: shape === 'line' ? undefined : { r: 40, g: 90, b: 200, a: 1 },
    stroke: shape === 'line' ? { width: 6, color: { r: 255, g: 255, b: 255, a: 1 } } : undefined,
    opacity: 1,
    radius: 0,
  };
}

export function addObject(p: Presentation, slideId: string, o: SlideObject): Presentation {
  return updateSlide(p, slideId, (s) => ({ ...s, objects: [...s.objects, o] }));
}

export type ZOrder = 'front' | 'back' | 'forward' | 'backward';

// ---- themes and overrides ----

/** Record that a lyric-object property differs from the theme (path like `style.fontSizePx` or `box`). */
export function markOverride(s: Slide, path: string): Slide {
  const cur = s.overrides ?? [];
  return cur.includes(path) ? s : { ...s, overrides: [...cur, path] };
}

/** Which switches the theme rules follow (injected in tests; the editor's switches otherwise). */
export interface ThemeRuleOpts {
  /** WORDART_EDIT_ON: W's Text look writes `paint` and `glow`, so a theme removes them unless overridden. */
  readonly wordart?: boolean;
}

function themedLyric(o: TextObject, theme: Theme, overrides: string[], opts: ThemeRuleOpts = {}): TextObject {
  const style: TextStyle = { ...o.style };
  for (const k of Object.keys(theme.text) as (keyof TextStyle)[]) {
    if (!overrides.includes(`style.${k}`)) (style as Record<string, unknown>)[k] = theme.text[k];
  }
  const owned =
    (opts.wordart ?? WORDART_EDIT_ON)
      ? (['outline', 'shadow', 'fill', 'paint', 'glow'] as const)
      : (['outline', 'shadow', 'fill'] as const);
  for (const k of owned) {
    if (!(k in theme.text) && !overrides.includes(`style.${k}`)) delete style[k];
  }
  // Runs keep their structural formatting (verse superscripts, emphasis) through a theme (M4 item A).
  return themedRuns(
    { ...o, box: overrides.includes('box') ? o.box : { ...theme.lyricBox }, style },
    overrides,
  );
}

/** Apply a theme: every slide's lyric box takes the theme's geometry and style except overridden properties. */
export function applyTheme(p: Presentation, theme: Theme, opts: ThemeRuleOpts = {}): Presentation {
  return {
    ...p,
    themeId: theme.id,
    sections: p.sections.map((sec) => ({
      ...sec,
      slides: sec.slides.map((s) => applyThemeToSlide(s, theme, opts)),
    })),
  };
}

export function applyThemeToSlide(s: Slide, theme: Theme, opts: ThemeRuleOpts = {}): Slide {
  const lyric = lyricObject(s);
  if (!lyric) return s;
  const themed = themedLyric(lyric, theme, s.overrides ?? [], opts);
  return { ...s, objects: s.objects.map((o) => (o.id === lyric.id ? themed : o)) };
}

/** Remove a slide's overrides and re-apply the theme. */
export function resetSlideToTheme(s: Slide, theme: Theme, opts: ThemeRuleOpts = {}): Slide {
  return applyThemeToSlide({ ...s, overrides: undefined }, theme, opts);
}

/**
 * A song's title slide on or off. On, it is a step of every arrangement (first, unless it has a place there
 * already); off, it is taken out of them.
 */
export function setTitleSlide(p: Presentation, on: boolean): Presentation {
  const id = titleSectionId(p.id);
  const arrangements = p.arrangements.map((a) => {
    if (on) return a.sectionIds.includes(id) ? a : { ...a, sectionIds: [id, ...a.sectionIds] };
    return { ...a, sectionIds: a.sectionIds.filter((x) => x !== id) };
  });
  return { ...p, meta: { ...p.meta, titleSlide: on || undefined }, arrangements };
}

/**
 * ed1 EO-4 (`THEME_RESET_ON`): the override paths each panel group resets on a themed lyric box (paths as the
 * panel's `set` writes them). Look covers the fields a Text look marks (`LOOK_FIELDS`, colour included: R3-Q2);
 * Content covers colour as well (it is homed there).
 */
export const THEME_GROUP_PATHS: Readonly<
  Record<'content' | 'look' | 'arrange' | 'advanced', readonly string[]>
> = {
  content: [
    'style.fontFamily',
    'style.fontSizePx',
    'style.fontWeight',
    'style.fontStyle',
    'style.color',
    'style.align',
    'style.lineHeight',
    'style.letterSpacing',
    'style.transform',
  ],
  look: ['style.outline', 'style.shadow', 'style.glow', 'style.fill', 'style.paint', 'style.color'],
  arrange: ['box'],
  advanced: [
    'style.insets',
    'style.wrap',
    'style.direction',
    'style.lineModel',
    'style.fallbackFonts',
    'style.autofit',
  ],
};

/** Remove only `paths` from a slide's overrides and re-apply the theme (the rest stay the box's own). */
export function resetPathsToTheme(
  s: Slide,
  theme: Theme,
  paths: readonly string[],
  opts: ThemeRuleOpts = {},
): Slide {
  const keep = (s.overrides ?? []).filter((p) => !paths.includes(p));
  const { overrides: _, ...rest } = s;
  return applyThemeToSlide(keep.length ? { ...rest, overrides: keep } : (rest as Slide), theme, opts);
}

/** How many lyric slides would change if the theme were applied (for the confirm dialog). */
export function themeChangeCount(p: Presentation, theme: Theme, opts: ThemeRuleOpts = {}): number {
  let n = 0;
  for (const sec of p.sections)
    for (const s of sec.slides) {
      const after = applyThemeToSlide(s, theme, opts);
      if (JSON.stringify(after) !== JSON.stringify(s)) n++;
    }
  return n;
}
