import {
  hiddenParas,
  joinText,
  newId,
  type Playlist,
  type Presentation,
  revealGroups,
  type Slide,
  type TextObject,
  TRANSLATION_ROLE,
  withRevealStep,
  decksOf,
} from '@ordo/domain';
import { findSlide, lyricObject, splitSlidePieces, type TextPiece } from '../ops.ts';
import { importedObject } from '@ordo/domain/objectOrigin.ts';

/*
 * B4 song tools in the editor (spec-b4-songs.md §3, §4.2, §5.1; plan §4.2 fix 3; owner OQ3/OQ4, narrow scope):
 * Split reveal into slides, Show all lines, Re-flow lyrics and the translation mark. Pure; each is applied as one
 * `change()` (one undo step, carried by the draft journal like any edit). Shown only while `SONG_TOOLS_ON`.
 */

/** The schema's bound on a section's slides (`Section.slides`). */
const SECTION_SLIDES = 5000;

/**
 * A later step of a split reveal (plan §4.2 fix 3): a copy of `s` with a NEW slide id but the SAME object ids
 * (design/27 §9: the steps share object ids, so their still parts are one picture), `lyricObjectId` kept. Without
 * what fires or reads once per slide (MIDI cues and lighting trigger, the Bottom-Third Stream text, its own sound,
 * as `splitCopy`) and without what belongs to the slide it copies: its pre-render record (its live set names the
 * first step's plan) and the PowerPoint digest (a copy is not the slide the deck made; `pending` stays only on a
 * picture slide, as `cloneSlide`).
 */
export function revealCopy(s: Slide): Slide {
  const {
    midiCues: _cues,
    midi: _midi,
    onShow: _starts,
    bottomThirdText: _strap,
    audio: _sound,
    prerender: _record,
    ...rest
  } = structuredClone(s);
  const copy: Slide = { ...rest, id: newId() };
  if (copy.pptx) {
    const { digest: _digest, ...pptx } = copy.pptx;
    if (pptx.class !== 'picture') delete pptx.pending;
    copy.pptx = pptx;
  }
  return copy;
}

/** The text object a reveal of `slide` steps through: `objectId`'s when it is a text, else the lyric object. */
function revealTarget(slide: Slide, objectId?: string): TextObject | undefined {
  if (objectId) {
    const o = slide.objects.find((x) => x.id === objectId);
    return o?.type === 'text' ? o : undefined;
  }
  return lyricObject(slide);
}

/** Whether 'Split reveal into slides' has steps to make: a target text with at least two revealable paragraphs. */
export function canSplitReveal(slide: Slide, objectId?: string): boolean {
  const o = revealTarget(slide, objectId);
  return !!o && revealGroups(o).length >= 2;
}

/**
 * Split reveal into slides: one slide per step of the target text (`revealGroups`), step i showing the first i + 1
 * steps and the later paragraphs laid out but hidden (`withRevealStep`), so nothing moves between steps. Step 0
 * stays the slide (its id, MIDI, strap, sound, record, notes); every later step is a `revealCopy` right after it.
 * Past the section's 5,000 slides the last steps stay together. `p` itself, and no ids, without two steps.
 */
export function splitReveal(
  p: Presentation,
  slideId: string,
  objectId?: string,
): { p: Presentation; ids: string[] } {
  const pos = findSlide(p, slideId);
  if (!pos) return { p, ids: [] };
  const sec = p.sections[pos.si]!;
  const slide = sec.slides[pos.i]!;
  const target = revealTarget(slide, objectId);
  if (!target) return { p, ids: [] };
  let groups = revealGroups(target);
  const room = Math.min(groups.length, SECTION_SLIDES - sec.slides.length + 1);
  if (room < 2) return { p, ids: [] };
  if (room < groups.length) groups = [...groups.slice(0, room - 1), groups.slice(room - 1).flat()];
  const at = (s: Slide, k: number): Slide => ({
    ...s,
    objects: s.objects.map((o) =>
      o.id === target.id && o.type === 'text' ? withRevealStep(o, groups, k) : o,
    ),
  });
  const out: Slide[] = [at(slide, 0)];
  for (let k = 1; k < groups.length; k++) out.push(at(revealCopy(slide), k));
  const slides = [...sec.slides];
  slides.splice(pos.i, 1, ...out);
  return {
    p: { ...p, sections: p.sections.map((x, i) => (i === pos.si ? { ...x, slides } : x)) },
    ids: out.slice(1).map((s) => s.id),
  };
}

/** A slide's reveal step as the Slide panel says it: the lines of its lyric (or `objectId`) shown and in all. */
export function revealInfo(slide: Slide, objectId?: string): { shown: number; total: number } | undefined {
  const o = revealTarget(slide, objectId);
  if (!o?.paras?.some((x) => x?.hidden)) return undefined;
  const lines = o.text.split('\n');
  const hidden = hiddenParas(o);
  const total = lines.filter((l) => l.trim()).length;
  const shown = lines.filter((l, i) => l.trim() && !hidden[i]).length;
  return { shown, total };
}

/** Show all lines: every text object of one slide loses its hidden paragraphs (that slide only). */
export function showAllLines(p: Presentation, slideId: string): Presentation {
  const pos = findSlide(p, slideId);
  if (!pos) return p;
  const slide = p.sections[pos.si]!.slides[pos.i]!;
  if (!slide.objects.some((o) => o.type === 'text' && o.paras?.some((x) => x?.hidden !== undefined)))
    return p;
  const objects = slide.objects.map((o) => (o.type === 'text' ? withRevealStep(o, [], 0) : o));
  return {
    ...p,
    sections: p.sections.map((x, si) =>
      si === pos.si ? { ...x, slides: x.slides.map((s, i) => (i === pos.i ? { ...s, objects } : s)) } : x,
    ),
  };
}

// ── Translation mark ─────────────────────────────────────────────────────────────────────────────────────

/** The text boxes the translation select lists: imported ones (with an origin), never the lyric box. */
export function translationChoices(slide: Slide): TextObject[] {
  const lyric = lyricObject(slide);
  return slide.objects.filter((o): o is TextObject => o.type === 'text' && importedObject(o) && o !== lyric);
}

/**
 * Mark `objectId` (an imported text box, not the lyric box) as the slide's translation, or with undefined mark
 * none: a box losing the mark goes back to the role the converter gives a box ('body' for a placeholder, else
 * 'text'). Owner OQ4: only imported boxes; a box made in ordo would need a stored pointer (not in B4).
 */
export function setTranslationBox(
  p: Presentation,
  slideId: string,
  objectId: string | undefined,
): Presentation {
  const pos = findSlide(p, slideId);
  if (!pos) return p;
  const slide = p.sections[pos.si]!.slides[pos.i]!;
  const allowed = new Set(translationChoices(slide).map((o) => o.id));
  if (objectId !== undefined && !allowed.has(objectId)) return p;
  let changed = false;
  const objects = slide.objects.map((o) => {
    if (o.type !== 'text' || !o.origin || !importedObject(o)) return o;
    const want = o.id === objectId;
    const is = o.origin.role === TRANSLATION_ROLE;
    if (want === is) return o;
    changed = true;
    const role = want ? TRANSLATION_ROLE : o.origin.ph ? 'body' : 'text';
    return { ...o, origin: { ...o.origin, role } };
  });
  if (!changed) return p;
  return {
    ...p,
    sections: p.sections.map((x, si) =>
      si === pos.si ? { ...x, slides: x.slides.map((s, i) => (i === pos.i ? { ...s, objects } : s)) } : x,
    ),
  };
}

// ── Re-flow lyrics ───────────────────────────────────────────────────────────────────────────────────────

/** Lines per slide a re-flow takes (the schema's `Presentation.linesPerSlide`). */
export const REFLOW_MIN = 1;
export const REFLOW_MAX = 12;
/** The schema's bound on a text object's text (`TextObject.text`). */
const TEXT_MAX = 20_000;

/** Whether a later slide of a section carries something of its own a re-flow would drop with it. */
function ownSettings(s: Slide): boolean {
  return !!(
    s.notes?.trim() ||
    s.midi ||
    s.onShow ||
    s.midiCues?.length ||
    s.secondOf ||
    s.layout ||
    s.theme ||
    s.audio ||
    s.bottomThirdText !== undefined ||
    s.backgroundMediaId ||
    s.backgroundBefore ||
    s.transition ||
    s.build?.length ||
    s.hidden ||
    s.prerender ||
    s.pptx ||
    s.imported ||
    s.overrides?.length ||
    s.durationMs !== undefined ||
    s.clearBackground !== undefined ||
    s.draw !== undefined ||
    s.cut?.length ||
    s.scripture ||
    s.song ||
    // 0.16.0 SO-3: a ProPresenter label and hot key are the slide's own (absent unless PRO7_KEEP_ON imported them).
    s.label !== undefined ||
    s.hotKey !== undefined
  );
}

/** A slide's objects other than its lyric object, without ids: what must be the same on every slide re-flowed. */
function decor(s: Slide, lyric: TextObject): string {
  return JSON.stringify(s.objects.filter((o) => o !== lyric).map(({ id: _id, ...o }) => o));
}

/**
 * Re-flow lyrics (design/27 §11 item 16): every section of a song joined and cut again every `n` lines (blank lines
 * stay with the lines before them). A section whose later slides carry anything of their own (notes, MIDI, a sound,
 * a strap, a background, a clear, an auto-advance time, a transition, hidden, a record, a draw choice, a kept bound's
 * cut, a scripture source, PowerPoint provenance, overrides) or other objects than the
 * first slide's is SKIPPED, so nothing is lost; they are counted. So is a section with a slide in `opts.kept`: the
 * slides a service hides of this presentation (`serviceHiddenSlides`), which a re-cut would drop or fill with other
 * lines, showing them in that service. Writes `linesPerSlide`. Song kind only.
 */
export function reflowSong(
  p: Presentation,
  n: number,
  opts: { kept?: ReadonlySet<string> } = {},
): { p: Presentation; skipped: number } {
  if (p.kind !== 'song' || !Number.isInteger(n) || n < REFLOW_MIN || n > REFLOW_MAX) return { p, skipped: 0 };
  let out: Presentation = { ...p, linesPerSlide: n };
  let skipped = 0;
  for (const sec of p.sections) {
    if (!sec.slides.length) continue;
    const first = sec.slides[0]!;
    const lyric = lyricObject(first);
    if (!lyric) continue;
    if (opts.kept?.size && sec.slides.some((s) => opts.kept!.has(s.id))) {
      skipped++;
      continue;
    }
    const rest = sec.slides.slice(1);
    const lyrics = rest.map((s) => lyricObject(s));
    if (rest.some((s, i) => ownSettings(s) || !lyrics[i] || decor(s, lyrics[i]!) !== decor(first, lyric))) {
      skipped++;
      continue;
    }
    if (lyric.paras?.some((x) => x?.hidden) || lyrics.some((o) => o!.paras?.some((x) => x?.hidden))) {
      // A reveal is kept as it is.
      skipped++;
      continue;
    }
    let joined = lyric;
    for (const o of lyrics)
      joined = o!.text.trim() ? (joined.text.trim() ? joinText(joined, o!) : o!) : joined;
    // Past the schema's 20,000 characters of a text the section stays as it is.
    if (joined.text.length > TEXT_MAX) {
      skipped++;
      continue;
    }
    const merged: Slide = {
      ...first,
      objects: first.objects.map((o) => (o === lyric ? { ...joined, id: lyric.id } : o)),
    };
    const si = out.sections.findIndex((x) => x.id === sec.id);
    out = {
      ...out,
      sections: out.sections.map((x, k) => (k === si ? { ...x, slides: [merged] } : x)),
    };
    const pieces = linePieces(joined.text, n);
    if (pieces.length >= 2) out = splitSlidePieces(out, first.id, pieces).p;
  }
  return { p: out, skipped };
}

/** Pieces of `text` every `n` non-blank lines, blank lines staying with the lines before them. */
export function linePieces(text: string, n: number): TextPiece[] {
  const out: TextPiece[] = [];
  const lines = text.split('\n');
  let lastText = -1;
  for (let i = 0; i < lines.length; i++) if (lines[i]!.trim()) lastText = i;
  let start = 0;
  let at = 0;
  let count = 0;
  for (let i = 0; i < lines.length; i++) {
    const end = at + lines[i]!.length;
    if (lines[i]!.trim()) count++;
    const nextHasText = i < lastText;
    if (count === n && nextHasText) {
      // Blank lines after the n-th line stay with this piece.
      let j = i + 1;
      let e = end;
      while (j < lines.length && !lines[j]!.trim()) {
        e += 1 + lines[j]!.length;
        j++;
      }
      out.push([start, e]);
      start = e + 1;
      at = e + 1;
      i = j - 1;
      count = 0;
      continue;
    }
    at = end + 1;
  }
  out.push([start, text.length]);
  return out;
}

/**
 * The slide ids the services (`PlaylistItem.hiddenSlides`) of `playlists` hide in presentation `id`: Re-flow keeps
 * their sections as they are (`reflowSong` `kept`).
 */
export function serviceHiddenSlides(playlists: readonly Playlist[], id: string): Set<string> {
  const out = new Set<string>();
  for (const pl of playlists)
    for (const it of pl.items)
      for (const d of decksOf(it))
        if (d.presentationId === id) for (const s of d.hiddenSlides ?? []) out.add(s);
  return out;
}
