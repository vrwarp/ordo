import { createElement } from 'react';
import { BoxAlignIcon } from '../../components/AlignIcons.tsx';
import { ChangeShapePicker, CropShapePicker } from './editorParts.tsx';
import { withMenuIcons } from './menuIcons.ts';
import { type InsertMenu, insertMenuLines } from './insertMenu.ts';
import { canFillIn, isPlaceholder, openLayout, setPlaceholder } from './ops/layouts.ts';
import { isBackdrop } from './ops/deckLook.ts';
import {
  cellTextObject,
  EVERY_LAYOUT,
  type ImageObject,
  type Media,
  placeCells,
  playingObject,
  type Presentation,
  type Section,
  type ShapeObject,
  type Slide,
  type SlideObject,
  TABLE_LIMITS,
  type TextObject,
  type TextStyle,
  type Theme,
  textOverflowOf,
  isPictureFrame,
} from '@ordo/domain';
import {
  type ContextMenuEntry,
  fmtAltShiftShortcut,
  fmtShortcut,
  normalizeContextMenuEntries,
} from '../../components/ContextMenu.tsx';
import type { InsertKind, InsertKindId } from './insertKinds.ts';
import type { EditorTools018 } from './editorTools018.ts';
import { runTableDelete, type TableCommands, tableCommands } from './tableCommands.ts';
import {
  alignSelection,
  canRowCol,
  copySelection,
  copySlideSelection,
  copyTableCellSelection,
  cropPicture,
  cutSelection,
  cutSlideSelection,
  cutTableCellSelection,
  deleteSelection,
  distributeTableCols,
  distributeTableRows,
  duplicateSelection,
  flipPicture,
  maskPicture,
  mergeTableCells,
  moveTableCol,
  moveTableRow,
  pictureToBackground,
  placeSelection,
  refit,
  removeCountdownFrom,
  removeSlideBackground,
  reorderSelection,
  ROW_COL_OPS,
  rowCol,
  setCellStyle,
  setSlideHidden,
  setTableBandedRows,
  setTableHeaderRow,
  splitTableCell,
  groupSelection,
  hasLockedBackground,
  lockSelection,
  unlockBackground,
} from './actions.ts';
import { groupCommandFor, ungroupSelection } from './actions/groups.ts';
import { startCrop } from './CropControl.tsx';
import {
  change,
  openChartGrid,
  selectCell,
  selectCellRange,
  selectObject,
  selectObjects,
  useEditor,
} from './editorStore.ts';
import { pickCountdown } from './countdownPick.ts';
import { endChoices, loops, makePlaying, playInPlace, posterOnly, STARTS, setPlay } from './mediaOps.ts';
import { ORDER_ICON, ORDER_KEY, ORDERS } from './ObjectActions.tsx';
import { LOCKED_LABEL } from './objectName.ts';
import { applyToSimilarBoxes } from './ObjectSlideOps.tsx';
import { markOverride, newShape, newText, resetSlideToTheme, updateObject, updateSlide } from './ops.ts';
import {
  canMergeCells,
  canMoveCol,
  canMoveRow,
  canSplitCell,
  clearTableCells,
  groupMembers,
  hasBandedRows,
  hasGroup,
  hasHeaderRow,
  isLocked,
  newTable,
  normalizeRange,
  type TableRange,
} from './ops/index.ts';
import { FITS } from './ops/pictures.ts';
import { canChangeShape, canFlip, withFlip } from './ops/shapes.ts';
import { coversSlide, similarObjects } from './ops/slides.ts';
import { type UserLock, userLockOf } from './ops/userLock.ts';
import { writeObject } from './objectWrite.ts';
import { typeInShape } from './actions/shapeText.ts';
import { holdsWords, pairSelected, wordsOf } from './ops/shapeText.ts';
import { isQrPlace } from './ops/qrPlace.ts';
import { editQr } from './qrEdit.ts';
import { type AlignTo, placementArea, presetIn } from './placement.ts';
import { deleteSlideAction, duplicateSlideAction } from './slideActions.ts';
import { fitTable } from './tableFit.ts';
import { withAlign } from './textFormat.ts';
import { nearBox, PLACEMENTS } from '../../lib/placements.ts';
import { CONTRAST_CHOICES, contrastChoice, contrastOf } from './TextControls.tsx';

const ALIGN_ENTRIES: readonly [AlignTo, string][] = [
  ['left', 'Align left'],
  ['cx', 'Center horizontally'],
  ['right', 'Align right'],
  ['top', 'Align top'],
  ['cy', 'Center vertically'],
  ['bottom', 'Align bottom'],
];

/** Where a cell's text stands in its cell. */
const CELL_ALIGNS: readonly { key: 'align' | 'valign'; to: string; label: string }[] = [
  { key: 'align', to: 'left', label: 'Left' },
  { key: 'align', to: 'center', label: 'Center' },
  { key: 'align', to: 'right', label: 'Right' },
  { key: 'valign', to: 'top', label: 'Top' },
  { key: 'valign', to: 'middle', label: 'Middle' },
  { key: 'valign', to: 'bottom', label: 'Bottom' },
];

/** The shapes one click away in 'Change shape'; the gallery of the Object panel has the rest. */
const SHAPE_CHOICES: readonly [ShapeObject['shape'], string][] = [
  ['rect', 'Rectangle'],
  ['ellipse', 'Oval'],
  ['line', 'Line'],
];

export type CanvasContextMenuArgs = {
  p: Presentation;
  slide: Slide;
  theme: Theme;
  readOnly: boolean;
  objectIds: readonly string[];
  primaryId?: string;
  cell?: number;
  cellRange?: TableRange;
  mediaLookup: (id: string) => Media | undefined;
  onPaste: (plainOnly: boolean) => void;
  onEditText: (objectId: string) => void;
  onOpenInspector: (tab: 'object' | 'slide') => void;
  onOpenBackgroundPicker: () => void;
  onOpenImagePicker: () => void;
  onOpenVideoPicker: () => void;
  onReplacePicture: (objectId: string) => void;
  onReplaceVideo: (objectId: string) => void;
  onAddObject: (o: SlideObject) => void;
  /** A deck's layout is open, not a slide: what hides, copies and cuts slides is left out. */
  layout?: boolean;
  /** Track S (SHAPE_TOOLS_ON): Change shape on every plain shape through `withPreset`, and shape flips. */
  shapes?: boolean;
  /**
   * Track I (INSERT_SURFACE_ON): the empty canvas's Insert submenu is the registry's entries (`insertEntries`), each
   * through the editor's shared insert (`act`: visible centre, the lyric and stage-text rules, the lock read when it
   * runs), as the island and the palette are (P1, P8, §2.5; review finding ux-2). Absent: 0.14.0's submenu.
   */
  insert?: {
    entries: readonly InsertKind[];
    act: (kind: InsertKindId, draw?: boolean) => void;
    /** With it, the galleries open beside the menu, as in Decks' Insert menu (insertMenu.ts). */
    picker?: InsertMenu['picker'];
  };
  /** Decks: the panel is called what its toolbar calls it. */
  decks?: boolean;
  /** The 0.18 switches (editorTools018.ts); absent: all off, 0.15.0's menus. */
  tools018?: Partial<EditorTools018>;
};

function alignSubmenu(disabled: boolean): ContextMenuEntry {
  return {
    kind: 'submenu',
    label: 'Align to slide',
    disabled,
    items: ALIGN_ENTRIES.map(([to, label]) => ({
      label,
      icon: createElement(BoxAlignIcon, { to }),
      disabled,
      onSelect: () => alignSelection(to),
    })),
  };
}

function arrangeSubmenu(disabled: boolean, keys = false): ContextMenuEntry {
  return {
    kind: 'submenu',
    label: 'Arrange',
    disabled,
    items: ORDERS.map(([to, label]) => ({
      label,
      icon: ORDER_ICON[to],
      ...(keys ? { shortcut: ORDER_KEY[to] } : {}),
      disabled,
      onSelect: () => reorderSelection(to),
    })),
  };
}

/** Cut, Copy, Paste and Duplicate of the selected objects; `plain`: also the paste that takes no formatting. */
function clipboardEntries(args: CanvasContextMenuArgs, plain = false): (ContextMenuEntry | false)[] {
  const { readOnly } = args;
  return [
    { label: 'Cut', shortcut: fmtShortcut('X'), disabled: readOnly, onSelect: () => void cutSelection() },
    { label: 'Copy', shortcut: fmtShortcut('C'), onSelect: () => void copySelection() },
    { label: 'Paste', shortcut: fmtShortcut('V'), disabled: readOnly, onSelect: () => args.onPaste(false) },
    plain && plainPaste(args),
    {
      label: 'Duplicate',
      shortcut: fmtShortcut('D'),
      disabled: readOnly,
      onSelect: () => duplicateSelection(),
    },
  ];
}

const plainPaste = ({ readOnly, onPaste }: CanvasContextMenuArgs): ContextMenuEntry => ({
  label: 'Paste as plain text',
  shortcut: fmtShortcut('V', { shift: true }),
  disabled: readOnly,
  onSelect: () => onPaste(true),
});

/** 'Insert row above' … 'Insert column right' from cell `cell`; the cell it leaves selected. */
function rowColEntries(o: ShapeObject, cell: number | undefined, readOnly: boolean): ContextMenuEntry[] {
  return ROW_COL_OPS.filter(([op]) => !op.startsWith('delete')).map(([op, label]) => ({
    label,
    disabled: readOnly || !canRowCol(o.table!, op, cell),
    onSelect: () => {
      const next = rowCol(o.id, op, cell);
      if (next !== undefined) selectCell(o.id, next);
    },
  }));
}

function buildTextObjectMenu(o: TextObject, args: CanvasContextMenuArgs): ContextMenuEntry[] {
  const { p, slide, readOnly } = args;
  const isSong = p.kind === 'song';
  const isLyric =
    isSong &&
    (slide.lyricObjectId === o.id ||
      (!slide.lyricObjectId && slide.objects.find((x) => x.type === 'text')?.id === o.id));
  const themed = isLyric && !!p.themeId;
  const area = placementArea(p);
  const contrast = contrastOf(o.style);
  const similar = similarObjects(p, slide.id, o.id).length;
  const layout = openLayout(p, slide.id);

  return normalizeContextMenuEntries([
    { label: 'Edit text', shortcut: 'Enter', disabled: readOnly, onSelect: () => args.onEditText(o.id) },
    { kind: 'separator' },
    ...clipboardEntries(args, true),
    { kind: 'separator' },
    {
      kind: 'submenu',
      label: 'Screen placement',
      disabled: readOnly,
      items: PLACEMENTS.map((preset) => {
        const targetBox = presetIn(preset.box, area);
        return {
          label: preset.label,
          checked: nearBox(o.box, targetBox),
          disabled: readOnly,
          onSelect: () => placeSelection((_from, a) => presetIn(preset.box, a)),
        };
      }),
    },
    {
      kind: 'submenu',
      label: 'Contrast',
      disabled: readOnly,
      items: CONTRAST_CHOICES.map(([mode, label]) => ({
        label,
        checked: contrast === mode,
        disabled: readOnly,
        onSelect: () => {
          const choice = contrastChoice(o.style, mode);
          change((q) => {
            let next = updateObject(q, slide.id, o.id, (x) =>
              x.type === 'text' ? { ...x, style: choice.style } : x,
            );
            if (themed && choice.overrides.length) {
              next = updateSlide(next, slide.id, (s) => choice.overrides.reduce(markOverride, s));
            }
            return next;
          });
        },
      })),
    },
    alignSubmenu(readOnly),
    textOverflowOf(o.style) === 'shrink' && {
      label: 'Refit text',
      disabled: readOnly,
      onSelect: () => refit(o.id),
    },
    isSong &&
      !isLyric && {
        label: 'Make lyric box',
        disabled: readOnly,
        onSelect: () => change((q) => updateSlide(q, slide.id, (s) => ({ ...s, lyricObjectId: o.id }))),
      },
    !!layout &&
      layout.id !== EVERY_LAYOUT &&
      canFillIn(o) && {
        label: 'Placeholder to fill in on each slide',
        checked: isPlaceholder(o),
        disabled: readOnly,
        onSelect: () => change((q) => setPlaceholder(q, layout.id, o.id, !isPlaceholder(o))),
      },
    similar > 0 && {
      label: `Apply to ${similar} similar ${similar === 1 ? 'box' : 'boxes'}…`,
      disabled: readOnly,
      onSelect: () => void applyToSimilarBoxes(o.id),
    },
    { kind: 'separator' },
    arrangeSubmenu(readOnly, args.decks),
    { label: 'Open the Object panel', onSelect: () => args.onOpenInspector('object') },
    { kind: 'separator' },
    { label: 'Delete', shortcut: 'Del', danger: true, disabled: readOnly, onSelect: () => deleteSelection() },
  ]);
}

function buildShapeObjectMenu(o: ShapeObject, args: CanvasContextMenuArgs): ContextMenuEntry[] {
  const { slide, readOnly } = args;
  return normalizeContextMenuEntries([
    !!o.chart && { label: 'Edit data', disabled: readOnly, onSelect: () => openChartGrid(o.id) },
    !!o.chart && { kind: 'separator' },
    holdsWords(o) && {
      label: wordsOf(slide.objects, o.id) ? 'Edit text' : 'Add text',
      shortcut: 'Enter',
      disabled: readOnly,
      onSelect: () => void typeInShape(o.id),
    },
    holdsWords(o) && { kind: 'separator' },
    !!o.qr && { label: 'Change link…', shortcut: 'Enter', disabled: readOnly, onSelect: () => editQr(o.id) },
    !!o.qr && { kind: 'separator' },
    ...clipboardEntries(args),
    { kind: 'separator' },
    isQrPlace(o) && { label: 'Add a QR code…', disabled: readOnly, onSelect: () => editQr(o.id) },
    isPictureFrame(o) &&
      !openLayout(useEditor.getState().draft, slide.id) && {
        label: 'Add an image…',
        disabled: readOnly,
        onSelect: () => args.onReplacePicture(o.id),
      },
    !o.geom &&
      !args.shapes && {
        kind: 'submenu',
        label: 'Change shape',
        disabled: readOnly,
        items: SHAPE_CHOICES.map(([shape, label]) => ({
          label,
          checked: o.shape === shape,
          disabled: readOnly,
          onSelect: () =>
            change((q) => updateObject(q, slide.id, o.id, (x) => (x.type === 'shape' ? { ...x, shape } : x))),
        })),
      },
    // Track S: the same writes as the bar's Change shape and Arrange's flips (§3.2), only where they draw (ux-3).
    args.shapes &&
      !o.locked &&
      canChangeShape(o) && {
        kind: 'flyout',
        label: 'Change shape',
        disabled: readOnly,
        width: 320,
        render: (close) => createElement(ChangeShapePicker, { o, slideId: slide.id, close }),
      },
    args.shapes &&
      !o.locked &&
      canFlip(o) && {
        kind: 'submenu',
        label: 'Flip',
        disabled: readOnly,
        items: [
          {
            label: 'Flip horizontal',
            icon: 'flipH',
            checked: !!o.flipH,
            disabled: readOnly,
            onSelect: () => writeObject(slide.id, o.id, (x) => withFlip(x, 'h')),
          },
          {
            label: 'Flip vertical',
            icon: 'flipV',
            checked: !!o.flipV,
            disabled: readOnly,
            onSelect: () => writeObject(slide.id, o.id, (x) => withFlip(x, 'v')),
          },
        ],
      },
    alignSubmenu(readOnly),
    arrangeSubmenu(readOnly, args.decks),
    args.objectIds.length > 1 && {
      label: 'Ungroup',
      shortcut: args.tools018?.groupCmd ? fmtShortcut('G', { shift: true }) : undefined,
      disabled: readOnly,
      onSelect: () => ungroupSelection(),
    },
    { label: 'Open the Object panel', onSelect: () => args.onOpenInspector('object') },
    { kind: 'separator' },
    { label: 'Delete', shortcut: 'Del', danger: true, disabled: readOnly, onSelect: () => deleteSelection() },
  ]);
}

function buildImageOrVideoMenu(o: ImageObject, args: CanvasContextMenuArgs): ContextMenuEntry[] {
  const { p, slide, readOnly, mediaLookup } = args;
  const { play } = o;
  const clip = mediaLookup(play?.mediaId ?? o.mediaId);
  const currentPlaying = playingObject(slide);
  const anotherPlaying = !!play && !!currentPlaying && currentPlaying.id !== o.id;
  const loop = !!play && loops(play, clip);
  const edit = (fn: (x: SlideObject) => SlideObject) => change((q) => updateObject(q, slide.id, o.id, fn));
  const canUseAsBg = coversSlide(p, o) && !o.play;

  const videoEntries: (ContextMenuEntry | false)[] = play
    ? [
        { kind: 'separator' },
        { label: 'Use poster only', disabled: readOnly, onSelect: () => edit(posterOnly) },
        anotherPlaying && {
          label: 'Play this one instead',
          disabled: readOnly,
          onSelect: () => change((q) => makePlaying(q, slide.id, o.id)),
        },
        {
          kind: 'submenu',
          label: 'Playback',
          disabled: readOnly,
          items: [
            ...STARTS.map((x) => ({
              label: `Start: ${x.label}`,
              checked: (play.start ?? 'auto') === x.value,
              disabled: readOnly,
              onSelect: () => edit((y) => setPlay(y, { start: x.value })),
            })),
            { kind: 'separator' },
            {
              label: 'Loop',
              checked: loop,
              disabled: readOnly,
              onSelect: () => edit((x) => setPlay(x, { loop: !loop })),
            },
            {
              label: 'Mute',
              checked: !!play.muted,
              disabled: readOnly,
              onSelect: () => edit((x) => setPlay(x, { muted: !play.muted })),
            },
            { kind: 'separator' },
            // A video that loops has no end.
            ...endChoices(play).map((x) => ({
              label: `At the end: ${x.label}`,
              checked: !loop && (play.onEnd ?? 'hold') === x.value,
              disabled: readOnly || loop,
              onSelect: () => edit((y) => setPlay(y, { onEnd: x.value })),
            })),
          ],
        },
      ]
    : clip?.kind === 'video'
      ? [
          { kind: 'separator' },
          { label: 'Play the video in the slide', disabled: readOnly, onSelect: () => edit(playInPlace) },
        ]
      : [];

  return normalizeContextMenuEntries([
    ...clipboardEntries(args),
    { kind: 'separator' },
    !play && { label: 'Crop', disabled: readOnly, onSelect: () => startCrop(o.id) },
    !play &&
      !!o.crop && { label: 'Reset crop', disabled: readOnly, onSelect: () => cropPicture(o.id, undefined) },
    {
      label: play ? 'Replace video…' : 'Replace image…',
      disabled: readOnly,
      onSelect: () => (play ? args.onReplaceVideo(o.id) : args.onReplacePicture(o.id)),
    },
    !play &&
      !!args.shapes && {
        kind: 'flyout',
        label: 'Crop to shape',
        disabled: readOnly,
        width: 320,
        render: (close) => createElement(CropShapePicker, { o, slideId: slide.id, close }),
      },
    !play &&
      !args.shapes && {
        kind: 'submenu',
        label: 'Crop to shape',
        disabled: readOnly,
        items: [
          {
            label: 'None',
            checked: !o.mask,
            disabled: readOnly,
            onSelect: () => maskPicture(o.id, undefined),
          },
          {
            label: 'Rounded rectangle',
            checked: o.mask?.preset === 'roundRect',
            disabled: readOnly,
            onSelect: () => maskPicture(o.id, { preset: 'roundRect' }),
          },
          {
            label: 'Oval',
            checked: o.mask?.preset === 'ellipse',
            disabled: readOnly,
            onSelect: () => maskPicture(o.id, { preset: 'ellipse' }),
          },
        ],
      },
    {
      kind: 'submenu',
      label: 'Fit',
      disabled: readOnly,
      items: FITS.map(({ value, label }) => ({
        label,
        checked: (o.fit ?? 'contain') === value,
        disabled: readOnly,
        onSelect: () => edit((x) => (x.type === 'image' ? { ...x, fit: value } : x)),
      })),
    },
    {
      kind: 'submenu',
      label: 'Flip',
      disabled: readOnly,
      items: [
        {
          label: 'Flip horizontal',
          icon: 'flipH',
          checked: !!o.flipH,
          disabled: readOnly,
          onSelect: () => flipPicture(o.id, { flipH: !o.flipH }),
        },
        {
          label: 'Flip vertical',
          icon: 'flipV',
          checked: !!o.flipV,
          disabled: readOnly,
          onSelect: () => flipPicture(o.id, { flipV: !o.flipV }),
        },
      ],
    },
    canUseAsBg && {
      label: 'Use as background',
      disabled: readOnly,
      onSelect: () => pictureToBackground(o.id),
    },
    ...videoEntries,
    { kind: 'separator' },
    alignSubmenu(readOnly),
    arrangeSubmenu(readOnly, args.decks),
    { label: 'Open the Object panel', onSelect: () => args.onOpenInspector('object') },
    { kind: 'separator' },
    { label: 'Delete', shortcut: 'Del', danger: true, disabled: readOnly, onSelect: () => deleteSelection() },
  ]);
}

/**
 * 0.18 ET1 (`TABLE_MENUS_ON`): a table cell's right-click entries from the command model (tableCommands.ts):
 * Insert ▸, Delete ▸, and Merge / Unmerge / Distribute only when they apply, then Header row and Banded rows.
 */
function tableModelEntries(o: ShapeObject, args: CanvasContextMenuArgs): (ContextMenuEntry | false)[] {
  const { readOnly, cell, cellRange } = args;
  const t = o.table!;
  const cmds = tableCommands(t, cell, cellRange);
  const range = (r: TableCommands['distributeRows']) => (r === 'table' ? undefined : r);
  return [
    {
      kind: 'submenu',
      label: 'Insert',
      disabled: readOnly,
      items: cmds.insert.map((i) => ({
        label: i.label,
        disabled: readOnly || !i.enabled,
        onSelect: () => {
          const next = rowCol(o.id, i.op, cell);
          if (next !== undefined) selectCell(o.id, next);
        },
      })),
    },
    {
      kind: 'submenu',
      label: 'Delete',
      disabled: readOnly,
      items: cmds.remove.map((d) => ({
        label: d.label,
        danger: true,
        disabled: readOnly || !d.enabled,
        onSelect: () => runTableDelete(o, d),
      })),
    },
    !!cmds.merge && {
      label: 'Merge cells',
      disabled: readOnly,
      onSelect: () => void mergeTableCells(o.id, cmds.merge!),
    },
    cmds.unmerge !== undefined && {
      label: 'Unmerge cell',
      disabled: readOnly,
      onSelect: () => void splitTableCell(o.id, cmds.unmerge!),
    },
    !!cmds.distributeRows && {
      label: 'Distribute rows',
      disabled: readOnly,
      onSelect: () => distributeTableRows(o.id, range(cmds.distributeRows)),
    },
    !!cmds.distributeCols && {
      label: 'Distribute columns',
      disabled: readOnly,
      onSelect: () => distributeTableCols(o.id, range(cmds.distributeCols)),
    },
    {
      kind: 'submenu',
      label: 'Table options',
      disabled: readOnly,
      items: [
        {
          label: 'Header row',
          checked: hasHeaderRow(t),
          disabled: readOnly,
          onSelect: () => setTableHeaderRow(o.id, !hasHeaderRow(t)),
        },
        {
          label: 'Banded rows',
          checked: hasBandedRows(t),
          disabled: readOnly,
          onSelect: () => setTableBandedRows(o.id, !hasBandedRows(t)),
        },
      ],
    },
  ];
}

function buildTableMenu(o: ShapeObject, args: CanvasContextMenuArgs): ContextMenuEntry[] {
  const { readOnly, cell, cellRange } = args;
  const t = o.table!;
  const hasCell = cell !== undefined || !!cellRange;
  const style = cell === undefined ? undefined : cellTextObject(o, cell)?.style;
  const canMerge = !!cellRange && canMergeCells(t, cellRange);
  const canSplit = cell !== undefined && canSplitCell(t, cell);

  if (hasCell) {
    return normalizeContextMenuEntries([
      {
        label: cellRange ? 'Cut cells' : 'Cut cell',
        shortcut: fmtShortcut('X'),
        disabled: readOnly,
        onSelect: () => void cutTableCellSelection(),
      },
      {
        label: cellRange ? 'Copy cells' : 'Copy cell',
        shortcut: fmtShortcut('C'),
        onSelect: () => void copyTableCellSelection(),
      },
      {
        label: 'Paste',
        shortcut: fmtShortcut('V'),
        disabled: readOnly,
        onSelect: () => args.onPaste(false),
      },
      plainPaste(args),
      {
        label: cellRange ? 'Clear cell contents' : 'Clear cell',
        shortcut: 'Del',
        disabled: readOnly,
        onSelect: () => {
          const slideId = useEditor.getState().slideId;
          if (!slideId) return;
          change((q) =>
            updateObject(q, slideId, o.id, (x) =>
              x.type === 'shape' && x.table ? fitTable(x, clearTableCells(x, cell, cellRange)) : x,
            ),
          );
        },
      },
      { kind: 'separator' },
      ...(args.tools018?.tableMenus ? tableModelEntries(o, args) : []),
      !args.tools018?.tableMenus && {
        kind: 'submenu',
        label: 'Insert',
        disabled: readOnly,
        items: rowColEntries(o, cell, readOnly),
      },
      {
        kind: 'submenu',
        label: 'Align text',
        disabled: readOnly,
        items: CELL_ALIGNS.map(({ key, to, label }) => ({
          label,
          checked: style?.[key] === to,
          disabled: readOnly,
          onSelect: () =>
            setCellStyle(
              { objectId: o.id, cell },
              (st) =>
                key === 'align'
                  ? withAlign(st, to as TextStyle['align'])
                  : { ...st, valign: to as TextStyle['valign'] },
              undefined,
              cellRange,
            ),
        })),
      },
      !args.tools018?.tableMenus &&
        canMerge && {
          label: 'Merge cells',
          disabled: readOnly,
          onSelect: () => void mergeTableCells(o.id, cellRange!),
        },
      !args.tools018?.tableMenus &&
        canSplit && {
          label: 'Unmerge cell',
          disabled: readOnly,
          onSelect: () => void splitTableCell(o.id, cell!),
        },
      !args.tools018?.tableMenus && {
        kind: 'submenu',
        label: 'Table options',
        disabled: readOnly,
        items: [
          {
            label: 'Distribute columns',
            disabled: readOnly,
            onSelect: () => distributeTableCols(o.id, cellRange),
          },
          {
            label: 'Distribute rows',
            disabled: readOnly,
            onSelect: () => distributeTableRows(o.id, cellRange),
          },
          { kind: 'separator' },
          {
            label: 'Header row',
            checked: hasHeaderRow(t),
            disabled: readOnly,
            onSelect: () => setTableHeaderRow(o.id, !hasHeaderRow(t)),
          },
          {
            label: 'Banded rows',
            checked: hasBandedRows(t),
            disabled: readOnly,
            onSelect: () => setTableBandedRows(o.id, !hasBandedRows(t)),
          },
        ],
      },
      !args.tools018?.tableMenus && { kind: 'separator' },
      !args.tools018?.tableMenus && {
        label: 'Delete row',
        danger: true,
        disabled: readOnly || !canRowCol(t, 'deleteRow', cell),
        onSelect: () => {
          const next = rowCol(o.id, 'deleteRow', cell);
          selectCell(o.id, next);
        },
      },
      !args.tools018?.tableMenus && {
        label: 'Delete column',
        danger: true,
        disabled: readOnly || !canRowCol(t, 'deleteCol', cell),
        onSelect: () => {
          const next = rowCol(o.id, 'deleteCol', cell);
          selectCell(o.id, next);
        },
      },
      { kind: 'separator' },
      { label: 'Select entire table', shortcut: 'Esc', onSelect: () => selectCell(o.id, undefined) },
      { label: 'Open the Object panel', onSelect: () => args.onOpenInspector('object') },
    ]);
  }

  return normalizeContextMenuEntries([
    {
      label: 'Cut table',
      shortcut: fmtShortcut('X'),
      disabled: readOnly,
      onSelect: () => void cutSelection(),
    },
    { label: 'Copy table', shortcut: fmtShortcut('C'), onSelect: () => void copySelection() },
    { label: 'Paste', shortcut: fmtShortcut('V'), disabled: readOnly, onSelect: () => args.onPaste(false) },
    {
      label: 'Duplicate table',
      shortcut: fmtShortcut('D'),
      disabled: readOnly,
      onSelect: () => duplicateSelection(),
    },
    { kind: 'separator' },
    {
      label: 'Distribute columns',
      disabled: readOnly,
      onSelect: () => distributeTableCols(o.id),
    },
    {
      label: 'Distribute rows',
      disabled: readOnly,
      onSelect: () => distributeTableRows(o.id),
    },
    {
      label: 'Header row',
      checked: hasHeaderRow(t),
      disabled: readOnly,
      onSelect: () => setTableHeaderRow(o.id, !hasHeaderRow(t)),
    },
    {
      label: 'Banded rows',
      checked: hasBandedRows(t),
      disabled: readOnly,
      onSelect: () => setTableBandedRows(o.id, !hasBandedRows(t)),
    },
    { kind: 'separator' },
    alignSubmenu(readOnly),
    arrangeSubmenu(readOnly, args.decks),
    { label: 'Open the Object panel', onSelect: () => args.onOpenInspector('object') },
    { kind: 'separator' },
    {
      label: 'Delete table',
      shortcut: 'Del',
      danger: true,
      disabled: readOnly,
      onSelect: () => deleteSelection(),
    },
  ]);
}

/** The labels a Lock (`'all'`) leaves enabled: what copies, selects or opens, and Ungroup (follow-up 0.17.0 item 2). */
const LOCK_KEEPS = /^(Copy|Paste|Duplicate|Open |Select |Take out of group|Ungroup|Unlock)/;
/** The labels Lock position only disables: what removes or places the object (z-order and content stay). */
const POSITION_REFUSES =
  /^(Cut( table)?$|Delete( table| \d+ objects)?$|Align to slide|Screen placement|Flip)/;

/**
 * Follow-up 0.17.0 item 2 (`OBJECT_LOCK_ON`): the Lock entry of a selection's menu: "Unlock" when every selected
 * object is locked, else a "Lock" submenu (Lock, Lock position only; a mixed selection locks its unlocked members).
 */
function lockEntry(selected: readonly SlideObject[], args: CanvasContextMenuArgs): ContextMenuEntry {
  const t = { objectLock: true };
  const ids = selected.map((o) => o.id);
  const hint = fmtAltShiftShortcut('L');
  if (selected.every((o) => userLockOf(o, t)))
    return {
      label: 'Unlock',
      shortcut: hint,
      disabled: args.readOnly,
      onSelect: () => lockSelection('unlock', ids, t),
    };
  return {
    kind: 'submenu',
    label: 'Lock',
    disabled: args.readOnly,
    items: [
      {
        label: 'Lock',
        shortcut: hint,
        disabled: args.readOnly,
        onSelect: () => lockSelection('all', ids, t),
      },
      {
        label: 'Lock position only',
        disabled: args.readOnly,
        onSelect: () => lockSelection('position', ids, t),
      },
    ],
  };
}

/** An entry (and a submenu's items) disabled. */
function disabledEntry(e: ContextMenuEntry): ContextMenuEntry {
  if (e.kind === 'separator' || e.kind === 'label') return e;
  if (e.kind === 'submenu') return { ...e, disabled: true, items: e.items.map(disabledEntry) };
  return { ...e, disabled: true };
}

/**
 * A selection's menu under its locks: the Lock entry before the inspector entry, and when every selected object is
 * locked, what the lock refuses disabled (Lock: all but copying, selecting, opening and Unlock; Lock position only:
 * Cut, Delete, Align, Screen placement and Flip). A mixed selection's actions act on its unlocked members, so nothing
 * is disabled. The menu as it was with OBJECT_LOCK_ON off.
 */
function withLockEntries(
  entries: ContextMenuEntry[],
  selected: readonly SlideObject[],
  args: CanvasContextMenuArgs,
): ContextMenuEntry[] {
  if (!args.tools018?.objectLock || !selected.length) return entries;
  const t = { objectLock: true };
  const locks = selected.map((o) => userLockOf(o, t));
  const held: UserLock | undefined = locks.every((l) => l === 'all')
    ? 'all'
    : locks.every((l) => l)
      ? 'position'
      : undefined;
  const refuses = (label: string) =>
    held === 'all' ? !LOCK_KEEPS.test(label) : POSITION_REFUSES.test(label);
  const out = held
    ? entries.map((e) =>
        e.kind !== 'separator' && e.kind !== 'label' && refuses(e.label) ? disabledEntry(e) : e,
      )
    : [...entries];
  const at = out.findIndex(
    (e) => e.kind !== 'separator' && e.kind !== 'label' && e.label.startsWith('Open '),
  );
  const entry = lockEntry(selected, args);
  if (at < 0) out.push({ kind: 'separator' }, entry);
  else out.splice(at, 0, entry);
  return normalizeContextMenuEntries(out);
}

/** Build the canvas context menu for the current selection (empty canvas, single object, table, multi-select, locked). */
export function buildCanvasContextMenu(args: CanvasContextMenuArgs): ContextMenuEntry[] {
  const { slide, objectIds } = args;
  const selected = slide.objects.filter((o) => objectIds.includes(o.id));
  const entries = withLockEntries(buildSelectionMenu(args), selected, args);
  if (!args.decks) return withMenuIcons(entries);
  return withMenuIcons(
    entries.map((e) =>
      'label' in e && /^Open the (Object|Slide) panel$/.test(e.label) ? { ...e, label: 'Format options' } : e,
    ),
  );
}

function buildSelectionMenu(args: CanvasContextMenuArgs): ContextMenuEntry[] {
  const { p, slide, theme, readOnly, objectIds, primaryId } = args;
  const selectedObjs = slide.objects.filter((o) => objectIds.includes(o.id));
  const primary = primaryId ? slide.objects.find((o) => o.id === primaryId) : selectedObjs[0];

  // Empty canvas (no object selected)
  if (!primary || selectedObjs.length === 0) {
    const hasThemeOverrides = !!p.themeId && (slide.overrides?.length ?? 0) > 0;
    const countdown = !!slide.backgroundMediaId && !!args.mediaLookup(slide.backgroundMediaId)?.countdown;
    return normalizeContextMenuEntries([
      { label: 'Paste', shortcut: fmtShortcut('V'), disabled: readOnly, onSelect: () => args.onPaste(false) },
      {
        label: 'Paste as plain text',
        shortcut: fmtShortcut('V', { shift: true }),
        disabled: readOnly,
        onSelect: () => args.onPaste(true),
      },
      { kind: 'separator' },
      {
        kind: 'submenu',
        label: 'Insert',
        disabled: readOnly,
        items: args.insert?.picker
          ? insertMenuLines({
              entries: args.insert.entries,
              disabled: readOnly,
              act: (k) => args.insert!.act(k, k === 'text'),
              picker: args.insert.picker,
            })
          : args.insert
            ? args.insert.entries.map((k) => ({
                label: k.paletteTitle.replace(/^Insert: /, ''),
                disabled: readOnly,
                onSelect: () => args.insert!.act(k.id),
              }))
            : [
                { label: 'Text box', disabled: readOnly, onSelect: () => args.onAddObject(newText(theme)) },
                { label: 'Image…', disabled: readOnly, onSelect: () => args.onOpenImagePicker() },
                { label: 'Video…', disabled: readOnly, onSelect: () => args.onOpenVideoPicker() },
                { kind: 'separator' },
                {
                  label: 'Rectangle',
                  disabled: readOnly,
                  onSelect: () => args.onAddObject(newShape('rect')),
                },
                { label: 'Oval', disabled: readOnly, onSelect: () => args.onAddObject(newShape('ellipse')) },
                { label: 'Line', disabled: readOnly, onSelect: () => args.onAddObject(newShape('line')) },
                { kind: 'separator' },
                {
                  label: 'Table (3×3)',
                  disabled: readOnly,
                  onSelect: () => args.onAddObject(newTable(theme, { rows: 3, cols: 3 })),
                },
              ],
      },
      { kind: 'separator' },
      {
        label: 'Slide background…',
        disabled: readOnly,
        onSelect: () => args.onOpenBackgroundPicker(),
      },
      countdown && {
        label: 'Countdown settings',
        onSelect: () => {
          selectObject(undefined);
          pickCountdown(slide.id);
          args.onOpenInspector('object');
        },
      },
      countdown && {
        label: 'Remove countdown',
        disabled: readOnly,
        onSelect: () => removeCountdownFrom(slide.id),
      },
      !!slide.backgroundMediaId &&
        !countdown && {
          label: p.backgroundMediaId ? 'Use the default background' : 'No background',
          disabled: readOnly,
          onSelect: () => removeSlideBackground(slide.id),
        },
      // Follow-up 0.17.0 item 1 (with OBJECT_LOCK_ON): a locked imported background is freed here (it is no hit target).
      !!args.tools018?.objectLock &&
        hasLockedBackground(slide, { objectLock: true }) && {
          label: 'Unlock background',
          disabled: readOnly,
          onSelect: () => unlockBackground(slide.id, { objectLock: true }),
        },
      !args.layout && {
        label: slide.hidden ? 'Show slide' : 'Hide slide',
        disabled: readOnly,
        onSelect: () => setSlideHidden(slide.id, !slide.hidden),
      },
      hasThemeOverrides && {
        label: 'Reset to theme',
        disabled: readOnly,
        onSelect: () => change((q) => updateSlide(q, slide.id, (s) => resetSlideToTheme(s, theme))),
      },
      { kind: 'separator' },
      ...(args.layout
        ? []
        : [
            { label: 'Copy slide', shortcut: fmtShortcut('C'), onSelect: () => void copySlideSelection() },
            {
              label: 'Cut slide',
              shortcut: fmtShortcut('X'),
              disabled: readOnly,
              onSelect: () => void cutSlideSelection(),
            },
            {
              label: 'Duplicate slide',
              disabled: readOnly,
              onSelect: () => void duplicateSlideAction(slide.id),
            },
          ]),
      { kind: 'separator' },
      slide.objects.length > 0 && {
        label: 'Select all objects',
        onSelect: () =>
          selectObjects(
            slide.objects.flatMap((o) => (isBackdrop(slide, o) ? [] : [o.id])),
            slide.objects[slide.objects.length - 1]?.id,
          ),
      },
      { label: 'Open the Slide panel', onSelect: () => args.onOpenInspector('slide') },
      { kind: 'separator' },
      {
        label: 'Delete slide',
        danger: true,
        disabled: readOnly,
        onSelect: () => void deleteSlideAction(slide.id),
      },
    ]);
  }

  // A shape with its words is the shape.
  const pair = pairSelected(slide.objects, objectIds);
  if (pair) return buildShapeObjectMenu(pair.shape, args);

  // Multi-selection (2+ objects)
  if (selectedObjs.length > 1) {
    const grouped = hasGroup(selectedObjs);
    return normalizeContextMenuEntries([
      { kind: 'label', label: `${selectedObjs.length} objects selected` },
      { label: 'Cut', shortcut: fmtShortcut('X'), disabled: readOnly, onSelect: () => void cutSelection() },
      { label: 'Copy', shortcut: fmtShortcut('C'), onSelect: () => void copySelection() },
      { label: 'Paste', shortcut: fmtShortcut('V'), disabled: readOnly, onSelect: () => args.onPaste(false) },
      {
        label: 'Duplicate',
        shortcut: fmtShortcut('D'),
        disabled: readOnly,
        onSelect: () => duplicateSelection(),
      },
      { kind: 'separator' },
      alignSubmenu(readOnly),
      arrangeSubmenu(readOnly, args.decks),
      args.tools018?.groupCmd &&
        groupCommandFor(slide.objects, args.objectIds) === 'group' && {
          label: 'Group',
          shortcut: fmtShortcut('G'),
          disabled: readOnly,
          onSelect: () => groupSelection(),
        },
      grouped && {
        label: 'Ungroup',
        shortcut: args.tools018?.groupCmd ? fmtShortcut('G', { shift: true }) : undefined,
        disabled: readOnly,
        onSelect: () => ungroupSelection(),
      },
      { label: 'Open the Object panel', onSelect: () => args.onOpenInspector('object') },
      { kind: 'separator' },
      {
        label: `Delete ${selectedObjs.length} objects`,
        shortcut: 'Del',
        danger: true,
        disabled: readOnly,
        onSelect: () => deleteSelection(),
      },
    ]);
  }

  // Locked PowerPoint art / SmartArt
  if (isLocked(primary)) {
    return normalizeContextMenuEntries([
      { kind: 'label', label: LOCKED_LABEL },
      ...clipboardEntries(args),
      { kind: 'separator' },
      alignSubmenu(readOnly),
      arrangeSubmenu(readOnly, args.decks),
      { label: 'Open the Object panel', onSelect: () => args.onOpenInspector('object') },
      { kind: 'separator' },
      {
        label: 'Delete',
        shortcut: 'Del',
        danger: true,
        disabled: readOnly,
        onSelect: () => deleteSelection(),
      },
    ]);
  }

  // Single object by type
  let entries: ContextMenuEntry[];
  if (primary.type === 'text') {
    entries = buildTextObjectMenu(primary, args);
  } else if (primary.type === 'image') {
    entries = buildImageOrVideoMenu(primary, args);
  } else if (primary.type === 'shape' && primary.table) {
    entries = buildTableMenu(primary, args);
  } else {
    entries = buildShapeObjectMenu(primary as ShapeObject, args);
  }

  // If this single selected object belongs to a PowerPoint group, offer group navigation right before Delete.
  const members = groupMembers(slide, primary.id);
  if (members.length > 1) {
    const groupEntries: ContextMenuEntry[] = [
      { kind: 'separator' },
      {
        label: `Select the group (${members.length})`,
        onSelect: () => selectObjects(members, primary.id),
      },
      {
        label: 'Take out of group',
        disabled: readOnly,
        onSelect: () => ungroupSelection(),
      },
    ];
    const deleteIdx = entries.findIndex((e) => (e.kind === undefined || e.kind === 'item') && e.danger);
    if (deleteIdx > 0) {
      entries = normalizeContextMenuEntries([
        ...entries.slice(0, deleteIdx),
        ...groupEntries,
        { kind: 'separator' },
        ...entries.slice(deleteIdx),
      ]);
    }
  }

  return entries;
}

/** Build context menu for a table row or column grip rail in TableCanvasOverlay. */
export function buildTableRailContextMenu(args: {
  o: ShapeObject;
  axis: 'row' | 'col';
  index: number;
  readOnly: boolean;
}): ContextMenuEntry[] {
  const { o, axis, index, readOnly } = args;
  const t = o.table;
  if (!t) return [];
  const p = placeCells(t);
  const { R, C } = p;
  const anchorSlot = axis === 'row' ? p.slots[index * C] : p.slots[index];
  const anchorCell = anchorSlot !== undefined && anchorSlot >= 0 ? anchorSlot : 0;
  const range: TableRange =
    axis === 'row'
      ? normalizeRange(t, { r0: index, c0: 0, r1: index, c1: C - 1 })
      : normalizeRange(t, { r0: 0, c0: index, r1: R - 1, c1: index });

  if (axis === 'row') {
    return normalizeContextMenuEntries([
      { kind: 'label', label: `Row ${index + 1}` },
      {
        label: 'Insert row above',
        disabled: readOnly || !canRowCol(t, 'rowAbove', anchorCell) || R >= TABLE_LIMITS.rows,
        onSelect: () => {
          const next = rowCol(o.id, 'rowAbove', anchorCell);
          if (next !== undefined) selectCell(o.id, next);
        },
      },
      {
        label: 'Insert row below',
        disabled: readOnly || !canRowCol(t, 'rowBelow', anchorCell) || R >= TABLE_LIMITS.rows,
        onSelect: () => {
          const next = rowCol(o.id, 'rowBelow', anchorCell);
          if (next !== undefined) selectCell(o.id, next);
        },
      },
      { kind: 'separator' },
      {
        label: 'Move row up',
        disabled: readOnly || index <= 0 || !canMoveRow(t, index, index - 1),
        onSelect: () => void moveTableRow(o.id, index, index - 1),
      },
      {
        label: 'Move row down',
        disabled: readOnly || index >= R - 1 || !canMoveRow(t, index, index + 1),
        onSelect: () => void moveTableRow(o.id, index, index + 1),
      },
      {
        label: 'Distribute rows',
        disabled: readOnly,
        onSelect: () => distributeTableRows(o.id),
      },
      { kind: 'separator' },
      {
        label: 'Copy row',
        onSelect: () => {
          selectCellRange(o.id, anchorCell, range);
          copyTableCellSelection();
        },
      },
      {
        label: 'Clear row contents',
        disabled: readOnly,
        onSelect: () => {
          const slideId = useEditor.getState().slideId;
          if (!slideId) return;
          change((q) =>
            updateObject(q, slideId, o.id, (x) =>
              x.type === 'shape' && x.table ? fitTable(x, clearTableCells(x, anchorCell, range)) : x,
            ),
          );
        },
      },
      { kind: 'separator' },
      {
        label: 'Delete row',
        danger: true,
        disabled: readOnly || !canRowCol(t, 'deleteRow', anchorCell),
        onSelect: () => {
          const next = rowCol(o.id, 'deleteRow', anchorCell);
          selectCell(o.id, next);
        },
      },
    ]);
  }

  return normalizeContextMenuEntries([
    { kind: 'label', label: `Column ${index + 1}` },
    {
      label: 'Insert column left',
      disabled: readOnly || !canRowCol(t, 'colLeft', anchorCell) || C >= TABLE_LIMITS.cols,
      onSelect: () => {
        const next = rowCol(o.id, 'colLeft', anchorCell);
        if (next !== undefined) selectCell(o.id, next);
      },
    },
    {
      label: 'Insert column right',
      disabled: readOnly || !canRowCol(t, 'colRight', anchorCell) || C >= TABLE_LIMITS.cols,
      onSelect: () => {
        const next = rowCol(o.id, 'colRight', anchorCell);
        if (next !== undefined) selectCell(o.id, next);
      },
    },
    { kind: 'separator' },
    {
      label: 'Move column left',
      disabled: readOnly || index <= 0 || !canMoveCol(t, index, index - 1),
      onSelect: () => void moveTableCol(o.id, index, index - 1),
    },
    {
      label: 'Move column right',
      disabled: readOnly || index >= C - 1 || !canMoveCol(t, index, index + 1),
      onSelect: () => void moveTableCol(o.id, index, index + 1),
    },
    {
      label: 'Distribute columns',
      disabled: readOnly,
      onSelect: () => distributeTableCols(o.id),
    },
    { kind: 'separator' },
    {
      label: 'Copy column',
      onSelect: () => {
        selectCellRange(o.id, anchorCell, range);
        copyTableCellSelection();
      },
    },
    {
      label: 'Clear column contents',
      disabled: readOnly,
      onSelect: () => {
        const slideId = useEditor.getState().slideId;
        if (!slideId) return;
        change((q) =>
          updateObject(q, slideId, o.id, (x) =>
            x.type === 'shape' && x.table ? fitTable(x, clearTableCells(x, anchorCell, range)) : x,
          ),
        );
      },
    },
    { kind: 'separator' },
    {
      label: 'Delete column',
      danger: true,
      disabled: readOnly || !canRowCol(t, 'deleteCol', anchorCell),
      onSelect: () => {
        const next = rowCol(o.id, 'deleteCol', anchorCell);
        selectCell(o.id, next);
      },
    },
  ]);
}

/** Build context menu for a slide thumbnail card in SlidesPanel. */
export function buildSlideCardContextMenu(args: {
  slide: Slide;
  p: Presentation;
  readOnly: boolean;
  /** How many slides are selected with this one, itself counted; what is for one slide only is left out for several. */
  count?: number;
  /** Part of a multi-slide song stanza whose slides move together. */
  stanza?: boolean;
  onCopy: () => void;
  onCut: () => void;
  onPaste: () => void;
  onDuplicate: () => void;
  onNewLike: () => void;
  onToggleHidden: (hidden: boolean) => void;
  onMoveUp?: () => void;
  onMoveDown?: () => void;
  onSplit?: () => void;
  onMerge?: () => void;
  /** B4: 'Split reveal into slides' (given only while SONG_TOOLS_ON and the slide has steps to make). */
  onSplitReveal?: () => void;
  onResetToTheme?: () => void;
  onDelete: () => void;
}): ContextMenuEntry[] {
  const { slide, p, readOnly } = args;
  const hidden = !!slide.hidden;
  const several = (args.count ?? 1) > 1;
  const what = several ? `${args.count} slides` : 'slide';
  const moveUnit = args.stanza ? 'stanza' : 'slide';
  const hasOverrides = !!p.themeId && (slide.overrides?.length ?? 0) > 0;
  return normalizeContextMenuEntries([
    { label: `Copy ${what}`, shortcut: fmtShortcut('C'), onSelect: args.onCopy },
    { label: `Cut ${what}`, shortcut: fmtShortcut('X'), disabled: readOnly, onSelect: args.onCut },
    { label: 'Paste slide after', shortcut: fmtShortcut('V'), disabled: readOnly, onSelect: args.onPaste },
    { label: `Duplicate ${what}`, disabled: readOnly, onSelect: args.onDuplicate },
    !several && { label: 'New slide like this', disabled: readOnly, onSelect: args.onNewLike },
    { kind: 'separator' },
    {
      label: `${hidden ? 'Show' : 'Hide'} ${what}`,
      disabled: readOnly,
      onSelect: () => args.onToggleHidden(!hidden),
    },
    !several &&
      hasOverrides &&
      args.onResetToTheme && {
        label: 'Reset to theme',
        disabled: readOnly,
        onSelect: args.onResetToTheme,
      },
    { kind: 'separator' },
    !several &&
      args.onMoveUp && { label: `Move ${moveUnit} up`, disabled: readOnly, onSelect: args.onMoveUp },
    !several &&
      args.onMoveDown && { label: `Move ${moveUnit} down`, disabled: readOnly, onSelect: args.onMoveDown },
    !several && (args.onSplit || args.onMerge || args.onSplitReveal) && { kind: 'separator' as const },
    !several && args.onSplit && { label: 'Split lyrics', disabled: readOnly, onSelect: args.onSplit },
    !several && args.onMerge && { label: 'Merge with next', disabled: readOnly, onSelect: args.onMerge },
    !several &&
      args.onSplitReveal && {
        label: 'Split reveal into slides',
        disabled: readOnly,
        onSelect: args.onSplitReveal,
      },
    { kind: 'separator' },
    { label: `Delete ${what}`, danger: true, disabled: readOnly, onSelect: args.onDelete },
  ]);
}

/** Build context menu for a section header in SlidesPanel. */
export function buildSectionHeaderContextMenu(args: {
  section: Section;
  index: number;
  readOnly: boolean;
  onAddSlide: () => void;
  onDuplicateSection: () => void;
  onRename: () => void;
  onMoveUp?: () => void;
  onMoveDown?: () => void;
  onDelete: () => void;
}): ContextMenuEntry[] {
  const { readOnly } = args;
  return normalizeContextMenuEntries([
    { label: 'Add slide', disabled: readOnly, onSelect: args.onAddSlide },
    { label: 'Duplicate section', disabled: readOnly, onSelect: args.onDuplicateSection },
    { label: 'Rename section', disabled: readOnly, onSelect: args.onRename },
    { kind: 'separator' },
    args.onMoveUp && { label: 'Move section up', disabled: readOnly, onSelect: args.onMoveUp },
    args.onMoveDown && { label: 'Move section down', disabled: readOnly, onSelect: args.onMoveDown },
    { kind: 'separator' },
    { label: 'Delete section…', danger: true, disabled: readOnly, onSelect: args.onDelete },
  ]);
}
