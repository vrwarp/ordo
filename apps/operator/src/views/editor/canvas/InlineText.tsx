/** Typing on the canvas: the caret and selection it draws, and the text areas behind them. */
import type { Box, SlideObject, TextObject } from '@ordo/domain';
import { drawTextEditingOverlay, isRichText, paraRangeAt, wordRangeAt } from '@ordo/renderer';
import type Konva from 'konva';
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Layer, Shape } from '../konva.ts';
import { dismissOffer, verseKey } from '../verseTools.ts';
import {
  change,
  redo,
  setTextRange,
  stopInlineEditing,
  type TextTarget,
  undo,
  useEditor,
} from '../editorStore.ts';
import { BACKING_FIELD, composing, historyKey, releaseBackingField } from '../editorKeys.ts';
import { barState, shortcutOf, togglePatch } from '../textFormat.ts';
import { refocusText, textField } from '../formatControls.tsx';
import {
  armPlainPaste,
  consumePlainPaste,
  copyTextSelection,
  cutTextSelection,
  formatSelection,
  handleTextPaste,
  pasteTableFromClipboard,
  typeText,
} from '../actions.ts';
import { updateObject } from '../ops.ts';
import { isLocked } from '../ops/group.ts';
import { selectionStyle } from '../ops/text.ts';
import { EDGE, LINE, strokeSeen } from '../seenLines.tsx';
import { paintOn } from '../textCommands.ts';
import { listKey, startedList } from '../autoList.ts';
import { useAppMode } from '../../../components/appMode.ts';
import { editTargetOf, isTable, moveToCell, tableLayoutOf } from './tables.ts';
import {
  caretOnSlide,
  hitTestObjectOffset,
  moveObjectCaretVertically,
  resizedText,
  unstretch,
} from './text.ts';
import { local, unrotatedFor } from './turn.ts';

/** The inline editor's caret blink (ms per phase). */
const CARET_BLINK_MS = 530;

/**
 * The text editing overlay (design/15 "Canvas drawing"): the selection highlight and the blinking caret of
 * the text box being edited (or a selection in the selected box), on a Konva layer of its own that takes no
 * pointer events. Its blink re-renders and redraws only this layer, never SlideCanvas or the slide's
 * objects (before, every 530 ms blink re-rendered the canvas and redrew every object). It draws in its
 * object's node's frame, so it follows a drag or a transform (`overlayFollow` redraws it then).
 */
export function TextEditingOverlay(props: {
  objects: readonly SlideObject[];
  scale: number;
  nodes: Map<string, Konva.Shape>;
  layerRef: RefObject<Konva.Layer | null>;
}) {
  const inlineEditingId = useEditor((s) => s.inlineEditingId);
  const inlineEditingCell = useEditor((s) => s.inlineEditingCell);
  const selectedId = useEditor((s) => s.objectId);
  const selectedCell = useEditor((s) => s.cell);
  const selectedCellRange = useEditor((s) => s.cellRange);
  const selectedCount = useEditor((s) => s.objectIds.length);
  const range = useEditor((s) => s.textRange);
  const targetId = inlineEditingId ?? (selectedCount === 1 ? selectedId : undefined);
  // A table's cell (edited, or selected) is edited as its edit view, in the table node's frame.
  const cell = inlineEditingId ? inlineEditingCell : selectedCell;
  const target = editTargetOf(props.objects, targetId, cell);
  const o = target?.view;
  const host = target ? props.objects.find((x) => x.id === target.target.objectId) : undefined;
  const editing = !!target && inlineEditingId === target.target.objectId;
  const activeCellRange = !editing && targetId === selectedId ? selectedCellRange : undefined;
  const [visible, setVisible] = useState(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new caret, selection or text restarts the blink
  useEffect(() => {
    if (!editing) return;
    setVisible(true);
    const timer = setInterval(() => setVisible((v) => !v), CARET_BLINK_MS);
    return () => clearInterval(timer);
  }, [editing, o?.id, o?.text, range.start, range.end, range.caret]);
  const show = !!o && (editing || range.start < range.end || cell !== undefined);
  return (
    <Layer
      ref={props.layerRef}
      name="text-editing"
      scaleX={props.scale}
      scaleY={props.scale}
      listening={false}
    >
      {show && o && host && target && (
        <Shape
          listening={false}
          perfectDrawEnabled={false}
          sceneFunc={(context) => {
            const ctx = context._context as CanvasRenderingContext2D;
            const b = host.box;
            const n = props.nodes.get(host.id);
            ctx.save();
            if (n) {
              const [ma, mb, mc, md, me, mf] = n.getTransform().getMatrix() as [
                number,
                number,
                number,
                number,
                number,
                number,
              ];
              ctx.transform(ma, mb, mc, md, me, mf);
            } else {
              ctx.translate(b.x + b.w / 2, b.y + b.h / 2);
              ctx.rotate(((b.rotation ?? 0) * Math.PI) / 180);
              ctx.translate(-b.w / 2, -b.h / 2);
            }
            const overlay = {
              start: range.start,
              end: range.end,
              caret: range.caret,
              showCaret: editing && visible,
            };
            if (target.target.cell !== undefined) {
              // The selected cell or multi-cell range outline, in the table's frame.
              const layout = activeCellRange && isTable(host) ? tableLayoutOf(host) : undefined;
              if (
                activeCellRange &&
                layout &&
                activeCellRange.r1 < layout.rowY.length - 1 &&
                activeCellRange.c1 < layout.colX.length - 1
              ) {
                const x0 = Math.min(layout.colX[activeCellRange.c0]!, layout.colX[activeCellRange.c1 + 1]!);
                const x1 = Math.max(layout.colX[activeCellRange.c0]!, layout.colX[activeCellRange.c1 + 1]!);
                const y0 = layout.rowY[activeCellRange.r0]!;
                const y1 = layout.rowY[activeCellRange.r1 + 1]!;
                ctx.save();
                ctx.fillStyle = 'rgba(59, 130, 246, 0.16)';
                ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
                strokeSeen(ctx, x0, y0, x1 - x0, y1 - y0, 2 / props.scale);
                ctx.restore();
                ctx.restore();
                return;
              }
              const f = target.frame;
              ctx.save();
              strokeSeen(ctx, f.x - b.x, f.y - b.y, f.w, f.h, 2 / props.scale);
              ctx.restore();
              if (!editing && range.start >= range.end) {
                ctx.restore();
                return;
              }
            }
            // A text box being resized: where its words are in it now.
            const [sx, sy] = n && target.target.cell === undefined ? [n.scaleX(), n.scaleY()] : [1, 1];
            const shown = resizedText(o, sx, sy);
            unstretch(ctx, sx, sy);
            if (isRichText(shown)) {
              ctx.translate(-b.x, -b.y);
              drawTextEditingOverlay(ctx, unrotatedFor(shown), overlay);
            } else
              drawTextEditingOverlay(ctx, { ...shown, box: local(shown === o ? b : shown.box) }, overlay);
            ctx.restore();
          }}
        />
      )}
    </Layer>
  );
}

/**
 * The hidden backing field's place in the stage container: at the caret of `o` (`caretOnSlide` × the stage
 * scale), kept inside the stage, so the IME's candidate window opens by the text being typed, not at the
 * window's bottom-left corner.
 */
function backingAt(
  o: TextObject,
  caret: number,
  scale: number,
  size: { w: number; h: number },
): { left: number; top: number; height: number } {
  const c = caretOnSlide(o, Math.max(0, Math.min(o.text.length, caret)));
  const height = Math.max(1, Math.min(size.h, c.h * scale));
  return {
    left: Math.max(0, Math.min(size.w - 1, c.x * scale)),
    top: Math.max(0, Math.min(size.h - height, c.y * scale)),
    height,
  };
}

/** Sync the backing `#ordo-text-editor` textarea's focus and selection with `[start, end)` and `caret`. */
export function syncBackingTextarea(start: number, end: number, caret: number): void {
  const el = textField();
  if (!el || el.disabled) return;
  if (document.activeElement !== el) el.focus({ preventScroll: true });
  const dir = caret === start && start < end ? 'backward' : 'forward';
  if (el.selectionStart !== start || el.selectionEnd !== end || el.selectionDirection !== dir) {
    el.setSelectionRange(start, end, dir);
  }
}

/**
 * Hidden backing `#ordo-text-editor` mounted whenever a single `TextObject` is selected in Canvas-First mode
 * (while the `ObjectPanel` Tune Drawer is closed), so inline canvas editing, `FloatingContextBar`, keyboard
 * formatting shortcuts (`Ctrl/Cmd + B/I/U`), undo/redo selection preservation, and rich clipboard paste work
 * identically without opening the drawer.
 */
export function CanvasBackingTextEditor({
  obj,
  target = { objectId: obj.id },
  readOnly,
  stage,
}: {
  obj: TextObject;
  /** What the field edits: `obj` itself, or a table's cell (`obj` is then the cell's edit view). */
  target?: TextTarget;
  readOnly: boolean;
  /** The stage's scale and size: the field sits at the caret, so an input method's window opens there. */
  stage?: { scale: number; w: number; h: number };
}) {
  const off = readOnly || isLocked(obj);
  const lists = useAppMode().decks && target.cell === undefined;
  // Where the caret goes with the next text of the field, before the next key is typed.
  const nextCaret = useRef<number | undefined>(undefined);
  // biome-ignore lint/correctness/useExhaustiveDependencies: set again with each new text
  useLayoutEffect(() => {
    const at = nextCaret.current;
    if (at === undefined) return;
    nextCaret.current = undefined;
    const f = document.getElementById('ordo-text-editor');
    if (f instanceof HTMLTextAreaElement) f.setSelectionRange(at, at);
  }, [obj.text]);
  const setBox = (next: TextObject) => {
    const slideId = useEditor.getState().slideId;
    if (slideId) change((p) => updateObject(p, slideId, target.objectId, () => next));
  };
  const caret = useEditor((s) => s.textRange.caret);
  // Editing that moves from one text to another (Tab to another cell; in Decks, a verse split at the cursor): the
  // field holds the new text and its selection at once (in the commit that shows it), before the next key
  // reaches the field. The browser alone would leave the cursor at the new text's end.
  const editingHere = useEditor(
    (s) =>
      (target.cell !== undefined || lists) &&
      s.inlineEditingId === target.objectId &&
      s.inlineEditingCell === target.cell,
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: another text edited syncs the field again
  useLayoutEffect(() => {
    if (!editingHere) return;
    const r = useEditor.getState().textRange;
    syncBackingTextarea(r.start, r.end, r.caret);
  }, [editingHere, target.objectId, target.cell]);
  const at = stage
    ? backingAt(obj, caret, stage.scale, { w: stage.w, h: stage.h })
    : { left: 0, top: 0, height: 1 };
  return (
    <textarea
      id="ordo-text-editor"
      aria-label="Text"
      {...{ [BACKING_FIELD]: '' }}
      // No soft wrapping in a field 1 px wide: Home and End go to the ends of the paragraph, not of a word.
      wrap="off"
      value={obj.text}
      disabled={readOnly}
      style={{
        position: 'absolute',
        left: at.left,
        top: at.top,
        width: 1,
        height: at.height,
        fontSize: at.height,
        lineHeight: 1,
        resize: 'none',
        overflow: 'hidden',
        opacity: 0.01,
        pointerEvents: 'none',
        padding: 0,
        border: 0,
      }}
      onSelect={(e) => {
        const el = e.currentTarget;
        const start = el.selectionStart;
        const end = el.selectionEnd;
        const caret = el.selectionDirection === 'backward' ? start : end;
        setTextRange({ start, end, caret });
      }}
      onKeyDown={(e) => {
        if (composing(e)) return;
        if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'v') {
          armPlainPaste();
          return;
        }
        // Tab and Shift+Tab in a table's cell: the next or previous cell, its text selected (a new row past
        // the last cell, as PowerPoint adds one).
        if (target.cell !== undefined && e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey) {
          e.preventDefault();
          e.stopPropagation();
          moveToCell(target, e.shiftKey, !off);
          return;
        }
        if (lists && !off && verseKey(e, obj, e.currentTarget.selectionStart, e.currentTarget.selectionEnd)) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        if (lists && !off && !e.ctrlKey && !e.metaKey && !e.altKey) {
          const el = e.currentTarget;
          const next = listKey(obj, e.key, e.shiftKey, el.selectionStart, el.selectionEnd);
          if (next) {
            e.preventDefault();
            e.stopPropagation();
            if (next !== obj) setBox(next);
            return;
          }
        }
        const step = historyKey(e);
        if (step) {
          e.preventDefault();
          e.stopPropagation();
          if (readOnly) return;
          const el = e.currentTarget;
          const at = { start: el.selectionStart, end: el.selectionEnd };
          (step === 'undo' ? undo : redo)();
          requestAnimationFrame(() => {
            const f = document.getElementById('ordo-text-editor');
            if (!(f instanceof HTMLTextAreaElement)) return;
            const n = f.value.length;
            const r = { start: Math.min(at.start, n), end: Math.min(at.end, n) };
            f.setSelectionRange(r.start, r.end);
            setTextRange(r);
          });
          return;
        }
        const t = shortcutOf(e);
        if (t) {
          e.preventDefault();
          const el = e.currentTarget;
          const start = el.selectionStart;
          const end = el.selectionEnd;
          if (off || start === end) return;
          const state = barState(obj, selectionStyle(obj, start, end));
          formatSelection(target, start, end, togglePatch(t, obj, state));
          refocusText(start, end);
        }
      }}
      onChange={(e) => {
        const next = e.target.value;
        const caret = e.target.selectionEnd;
        setTextRange({ start: e.target.selectionStart, end: caret, caret });
        if (off) return;
        const list = lists ? startedList(obj, next, caret) : undefined;
        typeText(target, next, caret);
        if (!list) return;
        // Its own step: Undo gives the typed mark back.
        nextCaret.current = list.caret;
        setTextRange({ start: list.caret, end: list.caret, caret: list.caret });
        setBox(list.object);
      }}
      onCopy={(e) => {
        const el = e.currentTarget;
        if (copyTextSelection(obj, el.selectionStart, el.selectionEnd, e.clipboardData)) {
          e.preventDefault();
        }
      }}
      onCut={(e) => {
        if (off) return;
        const el = e.currentTarget;
        const caret = cutTextSelection(obj, el.selectionStart, el.selectionEnd, e.clipboardData, target);
        if (caret !== null) {
          e.preventDefault();
          setTextRange({ start: caret, end: caret, caret });
          syncBackingTextarea(caret, caret, caret);
        }
      }}
      onPaste={(e) => {
        if (off) return;
        const plainOnly = consumePlainPaste();
        if (!plainOnly && target.cell !== undefined) {
          const html = e.clipboardData?.getData('text/html') ?? '';
          const plain = e.clipboardData?.getData('text/plain') ?? '';
          if (pasteTableFromClipboard(target.objectId, target.cell, html, plain)) {
            e.preventDefault();
            stopInlineEditing();
            return;
          }
        }
        const el = e.currentTarget;
        const caret = handleTextPaste(
          obj,
          el.selectionStart,
          el.selectionEnd,
          e.clipboardData,
          target,
          plainOnly,
        );
        if (caret !== null) {
          e.preventDefault();
          setTextRange({ start: caret, end: caret, caret });
          syncBackingTextarea(caret, caret, caret);
        }
      }}
    />
  );
}

/**
 * Canvas-native inline text editing surface:
 * - The slide canvas itself (`ObjectNode` + `drawTextEditingOverlay`) renders the text, selection highlight
 *   rectangles, and blinking caret at 100% WYSIWYG fidelity (exact fonts, autofit, vertical alignment,
 *   runs, shadows, outlines, and paragraph styles).
 * - This transparent overlay handles pointer hit-testing (click to position caret, drag to select text,
 *   double-click word, triple-click paragraph, Shift+click extend) and forwards keyboard/formatting
 *   through `#ordo-text-editor` so the text controls and the paragraph strip work without losing selection.
 */
export function CanvasTextEditor({
  obj,
  frame,
  scale,
  stageContainerRef,
  onCommit,
}: {
  obj: TextObject;
  /** Where pointer editing happens (default `obj.box`; a table cell's rect for its edit view). */
  frame?: Box;
  scale: number;
  stageContainerRef: React.RefObject<HTMLDivElement | null>;
  onCommit: () => void;
}) {
  const b = frame ?? obj.box;
  const draggingRef = useRef(false);
  const anchorRef = useRef(useEditor.getState().textRange.start);
  const preferredXRef = useRef<number | undefined>(undefined);
  const clickTrackRef = useRef<{ count: number; time: number; x: number; y: number }>({
    count: 0,
    time: 0,
    x: 0,
    y: 0,
  });

  // Focus the backing textarea on mount and place the caret where the double-click landed: on the next
  // frame, unless editing ended meanwhile (an Escape pressed at once must leave the keys with the slide).
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, for the object being edited
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (useEditor.getState().inlineEditingId !== obj.id) return;
      const r = useEditor.getState().textRange;
      anchorRef.current = r.start;
      syncBackingTextarea(r.start, r.end, r.caret);
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  // Intercept ArrowUp / ArrowDown on `#ordo-text-editor` so vertical navigation follows the canvas lines.
  const latestObjRef = useRef(obj);
  latestObjRef.current = obj;
  useEffect(() => {
    const el = textField();
    if (!el) return;
    const onKeyDown = (e: KeyboardEvent) => {
      // The input method's keys (a candidate chosen with the arrows, Escape cancelling it) are its own.
      if (composing(e)) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        // One Escape, one thing: first the offered verse goes, and the typing goes on.
        if (dismissOffer()) {
          e.stopPropagation();
          return;
        }
        onCommit();
        // The keys go back to the slide at once (b1; the layout effect after the commit does it too).
        releaseBackingField();
        return;
      }
      if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        const dir = e.key === 'ArrowUp' ? -1 : 1;
        const curObj = latestObjRef.current;
        const cur = useEditor.getState().textRange;
        const fromOffset = !e.shiftKey && cur.start < cur.end ? (dir < 0 ? cur.start : cur.end) : cur.caret;
        const res = moveObjectCaretVertically(curObj, fromOffset, dir, preferredXRef.current);
        preferredXRef.current = res.preferredX;
        if (e.shiftKey) {
          const anchor = cur.caret === cur.start && cur.start < cur.end ? cur.end : cur.start;
          const nextStart = Math.min(anchor, res.offset);
          const nextEnd = Math.max(anchor, res.offset);
          setTextRange({ start: nextStart, end: nextEnd, caret: res.offset });
          syncBackingTextarea(nextStart, nextEnd, res.offset);
        } else {
          anchorRef.current = res.offset;
          setTextRange({ start: res.offset, end: res.offset, caret: res.offset });
          syncBackingTextarea(res.offset, res.offset, res.offset);
        }
        return;
      }
      if (e.key !== 'Shift') {
        preferredXRef.current = undefined;
      }
    };
    el.addEventListener('keydown', onKeyDown);
    return () => el.removeEventListener('keydown', onKeyDown);
  }, [onCommit]);

  const slideCoords = (clientX: number, clientY: number): { x: number; y: number } => {
    const rect = stageContainerRef.current?.getBoundingClientRect();
    if (!rect) return { x: b.x, y: b.y };
    return {
      x: (clientX - rect.left) / scale,
      y: (clientY - rect.top) / scale,
    };
  };

  return (
    <div
      className="ordo-inline-canvas-editor"
      data-testid="ordo-inline-canvas-editor"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        preferredXRef.current = undefined;
        const pt = slideCoords(e.clientX, e.clientY);
        const idx = hitTestObjectOffset(obj, pt.x, pt.y);

        const now = performance.now();
        const prev = clickTrackRef.current;
        const rapid = now - prev.time < 400 && Math.hypot(e.clientX - prev.x, e.clientY - prev.y) < 12;
        const count = rapid ? (prev.count % 3) + 1 : 1;
        clickTrackRef.current = { count, time: now, x: e.clientX, y: e.clientY };

        if (count === 3) {
          const pRange = paraRangeAt(obj.text, idx);
          anchorRef.current = pRange.start;
          draggingRef.current = false;
          setTextRange({ start: pRange.start, end: pRange.end, caret: pRange.end });
          syncBackingTextarea(pRange.start, pRange.end, pRange.end);
          return;
        }
        if (count === 2) {
          const wRange = wordRangeAt(obj.text, idx);
          anchorRef.current = wRange.start;
          draggingRef.current = false;
          setTextRange({ start: wRange.start, end: wRange.end, caret: wRange.end });
          syncBackingTextarea(wRange.start, wRange.end, wRange.end);
          return;
        }

        if (e.shiftKey) {
          const anchor = anchorRef.current;
          const start = Math.min(anchor, idx);
          const end = Math.max(anchor, idx);
          setTextRange({ start, end, caret: idx });
          syncBackingTextarea(start, end, idx);
        } else {
          anchorRef.current = idx;
          setTextRange({ start: idx, end: idx, caret: idx });
          syncBackingTextarea(idx, idx, idx);
        }
        draggingRef.current = true;
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Synthetic events in unit tests may not register an active pointerId.
        }
      }}
      onPointerMove={(e) => {
        if (!draggingRef.current) return;
        const pt = slideCoords(e.clientX, e.clientY);
        const idx = hitTestObjectOffset(obj, pt.x, pt.y);
        const anchor = anchorRef.current;
        const start = Math.min(anchor, idx);
        const end = Math.max(anchor, idx);
        setTextRange({ start, end, caret: idx });
        syncBackingTextarea(start, end, idx);
      }}
      onPointerUp={(e) => {
        if (!draggingRef.current) return;
        draggingRef.current = false;
        try {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            e.currentTarget.releasePointerCapture(e.pointerId);
          }
        } catch {
          // Ignore synthetic pointer release errors.
        }
        const r = useEditor.getState().textRange;
        syncBackingTextarea(r.start, r.end, r.caret);
        paintOn(undefined);
      }}
      onPointerCancel={() => {
        draggingRef.current = false;
      }}
      style={{
        position: 'absolute',
        left: b.x * scale,
        top: b.y * scale,
        width: b.w * scale,
        height: b.h * scale,
        transform: b.rotation ? `rotate(${b.rotation}deg)` : undefined,
        transformOrigin: '50% 50%',
        background: 'transparent',
        boxShadow: `0 0 0 2px ${LINE}, 0 0 0 3px ${EDGE}`,
        borderRadius: 2,
        cursor: 'text',
        userSelect: 'none',
        WebkitUserSelect: 'none',
        touchAction: 'none',
        zIndex: 20,
      }}
    />
  );
}
