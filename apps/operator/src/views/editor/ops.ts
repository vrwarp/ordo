import {
  type Box,
  DEFAULT_THEME,
  editText,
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
} from '@ordo/domain';
import { moveItem } from '../../lib/arrangement.ts';
import { themedRuns } from './ops/text.ts';
import { fitTable } from './tableFit.ts';
import { WORDART_EDIT_ON } from './editorTools.ts';
import { type EditorTools018, tools018Of } from './editorTools018.ts';
import { unlockedCopy } from './ops/userLock.ts';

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

export function themeOf(p: Presentation, themes: Theme[]): Theme {
  return themes.find((t) => t.id === p.themeId) ?? themes[0] ?? DEFAULT_THEME;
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

/** Deep-copy a slide with fresh ids. */
export function cloneSlide(s: Slide): Slide {
  const idMap = new Map<string, string>();
  const objects = s.objects.map((o) => {
    const id = newId();
    idMap.set(o.id, id);
    return { ...structuredClone(o), id };
  });
  const clone: Slide = {
    ...structuredClone(s),
    id: newId(),
    objects,
    lyricObjectId: s.lyricObjectId ? idMap.get(s.lyricObjectId) : undefined,
  };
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

export function lyricObject(s: Slide): TextObject | undefined {
  const o = s.lyricObjectId ? s.objects.find((x) => x.id === s.lyricObjectId) : undefined;
  if (o?.type === 'text') return o;
  return s.objects.find((x): x is TextObject => x.type === 'text');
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
  const { midiCues: _cues, midi: _midi, bottomThirdText: _strap, audio: _sound, ...copy } = cloneSlide(s);
  return copy;
}

/**
 * Split a slide into slides holding `pieces` of its lyric object's text (in order, not overlapping; at most
 * `MAX_SPLIT_PIECES`). The first piece stays on the slide (its id kept, and everything the slide had); every
 * other goes on a copy of it (`splitCopy`: fresh ids, its other objects copied, but not its MIDI cues and
 * lighting trigger, Bottom-Third Stream text or own sound) right after it, the lyric object cut to that piece
 * (`textPiece`).
 * Used by 'Split lyrics' and by the Lyric Script's splits ('---', Split at Cursor, Alt+Enter, Auto-Split).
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

/** Merge a slide with the next slide of its section: lyric texts joined, the next slide removed. */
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
  const merged: Slide = { ...a, objects: a.objects.map((o) => (o.id === la.id ? joined : o)) };
  return mapSection(p, pos.si, (s) => {
    const slides = [...s.slides];
    slides.splice(pos.i, 2, merged);
    return { ...s, slides };
  });
}

export function addSection(p: Presentation, label: string, short: string, theme: Theme): Presentation {
  const section: Section = { id: newId(), label, short, slides: [newSlideFor(p, theme)] };
  const authoring = p.sections.map((s) => s.id).join(',');
  const arrangements = p.arrangements.map((a, i) =>
    i === 0 && a.sectionIds.join(',') === authoring ? { ...a, sectionIds: [...a.sectionIds, section.id] } : a,
  );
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

export function duplicateSection(p: Presentation, sectionId: string): Presentation {
  const si = p.sections.findIndex((s) => s.id === sectionId);
  if (si < 0) return p;
  const orig = p.sections[si]!;
  const copy: Section = {
    id: newId(),
    label: `${orig.label} (copy)`,
    short: orig.short,
    slides: orig.slides.map(cloneSlide),
  };
  const sections = [...p.sections];
  sections.splice(si + 1, 0, copy);
  return { ...p, sections };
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

export function deleteObject(p: Presentation, slideId: string, objectId: string): Presentation {
  return updateSlide(p, slideId, (s) => ({
    ...s,
    objects: s.objects.filter((o) => o.id !== objectId),
    lyricObjectId: s.lyricObjectId === objectId ? undefined : s.lyricObjectId,
  }));
}

/** Duplicate one object, 20 px off; the copy drops the user lock (follow-up 0.17.0 item 2, OBJECT_LOCK_ON, Q1). */
export function duplicateObject(
  p: Presentation,
  slideId: string,
  objectId: string,
  tools: Pick<EditorTools018, 'objectLock'> = tools018Of(),
): { p: Presentation; id?: string } {
  const s = getSlide(p, slideId);
  const o = s?.objects.find((x) => x.id === objectId);
  if (!s || !o) return { p };
  const copy = { ...structuredClone(unlockedCopy(o, tools)), id: newId() } as SlideObject;
  copy.box = { ...copy.box, x: copy.box.x + 20, y: copy.box.y + 20 };
  const i = s.objects.indexOf(o);
  return {
    p: updateSlide(p, slideId, (sl) => {
      const objects = [...sl.objects];
      objects.splice(i + 1, 0, copy);
      return { ...sl, objects };
    }),
    id: copy.id,
  };
}

export type ZOrder = 'front' | 'back' | 'forward' | 'backward';

export function reorderObject(p: Presentation, slideId: string, objectId: string, z: ZOrder): Presentation {
  return updateSlide(p, slideId, (s) => {
    const i = s.objects.findIndex((o) => o.id === objectId);
    if (i < 0) return s;
    const last = s.objects.length - 1;
    const to =
      z === 'front' ? last : z === 'back' ? 0 : z === 'forward' ? Math.min(last, i + 1) : Math.max(0, i - 1);
    return { ...s, objects: moveItem(s.objects, i, to) };
  });
}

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

export function allSlides(p: Presentation): { slide: Slide; section: Section; index: number }[] {
  const out: { slide: Slide; section: Section; index: number }[] = [];
  for (const section of p.sections)
    section.slides.forEach((slide, index) => {
      out.push({ slide, section, index });
    });
  return out;
}
