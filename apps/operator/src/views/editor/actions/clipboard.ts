/** Copy, cut and paste of text, objects, table cells and slides. One file: they share what was copied last. */
import { cellTextObject, type Slide, type SlideObject, type TextObject, type DeckLayout } from '@ordo/domain';
import {
  change,
  currentObjects,
  currentSlide,
  selectObjects,
  selectSlide,
  useEditor,
} from '../editorStore.ts';
import {
  clearTableCells,
  htmlToRichText,
  MAX_OBJECTS,
  MAX_SECTION_SLIDES,
  type ObjectSanitizer,
  parseObjectsFromHtml,
  parseSlidesFromHtml,
  pasteObjects,
  pasteRichText,
  pasteSlides,
  type RichTextSlice,
  richTextToHtml,
  serializeObjectsToHtml,
  serializeSlidesToHtml,
  serializeTableCellsToClipboard,
  sliceRichText,
  type TableRange,
  targetCellIndices,
  textOnSlide,
  withObject,
  withSlide,
} from '../ops/index.ts';
import { emptyPlaceholder } from '../ops/clipboard.ts';
import { tools018Of } from '../editorTools018.ts';
import { deletableIds } from '../ops/userLock.ts';
import { useToasts } from '../../../state/toasts.ts';
import { getSlide } from '../ops.ts';
import { layoutsOf } from '../ops/layouts.ts';
import { deleteSlides, KEEP_ONE_SLIDE, pickedWith, useSlidePicks } from '../slidePicks.ts';
import { fitTable } from '../tableFit.ts';
import { toast } from '../../../state/toasts.ts';
import { leftOutText, refused } from './insert.ts';
import { lockedSaid, sayLocked, type LockTools } from './locks.ts';
import { deleteSelection } from './selection.ts';
import { pasteTableFromClipboard } from './tables.ts';
import { editCell, onObject, openSlide, targetOf, type TextTargetArg } from './target.ts';

// ---- Rich clipboard (text, table cells, slide objects & slides) -------------------------------------

type ClipKind = 'text' | 'object' | 'slide' | 'cells';

let lastClipKind: ClipKind | null = null;
let lastRichTextClip: { slice: RichTextSlice; plain: string } | null = null;
let lastObjectClip: {
  objects: SlideObject[];
  sourceSlideId?: string;
  lastSlideId?: string;
  pasteCount: number;
  plain: string;
  html: string;
  wroteSystem: boolean;
  externalPossible: boolean;
} | null = null;
let lastSlideClip: {
  slides: Slide[];
  layouts: DeckLayout[];
  sourcePresentationId?: string;
  plain: string;
  html: string;
  wroteSystem: boolean;
  externalPossible: boolean;
} | null = null;
let lastTableCellClip: {
  plain: string;
  html: string;
  rows: number;
  cols: number;
  wroteSystem: boolean;
  externalPossible: boolean;
} | null = null;

/**
 * Mark in-memory clips that were not written to the OS clipboard as potentially superseded by an
 * external copy when the user leaves the editor window (`window` `blur`).
 */
export function markExternalClipboard(): void {
  if (lastObjectClip && !lastObjectClip.wroteSystem) lastObjectClip.externalPossible = true;
  if (lastSlideClip && !lastSlideClip.wroteSystem) lastSlideClip.externalPossible = true;
  if (lastTableCellClip && !lastTableCellClip.wroteSystem) lastTableCellClip.externalPossible = true;
}

let plainPasteUntil = 0;

/** Arm plain-text paste (`Ctrl/Cmd+Shift+V`) for the immediately following `paste` event. */
export function armPlainPaste(): void {
  plainPasteUntil = Date.now() + 500;
}

/** Whether plain-text paste was just armed by `Ctrl/Cmd+Shift+V`; consumes the flag. */
export function consumePlainPaste(): boolean {
  if (!plainPasteUntil) return false;
  const active = Date.now() <= plainPasteUntil;
  plainPasteUntil = 0;
  return active;
}

/**
 * Write `html` + `plain` into `clipboardData` when available, or attempt an async `navigator.clipboard`
 * write (so copies from `keydown` / UI buttons reach the system clipboard even when browsers like Safari
 * suppress `copy` events on collapsed selections). Returns `true` if `clipboardData` was written synchronously.
 */
function writeClipboard(
  html: string,
  plain: string,
  clipboardData?: DataTransfer | null,
  onAsyncWritten?: () => void,
): boolean {
  if (clipboardData) {
    try {
      clipboardData.setData('text/plain', plain);
      clipboardData.setData('text/html', html);
      return true;
    } catch {
      // Ignore synthetic DataTransfer restrictions in tests.
    }
  }
  if (typeof navigator !== 'undefined' && navigator.clipboard) {
    if (typeof navigator.clipboard.write === 'function' && typeof ClipboardItem !== 'undefined') {
      try {
        const item = new ClipboardItem({
          'text/plain': new Blob([plain], { type: 'text/plain' }),
          'text/html': new Blob([html], { type: 'text/html' }),
        });
        void navigator.clipboard.write([item]).then(
          () => onAsyncWritten?.(),
          () => {
            void navigator.clipboard?.writeText?.(plain).catch(() => {});
          },
        );
      } catch {
        // Ignore insecure-context or browser restrictions.
      }
    } else if (typeof navigator.clipboard.writeText === 'function') {
      void navigator.clipboard.writeText(plain).catch(() => {});
    }
  }
  return false;
}

/**
 * Read HTML, plain text, and any image file from the system clipboard via the async Clipboard API
 * (used by UI Paste buttons and context menus where no `ClipboardEvent` exists). Returns `null` when
 * the API is unavailable or permission is denied.
 */
export async function readSystemClipboard(): Promise<{
  html: string;
  plain: string;
  imageFile: File | null;
} | null> {
  if (typeof navigator === 'undefined' || !navigator.clipboard) return null;
  if (typeof navigator.clipboard.read === 'function') {
    try {
      const items = await navigator.clipboard.read();
      let html = '';
      let plain = '';
      let imageFile: File | null = null;
      for (const item of items) {
        const imgType = item.types.find((t) => t.startsWith('image/'));
        if (imgType && !imageFile) {
          const blob = await item.getType(imgType);
          const ext = imgType.split('/')[1]?.replace('jpeg', 'jpg') || 'png';
          imageFile = new File([blob], `pasted-${Date.now()}.${ext}`, { type: imgType });
        }
        if (item.types.includes('text/html') && !html) {
          html = await (await item.getType('text/html')).text();
        }
        if (item.types.includes('text/plain') && !plain) {
          plain = await (await item.getType('text/plain')).text();
        }
      }
      return { html, plain, imageFile };
    } catch {
      // Fall through to readText.
    }
  }
  if (typeof navigator.clipboard.readText === 'function') {
    try {
      const plain = await navigator.clipboard.readText();
      return { html: '', plain, imageFile: null };
    } catch {
      return null;
    }
  }
  return null;
}

/** Paste a `RichTextSlice` into `[start, end)` of a text object or a table's cell; returns the new caret offset. */
export function pasteRichSelection(
  to: TextTargetArg,
  start: number,
  end: number,
  slice: RichTextSlice,
): number {
  let caret = Math.min(start, end) + slice.text.length;
  const slideId = openSlide();
  if (!slideId) return caret;
  const { objectId, cell } = targetOf(to);
  // A layout's empty box takes the words in its own look, without the line's end that a copied line brings.
  const box = cell === undefined ? currentObjects().find((o) => o.id === objectId) : undefined;
  if (box && slice.text && emptyPlaceholder(box)) {
    slice = { text: slice.text.replace(/\r\n?/g, '\n').replace(/^\n+|\s+$/g, '') };
    caret = Math.min(start, end) + slice.text.length;
  }
  if (cell !== undefined) {
    change((p) =>
      withObject(p, slideId, objectId, (o) =>
        o.locked
          ? o
          : editCell(o, cell, (v) => {
              const r = pasteRichText(v, start, end, slice);
              caret = r.caret;
              return r.object;
            }),
      ),
    );
    return caret;
  }
  change((p) =>
    withSlide(p, slideId, (s) => {
      const target = s.objects.find((x) => x.id === objectId);
      if (target?.type !== 'text' || target.locked) return s;
      const r = pasteRichText(target, start, end, slice);
      caret = r.caret;
      return textOnSlide(s, objectId, () => r.object, p.themeId ? r.overrides : []);
    }),
  );
  return caret;
}

/** Copy `[start, end)` of `o` as rich text + HTML; returns the copied slice or null if empty. */
export function copyTextSelection(
  o: TextObject,
  start: number,
  end: number,
  clipboardData?: DataTransfer | null,
): RichTextSlice | null {
  const slice = sliceRichText(o, start, end);
  if (!slice.text) return null;
  lastClipKind = 'text';
  lastRichTextClip = { slice, plain: slice.text };
  lastObjectClip = null;
  lastSlideClip = null;
  lastTableCellClip = null;
  writeClipboard(richTextToHtml(slice, o.style), slice.text, clipboardData);
  return slice;
}

/**
 * Cut `[start, end)` of `o` (a text object, or a table cell's view with its `target`) as rich text + HTML;
 * returns the new caret offset or null if empty.
 */
export function cutTextSelection(
  o: TextObject,
  start: number,
  end: number,
  clipboardData?: DataTransfer | null,
  target: TextTargetArg = o.id,
): number | null {
  const slice = copyTextSelection(o, start, end, clipboardData);
  if (!slice) return null;
  return pasteRichSelection(target, start, end, { text: '' });
}

/**
 * Paste rich or plain text from `clipboardData` (or in-memory fallback) into `[start, end)` of `o` (a text
 * object, or a table cell's view with its `target`); returns the new caret offset, or null if nothing was
 * pasted. When `plainOnly` is true (`Ctrl/Cmd+Shift+V`), formatting is stripped so text inherits the target style.
 */
export function handleTextPaste(
  o: TextObject,
  start: number,
  end: number,
  clipboardData?: DataTransfer | null,
  target: TextTargetArg = o.id,
  plainOnly = false,
): number | null {
  const html = clipboardData?.getData('text/html') ?? '';
  const plain = clipboardData?.getData('text/plain') ?? '';
  if (plainOnly) {
    const text = plain || (lastClipKind === 'text' ? lastRichTextClip?.plain : '') || '';
    if (text) return pasteRichSelection(target, start, end, { text });
    return null;
  }
  if (html) {
    const rich = htmlToRichText(html, o.style);
    if (rich) return pasteRichSelection(target, start, end, rich);
  }
  if (lastRichTextClip && (!plain || plain === lastRichTextClip.plain)) {
    return pasteRichSelection(target, start, end, lastRichTextClip.slice);
  }
  if (plain) {
    return pasteRichSelection(target, start, end, { text: plain });
  }
  return null;
}

export type ClipboardReadable = Pick<DataTransfer, 'getData'>;

/** Copy the selected slide objects to the clipboard (in-memory + system `text/html`). */
export function copySelection(clipboardData?: DataTransfer | null, only?: readonly string[]): boolean {
  const objs = only ? currentObjects().filter((o) => only.includes(o.id)) : currentObjects();
  const slideId = openSlide();
  if (!objs.length || !slideId) return false;
  const { html, text } = serializeObjectsToHtml(objs, slideId);
  const clip = {
    objects: structuredClone(objs) as SlideObject[],
    sourceSlideId: slideId,
    lastSlideId: slideId,
    pasteCount: 0,
    plain: text,
    html,
    wroteSystem: false,
    externalPossible: false,
  };
  lastClipKind = 'object';
  lastObjectClip = clip;
  lastRichTextClip = null;
  lastSlideClip = null;
  lastTableCellClip = null;
  clip.wroteSystem = writeClipboard(html, text, clipboardData, () => {
    if (lastObjectClip === clip) clip.wroteSystem = true;
  });
  return true;
}

/** Write the most recently copied/cut slide objects into `clipboardData` (used when `cut` fires after `keydown`). */
export function writeLastObjectClip(clipboardData?: DataTransfer | null): boolean {
  if (lastClipKind !== 'object' || !lastObjectClip || !clipboardData) return false;
  try {
    clipboardData.setData('text/plain', lastObjectClip.plain);
    clipboardData.setData('text/html', lastObjectClip.html);
    lastObjectClip.wroteSystem = true;
    lastObjectClip.externalPossible = false;
    return true;
  } catch {
    return false;
  }
}

/** The selection a Cut left behind (its user-locked members) and the toast that said so: see `cutSelection`. */
let cutLeft: { ids: string; toast: number | undefined } | undefined;

/**
 * Cut the selected slide objects (copy + delete in one action). Follow-up 0.17.0 item 2: a Cut takes what Delete
 * takes (`deletableIds`): the user-locked members of a mixed selection are neither copied nor deleted and stay
 * selected, with Delete's one toast, so a Paste never doubles a locked object. A selection of locked objects only
 * cuts nothing (false, the clipboard as it was) with the guard's words; said once when it is what the Cut just left,
 * since the browser's `cut` event follows Ctrl/Cmd+X's keydown. With OBJECT_LOCK_ON off: every member (0.16.1).
 */
export function cutSelection(clipboardData?: DataTransfer | null, tools: LockTools = tools018Of()): boolean {
  let only: string[] | undefined;
  if (tools.objectLock) {
    const objects = currentSlide()?.objects ?? [];
    const ids = currentObjects().map((o) => o.id);
    const keep = deletableIds(objects, ids, tools);
    if (keep.length < ids.length) only = keep;
    if (ids.length && !keep.length) {
      const said = cutLeft;
      cutLeft = undefined;
      const shown = useToasts.getState().list.some((t) => t.id === said?.toast);
      if (said?.ids !== ids.join(',') || !shown) sayLocked(ids, keep, 'cut');
      return false;
    }
  }
  if (!copySelection(clipboardData, only)) return false;
  if (lastObjectClip) lastObjectClip.pasteCount = -1;
  deleteSelection(tools);
  const left = useEditor.getState().objectIds;
  cutLeft = only && left.length ? { ids: left.join(','), toast: lockedSaid?.id } : undefined;
  return true;
}

/** Paste `objects` onto the open slide, selecting the newly created copies. */
export function pasteCopiedObjects(
  objects?: readonly SlideObject[],
  sourceSlideId?: string,
  pasteCount?: number,
  targetSlideId?: string,
): string[] {
  const slideId = targetSlideId ?? openSlide();
  if (!slideId) return [];
  const srcObjs = objects ?? lastObjectClip?.objects;
  if (!srcObjs?.length) return [];
  if (refused(srcObjs, slideId)) return [];
  const srcSlide = sourceSlideId ?? lastObjectClip?.sourceSlideId;
  let count = pasteCount;
  if (count === undefined) {
    if (lastObjectClip && srcObjs === lastObjectClip.objects) {
      lastObjectClip.pasteCount++;
      count = lastObjectClip.pasteCount;
    } else {
      count = 1;
    }
  }
  const sameSlide = !srcSlide || srcSlide === slideId;
  const step = !sameSlide && count <= 1 ? 0 : Math.max(0, Math.min(count, 10)) * 20;
  let copies: string[] = [];
  let full = false;
  change((p) => {
    const r = pasteObjects(p, slideId, srcObjs, { dx: step, dy: step });
    copies = r.ids;
    full = !!r.full;
    return r.p;
  });
  if (copies.length) {
    selectObjects(copies, copies[copies.length - 1]);
  } else if (full) {
    toast(`A slide can hold at most ${MAX_OBJECTS} objects, so nothing was pasted.`, 'warn');
  }
  return copies;
}

/**
 * The importers' sanitize dispatch (`@ordo/importers` `sanitizeObject`) for objects pasted from the system
 * clipboard, loaded with the first such paste: it lives in the importer's own chunk, not the editor's.
 */
let sanitizer: Promise<ObjectSanitizer> | undefined;
export function loadObjectSanitizer(): Promise<ObjectSanitizer> {
  sanitizer ??= import('@ordo/importers/sanitize.ts').then((m) => m.sanitizeObject);
  return sanitizer;
}

/**
 * Check `clipboardData` (or the in-memory object clipboard) for copied Ordo slide objects and paste them onto
 * the open slide. Null when the clipboard holds no slide objects (the caller then pastes its text). Else a
 * promise of the pasted ids: objects from the system clipboard (`data-ordo-objects`) are pasted once the
 * sanitizer has loaded, and only those that pass it (`parseObjectsFromHtml`); ordo's own in-memory copy at
 * once.
 */
export function tryPasteObjectsFromClipboard(
  clipboardData?: ClipboardReadable | null,
): Promise<string[]> | null {
  const slideId = openSlide();
  const html = clipboardData?.getData('text/html') ?? '';
  const plain = clipboardData?.getData('text/plain') ?? '';
  const nextCount = (srcSlideId?: string) => {
    if (!lastObjectClip) return slideId && srcSlideId && slideId !== srcSlideId ? 0 : 1;
    if (slideId && slideId !== lastObjectClip.lastSlideId) {
      lastObjectClip.lastSlideId = slideId;
      lastObjectClip.pasteCount = slideId !== (srcSlideId ?? lastObjectClip.sourceSlideId) ? 0 : 1;
      return lastObjectClip.pasteCount;
    }
    lastObjectClip.pasteCount++;
    return lastObjectClip.pasteCount;
  };
  if (html) {
    // The schema check now (it decides whether this is an object paste); the sanitizer once loaded.
    const parsed = parseObjectsFromHtml(html);
    if (parsed) {
      const count = lastObjectClip && lastObjectClip.plain === plain ? nextCount(parsed.sourceSlideId) : 1;
      return loadObjectSanitizer().then(
        (sanitize) => {
          const clean = parseObjectsFromHtml(html, sanitize);
          if (clean?.left) toast(leftOutText(clean.left, clean.objects.length), 'warn', 8000);
          if (!clean?.objects.length) return [];
          return pasteCopiedObjects(clean.objects, clean.sourceSlideId, count, slideId);
        },
        () => {
          toast('The pasted objects could not be read: nothing was added.', 'warn', 8000);
          return [];
        },
      );
    }
    // Don't shadow an explicit Ordo slide or rich-text payload on the system clipboard.
    if (html.includes('data-ordo-slides') || html.includes('data-ordo-rich')) return null;
  }
  const canUseMemory =
    lastClipKind === 'object' &&
    lastObjectClip &&
    ((!plain && !html) ||
      (plain === lastObjectClip.plain && !html) ||
      (!lastObjectClip.wroteSystem && !lastObjectClip.externalPossible));
  if (canUseMemory && lastObjectClip) {
    const count = nextCount(lastObjectClip.sourceSlideId);
    return Promise.resolve(pasteCopiedObjects(lastObjectClip.objects, lastObjectClip.sourceSlideId, count));
  }
  return null;
}

// ---- Table cell / range clipboard -------------------------------------------------------------------

/**
 * Copy the currently selected table cell or cell range (outside inline editing) as TSV + HTML `<table>`.
 * Returns `false` if no table cell/range is selected.
 */
export function copyTableCellSelection(clipboardData?: DataTransfer | null): boolean {
  const st = useEditor.getState();
  const selObj = currentObjects().length === 1 ? currentObjects()[0] : undefined;
  if (selObj?.type !== 'shape' || !selObj.table) return false;
  if (st.cell === undefined && !st.cellRange) return false;
  const ser = serializeTableCellsToClipboard(selObj, st.cell, st.cellRange);
  if (!ser) return false;
  const clip = {
    plain: ser.text,
    html: ser.html,
    rows: ser.rows,
    cols: ser.cols,
    wroteSystem: false,
    externalPossible: false,
  };
  lastClipKind = 'cells';
  lastTableCellClip = clip;
  lastObjectClip = null;
  lastSlideClip = null;
  lastRichTextClip = null;
  clip.wroteSystem = writeClipboard(ser.html, ser.text, clipboardData, () => {
    if (lastTableCellClip === clip) clip.wroteSystem = true;
  });
  return true;
}

/** Write the most recently copied/cut table cells into `clipboardData` when `copy`/`cut` fires after `keydown`. */
export function writeLastTableCellClip(clipboardData?: DataTransfer | null): boolean {
  if (lastClipKind !== 'cells' || !lastTableCellClip || !clipboardData) return false;
  try {
    clipboardData.setData('text/plain', lastTableCellClip.plain);
    clipboardData.setData('text/html', lastTableCellClip.html);
    lastTableCellClip.wroteSystem = true;
    lastTableCellClip.externalPossible = false;
    return true;
  } catch {
    return false;
  }
}

/** Cut the currently selected table cell or cell range (copy + clear text in one undo step). */
export function cutTableCellSelection(clipboardData?: DataTransfer | null): boolean {
  const st = useEditor.getState();
  const selObj = currentObjects().length === 1 ? currentObjects()[0] : undefined;
  if (selObj?.type !== 'shape' || !selObj.table || selObj.locked) return false;
  if (!copyTableCellSelection(clipboardData)) return false;
  onObject(selObj.id, (o) =>
    o.type === 'shape' && o.table ? fitTable(o, clearTableCells(o, st.cell, st.cellRange)) : o,
  );
  return true;
}

/**
 * Paste clipboard content into a selected table cell or cell range (outside inline editing):
 * - Multi-cell TSV/HTML pastes via `pasteTableFromClipboard`.
 * - Single-cell text (or in-memory copied table cell) pastes directly into the selected cell(s) instead of
 *   creating a stray TextObject on top of the table.
 */
export function pasteIntoSelectedTableCell(
  objectId: string,
  cell: number | undefined,
  cellRange: TableRange | undefined,
  clipboardData?: ClipboardReadable | null,
  plainOnly = false,
): boolean {
  let html = clipboardData?.getData('text/html') ?? '';
  let plain = clipboardData?.getData('text/plain') ?? '';
  if (
    lastClipKind === 'cells' &&
    lastTableCellClip &&
    ((!plain && !html) || (!lastTableCellClip.wroteSystem && !lastTableCellClip.externalPossible))
  ) {
    html = lastTableCellClip.html;
    plain = lastTableCellClip.plain;
  }
  if (html && (html.includes('data-ordo-objects') || html.includes('data-ordo-slides'))) return false;
  if (pasteTableFromClipboard(objectId, cell, plainOnly ? '' : html, plain)) return true;
  if (cell === undefined && !cellRange) return false;
  const st = useEditor.getState();
  const slide = st.draft && st.slideId ? getSlide(st.draft, st.slideId) : undefined;
  const tbl = slide?.objects.find((x) => x.id === objectId);
  if (tbl?.type !== 'shape' || !tbl.table || tbl.locked) return false;
  const baseView = cell !== undefined ? cellTextObject(tbl, cell) : undefined;
  const slice = plainOnly
    ? plain
      ? { text: plain }
      : null
    : (html && htmlToRichText(html, baseView?.style)) || (plain ? { text: plain } : null);
  if (!slice?.text) return false;
  const targets = targetCellIndices(tbl.table, cell, cellRange);
  if (!targets.length) return false;
  onObject(objectId, (o) => {
    if (o.type !== 'shape' || !o.table) return o;
    let cur: SlideObject = o;
    for (const idx of targets) {
      cur = editCell(cur, idx, (v) => pasteRichText(v, 0, v.text.length, slice).object);
    }
    return fitTable(o, cur);
  });
  return true;
}

// ---- Slide clipboard --------------------------------------------------------------------------------

/** Copy the picked slides (`slideId`'s, or the open one) to the clipboard (in-memory + system `data-ordo-slides`). */
export function copySlideSelection(clipboardData?: DataTransfer | null, slideId?: string): boolean {
  const st = useEditor.getState();
  const id = slideId ?? openSlide();
  const of = new Set(id ? pickedWith(id) : []);
  const slides = st.draft?.sections.flatMap((s) => s.slides).filter((s) => of.has(s.id)) ?? [];
  if (!slides.length || !st.draft) return false;
  const layouts = layoutsOf(st.draft, slides);
  const { html, text } = serializeSlidesToHtml(slides, st.draft.id, layouts);
  const clip = {
    slides: structuredClone(slides) as Slide[],
    layouts,
    sourcePresentationId: st.draft.id,
    plain: text,
    html,
    wroteSystem: false,
    externalPossible: false,
  };
  lastClipKind = 'slide';
  lastSlideClip = clip;
  lastObjectClip = null;
  lastRichTextClip = null;
  lastTableCellClip = null;
  clip.wroteSystem = writeClipboard(html, text, clipboardData, () => {
    if (lastSlideClip === clip) clip.wroteSystem = true;
  });
  return true;
}

/** Write the most recently copied/cut slide into `clipboardData` (used when `cut` fires after `keydown`). */
export function writeLastSlideClip(clipboardData?: DataTransfer | null): boolean {
  if (lastClipKind !== 'slide' || !lastSlideClip || !clipboardData) return false;
  try {
    clipboardData.setData('text/plain', lastSlideClip.plain);
    clipboardData.setData('text/html', lastSlideClip.html);
    lastSlideClip.wroteSystem = true;
    lastSlideClip.externalPossible = false;
    return true;
  } catch {
    return false;
  }
}

/** Cut the active slide (or `slideId`): copies it and removes it unless it is the only slide in the deck. */
export function cutSlideSelection(
  clipboardData?: DataTransfer | null,
  slideId?: string,
  tools: LockTools = tools018Of(),
): boolean {
  const st = useEditor.getState();
  const id = slideId ?? openSlide();
  if (!st.draft || !id) return false;
  const ids = pickedWith(id);
  if (st.draft.sections.flatMap((sec) => sec.slides).length <= ids.length) {
    toast(KEEP_ONE_SLIDE, 'warn');
    return false;
  }
  if (!copySlideSelection(clipboardData, id)) return false;
  deleteSlides(ids, tools);
  return true;
}

/** Paste `slides` into the open presentation after `afterSlideId`, selecting the first pasted slide. */
export function pasteCopiedSlides(
  slides?: readonly Slide[],
  afterSlideId?: string,
  layouts: readonly DeckLayout[] = slides ? [] : (lastSlideClip?.layouts ?? []),
): string[] {
  const st = useEditor.getState();
  if (!st.draft) return [];
  const srcSlides = slides ?? lastSlideClip?.slides;
  if (!srcSlides?.length) return [];
  const targetAfter = afterSlideId ?? openSlide();
  let ids: string[] = [];
  let full = false;
  change((p) => {
    const r = pasteSlides(p, targetAfter, srcSlides, layouts);
    ids = r.ids;
    full = !!r.full;
    return r.p;
  });
  if (ids.length) {
    selectSlide(ids[0]);
    if (ids.length > 1) useSlidePicks.setState({ ids });
  } else if (full) {
    toast(`A section can hold at most ${MAX_SECTION_SLIDES} slides, so nothing was pasted.`, 'warn');
  }
  return ids;
}

/**
 * Check `clipboardData` (or the in-memory slide clipboard) for copied Ordo slides and paste them after
 * the active slide. Null when the clipboard holds no slides.
 */
export function tryPasteSlidesFromClipboard(
  clipboardData?: ClipboardReadable | null,
  afterSlideId?: string,
): Promise<string[]> | null {
  const html = clipboardData?.getData('text/html') ?? '';
  const plain = clipboardData?.getData('text/plain') ?? '';
  if (html) {
    const parsed = parseSlidesFromHtml(html);
    if (parsed) {
      return loadObjectSanitizer().then(
        (sanitize) => {
          const clean = parseSlidesFromHtml(html, sanitize);
          if (clean?.leftObjects) {
            toast(leftOutText(clean.leftObjects, 1), 'warn', 8000);
          }
          if (!clean?.slides.length) {
            toast('The pasted slides could not be read: nothing was added.', 'warn', 8000);
            return [];
          }
          return pasteCopiedSlides(clean.slides, afterSlideId, clean.layouts);
        },
        () => {
          toast('The pasted slides could not be read: nothing was added.', 'warn', 8000);
          return [];
        },
      );
    }
    if (html.includes('data-ordo-objects') || html.includes('data-ordo-rich')) return null;
  }
  const canUseMemory =
    lastClipKind === 'slide' &&
    lastSlideClip &&
    ((!plain && !html) ||
      (plain === lastSlideClip.plain && !html) ||
      (!lastSlideClip.wroteSystem && !lastSlideClip.externalPossible));
  if (canUseMemory && lastSlideClip) {
    return Promise.resolve(pasteCopiedSlides(undefined, afterSlideId));
  }
  return null;
}
