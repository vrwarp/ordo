import { newSlideOf } from '../DeckTools.tsx';
import { isTable } from '../canvas/tables.ts';
import { SVG_HEAD_BYTES } from '@ordo/domain';
import { type RefObject, useCallback, useEffect, useRef } from 'react';
import { toast } from '../../../state/toasts.ts';
import {
  addToSlide,
  armPlainPaste,
  type ClipboardReadable,
  consumePlainPaste,
  copySelection,
  copySlideSelection,
  copyTableCellSelection,
  copyTextSelection,
  inlineText,
  markExternalClipboard,
  tableKey,
  tabSelection,
  tabTyping,
  cutSelection,
  cutSlideSelection,
  cutTableCellSelection,
  cutTextSelection,
  deleteSelection,
  removeCountdownFrom,
  duplicateSelection,
  handleTextPaste,
  moveSelection,
  pasteIntoSelectedTableCell,
  pasteRichSelection,
  pasteTableFromClipboard,
  readSystemClipboard,
  fillPictureFrame,
  tryPasteObjectsFromClipboard,
  tryPasteSlidesFromClipboard,
  lockSelection,
  selectAllOnSlide,
  groupSelection,
  writeLastObjectClip,
  writeLastSlideClip,
  writeLastTableCellClip,
} from '../actions.ts';
import { groupCommandFor, ungroupSelection } from '../actions/groups.ts';
import { lockShortcut, selectionShortcut } from '../selectionKeys.ts';
import { moveToCell } from '../canvas/tables.ts';
import { escapeFromPair, pairSelected } from '../ops/shapeText.ts';
import { reorderSelection } from '../actions/selection.ts';
import { typeInShape } from '../actions/shapeText.ts';
import { uploadFiles } from '../../library/mediaShared.tsx';
import {
  canEditorClipboard,
  composing,
  controlOnCanvas,
  typesAKey,
  editorUndoes,
  historyKey,
  keyLetter,
  givesKeysBack,
  keyPlace,
  slideNavKey,
  stepSlide,
} from '../editorKeys.ts';
import {
  currentObject,
  inlineTarget,
  redo,
  save,
  selectObject,
  selectObjects,
  selectSlide,
  setTextRange,
  currentSlide,
  startInlineEditing,
  stopInlineEditing,
  undo,
  useEditor,
} from '../editorStore.ts';
import { newImage, newText } from '../ops.ts';
import { themeNow } from '../slideActions.ts';
import {
  emptyPlaceholder,
  htmlToRichText,
  newTable,
  parseTableClipboard,
  pasteRichText,
  sizeWords,
} from '../ops/index.ts';
import { pickCountdown, useCountdownPick } from '../countdownPick.ts';
import { insertBox, svgDeclared } from '../insertBox.ts';
import { deckKey } from '../deckKeys.ts';
import { deckTheme } from '../deckTheme.ts';
import type { DeckTool } from '../DecksHeader.tsx';
import { deleteSlides, duplicateSlides, pickAllSlides, pickedSlides, pickSlide } from '../slidePicks.ts';
import { stopPaint, usePaint } from '../textCommands.ts';
import { verseKey } from '../verseTools.ts';
import type { EditorTools } from '../editorTools.ts';
import { editQr, qrEditable } from '../qrEdit.ts';
import { chartGridOpen, closeChartGrid } from '../chartGrid.tsx';
import { setNotesDockOpen } from './editorUi.ts';

/** Move the selection (a group as one) by (dx, dy); consecutive nudges coalesce into one undo step. */
export function nudge(dx: number, dy: number): void {
  if (currentObject()) moveSelection(dx, dy);
}

/**
 * The editor's keys, and copy, cut and paste: from the keyboard, and from its menus (`pasteFromUi`).
 */
export function useEditorKeys({
  readOnly,
  canSave,
  readOnlyNow,
  tools,
  present: presentRef,
  deckKeys,
  inSlides,
  finding: findingRef,
  hidden: hiddenRef,
  studio: studioRef,
  notesDockShown: notesDockShownRef,
  setFinding,
  setDeckTool,
  setGrid,
}: {
  /** Nothing here can be changed. */
  readOnly: boolean;
  /** The deck may be saved: also while someone else has the open slide. */
  canSave: boolean;
  /** The same as it is now, for what finishes later. */
  readOnlyNow: RefObject<boolean>;
  tools: EditorTools;
  present: RefObject<((fromHere: boolean) => void) | undefined>;
  /** Decks on a computer: what its keys are about. */
  deckKeys: RefObject<{ grid: boolean; layouts: boolean } | undefined>;
  /** The slide list was the last thing pressed. */
  inSlides: RefObject<boolean>;
  /** The Find card is open. */
  finding: RefObject<boolean>;
  /** What the canvas has selected is not on the page. */
  hidden: RefObject<boolean>;
  /** A view of every slide is shown in place of the canvas. */
  studio: RefObject<boolean>;
  notesDockShown: RefObject<boolean>;
  setFinding: (open: boolean) => void;
  setDeckTool: (tool: DeckTool) => void;
  setGrid: (open: boolean) => void;
}) {
  const pasteClipboardPayload = useCallback(
    (
      data: ClipboardReadable | null,
      rawFile: File | null,
      plainOnly: boolean,
      syncInline?: (caret: number) => void,
    ): boolean => {
      const st = useEditor.getState();
      if (!st.draft || !st.slideId) return false;

      // 1. Inline text box or table cell editing.
      const inline = st.inlineEditingId ? inlineText() : undefined;
      if (inline) {
        const { view, target } = inline;
        if (!plainOnly && target.cell !== undefined) {
          const html = data?.getData('text/html') ?? '';
          const plain = data?.getData('text/plain') ?? '';
          if (pasteTableFromClipboard(target.objectId, target.cell, html, plain)) {
            stopInlineEditing();
            return true;
          }
        }
        const caret = handleTextPaste(
          view,
          st.textRange.start,
          st.textRange.end,
          data as DataTransfer | null,
          target,
          plainOnly,
        );
        if (caret !== null) {
          setTextRange({ start: caret, end: caret, caret });
          syncInline?.(caret);
          return true;
        }
        return false;
      }

      // 1b. Selected table on the canvas: paste spreadsheet matrix or single-cell text directly into selected cell(s).
      const selObj = currentObject();
      if (selObj?.type === 'shape' && selObj.table && !selObj.locked) {
        if (pasteIntoSelectedTableCell(selObj.id, st.cell, st.cellRange, data, plainOnly)) {
          return true;
        }
      }

      // 2. Copied Ordo slides (`data-ordo-slides` or in-memory slide clipboard).
      const pastingSlides = tryPasteSlidesFromClipboard(data);
      if (pastingSlides) return true;

      // 3. Image file/blob in the clipboard (e.g. screenshot or copied image).
      if (rawFile) {
        const ext = rawFile.type.split('/')[1]?.replace('jpeg', 'jpg') || 'png';
        const named =
          !rawFile.name || rawFile.name === 'image.png'
            ? new File([rawFile], `pasted-${Date.now()}.${ext}`, { type: rawFile.type })
            : rawFile;
        const targetSlideId = st.slideId;
        void uploadFiles([named]).then(async (uploaded) => {
          const m = uploaded[0];
          if (!m) return;
          const declared = await svgDeclared(m, () => named.slice(0, SVG_HEAD_BYTES).text());
          const imgObj = newImage(m.id, insertBox(m, declared));
          if (readOnlyNow.current) return;
          if (!fillPictureFrame(targetSlideId, m)) addToSlide(targetSlideId, imgObj);
        });
        return true;
      }

      // 4. Copied Ordo slide objects (`data-ordo-objects` or in-memory object clipboard).
      const pastingObjs = tryPasteObjectsFromClipboard(data);
      if (pastingObjs) return true;

      // 5. Tabular spreadsheet data pasted onto the slide -> create a new Table.
      const html = data?.getData('text/html') ?? '';
      const plain = data?.getData('text/plain') ?? '';
      const booth = themeNow(st.draft);
      const curTheme = deckKeys.current ? deckTheme(booth, st.draft, currentSlide()) : booth;
      if (!plainOnly) {
        const pastedMatrix = parseTableClipboard(html, plain);
        if (pastedMatrix) {
          addToSlide(st.slideId, newTable(curTheme, { cells: pastedMatrix }));
          toast(
            `Inserted a table (${sizeWords(pastedMatrix.length, Math.max(...pastedMatrix.map((r) => r.length)))}).`,
            'ok',
          );
          return true;
        }
      }

      // 6. Rich or plain text pasted directly onto the slide canvas -> create a new TextObject.
      const richSlice = plainOnly
        ? plain
          ? { text: plain }
          : null
        : (html && htmlToRichText(html, curTheme.textBoxDefaults)) || (plain ? { text: plain } : null);
      if (richSlice?.text.trim()) {
        // In Decks an empty placeholder takes the words as if they were typed in it, in its own formatting.
        if (deckKeys.current && selObj && st.objectIds.length === 1 && emptyPlaceholder(selObj)) {
          const words = (plain || richSlice.text).replace(/\r\n?/g, '\n').replace(/^\n+|\s+$/g, '');
          pasteRichSelection(selObj.id, 0, selObj.type === 'text' ? selObj.text.length : 0, { text: words });
          return true;
        }
        const baseObj = newText(curTheme, '', !!deckKeys.current);
        const { object } = pasteRichText(baseObj, 0, 0, richSlice);
        addToSlide(st.slideId, object);
        return true;
      }
      return false;
    },
    [deckKeys, readOnlyNow],
  );

  /** The focus is where the pointer last put it, not where the keyboard went. */
  const pointed = useRef(false);
  useEffect(() => {
    const down = () => {
      pointed.current = true;
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Tab' || (e.target as Element | null)?.closest?.('[role="menu"]'))
        pointed.current = false;
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('keydown', key, true);
    };
  }, []);

  // The refs and setters never change: the listeners are bound again for the first four only.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A control that handled the key itself (a radio group's arrows, a menu's Escape) keeps it.
      if (e.defaultPrevented) return;
      const ctrl = e.ctrlKey || e.metaKey;
      // Where the focus is decides which shortcuts apply (editorKeys.ts): a dialog keeps every key, a field
      // its own keys, a button Enter, Space, the arrows and Delete; the slide canvas gets them all.
      const focused = keyPlace(e.target);
      const place =
        focused === 'control' && givesKeysBack(e.target, e.key, pointed.current) ? 'canvas' : focused;
      // F5 presents, Shift+F5 from this slide (design/31 W5).
      if (e.key === 'F5' && !ctrl && presentRef.current && place !== 'dialog') {
        e.preventDefault();
        presentRef.current(e.shiftKey);
        return;
      }
      if (ctrl && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (canSave && place !== 'dialog') void save();
        return;
      }
      if (e.altKey && !ctrl && keyLetter(e) === 'n' && place !== 'dialog') {
        e.preventDefault();
        // The dock is on the canvas's page only.
        if (!studioRef.current)
          setNotesDockOpen((prev) => (prev === null ? !notesDockShownRef.current : !prev));
        return;
      }
      if (ctrl && !e.altKey && e.key.toLowerCase() === 'f' && place !== 'dialog') {
        e.preventDefault();
        setFinding(true);
        return;
      }
      const mine = deckKeys.current;
      const typing = (e.target as Element | null)?.id === 'ordo-text-editor';
      if (mine && place !== 'dialog' && (place !== 'field' || typing) && !studioRef.current) {
        const tool = deckKey(e, mine.layouts, readOnly);
        if (tool) {
          e.preventDefault();
          if (tool !== 'done') setDeckTool(tool);
          return;
        }
      }
      // Tab in the words typed on the slide: the next text box or cell, never a control beside the slide while the
      // caret stays there. The slide's own field took what is a list's, a verse's or a cell's (InlineText.tsx); the
      // side panel's leaves them to this.
      const at = e.key === 'Tab' && typing && !ctrl && !e.altKey && !hiddenRef.current && inlineTarget();
      if (at && !composing(e)) {
        const box = mine && currentObject();
        const { start, end } = useEditor.getState().textRange;
        if (at.cell !== undefined) moveToCell(at, e.shiftKey, !readOnly);
        else if (box?.type !== 'text' || !verseKey(e, box, start, end)) tabTyping(e.shiftKey, !!mine);
        e.preventDefault();
        return;
      }
      const step = historyKey(e);
      if (place === 'dialog' || (place === 'field' && !(step && editorUndoes(e.target)))) return;
      // Escape closes an open Find & replace card first (one Escape, one thing), even when the focus left it.
      if (e.key === 'Escape' && !ctrl && findingRef.current) {
        e.preventDefault();
        setFinding(false);
        return;
      }
      // The same for the chart data dock (non-modal, ux-1): Escape on the canvas closes it before anything else.
      if (e.key === 'Escape' && !ctrl && chartGridOpen()) {
        e.preventDefault();
        closeChartGrid();
        return;
      }
      if (step) {
        e.preventDefault();
        if (!readOnly) (step === 'undo' ? undo : redo)();
        return;
      }
      const st = useEditor.getState();
      // In the all-slides Speaker Notes view, the Lyric Script or a screen's preview the canvas is not shown, and the
      // focus is often on the page, which reads as the canvas (`keyPlace`): a click outside the Lyric Script's text
      // leaves the focus there. What the canvas had selected (an object, a table's cell, or a text box or cell being
      // typed in) is hidden there: no key acts on it (no nudge, Delete, Enter, Tab, Escape, table key, duplicate,
      // copy or cut), and Up and Down move between slides, which those views show.
      const hidden = hiddenRef.current;
      const o = hidden ? undefined : currentObject();

      // When nothing has focus (no object is selected on the canvas, and focus is not in a field or dialog),
      // Up/Down arrows and PageUp/PageDown navigate to the previous / next slide.
      if (mine && !o && !st.inlineEditingId && !hidden) {
        const all = ctrl && !e.altKey && !e.shiftKey ? e.key.toLowerCase() : '';
        if (all === 'a' && (inSlides.current || mine.grid) && !mine.layouts) {
          e.preventDefault();
          pickAllSlides();
          return;
        }
        if (!readOnly && !mine.layouts && (inSlides.current || mine.grid)) {
          const del = !ctrl && !e.altKey && (e.key === 'Delete' || e.key === 'Backspace');
          if (del || all === 'd') {
            e.preventDefault();
            (del ? deleteSlides : duplicateSlides)(pickedSlides());
            return;
          }
          // Another after the one picked in the list, as in Google Slides; on a button Enter is the button's.
          const button = (e.target as Element | null)?.closest?.('button, a, input, select, textarea');
          if (e.key === 'Enter' && !ctrl && !e.altKey && !e.shiftKey && !e.repeat && !mine.grid && !button) {
            e.preventDefault();
            newSlideOf();
            return;
          }
        }
        if (mine.grid && (e.key === 'Enter' || e.key === 'Escape') && place === 'canvas') {
          e.preventDefault();
          setGrid(false);
          return;
        }
        // The layouts are a list of their own.
        const by = slideNavKey(e);
        if (mine.layouts && by !== 0 && st.draft?.meta.layouts) {
          e.preventDefault();
          const ids = st.draft.meta.layouts.map((l) => l.slide.id);
          const next = stepSlide(ids, st.slideId, by);
          if (next) selectSlide(next);
          return;
        }
      }
      if (!o && (hidden || !st.inlineEditingId) && st.draft) {
        const delta =
          mine?.grid && !ctrl && !e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
            ? e.key === 'ArrowLeft'
              ? -1
              : 1
            : slideNavKey(e);
        if (delta !== 0) {
          const allSlides = st.draft.sections.flatMap((sec) => sec.slides);
          const nextId = stepSlide(
            allSlides.map((s) => s.id),
            st.slideId,
            delta,
          );
          e.preventDefault();
          if (e.shiftKey && mine && !mine.layouts && !hidden) {
            if (nextId && nextId !== st.slideId) {
              inSlides.current = true;
              pickSlide(nextId, { range: true });
            }
          } else if (nextId && (nextId !== st.slideId || (mine && pickedSlides().length > 1))) {
            pickSlide(nextId);
          }
          return;
        }
      }

      // Copy/Cut/Plain-paste shortcuts apply on both canvas and UI controls (like Ctrl+D/Z/Y/F),
      // unless the user highlighted text in UI chrome. Ctrl+C also works in read-only presentations.
      if (!hidden && !st.inlineEditingId && ctrl && !e.altKey) {
        const k = e.key.toLowerCase();
        if (k === 'v' && e.shiftKey && canEditorClipboard(place, 'paste')) {
          armPlainPaste();
          return;
        }
        if (k === 'c' && !e.shiftKey && canEditorClipboard(place, 'copy')) {
          if (o?.type === 'shape' && o.table && (st.cell !== undefined || st.cellRange)) {
            copyTableCellSelection();
          } else if (o) {
            copySelection();
          } else if (st.slideId && !mine?.layouts) {
            copySlideSelection();
          }
          return;
        }
        if (k === 'x' && !e.shiftKey && !readOnly && canEditorClipboard(place, 'cut')) {
          if (o?.type === 'shape' && o.table && (st.cell !== undefined || st.cellRange)) {
            cutTableCellSelection();
          } else if (o) {
            cutSelection();
          } else if (st.slideId && !mine?.layouts) {
            cutSlideSelection();
          }
          return;
        }
      }

      // 0.18 selection shortcuts (selectionKeys.ts): Ctrl/Cmd+A, and Ctrl/Cmd+G / Ctrl/Cmd+Shift+G.
      const shortcut = selectionShortcut(e, {
        tools,
        place,
        inlineEditing: !!st.inlineEditingId,
        studio: !!studioRef.current,
        readOnly,
      });
      if (shortcut === 'selectAll') {
        e.preventDefault();
        selectAllOnSlide();
        return;
      }
      if (shortcut === 'group' || shortcut === 'ungroup') {
        // Browsers bind Ctrl+G to "find next"; on the canvas it is the editor's.
        e.preventDefault();
        const cur = currentSlide();
        const cmd = cur ? groupCommandFor(cur.objects, st.objectIds) : undefined;
        if (shortcut === 'group' && cmd === 'group') groupSelection();
        else if (shortcut === 'ungroup' && (cmd === 'ungroup' || cmd === 'takeOut')) ungroupSelection();
        return;
      }
      // Follow-up 0.17.0 item 2 (`OBJECT_LOCK_ON`): Alt+Shift+L toggles Lock on the selection (selectionKeys.ts).
      if (
        lockShortcut(e, {
          tools,
          place,
          inlineEditing: !!st.inlineEditingId,
          studio: !!studioRef.current,
          readOnly,
        })
      ) {
        e.preventDefault();
        if (st.objectIds.length) lockSelection('toggle');
        return;
      }

      // Decks: Tab on the slide goes from thing to thing on it (a table's cells first), and past the last one, or the
      // first with Shift, to the controls as usual.
      if (mine && !mine.grid && e.key === 'Tab' && !ctrl && !e.altKey && place === 'canvas' && !hidden) {
        if (st.inlineEditingId || composing(e) || controlOnCanvas(e.target)) return;
        const cells = !readOnly && !!o && tableKey(e, o, readOnly, { tabRow: tools.tableTabRow });
        if (cells || tabSelection(e.shiftKey)) e.preventDefault();
        return;
      }

      const picked = useCountdownPick.getState().slideId;
      if (!o && picked && picked === st.slideId && place === 'canvas' && !hidden && !ctrl && !e.altKey) {
        const del = e.key === 'Delete' || e.key === 'Backspace';
        if (!(del && !readOnly) && e.key !== 'Escape') return;
        e.preventDefault();
        if (del) removeCountdownFrom(picked);
        pickCountdown(undefined);
        return;
      }
      if (!o || !st.slideId || readOnly) return;
      // The selection acts as one block: a group, or what Shift-click gathered (design/27 §11 item 5).
      if (ctrl && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        duplicateSelection();
        return;
      }
      // Decks, as Google Slides: Ctrl/Cmd with Up or Down is the order, all the way with Shift.
      if (
        mine &&
        ctrl &&
        !e.altKey &&
        place === 'canvas' &&
        !hidden &&
        (e.key === 'ArrowUp' || e.key === 'ArrowDown')
      ) {
        e.preventDefault();
        const up = e.key === 'ArrowUp';
        reorderSelection(e.shiftKey ? (up ? 'front' : 'back') : up ? 'forward' : 'backward');
        return;
      }
      if (place !== 'canvas' || ctrl || e.altKey) return;
      // A selected table's cells: Enter, Tab, Escape and Delete (design/15 "Table editing").
      if (tableKey(e, o, readOnly, { tabRow: tools.tableTabRow })) {
        e.preventDefault();
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        deleteSelection();
        return;
      }
      const by = e.shiftKey ? 10 : 1;
      const d = { ArrowLeft: [-by, 0], ArrowRight: [by, 0], ArrowUp: [0, -by], ArrowDown: [0, by] }[e.key];
      if (d) {
        e.preventDefault();
        nudge(d[0]!, d[1]!);
        return;
      }
      if (
        e.key === 'Enter' &&
        (st.objectIds.length === 1 || pairSelected(currentSlide()?.objects ?? [], st.objectIds)) &&
        typeInShape(o.id)
      ) {
        e.preventDefault();
        return;
      }
      if (e.key === 'Enter' && o.type === 'text') {
        e.preventDefault();
        startInlineEditing(o.id);
      }
      // Decks: a letter typed with a box, a shape or a cell selected goes in after its words. The field takes the focus
      // here, so the key itself types in it (one of an input method too).
      if (
        mine &&
        !mine.grid &&
        !hidden &&
        !st.inlineEditingId &&
        typesAKey(e) &&
        !controlOnCanvas(e.target)
      ) {
        const one = st.objectIds.length === 1 || !!pairSelected(currentSlide()?.objects ?? [], st.objectIds);
        if (!one) return;
        if (isTable(o)) {
          if (st.cell !== undefined) tableKey({ key: 'Enter', shiftKey: false }, o, readOnly);
        } else if (o.type === 'text') startInlineEditing(o.id, { start: o.text.length, end: o.text.length });
        else typeInShape(o.id);
        return;
      }
      if (e.key === 'Enter' && qrEditable(o)) {
        e.preventDefault();
        editQr(o.id);
      }
      if (e.key === 'Escape') {
        if (usePaint.getState().paint) {
          stopPaint();
          return;
        }
        stopInlineEditing();
        // 0.18 ES3 (`GROUP_INSIDE_ON`): a member selected alone goes up to its group first.
        const cur = currentSlide();
        const up = tools.groupInside && cur ? escapeFromPair(cur, st.objectIds) : undefined;
        if (up) selectObjects(up.ids, up.primary);
        else selectObject(undefined);
      }
    };

    const syncInlineTextarea = (caret: number) => {
      requestAnimationFrame(() => {
        const f = document.getElementById('ordo-text-editor');
        if (f instanceof HTMLTextAreaElement) f.setSelectionRange(caret, caret);
      });
    };

    const onCopy = (e: ClipboardEvent) => {
      if (e.defaultPrevented) return;
      const place = keyPlace(e.target);
      if (!canEditorClipboard(place, 'copy')) return;
      // The script views' own fields copy as fields do; the hidden canvas's selection is not copied (onKey).
      if (hiddenRef.current) return;
      const st = useEditor.getState();
      // A text box or a table's cell edited on the canvas (`inlineText`).
      const inline = st.inlineEditingId && st.draft && st.slideId ? inlineText() : undefined;
      if (inline) {
        if (copyTextSelection(inline.view, st.textRange.start, st.textRange.end, e.clipboardData)) {
          e.preventDefault();
        }
        return;
      }
      const selObj = currentObject();
      if (selObj?.type === 'shape' && selObj.table && (st.cell !== undefined || st.cellRange)) {
        if (copyTableCellSelection(e.clipboardData) || writeLastTableCellClip(e.clipboardData)) {
          e.preventDefault();
        }
        return;
      }
      if (selObj) {
        if (copySelection(e.clipboardData) || writeLastObjectClip(e.clipboardData)) {
          e.preventDefault();
        }
        return;
      }
      if (copySlideSelection(e.clipboardData) || writeLastSlideClip(e.clipboardData)) {
        e.preventDefault();
      }
    };

    const onCut = (e: ClipboardEvent) => {
      if (e.defaultPrevented || readOnly) return;
      const place = keyPlace(e.target);
      if (!canEditorClipboard(place, 'cut')) return;
      if (hiddenRef.current) return;
      const st = useEditor.getState();
      const inline = st.inlineEditingId && st.draft && st.slideId ? inlineText() : undefined;
      if (inline) {
        const { view, target } = inline;
        const caret = cutTextSelection(view, st.textRange.start, st.textRange.end, e.clipboardData, target);
        if (caret !== null) {
          e.preventDefault();
          setTextRange({ start: caret, end: caret, caret });
          syncInlineTextarea(caret);
        }
        return;
      }
      const selObj = currentObject();
      if (selObj?.type === 'shape' && selObj.table && (st.cell !== undefined || st.cellRange)) {
        if (cutTableCellSelection(e.clipboardData) || writeLastTableCellClip(e.clipboardData)) {
          e.preventDefault();
        }
        return;
      }
      if (selObj) {
        if (cutSelection(e.clipboardData) || writeLastObjectClip(e.clipboardData)) {
          e.preventDefault();
        }
        return;
      }
      // If `onKey` already cut the selection or slide, write the pending clip into `clipboardData`.
      if (
        writeLastObjectClip(e.clipboardData) ||
        writeLastTableCellClip(e.clipboardData) ||
        writeLastSlideClip(e.clipboardData) ||
        cutSlideSelection(e.clipboardData)
      ) {
        e.preventDefault();
      }
    };

    const onPaste = (e: ClipboardEvent) => {
      if (e.defaultPrevented || readOnly) return;
      const place = keyPlace(e.target);
      if (!canEditorClipboard(place, 'paste')) return;
      // Nothing is pasted onto the hidden canvas (a picture, objects or a new text box) or into its box or cell.
      if (hiddenRef.current) return;
      const plainOnly = consumePlainPaste();
      const items = [...(e.clipboardData?.items ?? [])];
      const imgItem = items.find((it) => it.kind === 'file' && it.type.startsWith('image/'));
      const rawFile =
        imgItem?.getAsFile() ??
        [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith('image/')) ??
        null;
      if (pasteClipboardPayload(e.clipboardData ?? null, rawFile, plainOnly, syncInlineTextarea)) {
        e.preventDefault();
      }
    };

    window.addEventListener('keydown', onKey);
    window.addEventListener('copy', onCopy);
    window.addEventListener('cut', onCut);
    window.addEventListener('paste', onPaste);
    window.addEventListener('blur', markExternalClipboard);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('copy', onCopy);
      window.removeEventListener('cut', onCut);
      window.removeEventListener('paste', onPaste);
      window.removeEventListener('blur', markExternalClipboard);
    };
  }, [
    readOnly,
    canSave,
    pasteClipboardPayload,
    tools,
    presentRef,
    deckKeys,
    inSlides,
    findingRef,
    hiddenRef,
    studioRef,
    notesDockShownRef,
    setFinding,
    setDeckTool,
    setGrid,
  ]);

  const pasteFromUi = async (plainOnly = false) => {
    if (readOnly) return;
    const sys = await readSystemClipboard();
    const readable: ClipboardReadable | null = sys
      ? {
          getData: (type: string) =>
            type === 'text/html' ? sys.html : type === 'text/plain' ? sys.plain : '',
        }
      : null;
    if (!pasteClipboardPayload(readable, sys?.imageFile ?? null, plainOnly) && !sys) {
      toast('Use Ctrl+V (⌘V on Mac) to paste from another app.', 'warn');
    }
  };
  return { pasteFromUi };
}
