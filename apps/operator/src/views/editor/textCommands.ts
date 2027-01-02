import { type SlideObject, safeLink, type TextObject } from '@ordo/domain';
import { wordRangeAt } from '@ordo/renderer/text/wordRange.ts';
import { create } from 'zustand';
import {
  formatSelection,
  inlineText,
  resizeSelection,
  removeBullets,
  setParagraphs,
  typeText,
} from './actions.ts';
import { barState, togglePatch } from './textFormat.ts';
import {
  change,
  currentObjects,
  currentSlide,
  selectObject,
  setTextRange,
  startInlineEditing,
  type TextTarget,
  useEditor,
} from './editorStore.ts';
import { updateObject } from './ops.ts';
import { withSlide } from './ops/common.ts';
import { groupBox } from './ops/group.ts';
import { typedStyle, takeParas, takeStyle } from './ops/slides.ts';
import {
  CLEAR_FORMATTING,
  editText,
  type ParaPatch,
  type RunPatch,
  selectionParas,
  selectionStyle,
} from './ops/text.ts';
import { type ListChoice, listPatch } from './ParagraphStrip.tsx';
import { type EditorTools018, tools018Of } from './editorTools018.ts';
import { placeableIds, userLockOf } from './ops/userLock.ts';

type LockTools = Pick<EditorTools018, 'objectLock'>;
/** Whether `o` takes no edit: `locked` (imported art) or a Lock (follow-up 0.17.0 item 2; Lock position only takes them). */
const held = (o: SlideObject, tools: LockTools) => !!o.locked || userLockOf(o, tools) === 'all';

/** What Decks' menus and shortcuts do to words: the selected ones, or all of the selected boxes. */

export type Words = { o: TextObject; target: TextTarget; start: number; end: number };

/** The words a command acts on. A caret alone means the whole box; a box that takes no edit is passed over. */
export function chosenWords(tools: LockTools = tools018Of()): Words[] {
  const { inlineEditingId, textRange: r, objectIds, objectId } = useEditor.getState();
  const inline = inlineEditingId ? inlineText() : undefined;
  const some = r.start < r.end;
  if (inline)
    return [
      {
        o: inline.view,
        target: inline.target,
        ...(some ? { start: r.start, end: r.end } : { start: 0, end: inline.view.text.length }),
      },
    ];
  const texts = currentObjects().filter((o): o is TextObject => o.type === 'text' && !held(o, tools));
  return texts.map((o) => ({
    o,
    target: { objectId: o.id },
    ...(some && objectIds.length === 1 && o.id === objectId
      ? { start: r.start, end: Math.min(r.end, o.text.length) }
      : { start: 0, end: o.text.length }),
  }));
}

type Toggle = Parameters<typeof togglePatch>[0];

export function toggleWords(t: Toggle): void {
  const all = chosenWords();
  const on = all.some((w) => barState(w.o, selectionStyle(w.o, w.start, w.end))[t] !== true);
  for (const w of all) {
    const state = barState(w.o, selectionStyle(w.o, w.start, w.end));
    if ((state[t] === true) !== on) formatSelection(w.target, w.start, w.end, togglePatch(t, w.o, state));
  }
}

export const wordsAre = (t: Toggle): boolean => {
  const all = chosenWords().filter((w) => w.start < w.end);
  return all.length > 0 && all.every((w) => barState(w.o, selectionStyle(w.o, w.start, w.end))[t] === true);
};

export function sizeWords(factor: number): void {
  for (const w of chosenWords()) resizeSelection(w.target, w.start, w.end, factor);
}

export function clearWords(): void {
  for (const w of chosenWords()) formatSelection(w.target, w.start, w.end, CLEAR_FORMATTING);
}

/** The paragraphs of the caret or the selection; of the whole box when it is not being typed in. */
function paragraphs(): Words[] {
  const { inlineEditingId, textRange: r } = useEditor.getState();
  return chosenWords().map((w) => (inlineEditingId ? { ...w, start: r.start, end: r.end } : w));
}

export function setParagraphStyle(patch: ParaPatch | ((w: Words) => ParaPatch)): void {
  for (const w of paragraphs())
    setParagraphs(w.target, w.start, w.end, typeof patch === 'function' ? patch(w) : patch);
}

export const paragraphOf = () => {
  const w = paragraphs()[0];
  return w ? selectionParas(w.o, w.start, w.end).para : undefined;
};

export function setList(choice: ListChoice): void {
  if (choice === 'none') for (const w of paragraphs()) removeBullets(w.target, w.start, w.end);
  else
    setParagraphStyle((w) =>
      listPatch(w.o, { start: w.start, end: w.end }, selectionParas(w.o, w.start, w.end), choice),
    );
}

/** Characters put at the caret, at the end of the selected box, or in a new box of `made`. */
export function insertCharacters(chars: string, made: () => void): void {
  const inline = inlineText();
  const selected = currentObjects();
  const one = selected.length === 1 ? selected[0] : undefined;
  if (inline) {
    const { start, end } = useEditor.getState().textRange;
    const caret = start + chars.length;
    const { target, view } = inline;
    const next = view.text.slice(0, start) + chars + view.text.slice(end);
    replaceText(target, (o) => editText(o, next, caret));
    putCaret(caret, caret, false);
  } else if (one?.type === 'text' && !one.locked)
    replaceText({ objectId: one.id }, (o) => editText(o, o.text + chars, o.text.length + chars.length));
  else made();
}

/** One change of a text box or of a table's cell. */
function replaceText(target: TextTarget, fn: (o: TextObject) => TextObject): void {
  const slide = currentSlide();
  if (!slide) return;
  if (target.cell === undefined)
    change((p) => updateObject(p, slide.id, target.objectId, (o) => (o.type === 'text' ? fn(o) : o)));
  else {
    const cell = inlineText()?.view;
    if (cell) typeText(target, fn(cell).text, useEditor.getState().textRange.start);
  }
}

export function putCaret(start: number, end = start, focus = true): void {
  setTextRange({ start, end, caret: end });
  requestAnimationFrame(() => {
    const f = document.getElementById('ordo-text-editor');
    if (f instanceof HTMLTextAreaElement) {
      if (focus) f.focus({ preventScroll: true });
      f.setSelectionRange(start, end);
    }
  });
}

/** Words of a text box replaced, their formatting kept. */
export function replaceWord(objectId: string, start: number, end: number, by: string): void {
  replaceText({ objectId }, (o) =>
    editText(o, o.text.slice(0, start) + by + o.text.slice(end), start + by.length),
  );
}

/** Opens a text box for typing with words of it selected. */
export function showWords(objectId: string, start: number, end: number): void {
  selectObject(objectId);
  startInlineEditing(objectId, { start, end, caret: end });
  // The box may be the one being typed in: its field is there already and keeps its own selection.
  putCaret(start, end);
}

// ---- links ---------------------------------------------------------------------------------------------

export type LinkPlace = { words?: Words; object?: SlideObject; link: string };

/** What "Link" would link: the selected words, the word or link at the caret, else the selected thing. */
export function linkPlace(tools: LockTools = tools018Of()): LinkPlace | undefined {
  const { inlineEditingId, textRange: r } = useEditor.getState();
  const inline = inlineEditingId ? inlineText() : undefined;
  if (inline) {
    const { view: o, target } = inline;
    const run = o.runs?.find((x) => x.link && x.start <= r.start && r.end <= x.end);
    const at = run ?? (r.start < r.end ? r : wordRangeAt(o.text, r.start));
    if (at.start >= at.end) return undefined;
    const first = o.runs?.find((x) => x.link && x.start < at.end && at.start < x.end);
    return { words: { o, target, start: at.start, end: at.end }, link: first?.link ?? '' };
  }
  const object = currentObjects()[0];
  return object && !held(object, tools) ? { object, link: object.link ?? '' } : undefined;
}

export function setLink(place: LinkPlace, raw: string): boolean {
  const link = safeLink(raw);
  if (raw.trim() && !link) return false;
  const { words: w, object } = place;
  if (w) {
    const patch: RunPatch = link
      ? { link, underline: true }
      : { link: undefined, ...(place.link ? { underline: undefined } : {}) };
    formatSelection(w.target, w.start, w.end, patch);
  } else if (object) {
    setOnObject(object.id, (o) => {
      const { link: _was, ...rest } = o;
      return (link ? { ...rest, link } : rest) as SlideObject;
    });
  }
  return true;
}

export function setOnObject(id: string, fn: (o: SlideObject) => SlideObject): void {
  const slide = currentSlide();
  if (slide) change((p) => updateObject(p, slide.id, id, fn));
}

// ---- paint format --------------------------------------------------------------------------------------

type Paint = { from: SlideObject; run?: RunPatch };
/** A look picked up, given to the next thing clicked (`keep`: to every one until Escape). */
export const usePaint = create<{ paint?: Paint; keep?: boolean; copied?: Paint }>(() => ({}));

function pickUp(): Paint | undefined {
  const from = currentObjects()[0];
  if (!from) return undefined;
  const w = chosenWords()[0];
  if (from.type !== 'text' || !w || w.target.cell !== undefined) return { from };
  const { inlineEditingId } = useEditor.getState();
  const s = selectionStyle(w.o, w.start, inlineEditingId ? w.end : w.start).style;
  const { lang: _lang, link: _link, ...run } = s;
  return { from, run };
}

export function startPaint(keep = false): void {
  const paint = pickUp();
  if (paint) usePaint.setState({ paint, keep });
}
export const stopPaint = (): void => usePaint.setState({ paint: undefined, keep: undefined });
export function copyLook(): void {
  const copied = pickUp();
  if (copied) usePaint.setState({ copied });
}

const LOOK = [
  'fill',
  'gradient',
  'stroke',
  'dash',
  'shadow',
  'glow',
  'softEdge',
  'radius',
  'adjust',
  'opacity',
];

/** `o` in the look of `from`: the words and what is in the box stay. A box that takes no edit is left as it is. */
export function painted(o: SlideObject, { from }: Paint, tools: LockTools = tools018Of()): SlideObject {
  if (held(o, tools)) return o;
  if (o.type === 'text' && from.type === 'text') {
    const like: TextObject = { ...from, style: typedStyle(from) };
    const paras = takeParas(o, like);
    // What the words had of their own goes, but for links and raised verse numbers.
    const runs = o.runs?.flatMap((r) => {
      const keep = {
        ...(r.link ? { link: r.link, underline: true } : {}),
        ...(r.baseline ? { baseline: r.baseline, sizeScale: r.sizeScale } : {}),
        ...(r.lang ? { lang: r.lang } : {}),
      };
      return Object.keys(keep).length ? [{ start: r.start, end: r.end, ...keep }] : [];
    });
    const { paras: _p, runs: _r, ...rest } = o;
    return {
      ...rest,
      style: takeStyle(o.style, like.style),
      opacity: from.opacity,
      ...(paras ? { paras } : {}),
      ...(runs?.length ? { runs } : {}),
    };
  }
  if (o.type === 'text' || from.type === 'text') return o;
  // A QR code keeps its look, so that it scans.
  if (o.type === 'shape' && o.qr) return o;
  const src = from as Record<string, unknown>;
  const out = { ...o } as Record<string, unknown>;
  for (const k of LOOK) {
    if (o.type !== from.type && k !== 'shadow' && k !== 'opacity' && k !== 'softEdge') continue;
    if (src[k] === undefined) delete out[k];
    else out[k] = src[k];
  }
  return out as SlideObject;
}

/** The look given to words selected in a box being typed in; false when there are none. */
function paintWords(paint: Paint): boolean {
  const { inlineEditingId, textRange: r } = useEditor.getState();
  const inline = inlineEditingId ? inlineText() : undefined;
  if (!inline || r.start >= r.end || !paint.run) return false;
  const { sizeScale = 1, ...run } = paint.run;
  const from = paint.from.type === 'text' ? paint.from.style.fontSizePx : inline.view.style.fontSizePx;
  const scale = (from * sizeScale) / inline.view.style.fontSizePx;
  formatSelection(inline.target, r.start, r.end, { ...CLEAR_FORMATTING, ...run, sizeScale: scale });
  return true;
}

/** Gives the picked up look to object `id`, or to the words just selected. */
export function paintOn(id: string | undefined): boolean {
  const { paint, keep } = usePaint.getState();
  if (!paint) return false;
  if (id) setOnObject(id, (o) => painted(o, paint));
  else if (!paintWords(paint)) return false;
  if (!keep) stopPaint();
  return true;
}

export function pasteLook(): void {
  const { copied } = usePaint.getState();
  if (!copied || paintWords(copied)) return;
  const slide = currentSlide();
  const { objectIds } = useEditor.getState();
  if (slide)
    change((p) => objectIds.reduce((q, id) => updateObject(q, slide.id, id, (o) => painted(o, copied)), p));
}

// ---- even spacing --------------------------------------------------------------------------------------

/** The selected things, a group counting as one. */
function blocks(objects: readonly SlideObject[]): SlideObject[][] {
  const by = new Map<string, SlideObject[]>();
  for (const o of objects) {
    const g = o.origin?.group;
    const k = g === undefined ? o.id : `${o.origin?.src} ${g}`;
    by.set(k, [...(by.get(k) ?? []), o]);
  }
  return [...by.values()];
}

export const canSpread = (objects: readonly SlideObject[]): boolean => blocks(objects).length > 2;

/** `picked` of the slide's `objects` without what a lock keeps in place (`placeableIds`, follow-up 0.17.0 item 2). */
function spreadOf(
  objects: readonly SlideObject[],
  picked: readonly SlideObject[],
  tools: LockTools,
): SlideObject[] {
  const ids = new Set(
    placeableIds(
      objects,
      picked.map((o) => o.id),
      tools,
    ),
  );
  return picked.filter((o) => ids.has(o.id));
}

/** Whether Space evenly has something to do: three things or more that may move. */
export const spreadable = (
  objects: readonly SlideObject[],
  picked: readonly SlideObject[],
  tools: LockTools = tools018Of(),
): boolean => canSpread(spreadOf(objects, picked, tools));

/**
 * The same gap between the selected things, left to right (`x`) or top to bottom (`y`); the outer two stay. What a
 * lock keeps in place stays and is not counted (a mixed selection spaces its unlocked members).
 */
export function spreadSelection(axis: 'x' | 'y', tools: LockTools = tools018Of()): void {
  const slide = currentSlide();
  const size = axis === 'x' ? 'w' : 'h';
  const all = blocks(spreadOf(slide?.objects ?? [], currentObjects(), tools)).flatMap((os) => {
    const box = groupBox(os);
    return box ? [{ ids: os.map((o) => o.id), at: box[axis], size: box[size] }] : [];
  });
  if (!slide || all.length < 3) return;
  all.sort((a, b) => a.at + a.size / 2 - (b.at + b.size / 2));
  const first = all[0]!;
  const last = all[all.length - 1]!;
  const gap = (last.at + last.size - first.at - all.reduce((n, b) => n + b.size, 0)) / (all.length - 1);
  const by = new Map<string, number>();
  let at = first.at;
  for (const b of all) {
    for (const id of b.ids) by.set(id, at - b.at);
    at += b.size + gap;
  }
  change((p) =>
    withSlide(p, slide.id, (s) => {
      let moved = false;
      const objects = s.objects.map((o) => {
        const d = by.get(o.id);
        if (!d || Math.abs(d) < 0.5) return o;
        moved = true;
        return { ...o, box: { ...o.box, [axis]: Math.round((o.box[axis] + d) * 100) / 100 } };
      });
      return moved ? { ...s, objects } : s;
    }),
  );
}
