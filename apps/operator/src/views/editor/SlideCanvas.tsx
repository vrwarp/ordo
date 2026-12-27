import { fileUrl } from '@ordo/client';
import { Icon } from '../../components/Icons.tsx';
import {
  type Box,
  GEOM_FILE_MAX_BYTES,
  isGeomFileRef,
  LOGICAL_HEIGHT,
  LOGICAL_WIDTH,
  type Media,
  type Presentation,
  type ShapeObject,
  type Slide,
  type SlideObject,
  type TextObject,
  isPictureFrame,
  numbered,
  storedOffset,
  rgbaCss,
} from '@ordo/domain';
import {
  caretPosition,
  drawImageFit,
  drawObject,
  drawTextEditingOverlay,
  geomPending,
  hitTestText,
  isRichText,
  loadShapeDrawers,
  moveCaretVertically,
  objectReach,
  paraRangeAt,
  readGeomFiles,
  selectionRects,
  shapeDrawersWanted,
  slideBudget,
  toLocalBoxPoint,
  wordRangeAt,
} from '@ordo/renderer';
import { STACK_BLUR_SIGMA } from '@ordo/renderer/effects.ts';
import type * as TableKit from '@ordo/renderer/table/index.ts';
import type Konva from 'konva';
import {
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Layer, Line, Rect, Shape, Stage, Transformer } from 'react-konva';
import { useCoarsePointer } from '../../components/pointer.ts';
import { onFontsChanged, onOutlinesRead } from '../../services/fonts.ts';
import { stillHash } from '../../services/thumbs.ts';
import { CanvasGuides } from './CanvasGuides.tsx';
import type { SlideRect } from './deckArea.ts';
import { canvasContent } from './canvasContent.ts';
import { inNodeFrame } from './effects.ts';
import { doublePress } from './doublePress.ts';
import { EFFECTS_EDIT_ON, useEditorOptions, useEditorTools } from './editorTools.ts';
import { BurstTracker, splitEditLayer } from './editLayer.ts';
import { type SplitLayer, SplitDraw, splitDeps } from './editLayerDraw.ts';
import { AdjustHandles } from './AdjustHandles.tsx';
import { type TypedLine, VerseFrame, VerseOffer } from './Verses.tsx';
import { dismissOffer, verseKey } from './verseTools.ts';
import { CropHandles } from './CropControl.tsx';
import {
  type CanvasTextSelection,
  change,
  currentSlide,
  openChartGrid,
  redo,
  selectCell,
  selectCellRange,
  selectObject,
  selectObjects,
  setTextRange,
  startInlineEditing,
  stopInlineEditing,
  type TextTarget,
  undo,
  useEditor,
} from './editorStore.ts';
import { BACKING_FIELD, composing, historyKey, releaseBackingField } from './editorKeys.ts';
import { barState, shortcutOf, togglePatch } from './textFormat.ts';
import { refocusText, textField } from './formatControls.tsx';
import {
  armPlainPaste,
  consumePlainPaste,
  copyTextSelection,
  cutTextSelection,
  dragSelection,
  formatSelection,
  handleTextPaste,
  pasteTableFromClipboard,
  tabCell,
  transformSelection,
  typeText,
  unlockBackground,
  unlockObject,
} from './actions.ts';
import { updateObject } from './ops.ts';
import { fillableFrame, heldIds, type LockBadge, lockBadges, userLockOf } from './ops/userLock.ts';
import {
  boxFromCorner,
  clickSelection,
  groupBox,
  groupMembers,
  groupOutline,
  isLocked,
  keepsAspect,
  releaseSelection,
} from './ops/group.ts';
import { type Prompt, promptFor } from './prompts.ts';
import { rangeOfCells } from './ops/table.ts';
import { selectionStyle } from './ops/text.ts';
import { useOriginalOver } from './original.ts';
import { isBackdrop as isDeckBackdrop } from './ops/deckLook.ts';
import { EDGE, edgeFrame, LINE, SeenRect, strokeSeen } from './seenLines.tsx';
import { type Guides, snapBox } from './snapping.ts';
import { spellingEntries } from './spellingMenu.ts';
import { paintOn, usePaint } from './textCommands.ts';
import { listKey, startedList } from './autoList.ts';
import { useAppMode } from '../../components/appMode.ts';
import { openContextMenuAt } from '../../components/ContextMenu.tsx';
import { useSpelling, type Word } from '../../spelling/spelling.ts';
import { TableCanvasOverlay } from './TableCanvasOverlay.tsx';
import { markTableKitLoaded } from './tableKitState.ts';
import {
  backgroundPress,
  type MarqueeDrag,
  marqueeBox,
  marqueeRectAttrs,
  marqueeRelease,
  objectHit,
} from './marquee.ts';
import {
  flatWhileEditing,
  paintTextRaster,
  type TextMargins,
  textRasterFrame,
  textRasterKey,
} from './textRaster.ts';
import { registerWordArtLoader } from '@ordo/renderer/text/warpLoader.ts';
import { floatingBarSpot, objectToolsSpot, rotaterSpot, shiftsIntoView } from './touchGeometry.ts';
import { alignCacheRect, useWholeDraw } from './wholeDraw.ts';
import { noteWholeDraw, wholeSlideKey } from './wholeState.ts';

// B3 WordArt: the editor draws warped text bent (flat while edited), its painter loaded with the drawers.
registerWordArtLoader();

/** A pane (px) the longest floating bar, a table cell's, may not fit in one row of with every word written out. */
const NARROW_PANE = 920;
/** What a selected table has outside its box (TableCanvasOverlay.tsx): the column rail above, "+ Add row" below. */
const TABLE_RAILS = { top: 16, bottom: 26 };

// ---- image cache (HTMLImageElement per file hash) ----
const images = new Map<string, HTMLImageElement>();
const imageListeners = new Set<() => void>();
function imageFor(hash: string | undefined): HTMLImageElement | undefined {
  if (!hash) return undefined;
  let img = images.get(hash);
  if (!img) {
    img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      for (const l of imageListeners) l();
    };
    img.src = fileUrl(hash);
    images.set(hash, img);
  }
  return img.complete && img.naturalWidth > 0 ? img : undefined;
}
/**
 * Read the shape file a shape or a picture's mask names (`ShapeGeom.ref`; a decoration's `DecorData.ref`, M9,
 * into the renderer's decoration-file store, loaded the first time a slide has one: no decoration code in the
 * first paint) if it is not yet; the canvas draws again once it is (the shape draws its fallback meanwhile, a
 * filed decoration nothing).
 */
function readGeomOf(o: SlideObject): void {
  const read = async (hash: string) => {
    const r = await fetch(fileUrl(hash), { credentials: 'same-origin' });
    if (!r.ok) return undefined;
    // A file larger than a shape file can be is refused unread, as the workers refuse it (a ref can name any
    // file of the content store).
    if (Number(r.headers.get('content-length')) > GEOM_FILE_MAX_BYTES) {
      void r.body?.cancel();
      return null;
    }
    const b = await r.blob();
    return b.size > GEOM_FILE_MAX_BYTES ? null : b.text();
  };
  const redraw = (left: ReadonlyMap<string, unknown>) => {
    if (!left.size) for (const l of imageListeners) l();
  };
  const d = o.type === 'shape' ? o.decor : undefined;
  const dref = d?.ref;
  if (isGeomFileRef(dref))
    void import('@ordo/renderer/decor/files.ts').then((f) => {
      if (f.decorPending(d)) void f.readDecorFiles([dref], read).then(redraw);
    });
  const g = o.type === 'shape' ? o.geom : o.type === 'image' ? o.mask : undefined;
  if (!g || !isGeomFileRef(g.ref) || !geomPending(g)) return;
  void readGeomFiles([g.ref], read).then(redraw);
}
/**
 * Load the drawer an M9 object needs (a table's, loaded per kind: `loadShapeDrawers`) if it is not yet; the
 * canvas draws again once it is (the object draws its legacy shape meanwhile, as an older build does).
 */
function loadDrawerOf(o: SlideObject): void {
  if (!shapeDrawersWanted([o]).length) return;
  void loadShapeDrawers([o]).then((loaded) => {
    if (loaded) for (const l of imageListeners) l();
  });
}

// ---- tables: the cell editing kit (design/15 "Table editing") ----
/**
 * The renderer's table module (its drawer, layout and cell edit views), the one `loadShapeDrawers` loads for a
 * table: loaded with the first table the canvas shows, so the editor's own chunk holds no table code. Until it
 * is, a table is drawn as its legacy shape and selected as a whole.
 */
let tableKit: typeof TableKit | undefined;
let tableKitLoading: Promise<void> | undefined;
/** A press on the selected table made before the kit arrived: its cell is selected once the kit has loaded. */
let pressBeforeKit: { objectId: string; x: number; y: number } | undefined;
function loadTableKit(): Promise<void> {
  if (tableKit) return Promise.resolve();
  tableKitLoading ??= import('@ordo/renderer/table/index.ts').then(
    (m) => {
      tableKit = m;
      markTableKitLoaded();
      const p = pressBeforeKit;
      pressBeforeKit = undefined;
      const st = useEditor.getState();
      const o = p && currentSlide()?.objects.find((x) => x.id === p.objectId);
      // Only while that table is still selected alone, with no cell chosen since.
      if (p && o && st.objectId === p.objectId && st.objectIds.length === 1 && st.cell === undefined) {
        const cell = cellAt(o, p.x, p.y);
        if (cell >= 0) selectCell(o.id, cell);
      }
      for (const l of imageListeners) l();
    },
    () => {
      tableKitLoading = undefined;
    },
  );
  return tableKitLoading;
}

/** Every press on the page, on the canvas or elsewhere: a double-click is two on the canvas in a row. */
const canvasPresses = doublePress();

/**
 * A press on table `o`, selected alone, at slide point (x, y): selects the cell under it. Before the table kit
 * has loaded, the press is kept and its cell selected when the kit arrives (the press is never lost). Returns
 * the kit's load (resolved at once when it is there).
 */
export function pressTable(o: SlideObject, x: number, y: number, shift = false): Promise<void> {
  if (!tableKit) {
    pressBeforeKit = { objectId: o.id, x, y };
    return loadTableKit();
  }
  const st = useEditor.getState();
  const cell = cellAt(o, x, y);
  if (cell >= 0 && shift && isTable(o) && st.objectId === o.id && st.cell !== undefined) {
    const r = rangeOfCells(o.table, st.cell, cell);
    if (r) {
      selectCellRange(o.id, st.cell, r);
      return Promise.resolve();
    }
  }
  if (cell >= 0 && !(st.inlineEditingId === o.id && st.inlineEditingCell === cell)) selectCell(o.id, cell);
  return Promise.resolve();
}

/** A shape drawn as a table (`ShapeObject.table`). */
export function isTable(o: SlideObject | undefined): o is ShapeObject & Required<Pick<ShapeObject, 'table'>> {
  return o?.type === 'shape' && !!o.table;
}

/** The layout the table's drawer makes of `o` (undefined until the table kit is loaded). */
function tableLayoutOf(o: SlideObject): TableKit.TableLayout | undefined {
  if (!isTable(o) || !tableKit) return undefined;
  try {
    return tableKit.tableEditLayout(getMeasureCtx(), o);
  } catch {
    return undefined;
  }
}

/**
 * The height an object is drawn at: a table's rows grow with their text (`TableLayout.height`), so its node's
 * hit area, cache rect and Transformer use that; every other object its box's.
 */
export function drawnHeight(o: SlideObject): number {
  const l = tableLayoutOf(o);
  return l ? Math.max(o.box.h, l.height) : o.box.h;
}

/** The box an object is drawn in (a table's grown height): what the floating bar and the tools avoid. */
function drawnBox(o: SlideObject): Box {
  return isTable(o) ? { ...o.box, h: drawnHeight(o) } : o.box;
}

/** A table's cell under slide point (x, y), or -1 (no table kit yet, or outside the cells). */
function cellAt(o: SlideObject, x: number, y: number): number {
  const l = tableLayoutOf(o);
  return l && isTable(o) && tableKit ? tableKit.cellAtPoint(o, l, x, y) : -1;
}

/** Where a table's selected cell is drawn, in slide px: the floating bar keeps clear of it. */
function cellBoxOf(o: SlideObject, cell: number | undefined): Box | undefined {
  const l = cell === undefined ? undefined : tableLayoutOf(o);
  return l && isTable(o) && cell !== undefined ? tableKit?.cellRect(o, l, cell) : undefined;
}

/**
 * What the canvas edits for a target: a text object itself, or a table cell's edit view (its drawn text in slide
 * coordinates, `cellEditView`) with the cell's rect as the frame the pointer edits in.
 */
type EditTarget = { view: TextObject; target: TextTarget; frame: Box; locked: boolean };
function editTargetOf(
  objects: readonly SlideObject[],
  objectId: string | undefined,
  cell: number | undefined,
): EditTarget | undefined {
  const o = objectId ? objects.find((x) => x.id === objectId) : undefined;
  if (!o) return undefined;
  if (cell === undefined)
    return o.type === 'text'
      ? { view: o, target: { objectId: o.id }, frame: o.box, locked: isLocked(o) }
      : undefined;
  const l = tableLayoutOf(o);
  if (!l || !isTable(o) || !tableKit) return undefined;
  const view = tableKit.cellEditView(o, l, cell);
  const frame = tableKit.cellRect(o, l, cell);
  return view && frame ? { view, target: { objectId: o.id, cell }, frame, locked: isLocked(o) } : undefined;
}

/**
 * A table's box after a Transformer resize of its node (`node`: its position, the pivot at the box's centre,
 * and its scale): its width scaled, its height set from the drawn height `drawnH` scaled (a height drag sets
 * `box.h`; a drag of the width alone keeps it), unrotated in the editor (tables do not turn there; a stored
 * turn stays).
 */
export function tableBoxAfterTransform(
  o: Pick<SlideObject, 'box'>,
  drawnH: number,
  node: { x: number; y: number; scaleX: number; scaleY: number },
): Box {
  const b = o.box;
  const w = Math.max(8, Math.round(b.w * Math.abs(node.scaleX)));
  const h = Math.abs(node.scaleY - 1) < 1e-6 ? b.h : Math.max(8, Math.round(drawnH * Math.abs(node.scaleY)));
  return {
    x: Math.round(node.x - (b.w / 2) * node.scaleX),
    y: Math.round(node.y - (b.h / 2) * node.scaleY),
    w,
    h,
    rotation: b.rotation ?? 0,
  };
}

/**
 * Live slide-space bounding box of a single Konva node during an in-progress drag or transform (before
 * `dragEnd` / `transformEnd` commits to the store), used so DOM overlays (table rails, floating bar, touch
 * tools) move and resize in lockstep with the Konva node.
 */
export function liveNodeBox(
  o: SlideObject,
  drawnH: number,
  node: { x: number; y: number; scaleX: number; scaleY: number; rotation: number },
): Box {
  const b = o.box;
  const sx = node.scaleX;
  const sy = node.scaleY;
  const x0 = node.x - (b.w / 2) * sx;
  const x1 = node.x + (b.w / 2) * sx;
  const y0 = node.y - (b.h / 2) * sy;
  const y1 = node.y + (drawnH - b.h / 2) * sy;
  return {
    x: Math.min(x0, x1),
    y: Math.min(y0, y1),
    w: Math.max(8, b.w * Math.abs(sx)),
    h: Math.max(8, drawnH * Math.abs(sy)),
    rotation: isTable(o) ? (b.rotation ?? 0) : node.rotation,
  };
}
function useImageTick(): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    const fn = () => setN((x) => x + 1);
    imageListeners.add(fn);
    const fonts = typeof document !== 'undefined' ? document.fonts : undefined;
    fonts?.addEventListener?.('loadingdone', fn);
    // Canvas text resolves through the page's font resolver: redraw once its faces change.
    const offFonts = onFontsChanged(fn);
    // Judge-40 check gochk-1: a font's glyph outlines read: a text raster drawn before them is drawn again.
    const offOutlines = onOutlinesRead(fn);
    return () => {
      imageListeners.delete(fn);
      fonts?.removeEventListener?.('loadingdone', fn);
      offFonts();
      offOutlines();
    };
  }, []);
  return n;
}

// ---- text raster cache: the shared rasterizer into an offscreen canvas (WYSIWYG with outputs) ----
type TextRaster = { key: string; canvas: HTMLCanvasElement; density: number; margins: TextMargins };
const textCache = new WeakMap<TextObject, TextRaster>();
/** A rich object as its raster draws it: unrotated (Konva rotates the node), memoised per stored object. */
const unrotated = new WeakMap<TextObject, TextObject>();
function unrotatedFor(o: TextObject): TextObject {
  if (!o.box.rotation) return o;
  let localObj = unrotated.get(o);
  if (!localObj) {
    localObj = { ...o, box: { ...o.box, rotation: 0 } };
    unrotated.set(o, localObj);
  }
  return localObj;
}

let sharedMeasureCtx: CanvasRenderingContext2D | null = null;
function getMeasureCtx(): CanvasRenderingContext2D {
  if (!sharedMeasureCtx) {
    const c = document.createElement('canvas');
    c.width = 1;
    c.height = 1;
    sharedMeasureCtx = c.getContext('2d')!;
  }
  return sharedMeasureCtx;
}

function hitTestObjectOffset(o: TextObject, slideX: number, slideY: number): number {
  const pt = toLocalBoxPoint(o.box, slideX, slideY);
  const ctx = getMeasureCtx();
  if (isRichText(o)) {
    return hitTestText(ctx, unrotatedFor(o), o.box.x + pt.x, o.box.y + pt.y);
  }
  return hitTestText(ctx, { ...o, box: local(o.box) }, pt.x, pt.y);
}

function moveObjectCaretVertically(
  o: TextObject,
  offset: number,
  dir: -1 | 1,
  preferredX?: number,
): { offset: number; preferredX: number } {
  const ctx = getMeasureCtx();
  if (isRichText(o)) {
    return moveCaretVertically(ctx, unrotatedFor(o), offset, dir, preferredX);
  }
  return moveCaretVertically(ctx, { ...o, box: local(o.box) }, offset, dir, preferredX);
}

/**
 * The caret of text object `o` at `offset` in slide units, turned with its box: the point and height where an
 * input method's candidate window should open (the hidden backing text field sits there).
 */
export function caretOnSlide(o: TextObject, offset: number): { x: number; y: number; h: number } {
  const ctx = getMeasureCtx();
  const b = o.box;
  let lx: number;
  let ly: number;
  let h: number;
  if (isRichText(o)) {
    const c = caretPosition(ctx, unrotatedFor(o), offset);
    lx = c.x - b.x;
    ly = c.y - b.y;
    h = c.height;
  } else {
    const c = caretPosition(ctx, { ...o, box: local(b) }, offset);
    lx = c.x;
    ly = c.y;
    h = c.height;
  }
  const a = ((b.rotation ?? 0) * Math.PI) / 180;
  const dx = lx - b.w / 2;
  const dy = ly - b.h / 2;
  const x = b.x + b.w / 2 + dx * Math.cos(a) - dy * Math.sin(a);
  const y = b.y + b.h / 2 + dx * Math.sin(a) + dy * Math.cos(a);
  return Number.isFinite(x) && Number.isFinite(y)
    ? { x, y, h: Number.isFinite(h) ? h : 0 }
    : { x: b.x, y: b.y, h: 0 };
}

/** The typed line of `o`, unturned and from the corner of its box: where it starts and ends, and its top and height. */
function typedLine(o: TextObject): TypedLine {
  const flat = { ...o, box: { ...o.box, rotation: 0 } };
  const end = caretOnSlide(flat, o.text.length);
  return {
    from: caretOnSlide(flat, 0).x - o.box.x,
    to: end.x - o.box.x,
    top: end.y - o.box.y,
    h: end.h,
  };
}

/**
 * `o` drawn into its cached canvas: rich objects through the rich engine at `screen` density (stage scale ×
 * devicePixelRatio), legacy ones through drawText at 1:1 exactly as before (design/27 §6, §7.4).
 *
 * A rich object is drawn as itself (or one unrotated copy kept per object) under a translation, never as a
 * new object per raster: the engine memoises its clamp and layout by object identity, so a new density (a
 * window resize, a zoom) only paints again, and never lays out again on the main thread. While its words are
 * edited (`editing`) a box that clips its text shows it whole.
 */
function textCanvas(o: TextObject, tick: number, screen: number, editing = false): TextRaster {
  const painted = isRichText(o) ? unrotatedFor(o) : o;
  const f = textRasterFrame(painted, screen);
  const key = textRasterKey(o, tick, f.density, f.margins, editing);
  const hit = textCache.get(o);
  if (hit && hit.key === key) return hit;
  const c = hit?.canvas ?? document.createElement('canvas');
  c.width = f.width;
  c.height = f.height;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, c.width, c.height);
  paintTextRaster(ctx, painted, f, editing);
  const out = { key, canvas: c, density: f.density, margins: f.margins };
  textCache.set(o, out);
  return out;
}

/** A press this long (ms) on a group member under a finger selects that member alone (Alt-click by touch). */
const LONG_PRESS_MS = 500;
const CORNER_ANCHORS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];
const ALL_ANCHORS = [...CORNER_ANCHORS, 'top-center', 'middle-left', 'middle-right', 'bottom-center'];

/** Transformer anchors under a finger: what can be touched, px on screen (the stroke's reach comes on top). */
const TOUCH_ANCHOR = 30;
/** What is drawn of them: a dot, so the handles do not hide the words of a small box. */
const TOUCH_DOT = 12;
/** The rotate handle sits further out under a finger so it is not confused with the top-centre anchor. */
const TOUCH_ROTATE_OFFSET = 64;
const ROTATE_OFFSET = 50;
/**
 * Draws a resize anchor that the canvas's edge would clip inside it (`shiftsIntoView`). Only its offset
 * changes: Konva resizes from the anchor's position, which stays on the box's own corner or side.
 */
function anchorInView(anchor: Konva.Rect): void {
  const t = anchor.getParent() as Konva.Transformer | null;
  const stage = t?.getStage();
  const at = ALL_ANCHORS.findIndex((name) => anchor.hasName(name));
  if (!t || !stage || at < 0) return;
  // With nothing selected Konva parks the frame far off the canvas: its handles stay there.
  if (!t.nodes().length) return;
  const shown = t.enabledAnchors();
  if (!shown.includes(ALL_ANCHORS[at]!)) return;
  const [w, h] = [t.width(), t.height()];
  const rad = (t.rotation() * Math.PI) / 180;
  const [cos, sin] = [Math.cos(rad), Math.sin(rad)];
  const points = shown.map((name) => {
    const x = name.includes('left') ? 0 : name.includes('right') ? w : w / 2;
    const y = name.includes('top') ? 0 : name.includes('bottom') ? h : h / 2;
    return { x: t.x() + x * cos - y * sin, y: t.y() + x * sin + y * cos };
  });
  const half = t.anchorSize() / 2;
  const shifts = shiftsIntoView(points, { w: stage.width(), h: stage.height() }, half + 1, 10);
  const { x, y } = shifts[shown.indexOf(ALL_ANCHORS[at]!)]!;
  // The shift is on screen; the offset is in the anchor's own frame, turned with the box.
  anchor.offset({ x: half - (x * cos + y * sin), y: half - (y * cos - x * sin) });
}
function touchAnchor(anchor: Konva.Rect): void {
  anchorInView(anchor);
  anchor.hitStrokeWidth(18);
  anchor.hitFunc((ctx, shape) => {
    ctx.beginPath();
    // Round: a square's corner would reach over the first cell of a small table.
    ctx.arc(shape.width() / 2, shape.height() / 2, shape.width() / 2, 0, Math.PI * 2);
    ctx.closePath();
    ctx.fillStrokeShape(shape);
  });
  anchor.sceneFunc((ctx, shape) => {
    ctx.beginPath();
    ctx.arc(shape.width() / 2, shape.height() / 2, TOUCH_DOT / 2, 0, Math.PI * 2);
    ctx.closePath();
    ctx.fillStrokeShape(shape);
  });
}

function local(box: Box): Box {
  return { x: 0, y: 0, w: box.w, h: box.h, rotation: 0 };
}

/**
 * Whether `ctx` draws turned by `deg` (a node drawn live on the layer) rather than unturned (into its cache), read
 * from its transform's angle; false where it cannot tell (no `getTransform`).
 */
export function turnedContext(ctx: { getTransform?: () => DOMMatrix }, deg: number): boolean {
  if (!(Math.abs(deg % 360) > 0.01) || typeof ctx.getTransform !== 'function') return false;
  const m = ctx.getTransform();
  const at = (Math.atan2(m.b, m.a) * 180) / Math.PI;
  const off = ((((at - deg) % 360) + 540) % 360) - 180;
  return Math.abs(off) < 1;
}

/**
 * A picture without its inner shadow and reflection, for `objectReach` (which does not know these two B5 fields and
 * answers "unknown" for them): the inner shadow lies inside the box, and the reflection is added by `withReflection`
 * (deepen E: such a picture is cached, and drawn whole when the slide's budget draws its copy).
 */
function withoutPictureFx(o: SlideObject): SlideObject {
  if (o.type !== 'image' || (!('innerShadow' in o) && !('reflection' in o))) return o;
  const { innerShadow: _i, reflection: _r, ...rest } = o;
  return rest as SlideObject;
}

/**
 * `r` (box space, unturned) united with what a picture's reflection draws: the box mirrored about its bottom edge
 * (its top edge when flipped upside down), `dist` past it, `endPos` of its height, grown by the blur's reach, as
 * geom/cost.ts `effectArea` sizes the reflection's layer.
 */
function withReflection<R extends { x: number; y: number; w: number; h: number }>(r: R, o: SlideObject): R {
  if (o.type !== 'image' || !o.reflection) return r;
  const f = (v: unknown, hi: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.abs(v)) : 0;
  const w = Math.abs(o.box.w);
  const h = Math.abs(o.box.h);
  const reach = 3 * f(o.reflection.blur, 500) * STACK_BLUR_SIGMA + 4;
  const len = f(o.reflection.dist, 500) + f(o.reflection.endPos, 1) * h + reach;
  const [y0, y1] = o.flipV ? [-len, 0] : [h, h + len];
  const x0 = Math.min(r.x, -reach);
  const x1 = Math.max(r.x + r.w, w + reach);
  const top = Math.min(r.y, y0);
  const bottom = Math.max(r.y + r.h, y1);
  return { ...r, x: x0, y: top, w: x1 - x0, h: bottom - top };
}

/** The ▶ badge of an object that plays a video in its box (design/27 §7.4), in its bottom-left corner. */
export function drawPlayBadge(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const r = Math.max(8, Math.min(40, Math.min(w, h) * 0.12));
  const cx = Math.min(r * 1.4, w / 2);
  const cy = Math.max(h - r * 1.4, h / 2);
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.fillStyle = 'rgba(0, 0, 0, 0.6)';
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.35, cy - r * 0.5);
  ctx.lineTo(cx + r * 0.55, cy);
  ctx.lineTo(cx - r * 0.35, cy + r * 0.5);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/**
 * The lock badge of a locked object (PowerPoint art, SmartArt, table grids: move, resize, delete and z-order
 * only; design/27 §7.4, §11), in its top-right corner, `size` slide px (a constant size on screen).
 */
export function drawLockBadge(ctx: CanvasRenderingContext2D, w: number, size: number): void {
  const s = size;
  const x = w - s * 1.15;
  const y = s * 0.15;
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
  ctx.fillRect(x, y, s, s);
  // The padlock: a shackle over a body.
  ctx.strokeStyle = '#fcd34d';
  ctx.fillStyle = '#fcd34d';
  ctx.lineWidth = s * 0.1;
  ctx.beginPath();
  ctx.arc(x + s / 2, y + s * 0.42, s * 0.18, Math.PI, 0);
  ctx.stroke();
  ctx.fillRect(x + s * 0.24, y + s * 0.42, s * 0.52, s * 0.38);
  ctx.restore();
}

/** The canvas's handlers for one object node: selection, drags and transforms of the whole selection. */
type NodeHandlers = {
  press: (o: SlideObject, e: Konva.KonvaEventObject<Event>, kind: 'pointer' | 'mouse' | 'tap') => void;
  pressMove: (e: Konva.KonvaEventObject<Event>) => void;
  pressEnd: (e?: Konva.KonvaEventObject<Event>) => void;
  dragStart: (o: SlideObject, e: Konva.KonvaEventObject<DragEvent>) => void;
  dragMove: (o: SlideObject, e: Konva.KonvaEventObject<DragEvent>, others: Box[]) => void;
  dragEnd: (o: SlideObject, e: Konva.KonvaEventObject<DragEvent>) => void;
  transformEnd: (o: SlideObject, e: Konva.KonvaEventObject<Event>) => void;
};

/**
 * Device px a cached node may hold (its scene canvas): a node larger than this at the canvas's density is
 * drawn live instead (a full-slide shape at a large zoom on a 2x screen).
 */
export const NODE_CACHE_MAX_PX = 8_000_000;

/**
 * The rectangle a non-text object's node is cached over (Konva `cache()`, node-local logical px: the box at
 * the origin, unrotated, as its `sceneFunc` draws it): what its drawer can reach (`objectReach`: effects,
 * strokes, arrowheads, a geometry past its box) united with its hit area, a little margin for antialiasing.
 * Undefined when it is not to be cached: text (its raster is cached already, `textCanvas`), an object whose
 * reach the renderer does not know (fields it does not bound: it is drawn live, never clipped), or one past
 * `NODE_CACHE_MAX_PX` at `density`. `hitHeight` is the hit area's (a table's drawn height, `drawnHeight`).
 */
export function nodeCacheRect(
  o: SlideObject,
  drawAs: SlideObject | undefined,
  density: number,
  ctx?: Parameters<typeof objectReach>[0],
  hitHeight: number = o.box.h,
  effects: boolean = EFFECTS_EDIT_ON,
): { x: number; y: number; width: number; height: number } | undefined {
  if (o.type === 'text' || !(density > 0)) return undefined;
  const measure = ctx ?? (typeof document === 'undefined' ? undefined : getMeasureCtx());
  if (!measure) return undefined;
  const d = drawAs ?? o;
  const local = { ...d, box: { ...d.box, x: 0, y: 0, rotation: 0 } } as SlideObject;
  let r: ReturnType<typeof objectReach>;
  try {
    r = objectReach(measure, effects ? withoutPictureFx(local) : local, density);
  } catch {
    return undefined;
  }
  if (!r) return undefined;
  if (effects) r = withReflection(r, local);
  const w = o.box.w;
  const h = Math.max(hitHeight, 12);
  const x0 = Math.floor(Math.min(r.x, 0) - 2);
  const y0 = Math.floor(Math.min(r.y, 0) - 2);
  const x1 = Math.ceil(Math.max(r.x + r.w, w) + 2);
  const y1 = Math.ceil(Math.max(r.y + r.h, h) + 2);
  const width = x1 - x0;
  const height = y1 - y0;
  if (!(width > 0 && height > 0) || !Number.isFinite(width + height + x0 + y0)) return undefined;
  if (width * height * density * density > NODE_CACHE_MAX_PX) return undefined;
  return { x: x0, y: y0, width, height };
}

/** Run `f` when the page is idle (within 1 s), or 200 ms on where there is no requestIdleCallback; returns a cancel. */
function whenIdle(f: () => void): () => void {
  if (typeof requestIdleCallback === 'function') {
    const id = requestIdleCallback(f, { timeout: 1000 });
    return () => cancelIdleCallback(id);
  }
  const t = setTimeout(f, 200);
  return () => clearTimeout(t);
}

/** How long a node rests after its last change before it is cached again (a burst of changes draws it live). */
export const CACHE_SETTLE_MS = 250;

/**
 * Whether a node changed at `now` is in a burst of changes (the one before less than `CACHE_SETTLE_MS` ago): it is then
 * drawn live instead of cached again (ObjectNode). The first change after a rest caches it as before.
 */
export function nodeInBurst(lastChange: number, now: number): boolean {
  return lastChange > 0 && now - lastChange < CACHE_SETTLE_MS;
}

/**
 * The pointer from the slide's top left corner, in screen px over `scale`. The Stage is larger than the slide (the
 * work area around it) and offset by it; Konva's own pointer position is from the Stage's corner.
 */
function pointerOnSlide(
  stage: Konva.Stage | null | undefined,
  scale: number,
): { x: number; y: number } | undefined {
  const p = stage?.getPointerPosition();
  return p ? { x: (p.x - stage!.x()) / scale, y: (p.y - stage!.y()) / scale } : undefined;
}

function ObjectNode(props: {
  o: SlideObject;
  media: (id: string) => Media | undefined;
  others: Box[];
  tick: number;
  /** Device px per logical px on screen: the stage scale × devicePixelRatio. */
  density: number;
  /** Logical-to-screen scale (size.w / 1920), for converting stage pointer coordinates. */
  scale: number;
  /**
   * What the slide's drawing budget draws instead (`slideBudget`), as the outputs draw it; undefined where the
   * object is drawn whole (`useWholeDraw`, wholeDraw.ts).
   */
  drawAs?: SlideObject;
  /**
   * Device px per logical px the node is cached at: the canvas's `density`, but for a node drawn whole the
   * one it was drawn at, until its turn comes to draw it again at a new zoom (W8), so a resize does not draw
   * every whole object in one commit.
   */
  cacheDensity: number;
  /** The node is drawn whole: its cache is timed (`noteWholeDraw`). */
  whole: boolean;
  /** The height it is drawn at (`drawnHeight`: a table's grown rows): its hit area and Transformer frame. */
  height: number;
  readOnly: boolean;
  selected?: boolean;
  coarse?: boolean;
  /** The lock badge's size in slide px (constant on screen). */
  badge: number;
  on: NodeHandlers;
  onEditText?: () => void;
  onPickPicture?: (objectId: string) => void;
  onStartInlineEdit?: (id: string, range?: CanvasTextSelection, cell?: number) => void;
  isEditingInline?: boolean;
  /** The slide's plain background: a press on it is a press beside everything. */
  still?: boolean;
  /** 0.18 ES1: the slide's backdrop while a press on it starts a box select: not dragged itself. */
  marqueeFrom?: boolean;
  /**
   * Follow-up 0.17.0 item 1 (`BG_FIXED_ON`): a fixed background (`objectHit` 'empty'), no hit target: the node does
   * not listen (Konva runs none of its handlers and it is not in the hit graph) and is not draggable, so a press on it
   * reaches the `bg` rect under it (`pressEmpty`), and the cursor stays the arrow.
   */
  fixed?: boolean;
  /**
   * Follow-up 0.17.0 item 2 (`OBJECT_LOCK_ON`): a user-locked object, or a member of a group with one (`heldIds`):
   * selectable, but not dragged.
   */
  held?: boolean;
  registerNode: (id: string, n: Konva.Shape | null) => void;
  /**
   * close-016 ed2-rebuild (`EDIT_LAYER_ON` only): told after a commit that changed what the node draws (its object,
   * what it draws instead, its cache or its density), so a snapshot of it is not used (editLayerDraw.ts).
   */
  onDrawn?: (id: string) => void;
}) {
  const { o, tick, on } = props;
  const b = o.box;
  const node = useRef<Konva.Shape | null>(null);
  // A turned object's shadow as its node's cache draws it (`inNodeFrame`; with E's switch off, 0.14.0's drawing).
  const fx = useEditorTools().effects;
  const fo = fx ? inNodeFrame(o) : o;
  const fd = fx && props.drawAs ? inNodeFrame(props.drawAs) : props.drawAs;
  // A non-text object is drawn once into a cached bitmap at the canvas's density, so a redraw of the objects
  // layer (a keystroke in a text box, a drag) copies it instead of drawing it again (a gradient, a blurred
  // shadow, a table, a decoration); it is drawn again only when it, its picture or geometry file, the fonts
  // or the density change (design/15 "Canvas drawing"). The density is `cacheDensity` (the scale and the badge's
  // size are read when it is drawn: both follow the density, so one dependency stands for the three).
  // While the object changes frame after frame (typing in a chart's grid, a slider dragged), each new cache
  // allocated its canvases again and drew its hit canvas again (§4.10, d2-UX: about 4 ms a frame for a chart): in such
  // a burst the node is drawn live, and cached again once it has rested `CACHE_SETTLE_MS` (the `settled` turn).
  const changedAt = useRef(0);
  const [settled, setSettled] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: tick and media change what sceneFunc draws; `settled` caches after a burst
  useLayoutEffect(() => {
    const n = node.current;
    if (!n) return;
    const rect = nodeCacheRect(fo, fd, props.cacheDensity, undefined, props.height, fx);
    if (!rect) {
      if (n.isCached()) n.clearCache();
      return;
    }
    const now = performance.now();
    const hot = !props.whole && nodeInBurst(changedAt.current, now);
    changedAt.current = now;
    if (hot) {
      if (n.isCached()) n.clearCache();
      const t = setTimeout(() => setSettled((k) => k + 1), CACHE_SETTLE_MS);
      return () => clearTimeout(t);
    }
    const from = props.whole ? performance.now() : 0;
    // Over the rectangle with its corner on the device pixel grid, so the copy onto the layer is not resampled.
    n.cache({
      ...alignCacheRect(rect, b, props.cacheDensity),
      pixelRatio: props.cacheDensity,
      hitCanvasPixelRatio: Math.min(1, props.scale),
    });
    if (props.whole) noteWholeDraw(o.id, performance.now() - from);
  }, [fo, fd, props.cacheDensity, props.media, props.height, tick, settled]);
  const { onDrawn } = props;
  // biome-ignore lint/correctness/useExhaustiveDependencies: every input sceneFunc and the cache above read
  useLayoutEffect(() => {
    onDrawn?.(o.id);
  }, [
    o,
    props.drawAs,
    props.density,
    props.cacheDensity,
    props.badge,
    props.isEditingInline,
    props.media,
    props.height,
    tick,
    settled,
    onDrawn,
  ]);
  return (
    <Shape
      ref={(n) => {
        node.current = n;
        props.registerNode(o.id, n);
      }}
      x={b.x + b.w / 2}
      y={b.y + b.h / 2}
      width={b.w}
      // The drawn height (a table's rows grow with their text): the Transformer's frame. The pivot stays the
      // box's centre, where every drawer turns the object.
      height={props.height}
      offsetX={b.w / 2}
      offsetY={b.h / 2}
      rotation={b.rotation ?? 0}
      draggable={
        !props.readOnly && !props.isEditingInline && !props.marqueeFrom && !props.fixed && !props.held
      }
      listening={!props.fixed && !props.still}
      perfectDrawEnabled={false}
      sceneFunc={(context) => {
        const ctx = context._context as CanvasRenderingContext2D;
        readGeomOf(o);
        loadDrawerOf(o);
        // Into the node's cache (unturned: the canvas turns the bitmap) the shadow is turned back; drawn live (no
        // cache rect: an effect whose reach the renderer does not bound) the context is turned already and the
        // drawers cast it on the slide's axes themselves.
        const cached = !turnedContext(ctx, b.rotation ?? 0);
        const so = cached ? fo : o;
        const d = (cached ? fd : props.drawAs) ?? so;
        if (o.type === 'text') {
          // B3 WordArt: a warped text is drawn flat while its words are edited (the caret follows the flat layout).
          const t = textCanvas(
            flatWhileEditing(o, !!props.isEditingInline),
            tick,
            props.density,
            !!props.isEditingInline,
          );
          ctx.drawImage(
            t.canvas,
            -t.margins.l,
            -t.margins.t,
            t.canvas.width / t.density,
            t.canvas.height / t.density,
          );
        } else if (o.type === 'image') {
          const img = imageFor(stillHash(props.media(o.mediaId)));
          // Flips and the mask as every drawer applies them (design/27 §3.1); what the slide's drawing budget
          // draws instead when it is past the budget (`drawAs`).
          if (img)
            drawImageFit(
              ctx,
              img,
              local(b),
              1,
              o.fit,
              o.opacity,
              o.radius,
              o.crop,
              undefined,
              d.type === 'image' ? d : so.type === 'image' ? so : o,
            );
          else {
            ctx.fillStyle = '#333';
            ctx.fillRect(0, 0, b.w, b.h);
          }
          if (o.play) drawPlayBadge(ctx, b.w, b.h);
        } else drawObject(ctx, { ...d, box: local(b) }, 1);
        if (o.locked) drawLockBadge(ctx, b.w, Math.min(props.badge, Math.abs(b.w) / 2, Math.abs(b.h) / 2));
      }}
      hitFunc={(context, shape) => {
        context.beginPath();
        context.rect(0, 0, b.w, Math.max(props.height, 12));
        context.closePath();
        context.fillStrokeShape(shape);
      }}
      onMouseDown={(e) => on.press(o, e, 'mouse')}
      onPointerDown={(e) => on.press(o, e, 'pointer')}
      onTap={(e) => on.press(o, e, 'tap')}
      onPointerMove={on.pressMove}
      onPointerUp={on.pressEnd}
      onPointerCancel={on.pressEnd}
      onDblClick={(e) => {
        e.cancelBubble = true;
        // Two clicks on the canvas, not one on each side of a press on the panel (doublePress.ts).
        if (!canvasPresses.isDouble()) return;
        if (!props.readOnly && isPictureFrame(o)) props.onPickPicture?.(o.id);
        if (!props.readOnly && o.type === 'text' && !props.coarse && props.selected) {
          const pos = pointerOnSlide(e.target.getStage(), props.scale);
          const idx = pos ? hitTestObjectOffset(o, pos.x, pos.y) : o.text.length;
          props.onStartInlineEdit?.(o.id, { start: idx, end: idx, caret: idx });
        }
        // A chart's data, the one thing there is to type into it.
        if (!props.readOnly && isEditableChart(o) && !props.coarse && props.selected) openChartGrid(o.id);
        // A table's cell: double-click edits it, the caret where the click landed (design/15 "Table editing").
        if (!props.readOnly && isTable(o) && !isLocked(o) && !props.coarse && props.selected) {
          const pos = pointerOnSlide(e.target.getStage(), props.scale);
          const x = pos ? pos.x : Number.NaN;
          const y = pos ? pos.y : Number.NaN;
          const cell = cellAt(o, x, y);
          const t = cell >= 0 ? editTargetOf([o], o.id, cell) : undefined;
          if (t) {
            const idx = hitTestObjectOffset(t.view, x, y);
            props.onStartInlineEdit?.(o.id, { start: idx, end: idx, caret: idx }, cell);
          }
        }
      }}
      onDblTap={(e) => {
        e.cancelBubble = true;
        if (!canvasPresses.isDouble()) return;
        // A table: the cell under the finger is the one its panel edits.
        if (isTable(o)) {
          const pos = pointerOnSlide(e.target.getStage(), props.scale);
          const cell = pos ? cellAt(o, pos.x, pos.y) : -1;
          if (cell >= 0) selectCell(o.id, cell);
        }
        if (!props.readOnly && isEditableChart(o)) openChartGrid(o.id);
        else props.onEditText?.();
      }}
      onDragStart={(e) => on.dragStart(o, e)}
      onDragMove={(e) => on.dragMove(o, e, props.others)}
      onDragEnd={(e) => on.dragEnd(o, e)}
      onTransformEnd={(e) => on.transformEnd(o, e)}
    />
  );
}

/** The padlock badge's size on screen (px), and its hit target's under a coarse pointer. */
export const USER_LOCK_BADGE_PX = 20;
export const USER_LOCK_BADGE_TOUCH_PX = 44;

/**
 * Follow-up 0.17.0 item 2 (`OBJECT_LOCK_ON`): the padlock badge of a user-locked object, drawn on the handles (never
 * in the object's cache, unlike the amber `drawLockBadge` of imported art): a closed padlock for Lock, with a small
 * move-arrows mark for Lock position only. 20 screen px at the node's origin (the object's top-left corner).
 */
export function drawUserLockBadge(
  ctx: CanvasRenderingContext2D,
  b: Pick<LockBadge, 'lock'>,
  scale: number,
): void {
  const s = USER_LOCK_BADGE_PX / scale;
  ctx.save();
  ctx.fillStyle = 'rgba(17, 24, 39, 0.85)';
  ctx.beginPath();
  ctx.roundRect(0, 0, s, s, s * 0.25);
  ctx.fill();
  ctx.strokeStyle = '#fff';
  ctx.fillStyle = '#fff';
  ctx.lineWidth = s * 0.09;
  // The shackle and the body.
  ctx.beginPath();
  ctx.arc(s * 0.5, s * 0.42, s * 0.17, Math.PI, 0);
  ctx.stroke();
  ctx.fillRect(s * 0.28, s * 0.42, s * 0.44, s * 0.36);
  if (b.lock === 'position') {
    // Move arrows: a small cross in the body.
    ctx.strokeStyle = 'rgba(17, 24, 39, 0.95)';
    ctx.lineWidth = s * 0.06;
    ctx.beginPath();
    ctx.moveTo(s * 0.34, s * 0.6);
    ctx.lineTo(s * 0.66, s * 0.6);
    ctx.moveTo(s * 0.5, s * 0.46);
    ctx.lineTo(s * 0.5, s * 0.74);
    ctx.stroke();
  }
  ctx.restore();
}

/** The accessible name of a badge's button. */
export function userLockBadgeName(b: Pick<LockBadge, 'lock' | 'background'>): string {
  if (b.background) return 'Unlock background';
  return b.lock === 'position' ? 'Unlock position' : 'Unlock';
}

/** A badge's hit target over the stage: a click or a tap unlocks the object (one undo step) and selects it. */
function UserLockBadgeButton({
  b,
  scale,
  coarse,
  disabled,
  stage,
}: {
  b: LockBadge;
  scale: number;
  coarse: boolean;
  disabled: boolean;
  stage: { w: number; h: number };
}) {
  const hit = coarse ? USER_LOCK_BADGE_TOUCH_PX : USER_LOCK_BADGE_PX;
  const pad = (hit - USER_LOCK_BADGE_PX) / 2;
  const left = Math.max(0, Math.min(stage.w - hit, b.x * scale - pad));
  const top = Math.max(0, Math.min(stage.h - hit, b.y * scale - pad));
  return (
    <button
      type="button"
      className="ed-user-lock-badge"
      data-user-lock-badge={b.lock}
      aria-label={userLockBadgeName(b)}
      title="Locked: click to unlock"
      disabled={disabled}
      style={{
        position: 'absolute',
        left,
        top,
        width: hit,
        height: hit,
        padding: 0,
        border: 0,
        background: 'transparent',
        cursor: 'pointer',
      }}
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        if (b.background) unlockBackground();
        else unlockObject(b.id);
      }}
    />
  );
}

const isEditableChart = (o: SlideObject): boolean => o.type === 'shape' && !!o.chart && !isLocked(o);

/** The inline editor's caret blink (ms per phase). */
const CARET_BLINK_MS = 530;

type MarqueeFeed = (drag: MarqueeDrag | undefined) => void;

/**
 * 0.18 ES1 (`MARQUEE_ON`), deepen 2: the box select's dashed box, in its place among the handles. SlideCanvas feeds
 * it each pointer move (`feed`); only this component re-renders, and react-konva redraws its layer, so a drag over
 * a slide of many objects no longer re-renders the canvas and every object node per move.
 */
function MarqueeBox(props: { feed: RefObject<MarqueeFeed | undefined>; scale: number }) {
  const [drag, setDrag] = useState<MarqueeDrag | undefined>(undefined);
  const { feed, scale } = props;
  useLayoutEffect(() => {
    const f = feed as { current: MarqueeFeed | undefined };
    f.current = setDrag;
    return () => {
      if (f.current === setDrag) f.current = undefined;
    };
  }, [feed]);
  const shown = drag ? marqueeBox(drag, scale) : undefined;
  if (!shown) return null;
  return <SeenRect name="marquee" box={marqueeRectAttrs(shown)} scale={scale} fill="rgba(59,130,246,0.08)" />;
}

/**
 * The text editing overlay (design/15 "Canvas drawing"): the selection highlight and the blinking caret of
 * the text box being edited (or a selection in the selected box), on a Konva layer of its own that takes no
 * pointer events. Its blink re-renders and redraws only this layer, never SlideCanvas or the slide's
 * objects (before, every 530 ms blink re-rendered the canvas and redrew every object). It draws in its
 * object's node's frame, so it follows a drag or a transform (`overlayFollow` redraws it then).
 */
function TextEditingOverlay(props: {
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
            if (isRichText(o)) {
              ctx.translate(-b.x, -b.y);
              drawTextEditingOverlay(ctx, unrotatedFor(o), overlay);
            } else drawTextEditingOverlay(ctx, { ...o, box: local(b) }, overlay);
            ctx.restore();
          }}
        />
      )}
    </Layer>
  );
}

/** What the slide's layout shows on it: a picture under the slide's own objects, out of the pointer's way. */
function LayoutArt(props: {
  art: readonly SlideObject[];
  media: (id: string) => Media | undefined;
  tick: number;
  density: number;
  budget: ReturnType<typeof slideBudget>;
  /** Told when what is drawn may have changed, so the edit layer's snapshot of it is not used. */
  onDrawn: () => void;
}) {
  const { art, tick, density, onDrawn } = props;
  // biome-ignore lint/correctness/useExhaustiveDependencies: what the drawing depends on
  useEffect(onDrawn, [art, tick, density, onDrawn]);
  return (
    <Shape
      name="layout-art"
      listening={false}
      perfectDrawEnabled={false}
      sceneFunc={(context) => {
        const ctx = context._context as CanvasRenderingContext2D;
        for (const o of props.art) {
          readGeomOf(o);
          loadDrawerOf(o);
          const b = o.box;
          ctx.save();
          ctx.translate(b.x + b.w / 2, b.y + b.h / 2);
          ctx.rotate(((b.rotation ?? 0) * Math.PI) / 180);
          ctx.translate(-b.w / 2, -b.h / 2);
          if (o.type === 'text') {
            const t = textCanvas(o, props.tick, props.density);
            ctx.drawImage(
              t.canvas,
              -t.margins.l,
              -t.margins.t,
              t.canvas.width / t.density,
              t.canvas.height / t.density,
            );
          } else if (o.type === 'image') {
            const img = imageFor(stillHash(props.media(o.mediaId)));
            if (img) drawImageFit(ctx, img, local(b), 1, o.fit, o.opacity, o.radius, o.crop, undefined, o);
          } else drawObject(ctx, { ...o, box: local(b) }, 1);
          ctx.restore();
        }
      }}
    />
  );
}

/** The deck's own guide lines: dragged to move, off the slide to remove. */
function DeckGuideLines({
  guides,
  scale,
  around,
  onChange,
}: {
  guides: Guides;
  scale: number;
  /** Where the slide is on the Stage (screen px). */
  around: { x: number; y: number };
  onChange?: (g: Guides) => void;
}) {
  const line = (axis: 'x' | 'y', at: number, i: number) => {
    const max = axis === 'x' ? LOGICAL_WIDTH : LOGICAL_HEIGHT;
    return (
      <Line
        key={`${axis}${i}`}
        name="deck-guide"
        x={axis === 'x' ? at : 0}
        y={axis === 'y' ? at : 0}
        points={axis === 'x' ? [0, 0, 0, LOGICAL_HEIGHT] : [0, 0, LOGICAL_WIDTH, 0]}
        stroke="#0891b2"
        strokeWidth={1.5 / scale}
        hitStrokeWidth={10 / scale}
        dash={[8 / scale, 5 / scale]}
        listening={!!onChange}
        draggable={!!onChange}
        dragBoundFunc={(p) => (axis === 'x' ? { x: p.x, y: around.y } : { x: around.x, y: p.y })}
        onMouseEnter={(e) => {
          const c = e.target.getStage()?.container();
          if (c) c.style.cursor = axis === 'x' ? 'ew-resize' : 'ns-resize';
        }}
        onMouseLeave={(e) => {
          const c = e.target.getStage()?.container();
          if (c) c.style.cursor = '';
        }}
        onDragEnd={(e) => {
          e.cancelBubble = true;
          const to = Math.round(axis === 'x' ? e.target.x() : e.target.y());
          const rest = guides[axis].filter((_, k) => k !== i);
          const gone = to <= 0 || to >= max;
          e.target.position(axis === 'x' ? { x: at, y: 0 } : { x: 0, y: at });
          onChange?.({ ...guides, [axis]: gone ? rest : guides[axis].map((v, k) => (k === i ? to : v)) });
        }}
      />
    );
  };
  return (
    <>
      {guides.x.map((v, i) => line('x', v, i))}
      {guides.y.map((v, i) => line('y', v, i))}
    </>
  );
}

const guideBoxes = (g: Guides | undefined): Box[] =>
  g
    ? [
        ...g.x.map((x) => ({ x, y: Number.NEGATIVE_INFINITY, w: 0, h: 0, rotation: 0 })),
        ...g.y.map((y) => ({ x: Number.NEGATIVE_INFINITY, y, w: 0, h: 0, rotation: 0 })),
      ]
    : [];

/** A red wave under each misspelled word, but for the one being typed. */
function SpellingMarks(props: {
  objects: readonly SlideObject[];
  mistakes: ReadonlyMap<string, readonly Word[]>;
  scale: number;
  nodes: Map<string, Konva.Shape>;
  /** Changes when a font arrives and the words move. */
  tick: number;
}) {
  const typing = useEditor((s) => s.inlineEditingId);
  const caret = useEditor((s) => s.textRange.caret);
  return (
    <Layer name="spelling" scaleX={props.scale} scaleY={props.scale} listening={false}>
      {props.objects.map((o) => {
        const words = props.mistakes
          .get(o.id)
          ?.filter((w) => !(typing === o.id && w.start <= caret && caret <= w.end));
        if (o.type !== 'text' || !words?.length) return null;
        return (
          <Shape
            key={o.id}
            name="spelling-mark"
            listening={false}
            perfectDrawEnabled={false}
            sceneFunc={(context) => {
              // While it is dragged the marks wait where the words will be.
              if (props.nodes.get(o.id)?.isDragging()) return;
              const ctx = context._context as CanvasRenderingContext2D;
              const b = o.box;
              ctx.save();
              ctx.translate(b.x + b.w / 2, b.y + b.h / 2);
              ctx.rotate(((b.rotation ?? 0) * Math.PI) / 180);
              ctx.translate(-b.w / 2, -b.h / 2);
              const rich = isRichText(o);
              if (rich) ctx.translate(-b.x, -b.y);
              const flat = rich ? unrotatedFor(o) : { ...o, box: local(b) };
              const step = 3 / props.scale;
              ctx.strokeStyle = '#e02424';
              ctx.lineWidth = 1.6 / props.scale;
              ctx.beginPath();
              for (const w of words)
                for (const r of selectionRects(ctx, flat, w.start, w.end)) {
                  const y = r.y + r.h - 2 / props.scale;
                  ctx.moveTo(r.x, y);
                  for (let x = r.x + step, up = true; x <= r.x + r.w; x += step, up = !up)
                    ctx.lineTo(x, up ? y - step * 0.8 : y);
                }
              ctx.stroke();
              ctx.restore();
            }}
          />
        );
      })}
    </Layer>
  );
}

/**
 * The canvas's size in its pane (CSS px), its scale (CSS px per logical px) and its density (device px per logical
 * px): the slide fitted in the pane less its margins, times the zoom. Undefined before the pane is measured: the
 * canvas mounts no object node until then, so none is cached at a guessed size. It started from a 984 x 580 guess
 * and its ResizeObserver's report came a frame or more later: every node was cached twice at the open, the second
 * time within `CACHE_SETTLE_MS` of the first, which `nodeInBurst` reads as a burst, so the nodes were drawn live
 * until they rested (PR 69's CI: e2e/editor-whole.spec.ts (F), 3 of the slide's 13 nodes cached).
 */
export function canvasFit(
  pane: { w: number; h: number } | undefined,
  coarse: boolean,
  zoom: 'fit' | number | undefined,
  dpr: number,
): { w: number; h: number; scale: number; density: number } | undefined {
  if (!pane) return undefined;
  // Under a finger the slide keeps all the size it can: a smaller table's cells go under its handles.
  const margin = coarse ? 24 : 64;
  const fitScale = Math.min((pane.w - margin) / LOGICAL_WIDTH, (pane.h - margin) / LOGICAL_HEIGHT);
  const zoomMul = zoom && zoom !== 'fit' ? zoom : 1;
  const w = Math.max(160, LOGICAL_WIDTH * fitScale * zoomMul);
  const h = Math.max(90, LOGICAL_HEIGHT * fitScale * zoomMul);
  const scale = w / LOGICAL_WIDTH;
  return { w, h, scale, density: scale * dpr };
}

/**
 * The work area: how far the canvas goes past the slide on each side (whole CSS px), to the pane's edges, so that
 * objects and handles off the slide are drawn and take the pointer.
 */
export function workArea(
  pane: { w: number; h: number },
  size: { w: number; h: number },
): { x: number; y: number } {
  return {
    x: Math.max(0, Math.floor((pane.w - size.w) / 2)),
    y: Math.max(0, Math.floor((pane.h - size.h) / 2)),
  };
}

/** How much of an object is taken away where it lies off the slide (the outputs do not show it there). */
const OFF_SLIDE_FADE = 0.5;
/** The glow around what lies off the slide (a shadow on a light page): how far it reaches (CSS px). */
const OFF_SLIDE_GLOW = 4;
/** Its colour, how far down it falls (CSS px), and the strength of each copy of its outer and inner ring (before the fade). */
const GLOW_ON_DARK = { color: 'rgb(226, 232, 240)', down: 0, outer: 0.08, inner: 0.28 };
const SHADOW_ON_LIGHT = { color: 'rgb(15, 23, 42)', down: 2, outer: 0.07, inner: 0.15 };

/** Whether the page behind `el` is light: the first background under it that is not clear. */
export function onLightPage(el: Element | null): boolean {
  for (let e = el; e; e = e.parentElement) {
    const [r, g, b, a = 1] = (getComputedStyle(e).backgroundColor.match(/[\d.]+/g) ?? []).map(Number);
    if (r === undefined || a === 0) continue;
    return 0.299 * r + 0.587 * g! + 0.114 * b! > 128;
  }
  return false;
}

/**
 * Fades what the objects layer has drawn off the slide, so the page behind shows through, and draws a glow (on
 * a light page a shadow) around its very shape (its letters, a cut-out picture's edge), so dark words are read on the dark page and light ones
 * on a light page. The layer holds the objects alone, on nothing: its own alpha is their shape. The slide itself is
 * untouched, and with nothing off it no glow is made. It reads the nodes as it draws, so it follows a drag.
 */
function OffSlide(props: {
  around: { x: number; y: number };
  scale: number;
  objects: readonly SlideObject[];
  nodes: Map<string, Konva.Shape>;
}) {
  const { scale, objects, nodes } = props;
  const [x, y] = [props.around.x / scale, props.around.y / scale];
  if (!(x > 0 || y > 0)) return null;
  /** The part of the slide's plane the objects off it reach (their words past the box too); undefined: none is off. */
  const reach = () => {
    let r: { x0: number; y0: number; x1: number; y1: number } | undefined;
    for (const o of objects) {
      const n = nodes.get(o.id);
      if (!n) continue;
      const t = n.getTransform();
      const at = (l: number, up: number, right: number, down: number) => {
        const ps = [
          t.point({ x: -l, y: -up }),
          t.point({ x: n.width() + right, y: -up }),
          t.point({ x: n.width() + right, y: n.height() + down }),
          t.point({ x: -l, y: n.height() + down }),
        ];
        const [xs, ys] = [ps.map((p) => p.x), ps.map((p) => p.y)];
        return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
      };
      const b = at(0, 0, 0, 0);
      // A box on the slide's very edge (a full-slide picture) is not off it.
      if (b.x0 >= -1 && b.y0 >= -1 && b.x1 <= LOGICAL_WIDTH + 1 && b.y1 <= LOGICAL_HEIGHT + 1) continue;
      const m = o.type === 'text' ? textCache.get(o)?.margins : undefined;
      const c = m ? at(m.l, m.t, m.r, m.b) : at(40, 40, 40, 40);
      r = r
        ? {
            x0: Math.min(r.x0, c.x0),
            y0: Math.min(r.y0, c.y0),
            x1: Math.max(r.x1, c.x1),
            y1: Math.max(r.y1, c.y1),
          }
        : c;
    }
    return r;
  };
  return (
    <Shape
      name="off-slide"
      listening={false}
      sceneFunc={(context, shape) => {
        const ctx = context._context as CanvasRenderingContext2D;
        // The pane, not the slide's own element: that one is black behind the slide.
        const page = shape.getStage()?.container().closest('.canvasbox') ?? null;
        const off = reach();
        const glow = off && glowOf(ctx, scale, off, onLightPage(page));
        ctx.save();
        if (glow) {
          // Behind the shapes, before the fade: they cover it at their own sharpness (painted over them, the coarser
          // glow lay on thin letters).
          ctx.save();
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.globalCompositeOperation = 'destination-over';
          ctx.drawImage(glow.canvas, 0, 0, glow.sw, glow.sh, glow.x, glow.y, glow.w, glow.h);
          ctx.restore();
        }
        ctx.globalCompositeOperation = 'destination-out';
        ctx.globalAlpha = OFF_SLIDE_FADE;
        // Four plain strips around the slide: a clip to them took several times as long without a GPU.
        ctx.fillRect(-x, -y, LOGICAL_WIDTH + 2 * x, y);
        ctx.fillRect(-x, LOGICAL_HEIGHT, LOGICAL_WIDTH + 2 * x, y);
        ctx.fillRect(-x, 0, x, LOGICAL_HEIGHT);
        ctx.fillRect(LOGICAL_WIDTH, 0, x, LOGICAL_HEIGHT);
        ctx.restore();
      }}
    />
  );
}

/** A scratch canvas of its own per use, at least `w` x `h` and clear there. */
const glowScratch: Partial<Record<'shape' | 'glow', HTMLCanvasElement>> = {};
function scratchOf(use: 'shape' | 'glow', w: number, h: number): CanvasRenderingContext2D | null {
  glowScratch[use] ??= document.createElement('canvas');
  const c = glowScratch[use];
  // Only ever grown: a drag changes the size on every frame.
  if (c.width < w) c.width = w;
  if (c.height < h) c.height = h;
  const g = c.getContext('2d');
  g?.setTransform(1, 0, 0, 1, 0, 0);
  if (g) g.globalCompositeOperation = 'source-over';
  g?.clearRect(0, 0, w, h);
  return g;
}

/**
 * The glow around what is drawn off the slide on `ctx`'s canvas, a pixel of it to a CSS px. Copies of the shapes set
 * around them, not a canvas shadow: that took over a second a draw without a GPU, and this is drawn on each frame
 * of a drag.
 */
function glowOf(
  ctx: CanvasRenderingContext2D,
  scale: number,
  off: { x0: number; y0: number; x1: number; y1: number },
  light: boolean,
):
  | { canvas: HTMLCanvasElement; sw: number; sh: number; x: number; y: number; w: number; h: number }
  | undefined {
  const m = ctx.getTransform();
  // Device px to a CSS px, and the part of the canvas to do, in device px (whole CSS px wide and high).
  const d = m.a / scale;
  const pad = OFF_SLIDE_GLOW + SHADOW_ON_LIGHT.down + 2;
  const x = Math.max(0, Math.floor(off.x0 * m.a + m.e - pad * d));
  const y = Math.max(0, Math.floor(off.y0 * m.d + m.f - pad * d));
  const sw = Math.ceil((Math.min(ctx.canvas.width, off.x1 * m.a + m.e + pad * d) - x) / d);
  const sh = Math.ceil((Math.min(ctx.canvas.height, off.y1 * m.d + m.f + pad * d) - y) / d);
  if (!(sw > 0 && sh > 0)) return undefined;
  const [w, h] = [sw * d, sh * d];
  const shape = scratchOf('shape', sw, sh);
  const glow = scratchOf('glow', sw, sh);
  if (!shape || !glow) return undefined;
  shape.drawImage(ctx.canvas, x, y, w, h, 0, 0, sw, sh);
  // Off the slide only: a full-slide picture's edge does not glow, and no glow falls on the slide.
  // Whole pixels, one past its edge: a pixel half on the slide holds what is on it.
  const [left, top] = [Math.floor((m.e - x) / d) - 1, Math.floor((m.f - y) / d) - 1];
  const clearSlide = (g: CanvasRenderingContext2D) =>
    g.clearRect(left, top, Math.ceil(LOGICAL_WIDTH * scale) + 3, Math.ceil(LOGICAL_HEIGHT * scale) + 3);
  clearSlide(shape);
  const look = light ? SHADOW_ON_LIGHT : GLOW_ON_DARK;
  for (const [r, alpha] of [
    [OFF_SLIDE_GLOW, look.outer],
    [OFF_SLIDE_GLOW / 2, look.inner],
  ] as const) {
    glow.globalAlpha = alpha;
    // Whole pixels: a copy between them is much slower without a GPU.
    const q = Math.round(r * 0.7);
    for (const [dx, dy] of [
      [r, 0],
      [q, q],
      [0, r],
      [-q, q],
      [-r, 0],
      [-q, -q],
      [0, -r],
      [q, -q],
    ] as const)
      glow.drawImage(shape.canvas, 0, 0, sw, sh, dx, dy + look.down, sw, sh);
  }
  glow.globalAlpha = 1;
  glow.globalCompositeOperation = 'source-in';
  glow.fillStyle = look.color;
  glow.fillRect(0, 0, sw, sh);
  clearSlide(glow);
  return { canvas: glow.canvas, sw, sh, x, y, w, h };
}

/** What the canvas lays itself out for until its pane is measured (no object node is mounted meanwhile). */
const PANE_BEFORE_MEASURE = { w: 984, h: 580 };

/**
 * An element's size, kept by a ResizeObserver from when it mounts (a callback ref): read when it changes, not
 * on every render of its parent (#24's floating bar was measured by a layout effect with no dependencies, a
 * layout read on every render, the caret's blink included).
 */
function useMeasuredSize(initial: { w: number; h: number }) {
  const [size, setSize] = useState(initial);
  const ro = useRef<ResizeObserver | null>(null);
  const ref = useCallback((el: HTMLElement | null) => {
    ro.current?.disconnect();
    ro.current = null;
    if (!el) return;
    const read = () => {
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      setSize((s) => (s.w === w && s.h === h ? s : { w, h }));
    };
    read();
    if (typeof ResizeObserver === 'undefined') return;
    ro.current = new ResizeObserver(read);
    ro.current.observe(el);
  }, []);
  useEffect(() => () => ro.current?.disconnect(), []);
  return [ref, size] as const;
}

/** The 1920x1080 slide canvas, scaled to fit, with selection, transforms and snapping guides. */
export function SlideCanvas(props: {
  slide: Slide;
  backgroundMediaId?: string;
  media: (id: string) => Media | undefined;
  readOnly: boolean;
  /** Double-tap on a text box (touch): edit its text. */
  onEditText?: (objectId: string) => void;
  /** Touch: tools for the selected object, floated just above or below it (objectToolsSpot). */
  objectTools?: ReactNode;
  /** Desktop / Proposal B: rich contextual formatting bar floated above or below the selected object. */
  floatingBar?: ReactNode;
  /** Optional stage zoom multiplier (`'fit'` or e.g. `0.5`, `0.75`, `1`). */
  zoom?: 'fit' | number;
  /** Optional top-right pane region occupied by a non-modal floating tool (e.g. `Find and replace`). */
  avoidTopRight?: { w: number; h: number };
  /** True when an external inspector panel (`ObjectPanel`) is already mounting `#ordo-text-editor`. */
  hasExternalTextEditor?: boolean;
  /** The deck's area of an imported deck that is not 16:9 (`source.native.slideRect`): the 4:3 guide. */
  slideRect?: SlideRect;
  /** Desktop right-click context menu on the slide canvas or an object. */
  onCanvasContextMenu?: (e: React.MouseEvent<HTMLDivElement>) => void;
  /** Decks: what the slide's layout shows on it, drawn over its first `at` objects and never selected. */
  dressing?: { art: readonly SlideObject[]; at: number };
  /** The number the slide shows, for the boxes that keep it. */
  number: number;
  /** Decks: the deck's own guide lines; `onGuides` stores moved ones. */
  deckGuides?: Guides;
  onGuides?: (g: Guides) => void;
  /** Decks: picture files dropped on the slide, at a place on it. */
  /** Decks: chooses the picture for an empty picture place. */
  onPickPicture?: (objectId: string) => void;
  onDropFiles?: (files: File[], at: { x: number; y: number }) => void;
  /** Decks: misspelled words are marked. */
  spelling?: boolean;
  /** A press on nothing: what lies behind the objects may be meant (a countdown, design/38). */
  onEmpty?: () => void;
  /** What lies behind the objects is chosen: the slide has a frame. */
  emptyChosen?: boolean;
  /** Drawn over the slide, in its size on the screen. */
  over?: (size: { w: number; h: number }) => ReactNode;
  /** Decks: the open deck, for the Bible verse tools of its boxes (design/33). */
  verses?: Presentation;
}) {
  const box = useRef<HTMLDivElement>(null);
  const coarse = useCoarsePointer();
  // Undefined until measured (`canvasFit`): no object node mounts before.
  const [measuredPane, setPane] = useState<{ w: number; h: number } | undefined>(undefined);
  const pane = measuredPane ?? PANE_BEFORE_MEASURE;
  const [bar, barSize] = useMeasuredSize({ w: 480, h: 52 });
  const [fbar, fbarSize] = useMeasuredSize({ w: 540, h: 34 });
  const objectIds = useEditor((s) => s.objectIds);
  const guides = useEditor((s) => s.guides);
  const tick = useImageTick();
  const nodes = useRef(new Map<string, Konva.Shape>());
  const tr = useRef<Konva.Transformer>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    // The observer's first report, not a read now: the commit that mounts the canvas is not the page's layout yet
    // (the toolbar's Insert island folds its entries in its own layout effect, after this one is run, and the
    // toolbar went from two rows to one: a pane 36 px taller). The first report comes once that has settled,
    // before the first paint.
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      setPane((p) => (p && p.w === r.width && p.h === r.height ? p : { w: r.width, h: r.height }));
    });
    ro.observe(el);
    // Pinch on the canvas is suppressed, not turned into an editor zoom: the slide is already fitted to the
    // pane, every edit is in slide units with numeric fields and the nudge toolbar for fine work, and a
    // two-finger gesture landing on an object must not also move or resize it. `touch-action: none` on the
    // box (styles.css) keeps Safari from scrolling or zooming the page; its proprietary gesture events and
    // multi-finger touchmoves are cancelled too for older iPadOS versions that ignore touch-action for pinch.
    const stop = (e: Event) => e.preventDefault();
    const multi = (e: TouchEvent) => {
      if (e.touches.length > 1) e.preventDefault();
    };
    el.addEventListener('gesturestart', stop);
    el.addEventListener('gesturechange', stop);
    el.addEventListener('touchmove', multi, { passive: false });
    return () => {
      ro.disconnect();
      el.removeEventListener('gesturestart', stop);
      el.removeEventListener('gesturechange', stop);
      el.removeEventListener('touchmove', multi);
    };
  }, []);
  const dpr = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1;
  const measured = measuredPane !== undefined;
  const fit = canvasFit(pane, coarse, props.zoom, dpr)!;
  const size = { w: fit.w, h: fit.h };
  const scale = fit.scale;
  const around = workArea(pane, size);
  const density = fit.density;
  const { slide } = props;
  // What the screens draw (design/27 §5): the slide's picture, then its objects (on a slide set to show its
  // PowerPoint picture, only the ones added in ordo, which are all the canvas can select).
  // Track I's hover preview (§4.3): drawn in place of the stored object, before the budget; never stored.
  const preview = useEditor((s) => s.previewOverride);
  /** With what its layout draws on it: what the empty boxes lie on. */
  const asShown = useMemo((): Slide => {
    const d = props.dressing;
    if (!d?.art.length) return slide;
    return { ...slide, objects: [...slide.objects.slice(0, d.at), ...d.art, ...slide.objects.slice(d.at)] };
  }, [slide, props.dressing]);
  const stored = useMemo(() => canvasContent(slide, props.media, preview), [slide, props.media, preview]);
  const typingIn = useEditor((s) => s.inlineEditingId);
  // A box that keeps the slide's number shows it; what it stores while it is typed in, or is in a ready-made picture.
  const drawn = useMemo(() => {
    if (props.slide.prerender) return stored;
    const objects = stored.objects.map((o) => (o.id === typingIn ? o : numbered(o, props.number)));
    return objects.some((o, i) => o !== stored.objects[i]) ? { ...stored, objects } : stored;
  }, [stored, typingIn, props.number, props.slide.prerender]);
  /** Where place `i` of the text a box shows is in the text it stores. */
  const inStored = (id: string, i: number): number => {
    const o = stored.objects.find((x) => x.id === id);
    return o && !drawn.objects.includes(o) ? storedOffset(o, props.number, i) : i;
  };
  // The selection (design/27 §11 item 5): every selected object the canvas draws, in z order. The
  // Transformer spans them all (one node per member), so a drag or a transform moves the group as one.
  const selected = useMemo(() => {
    const ids = new Set(objectIds);
    return drawn.objects.filter((o) => ids.has(o.id));
  }, [drawn.objects, objectIds]);
  // Follow-up 0.17.0 item 2 (`OBJECT_LOCK_ON`): the objects a lock keeps in place (`heldIds`): not dragged, and the
  // Transformer spans only the others of a mixed selection. Empty with the switch off.
  const lockOn = useEditorTools().objectLock;
  const held = useMemo(
    () =>
      heldIds(
        drawn.objects,
        drawn.objects.map((o) => o.id),
        { objectLock: lockOn },
      ),
    [drawn.objects, lockOn],
  );
  // A selection the lock keeps whole in place shows its frame with no handles.
  const heldSel = selected.length > 0 && selected.every((o) => held.has(o.id));
  // The padlock badges (clickable, editor only) and what the adjust handles may change: not a Lock.
  // A fixed background (BG_FIXED_ON) has none: a press on its corner is a press on empty space (item 1).
  const bgFixedOn = useEditorTools().bgFixed;
  const badges = useMemo(
    () => lockBadges(drawn.objects, { objectLock: lockOn, bgFixed: bgFixedOn }),
    [drawn.objects, lockOn, bgFixedOn],
  );
  const adjustable = useMemo(
    () =>
      lockOn ? drawn.objects.filter((o) => userLockOf(o, { objectLock: true }) !== 'all') : drawn.objects,
    [drawn.objects, lockOn],
  );
  const lockedSel = selected.some(isLocked);
  const mistakes = useSpelling(drawn.objects, !!props.spelling);
  const { decks } = useAppMode();
  const painting = usePaint((s) => !!s.paint);
  const [dropping, setDropping] = useState(false);
  // Tables do not turn in the editor (PowerPoint does not turn them; a stored turn is kept and drawn).
  const tableSel = selected.some(isTable);
  // The table kit loads with the first table on a slide (its cells' layout and edit views).
  useEffect(() => {
    if (drawn.objects.some(isTable)) void loadTableKit();
  }, [drawn.objects]);
  // 0.18 ES4 (`GROUP_SCALE_ON`): a whole group (2+ members of one group) resizes from its corners only, keeping
  // its aspect, and its content scales with it; a temporary multi-selection keeps 0.15.0's free resize.
  const groupScale = useEditorTools().groupScale;
  const wholeGroup =
    groupScale &&
    selected.length > 1 &&
    selected[0]!.origin?.group !== undefined &&
    selected.every((o) => o.origin?.group === selected[0]!.origin?.group) &&
    groupMembers({ objects: drawn.objects }, selected[0]!.id).length === selected.length;
  // A locked art picture alone keeps its aspect: corner anchors only.
  const aspect = (selected.length === 1 && keepsAspect(selected[0]!)) || wholeGroup;
  // Past the slide's drawing budget, stored geometries draw as their legacy shapes and effects are left out,
  // as on the outputs (worked out again when a geometry file arrives: `tick`).
  // biome-ignore lint/correctness/useExhaustiveDependencies: tick changes when a geometry file is read
  const budget = useMemo(() => slideBudget(drawn.objects), [drawn.objects, tick]);
  // ed1 EP-1/EP-2 (EDIT_LAYER_ON), rebuilt in close-016 ed2-rebuild: while objects are in an edit burst, the objects
  // layer draws the objects under and over the burst from two snapshots and the burst's objects (and the handles)
  // live (editLayerDraw.ts). The React tree is the one of the switch off: no object moves between layers, so none
  // is remounted entering or leaving a burst. Off: no snapshots (0.15.0).
  const editLayerOn = useEditorOptions().editLayer;
  const bursts = useRef<BurstTracker | null>(null);
  let hot: ReadonlySet<string> = new Set();
  if (editLayerOn) {
    bursts.current ??= new BurstTracker();
    hot = bursts.current.update(drawn.objects, performance.now());
  }
  // The burst run: the objects in burst (with the selection), and those between them in z order.
  const editIds = editLayerOn ? splitEditLayer(drawn.objects, hot, objectIds).edit.map((o) => o.id) : [];
  const objectsLayer = useRef<Konva.Layer | null>(null);
  const split = useRef<SplitDraw | null>(null);
  const splitIds = useRef<ReadonlySet<string>>(new Set());
  // The burst settled (no change for CACHE_SETTLE_MS): the layer drawn whole again, without a React render of the
  // canvas (its scheduler task was the settle's extra cost: 2-10 ms measured; the edited node re-caches itself,
  // ObjectNode). The tracker reads the burst as over at the next render.
  // While no burst is on: the snapshots the selection's first burst will use, drawn when the editor is idle (so that
  // burst's first frame copies them instead of drawing every other object), with the ids whose drawing does not make
  // them stale (the selection's run). Asked again after a selection change, a burst, or another object drawn anew.
  const latest = useRef({ ids: objectIds, objects: drawn.objects });
  latest.current = { ids: objectIds, objects: drawn.objects };
  const prebuiltIds = useRef<ReadonlySet<string>>(new Set());
  const prebuildAsked = useRef(false);
  const askPrebuild = useCallback(() => {
    if (prebuildAsked.current) return;
    prebuildAsked.current = true;
    whenIdle(() => {
      prebuildAsked.current = false;
      const s = split.current;
      if (!s || splitIds.current.size > 0) return;
      const { ids, objects } = latest.current;
      const run = new Set(splitEditLayer(objects, new Set(ids), ids).edit.map((o) => o.id));
      prebuiltIds.current = run;
      s.prebuild(run, new Set(objects.map((o) => o.id)), (id) => nodes.current.get(id));
    });
  }, []);
  const endBurst = useCallback(() => {
    const s = split.current;
    if (!s || splitIds.current.size === 0) return;
    splitIds.current = new Set();
    s.setBurst(undefined, new Set(), () => undefined);
    objectsLayer.current?.batchDraw();
    // Made again for the next burst if the canvas changed size meanwhile.
    whenIdle(() => {
      if (split.current === s) s.prepare();
    });
    askPrebuild();
  }, [askPrebuild]);
  const settleAt = bursts.current?.settleAt();
  useEffect(() => {
    if (settleAt === undefined) return;
    const t = setTimeout(endBurst, Math.max(0, settleAt - performance.now()) + 1);
    return () => clearTimeout(t);
  }, [settleAt, endBurst]);
  useLayoutEffect(() => {
    const layer = objectsLayer.current;
    if (!editLayerOn || !measured || !layer) return;
    const s = new SplitDraw(
      layer as unknown as SplitLayer,
      splitDeps(() => tr.current),
    );
    split.current = s;
    // The snapshot canvases made while the editor is idle, not in a burst's first frame.
    const idle = whenIdle(() => s.prepare());
    askPrebuild();
    return () => {
      idle();
      s.dispose();
      if (split.current === s) split.current = null;
      layer.batchDraw();
    };
  }, [editLayerOn, measured, askPrebuild]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new selection asks for its snapshots
  useEffect(() => {
    if (split.current) askPrebuild();
  }, [objectIds, askPrebuild]);
  // After each commit (the nodes are mounted): the burst run, every object, their nodes; none (a burst over before
  // its settle timer, a selection change): as at the settle.
  useLayoutEffect(() => {
    const s = split.current;
    if (!s) return;
    if (editIds.length === 0) {
      endBurst();
      return;
    }
    splitIds.current = new Set(editIds);
    s.setBurst(splitIds.current, new Set(drawn.objects.map((o) => o.id)), (id) => nodes.current.get(id));
  });
  // An object outside the burst run (or, between bursts, outside the selection's run) drawn anew (ObjectNode
  // `onDrawn`): the snapshots are stale; between bursts they are drawn again when idle.
  const onDrawn = useCallback(
    (id: string) => {
      const inBurst = splitIds.current.size > 0;
      if ((inBurst ? splitIds.current : prebuiltIds.current).has(id)) return;
      split.current?.invalidate();
      if (!inBurst) askPrebuild();
    },
    [askPrebuild],
  );
  const artDrawn = useCallback(() => onDrawn('layout-art'), [onDrawn]);
  const renderNode = (o: SlideObject) => {
    const isInline = inlineEditingId === o.id;
    const isPrimarySelected = selectedId === o.id && selectedCount === 1;
    return (
      <ObjectNode
        key={o.id}
        o={o}
        media={props.media}
        others={othersFor(o.id)}
        tick={tick}
        density={density}
        scale={scale}
        drawAs={whole.drawAs(o)}
        cacheDensity={whole.density(o)}
        whole={whole.isWhole(o)}
        height={drawnHeight(o)}
        readOnly={props.readOnly}
        selected={isPrimarySelected}
        coarse={coarse}
        badge={22 / scale}
        on={on}
        isEditingInline={isInline}
        marqueeFrom={hitOf(o) === 'backdrop' && !objectIds.includes(o.id)}
        fixed={hitOf(o) === 'empty'}
        held={held.has(o.id)}
        still={decks && isDeckBackdrop(props.slide, o)}
        onStartInlineEdit={(id, range, cell) => {
          // Where the click fell in the words shown; what is typed in is the stored text.
          const at = range && cell === undefined ? inStored(id, range.caret) : undefined;
          startInlineEditing(id, at === undefined ? range : { start: at, end: at, caret: at }, cell);
        }}
        onPickPicture={fillableFrame(o, { objectLock: lockOn }) ? props.onPickPicture : undefined}
        onEditText={
          (o.type === 'text' || isTable(o)) && !props.readOnly && props.onEditText
            ? () => props.onEditText?.(o.id)
            : undefined
        }
        registerNode={(id, n) => {
          if (n) nodes.current.set(id, n);
          else nodes.current.delete(id);
        }}
        onDrawn={editLayerOn ? onDrawn : undefined}
      />
    );
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-attach the transformer when the slide re-renders, and once the nodes mount (`measured`)
  useEffect(() => {
    const t = tr.current;
    if (!t) return;
    // Follow-up 0.17.0 item 2: only the members a lock does not hold, or the frame of a wholly held selection.
    const free = objectIds.filter((id) => !held.has(id));
    const ns = props.readOnly
      ? []
      : (free.length ? free : objectIds)
          .map((id) => nodes.current.get(id))
          .filter((n): n is Konva.Shape => !!n);
    t.nodes(ns);
    t.getLayer()?.batchDraw();
  }, [objectIds, slide, props.readOnly, measured, held]);
  const [liveBox, setLiveBox] = useState<Box | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset any in-flight live preview box when selection changes
  useEffect(() => {
    setLiveBox(null);
  }, [objectIds]);
  const restBox = selected.length > 1 ? groupBox(selected) : selected[0] && drawnBox(selected[0]);
  const selBox = liveBox ?? restBox;
  // A long press under a finger (Alt-click's touch equivalent) is pending. `at`: the press event's own time.
  const press = useRef<
    { timer: ReturnType<typeof setTimeout>; x: number; y: number; at: number } | undefined
  >(undefined);
  // The long press just made, until its finger moves off or lifts: the object it picked and the selection before it.
  const picked = useRef<
    { x: number; y: number; at: number; id: string; ids: string[]; primary: string | undefined } | undefined
  >(undefined);
  const endPress = () => {
    if (press.current) clearTimeout(press.current.timer);
    press.current = undefined;
  };
  // The timer can fire before a busy page is given the finger's lift or move. Made sooner than the hold by its own
  // time, it was a tap or a drag: the selection from before is back.
  const checkPicked = (e: Event, movedTo?: { clientX: number; clientY: number }) => {
    const p = picked.current;
    if (!p || (movedTo && Math.hypot(movedTo.clientX - p.x, movedTo.clientY - p.y) <= 10)) return;
    picked.current = undefined;
    if (!(e.timeStamp - p.at < LONG_PRESS_MS)) return;
    const st = useEditor.getState();
    if (st.objectIds.length === 1 && st.objectIds[0] === p.id) selectObjects(p.ids, p.primary);
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: clear a pending long press on unmount only
  useEffect(() => endPress, []);
  // A drag of a multi-object selection: the node under the pointer leads; the members' start positions.
  const drag = useRef<{ leader: string; from: Map<string, { x: number; y: number }>; box: Box } | undefined>(
    undefined,
  );
  // The group box when a transform of a multi-object selection started (Konva's own measure of it).
  const transformFrom = useRef<Box | undefined>(undefined);
  const inGroup = (id: string) => {
    const st = useEditor.getState();
    return st.objectIds.length > 1 && st.objectIds.includes(id);
  };
  // 0.18 ES3 (`GROUP_INSIDE_ON`): the press a release may narrow to one member (click again, `releaseSelection`).
  const groupInside = useEditorTools().groupInside;
  const release = useRef<
    | { id: string; before: string[]; x: number; y: number; alt: boolean; shift: boolean; moved: boolean }
    | undefined
  >(undefined);
  const on: NodeHandlers = {
    press(o, e, kind) {
      const ev = e.evt as MouseEvent;
      if (usePaint.getState().paint && ev.button !== 2) {
        // One press is a pointer event and a mouse event: the look goes on once, the choice stays.
        if (kind === 'pointer') paintOn(o.id);
        return;
      }
      const mods = { alt: !!ev.altKey, shift: !!ev.shiftKey };
      // Follow-up 0.17.0 item 1: a fixed background is no hit target (its node does not listen); never selected here.
      const hit = hitOf(o);
      if (hit === 'empty') return;
      // 0.18 ES1: a press on the slide's backdrop object starts a box select, as empty space does.
      if (hit === 'backdrop' && !mods.alt && !useEditor.getState().objectIds.includes(o.id)) {
        const touchPress = kind === 'pointer' && (e.evt as PointerEvent).pointerType === 'touch';
        if (kind === 'mouse' || touchPress)
          pressEmpty(e as Konva.KonvaEventObject<MouseEvent>, touchPress, () => selectObjects([o.id], o.id));
        return;
      }
      if (kind === 'pointer') {
        picked.current = undefined;
        const pe = e.evt as PointerEvent;
        release.current =
          groupInside && pe.button === 0
            ? {
                id: o.id,
                before: [...useEditor.getState().objectIds],
                x: pe.clientX,
                y: pe.clientY,
                alt: mods.alt,
                shift: mods.shift,
                moved: false,
              }
            : undefined;
      }
      // Shift toggles, so it acts once per press: on its pointer event (a mouse press fires mousedown too).
      if (mods.shift && kind !== 'pointer') return;
      const st = useEditor.getState();
      const isRightClick = ev.button === 2;
      // Right-clicking an object already inside a multi-selection keeps the whole multi-selection intact.
      if (isRightClick && st.objectIds.length > 1 && st.objectIds.includes(o.id)) return;
      // A press on the table already selected alone selects the cell under it (or Shift+Click extends cellRange).
      if (
        kind === 'pointer' &&
        !mods.alt &&
        (!mods.shift || st.cell !== undefined) &&
        isTable(o) &&
        st.objectId === o.id &&
        st.objectIds.length === 1
      ) {
        // Right-clicking while a multi-cell range is selected keeps the range for Merge/Copy/Clear actions.
        if (isRightClick && st.cellRange) return;
        const pos = pointerOnSlide(e.target.getStage(), scale);
        if (pos) void pressTable(o, pos.x, pos.y, mods.shift);
        return;
      }
      const sel = clickSelection(
        { objects: drawn.objects },
        { ids: st.objectIds, primary: st.objectId },
        o.id,
        mods,
      );
      if (!sel) selectObject(undefined);
      else if (
        sel.primary !== st.objectId ||
        sel.ids.length !== st.objectIds.length ||
        sel.ids.some((id, i) => id !== st.objectIds[i])
      )
        selectObjects(sel.ids, sel.primary);
      const pe = e.evt as PointerEvent;
      if (
        kind === 'pointer' &&
        pe.pointerType === 'touch' &&
        !mods.alt &&
        groupMembers({ objects: drawn.objects }, o.id).length > 1
      ) {
        endPress();
        const at = { x: pe.clientX, y: pe.clientY, at: pe.timeStamp };
        press.current = {
          ...at,
          timer: setTimeout(() => {
            press.current = undefined;
            const was = useEditor.getState();
            picked.current = { ...at, id: o.id, ids: [...was.objectIds], primary: was.objectId };
            selectObjects([o.id], o.id);
          }, LONG_PRESS_MS),
        };
      }
    },
    pressMove(e) {
      const p = press.current;
      const pe = e.evt as PointerEvent;
      checkPicked(pe, pe);
      if (p && Math.hypot(pe.clientX - p.x, pe.clientY - p.y) > 10) endPress();
      const r = release.current;
      if (r && Math.hypot(pe.clientX - r.x, pe.clientY - r.y) > (pe.pointerType === 'touch' ? 10 : 4))
        r.moved = true;
    },
    pressEnd(e) {
      endPress();
      if (e) checkPicked(e.evt);
      const r = release.current;
      release.current = undefined;
      if (!r || e?.type === 'pointercancel') return;
      const sel = releaseSelection({ objects: drawn.objects }, { ids: r.before }, r.id, r);
      if (sel) selectObjects(sel.ids, sel.primary);
    },
    dragStart(o, e) {
      endPress();
      // A drag starts within a few pixels, before the finger has moved off by `checkPicked`'s measure.
      checkPicked(e.evt);
      if (release.current) release.current.moved = true;
      if (!inGroup(o.id)) return;
      const d = drag.current;
      if (d && nodes.current.get(d.leader)?.isDragging()) return;
      const ids = useEditor.getState().objectIds;
      const from = new Map<string, { x: number; y: number }>();
      for (const id of ids) {
        const n = nodes.current.get(id);
        if (n) from.set(id, n.position());
      }
      const box = groupBox(drawn.objects.filter((x) => from.has(x.id)));
      drag.current = box ? { leader: o.id, from, box } : undefined;
    },
    dragMove(o, e, others) {
      const n = e.target;
      if (inGroup(o.id)) {
        const d = drag.current;
        if (!d || d.leader !== o.id) return;
        // The group box snaps as one; every member keeps its place in it.
        const p0 = d.from.get(o.id)!;
        const moved = { ...d.box, x: d.box.x + n.x() - p0.x, y: d.box.y + n.y() - p0.y };
        const rest = [
          ...drawn.objects.filter((x) => !d.from.has(x.id)).map((x) => x.box),
          ...guideBoxes(props.deckGuides),
        ];
        const snapped = snapBox(moved, rest, 10);
        const dx = snapped.x - d.box.x;
        const dy = snapped.y - d.box.y;
        for (const [id, q] of d.from) {
          const m = nodes.current.get(id);
          // The others follow once they drag (the Transformer starts them on the first move, by this delta).
          if (m && (id === o.id || m.isDragging())) m.position({ x: q.x + dx, y: q.y + dy });
        }
        useEditor.setState({ guides: snapped.guides });
        overlayFollow();
        return;
      }
      const b = o.box;
      const snapped = snapBox(
        { x: n.x() - b.w / 2, y: n.y() - b.h / 2, w: b.w, h: b.h, rotation: 0 },
        [...others, ...guideBoxes(props.deckGuides)],
        10,
      );
      n.position({ x: snapped.x + b.w / 2, y: snapped.y + b.h / 2 });
      useEditor.setState({ guides: snapped.guides });
      overlayFollow();
    },
    dragEnd(o, e) {
      setLiveBox(null);
      const n = e.target;
      if (inGroup(o.id)) {
        const d = drag.current;
        if (!d || d.leader !== o.id) return;
        drag.current = undefined;
        useEditor.setState({ guides: { x: [], y: [] } });
        const p0 = d.from.get(o.id)!;
        const dx = Math.round(n.x() - p0.x);
        const dy = Math.round(n.y() - p0.y);
        if (dx || dy) dragSelection(dx, dy);
        else for (const [id, q] of d.from) nodes.current.get(id)?.position(q);
        return;
      }
      const b = o.box;
      useEditor.setState({ guides: { x: [], y: [] } });
      const x = Math.round(n.x() - b.w / 2);
      const y = Math.round(n.y() - b.h / 2);
      if (x === b.x && y === b.y) return;
      change((p) => updateObject(p, slide.id, o.id, (ob) => ({ ...ob, box: { ...ob.box, x, y } })));
    },
    transformEnd(o, e) {
      // A multi-object selection is transformed as one by the Transformer's own end (below), unless a lock left the
      // Transformer this one node of it (follow-up 0.17.0 item 2): then it is this object's own box update.
      if (inGroup(o.id) && (tr.current?.nodes().length ?? 0) > 1) return;
      setLiveBox(null);
      const n = e.target;
      if (isTable(o)) {
        // A height drag sets box.h from the drawn height (rows a table made in ordo grows by its text); a
        // fixed row it squashes gets back what its text needs (updateObject -> tableFit.ts). Tables do not turn.
        const box = tableBoxAfterTransform(o, drawnHeight(o), {
          x: n.x(),
          y: n.y(),
          scaleX: n.scaleX(),
          scaleY: n.scaleY(),
        });
        n.scaleX(1);
        n.scaleY(1);
        n.rotation(o.box.rotation ?? 0);
        change((p) => updateObject(p, slide.id, o.id, (ob) => ({ ...ob, box })));
        return;
      }
      let w = Math.max(8, Math.round(n.width() * n.scaleX()));
      let h = Math.max(8, Math.round(n.height() * n.scaleY()));
      if (keepsAspect(o) && o.box.w > 0 && o.box.h > 0) {
        const k = (Math.abs(n.scaleX()) + Math.abs(n.scaleY())) / 2;
        w = Math.max(8, Math.round(o.box.w * k));
        h = Math.max(8, Math.round(o.box.h * k));
      }
      n.scaleX(1);
      n.scaleY(1);
      const box: Box = {
        x: Math.round(n.x() - w / 2),
        y: Math.round(n.y() - h / 2),
        w,
        h,
        // A locked object does not turn (move, resize, delete and z-order only).
        rotation: isLocked(o) ? (o.box.rotation ?? 0) : Math.round(n.rotation() * 10) / 10,
      };
      change((p) => updateObject(p, slide.id, o.id, (ob) => ({ ...ob, box })));
    },
  };
  /** The Transformer's box over a multi-object selection, as a slide Box (`boxFromCorner`). */
  const trBox = (t: Konva.Transformer) =>
    boxFromCorner(
      {
        x: t.x() - around.x,
        y: t.y() - around.y,
        width: t.width(),
        height: t.height(),
        rotation: t.rotation(),
      },
      scale,
    );
  // From the box at rest: the handle never changes sides under the pointer that is dragging it.
  const rotateOffset = coarse ? TOUCH_ROTATE_OFFSET : ROTATE_OFFSET;
  // In the work area's own frame: the handle has the whole pane, not the slide alone.
  const rotater = restBox
    ? rotaterSpot(
        { ...restBox, x: restBox.x + around.x / scale, y: restBox.y + around.y / scale },
        scale,
        rotateOffset,
        LOGICAL_WIDTH + (2 * around.x) / scale,
        LOGICAL_HEIGHT + (2 * around.y) / scale,
      )
    : { angle: 0, offset: rotateOffset };
  const showTools = !!props.objectTools && !!selBox;
  const showFloatingBar = !!props.floatingBar && !!selBox;
  const toolsAt =
    showTools && selBox
      ? objectToolsSpot(
          selBox,
          scale,
          { x: (pane.w - size.w) / 2, y: (pane.h - size.h) / 2 },
          pane,
          barSize,
          { angle: rotater.angle, reach: rotater.offset < 0 ? 0 : rotater.offset + TOUCH_ANCHOR / 2 },
        )
      : undefined;
  const bg = imageFor(stillHash(props.backgroundMediaId ? props.media(props.backgroundMediaId) : undefined));
  const picture = imageFor(drawn.pictureHash);
  // The background layer's drawing, the same function while its pictures are (§4.10, d2-UX): a new function each
  // render made react-konva redraw that layer on every edit (a slider step, a keystroke), a whole canvas of work
  // whose pixels had not changed.
  const drawBackground = useCallback(
    (context: Konva.Context) => {
      const ctx = context._context as CanvasRenderingContext2D;
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);
      const full = { x: 0, y: 0, w: LOGICAL_WIDTH, h: LOGICAL_HEIGHT, rotation: 0 };
      if (bg) drawImageFit(ctx, bg, full, 1, 'cover');
      if (picture) drawImageFit(ctx, picture, full, 1, 'contain');
    },
    [bg, picture],
  );
  const inlineEditingId = useEditor((s) => s.inlineEditingId);
  const selectedId = useEditor((s) => s.objectId);
  const selectedCount = useEditor((s) => s.objectIds.length);
  // The one selected text box, whose verse or typed reference has its own tools (design/33).
  const verseBox =
    props.verses && !props.readOnly && selectedCount === 1
      ? slide.objects.find((o): o is TextObject => o.id === selectedId && o.type === 'text' && !o.locked)
      : undefined;
  const inlineEditingCell = useEditor((s) => s.inlineEditingCell);
  const selectedCell = useEditor((s) => s.cell);
  const selectedCellRange = useEditor((s) => s.cellRange);
  const tableHandles = useEditorTools().tableHandles;
  const selectedTable =
    // 0.18 ET2 (`TABLE_HANDLES_ON`): the handles show under a finger too.
    (!coarse || tableHandles) &&
    !props.readOnly &&
    !inlineEditingId &&
    selected.length === 1 &&
    isTable(selected[0]) &&
    !isLocked(selected[0])
      ? selected[0]
      : undefined;
  const selectedTableLayout = selectedTable ? tableLayoutOf(selectedTable) : undefined;
  // What the editor draws whole where that budget would draw the lighter copy: in idle time, the selected
  // object at once, never while a service is live (wholeDraw.ts, design/15 "Canvas drawing").
  const whole = useWholeDraw(drawn.objects, budget, {
    selectedId,
    density,
    coarse,
    slideId: wholeSlideKey(useEditor.getState().id, slide.id),
    cacheRect: (o, d) => nodeCacheRect(o, undefined, d, undefined, drawnHeight(o)),
  });
  // What is edited inline: a text box, or a table's cell as its edit view (design/15 "Table editing").
  const editing = inlineEditingId
    ? editTargetOf(drawn.objects, inlineEditingId, inlineEditingCell)
    : undefined;
  const editingObj = editing?.view;
  const floatingAt =
    showFloatingBar && selBox
      ? floatingBarSpot(
          selBox,
          scale,
          { x: (pane.w - size.w) / 2, y: (pane.h - size.h) / 2, w: size.w, h: size.h },
          pane,
          fbarSize,
          {
            hasRotateHandle: !lockedSel && !tableSel,
            rotater,
            avoidInsideTop: !!editingObj || (selected.length === 1 && isTable(selected[0]!)),
            clearOf:
              selected.length === 1 ? cellBoxOf(selected[0]!, inlineEditingCell ?? selectedCell) : undefined,
            avoidTopRight: props.avoidTopRight,
            around: selectedTable ? TABLE_RAILS : undefined,
          },
        )
      : undefined;
  // The hidden backing field's text: what is edited, else the selected text box or table cell.
  const backing =
    editing ?? (selectedCount === 1 ? editTargetOf(stored.objects, selectedId, selectedCell) : undefined);
  // Inline editing ended (Escape, a click away): the hidden backing field gives the keys back to the slide.
  // A layout effect: done with the commit that ends editing, before the next key can arrive.
  const wasEditing = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    const was = wasEditing.current;
    wasEditing.current = inlineEditingId;
    if (was && !inlineEditingId) releaseBackingField();
  }, [inlineEditingId]);
  // The editing overlay's layer: redrawn by itself (the caret's blink, a selection), and with the objects
  // when one of them moves under it (a drag, a transform). Also keeps DOM overlays (table rails, floating
  // bar, touch tools) synced in real time with the Konva node's live transform.
  const overlay = useRef<Konva.Layer>(null);
  const overlayFollow = () => {
    overlay.current?.batchDraw();
    if (selected.length === 1) {
      const o = selected[0]!;
      const n = nodes.current.get(o.id);
      if (n) {
        setLiveBox(
          liveNodeBox(o, drawnHeight(o), {
            x: n.x(),
            y: n.y(),
            scaleX: n.scaleX(),
            scaleY: n.scaleY(),
            rotation: n.rotation(),
          }),
        );
      }
    }
  };

  // 'Compare with PowerPoint' (PptxSlideCard): the PowerPoint picture over the slide, to compare; it takes the pointer.
  const originalId = useOriginalOver(slide);
  const original = originalId ? imageFor(stillHash(props.media(originalId))) : undefined;
  const othersFor = useMemo(
    () => (id: string) => drawn.objects.filter((o) => o.id !== id).map((o) => o.box),
    [drawn.objects],
  );
  const stageContainerRef = useRef<HTMLDivElement>(null);
  const slideAt = (e: { clientX: number; clientY: number }) => {
    const r = stageContainerRef.current?.getBoundingClientRect();
    return r ? { x: (e.clientX - r.left) / scale, y: (e.clientY - r.top) / scale } : { x: 960, y: 540 };
  };
  /** The misspelled word under the pointer. */
  const mistakeAt = (e: { clientX: number; clientY: number }): { id: string; word: Word } | undefined => {
    const { x, y } = slideAt(e);
    for (const o of [...drawn.objects].reverse()) {
      if (o.type !== 'text' || !mistakes.has(o.id)) continue;
      const pt = toLocalBoxPoint(o.box, x, y);
      if (pt.x < 0 || pt.y < 0 || pt.x > o.box.w || pt.y > o.box.h) continue;
      const at = hitTestObjectOffset(o, x, y);
      const word = mistakes.get(o.id)!.find((w) => w.start <= at && at <= w.end);
      const [start, end] = word ? [inStored(o.id, word.start), inStored(o.id, word.end)] : [0, 0];
      return word && { id: o.id, word: { ...word, start, end } };
    }
    return undefined;
  };
  const artLayer = props.dressing?.art.length ? (
    <LayoutArt
      // A slide's own: its place among the objects is set with them.
      key={`layout-art:${props.slide.id}`}
      art={props.dressing.art}
      media={props.media}
      tick={tick}
      density={density}
      budget={budget}
      onDrawn={artDrawn}
    />
  ) : null;
  const artAt = Math.min(props.dressing?.at ?? 0, drawn.objects.length);
  // Konva finds what is pressed in the layer's hit canvas, which it draws in the next animation frame: until then a
  // press right after a slide change was looked up on the slide before, and lost. `hitStale`: the objects changed
  // and the layer has not drawn since. A layout effect: the Stage's own has put the new nodes on the layer.
  const hitStale = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: what places the nodes on the layer
  useLayoutEffect(() => {
    hitStale.current = true;
  }, [drawn.objects, scale, measured]);
  // Every press on the page, so a click on the panel between two on the canvas parts them (doublePress.ts).
  useEffect(() => {
    const onPress = (e: PointerEvent) => {
      const onCanvas = !!box.current?.contains(e.target as Node | null);
      canvasPresses.press(onCanvas);
      // Captured on the document, so before Konva looks the press up.
      if (!onCanvas || !hitStale.current) return;
      hitStale.current = false;
      objectsLayer.current?.drawHit();
    };
    document.addEventListener('pointerdown', onPress, true);
    return () => document.removeEventListener('pointerdown', onPress, true);
  }, []);
  // 0.18 ES1 (`MARQUEE_ON`): a press on empty space starts a box select (marquee.ts); off, it clears.
  const canvasTools = useEditorTools();
  const marqueeOn = canvasTools.marquee;
  // Follow-up 0.17.0 item 1 (`BG_FIXED_ON`): what a press on an object does (`objectHit`): a fixed background is empty space.
  const hitOf = (o: SlideObject) => objectHit(o, canvasTools);
  // Deepen 2: the dashed box is fed to `MarqueeBox` alone, so a pointer move re-renders that one Rect, not the
  // canvas and every object on it (300 objects, 1600x900, 2 CPUs: p50 about 25-31 ms a move before, 13-14 ms
  // after; see MarqueeBox).
  const marqueeFeed = useRef<MarqueeFeed | undefined>(undefined);
  const marqueeRef = useRef<{ drag: MarqueeDrag; stop: () => void } | undefined>(undefined);
  useEffect(() => () => marqueeRef.current?.stop(), []);
  const pressEmpty = (
    e: Konva.KonvaEventObject<MouseEvent | TouchEvent>,
    touch: boolean,
    // A press on the slide's backdrop object (`isBackdrop`) starts a box select too; without a drag it selects
    // the backdrop as a click always did.
    backdrop?: () => void,
  ) => {
    if (!backdrop && e.target !== e.target.getStage() && e.target.name() !== 'bg') return;
    const touches = touch ? ((e.evt as TouchEvent).touches?.length ?? 1) : 1;
    if (marqueeRef.current) {
      // A second finger (pinch) cancels the box select.
      marqueeRef.current.stop();
      return;
    }
    const ev = e.evt as MouseEvent;
    if (!touch && ev.button !== 0) return void selectObject(undefined);
    const what = backgroundPress(marqueeOn, {
      inlineEditing: !!useEditor.getState().inlineEditingId,
      touches,
    });
    const pos = pointerOnSlide(e.target.getStage(), 1);
    if (what === 'clear' || !pos) {
      if (backdrop) return void backdrop();
      const typing = !!useEditor.getState().inlineEditingId;
      selectObject(undefined);
      if (!typing) props.onEmpty?.();
      return;
    }
    const host = stageContainerRef.current;
    const at = (cx: number, cy: number) => {
      const r = host?.getBoundingClientRect();
      return r ? { x: cx - r.left, y: cy - r.top } : pos;
    };
    const drag: MarqueeDrag = { start: pos, now: pos, touch, shift: !touch && !!ev.shiftKey };
    const move = (x: number, y: number) => {
      const m = marqueeRef.current;
      if (!m) return;
      m.drag = { ...m.drag, now: at(x, y) };
      marqueeFeed.current?.(marqueeBox(m.drag, scale) ? m.drag : undefined);
    };
    const onMove = (ev: PointerEvent) => move(ev.clientX, ev.clientY);
    const onTouchMove = (ev: TouchEvent) => {
      if (ev.touches.length > 1) return stop();
      const t = ev.touches[0];
      if (t) move(t.clientX, t.clientY);
    };
    const onUp = () => {
      const m = marqueeRef.current;
      stop();
      if (!m) return;
      const st = useEditor.getState();
      const out = marqueeRelease(
        // Decks takes what the box touches, as Google Slides does: not the background under everything, then.
        decks ? drawn.objects.filter((o) => !isDeckBackdrop(props.slide, o)) : drawn.objects,
        m.drag,
        scale,
        { ids: st.objectIds, primary: st.objectId },
        drawnBox,
        decks,
      );
      if (out === 'clear' && backdrop) backdrop();
      else if (out === 'clear') {
        selectObject(undefined);
        props.onEmpty?.();
      } else if (out !== 'keep') {
        if (out.select) selectObjects(out.select.ids, out.select.primary, canvasTools);
        else selectObject(undefined);
      }
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') stop();
    };
    const stop = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onUp);
      window.removeEventListener('keydown', onKey, true);
      marqueeRef.current = undefined;
      marqueeFeed.current?.(undefined);
    };
    marqueeRef.current = { drag, stop };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('touchmove', onTouchMove);
    window.addEventListener('touchend', onUp);
    window.addEventListener('keydown', onKey, true);
  };
  // 0.18 ES3: a member selected alone shows its group's box dashed (hidden while it is dragged or resized).
  const outline =
    groupInside && !liveBox && !props.readOnly
      ? groupOutline({ objects: drawn.objects }, objectIds, drawnBox)
      : undefined;
  // The guides, crop and adjust handles, the Transformer, the group outline and the marquee: in the objects layer, over
  // the objects (with EDIT_LAYER_ON drawn live after the snapshots, editLayerDraw.ts).
  const handles = (
    <>
      {guides.x.map((x) => (
        <Line
          key={`gx${x}`}
          points={[x, 0, x, LOGICAL_HEIGHT]}
          stroke="#f0f"
          strokeWidth={2 / scale}
          listening={false}
        />
      ))}
      {guides.y.map((y) => (
        <Line
          key={`gy${y}`}
          points={[0, y, LOGICAL_WIDTH, y]}
          stroke="#f0f"
          strokeWidth={2 / scale}
          listening={false}
        />
      ))}
      <CanvasGuides objects={drawn.objects} slideRect={props.slideRect} scale={scale} />
      <CropHandles objects={drawn.objects} scale={scale} around={around} readOnly={props.readOnly} />
      <Transformer
        ref={(t) => {
          tr.current = t;
          edgeFrame(t);
        }}
        rotateEnabled={!lockedSel && !tableSel && !heldSel}
        keepRatio={aspect}
        enabledAnchors={heldSel ? [] : aspect ? CORNER_ANCHORS : ALL_ANCHORS}
        onTransformStart={() => {
          const t = tr.current;
          transformFrom.current = t && t.nodes().length > 1 ? trBox(t) : undefined;
        }}
        onTransformEnd={() => {
          const t = tr.current;
          const from = transformFrom.current;
          transformFrom.current = undefined;
          if (!t || !from || t.nodes().length < 2) return;
          const to = trBox(t);
          // The nodes back as the store has them (Konva scaled and turned them as a preview); the members'
          // new boxes come with the next render. Re-attaching resets the Transformer's own rotation.
          for (const o of selected) {
            const b = o.box;
            nodes.current.get(o.id)?.setAttrs({
              x: b.x + b.w / 2,
              y: b.y + b.h / 2,
              rotation: b.rotation ?? 0,
              scaleX: 1,
              scaleY: 1,
              skewX: 0,
              skewY: 0,
            });
          }
          t.nodes(t.nodes());
          transformSelection(from, to, { scaleContent: wholeGroup });
        }}
        onTransform={overlayFollow}
        rotationSnaps={[0, 90, 180, 270]}
        boundBoxFunc={(oldB, newB) => (newB.width < 8 || newB.height < 8 ? oldB : newB)}
        anchorSize={coarse ? TOUCH_ANCHOR : 10}
        rotateAnchorOffset={rotater.offset}
        rotateAnchorAngle={rotater.angle}
        anchorCornerRadius={coarse ? TOUCH_ANCHOR / 2 : 0}
        anchorStyleFunc={coarse ? touchAnchor : anchorInView}
        borderStroke={LINE}
        anchorStroke={LINE}
      />
      {/* Track S: adjust handles of the selected preset shape (§3.2), above the Transformer. */}
      <AdjustHandles objects={adjustable} scale={scale} readOnly={props.readOnly} />
      {badges.map((b) => (
        <Shape
          key={`lock:${b.id}`}
          name="user-lock-badge"
          x={b.x}
          y={b.y}
          listening={false}
          sceneFunc={(context) => drawUserLockBadge(context._context as CanvasRenderingContext2D, b, scale)}
        />
      ))}
      {outline && (
        <SeenRect
          name="group-outline"
          box={{ x: outline.x, y: outline.y, width: outline.w, height: outline.h }}
          scale={scale}
        />
      )}
      <MarqueeBox feed={marqueeFeed} scale={scale} />
    </>
  );
  return (
    <div
      ref={box}
      className={`canvasbox${painting ? ' painting' : ''}${dropping ? ' dropping' : ''}`}
      data-editor-keys=""
      onDragOver={(e) => {
        if (!props.onDropFiles || props.readOnly || !e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        setDropping(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false);
      }}
      onDrop={(e) => {
        setDropping(false);
        if (!props.onDropFiles || props.readOnly || !e.dataTransfer.files.length) return;
        e.preventDefault();
        props.onDropFiles([...e.dataTransfer.files], slideAt(e));
      }}
      onContextMenu={(e) => {
        const wrong = props.readOnly ? undefined : mistakeAt(e);
        if (wrong) {
          e.preventDefault();
          const { clientX, clientY } = e;
          void spellingEntries(wrong.id, wrong.word).then((entries) =>
            openContextMenuAt(clientX, clientY, entries, 'Spelling'),
          );
          return;
        }
        if (!props.onCanvasContextMenu) return;
        if (useEditor.getState().inlineEditingId) return;
        props.onCanvasContextMenu(e);
      }}
    >
      <div
        ref={stageContainerRef}
        data-stage-box=""
        style={{
          position: 'relative',
          flex: 'none',
          width: size.w,
          height: size.h,
          background: '#000',
          boxShadow: '0 0 0 1px #333',
        }}
      >
        {props.emptyChosen && <div className="cd-chosen" data-countdown-chosen />}
        <Stage
          // The slide and the work area around it, the slide's corner at the Stage's own origin.
          width={size.w + 2 * around.x}
          height={size.h + 2 * around.y}
          x={around.x}
          y={around.y}
          style={{ position: 'absolute', left: -around.x, top: -around.y }}
          onMouseDown={(e) => pressEmpty(e, false)}
          onTouchStart={(e) => pressEmpty(e, true)}
        >
          <Layer scaleX={scale} scaleY={scale} listening={false}>
            <Shape name="bg" sceneFunc={drawBackground} />
          </Layer>
          <Layer
            scaleX={scale}
            scaleY={scale}
            ref={objectsLayer}
            onDraw={() => {
              hitStale.current = false;
            }}
          >
            <Rect name="bg" x={0} y={0} width={LOGICAL_WIDTH} height={LOGICAL_HEIGHT} fill="rgba(0,0,0,0)" />
            {(measured ? drawn.objects : []).flatMap((o, i) =>
              i === artAt ? [artLayer, renderNode(o)] : [renderNode(o)],
            )}
            {artAt >= drawn.objects.length && artLayer}
            <OffSlide around={around} scale={scale} objects={drawn.objects} nodes={nodes.current} />
            {props.deckGuides && (
              <DeckGuideLines
                guides={props.deckGuides}
                scale={scale}
                around={around}
                onChange={props.readOnly ? undefined : props.onGuides}
              />
            )}
            {handles}
          </Layer>
          {mistakes.size > 0 && (
            <SpellingMarks
              objects={drawn.objects}
              mistakes={mistakes}
              scale={scale}
              nodes={nodes.current}
              tick={tick}
            />
          )}
          <TextEditingOverlay
            objects={drawn.objects}
            scale={scale}
            nodes={nodes.current}
            layerRef={overlay}
          />
          {original && (
            <Layer scaleX={scale} scaleY={scale}>
              <Shape
                name="original"
                sceneFunc={(context) => {
                  const ctx = context._context as CanvasRenderingContext2D;
                  ctx.fillStyle = '#000';
                  ctx.fillRect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);
                  const full = { x: 0, y: 0, w: LOGICAL_WIDTH, h: LOGICAL_HEIGHT, rotation: 0 };
                  drawImageFit(ctx, original, full, 1, 'contain');
                }}
                hitFunc={(context, shape) => {
                  context.beginPath();
                  context.rect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);
                  context.closePath();
                  context.fillStrokeShape(shape);
                }}
              />
            </Layer>
          )}
        </Stage>
        {props.over?.(size)}
        {slide.objects.filter(isPictureFrame).map((o) => (
          <div
            key={o.id}
            className="ed-prompt picture"
            style={{
              left: o.box.x * scale,
              top: o.box.y * scale,
              width: o.box.w * scale,
              height: o.box.h * scale,
              transform: o.box.rotation ? `rotate(${o.box.rotation}deg)` : undefined,
            }}
          >
            {props.onPickPicture && !props.readOnly && fillableFrame(o, { objectLock: lockOn }) && (
              <button type="button" onClick={() => props.onPickPicture?.(o.id)}>
                <Icon name="image" size={16} /> Add an image
              </button>
            )}
          </div>
        ))}
        {slide.objects.map((o) =>
          o.type === 'text' &&
          !o.text &&
          o.origin?.src === 'ordo' &&
          o.origin.ph &&
          inlineEditingId !== o.id ? (
            <EmptyBox
              key={o.id}
              o={o}
              prompt={promptFor(o, slide, asShown, props.backgroundMediaId, scale)}
              scale={scale}
              readOnly={!!props.readOnly}
            />
          ) : null,
        )}
        {selectedTable && selectedTableLayout && (
          <TableCanvasOverlay
            o={selectedTable}
            layout={selectedTableLayout}
            scale={scale}
            cellRange={selectedCellRange}
            liveBox={liveBox ?? undefined}
            handles={tableHandles}
            coarse={coarse}
          />
        )}
        {/* Follow-up 0.17.0 item 2: each badge's hit target, over the stage (its name and tooltip; 44 px on touch). */}
        {badges.map((b) => (
          <UserLockBadgeButton
            key={`lock:${b.id}`}
            b={b}
            scale={scale}
            coarse={coarse}
            disabled={props.readOnly}
            stage={size}
          />
        ))}
        {!props.hasExternalTextEditor && backing && (
          <CanvasBackingTextEditor
            obj={backing.view}
            target={backing.target}
            readOnly={props.readOnly || backing.locked}
            stage={{ scale, w: size.w, h: size.h }}
          />
        )}
        {/* Words can also be typed in the panel's field, as on a tablet: the box is then only selected. */}
        {verseBox &&
          (inlineEditingId === verseBox.id || (props.hasExternalTextEditor && !verseBox.passage) ? (
            <VerseOffer
              key={verseBox.id}
              p={props.verses!}
              o={verseBox}
              scale={scale}
              line={typedLine(verseBox)}
            />
          ) : (
            verseBox.passage && <VerseFrame key={verseBox.id} o={verseBox} scale={scale} />
          ))}
        {editing && editingObj && (
          <CanvasTextEditor
            key={`${editing.target.objectId}:${editing.target.cell ?? ''}`}
            obj={editingObj}
            frame={editing.frame}
            scale={scale}
            stageContainerRef={stageContainerRef}
            onCommit={() => {
              const cell = useEditor.getState().inlineEditingCell;
              stopInlineEditing();
              // Escape in a cell returns to the table, selected as a whole.
              if (cell !== undefined) selectCell(editing.target.objectId, undefined);
            }}
          />
        )}
      </div>
      {floatingAt && (
        <div
          ref={fbar}
          // In a small pane its words and boxes are a little shorter, so that it still fits in one row (styles.css).
          className={`ed-floating-bar${pane.w < NARROW_PANE ? ' narrow' : ''}`}
          role="toolbar"
          aria-label="Object tools"
          style={{ left: floatingAt.x, top: floatingAt.y }}
        >
          {props.floatingBar}
        </div>
      )}
      {toolsAt && (
        <div
          ref={bar}
          className="ed-objtools"
          role="toolbar"
          aria-label="Object tools"
          style={{ left: toolsAt.x, top: toolsAt.y }}
        >
          {props.objectTools}
        </div>
      )}
    </div>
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
function syncBackingTextarea(start: number, end: number, caret: number): void {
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
 * Tab (Shift+Tab, `back`) from a table's cell: the next (previous) cell is selected, and edited on the canvas
 * with its whole text selected when the cell being left was; past the last cell a new row is added when `grow`
 * (`tabCell`). The keys stay in the backing field.
 */
export function moveToCell(at: TextTarget, back: boolean, grow: boolean): void {
  if (at.cell === undefined) return;
  const st = useEditor.getState();
  const next = tabCell(at.objectId, at.cell, back, grow);
  if (next === undefined) return;
  const editing = st.inlineEditingId === at.objectId && st.inlineEditingCell === at.cell;
  selectCell(at.objectId, next);
  const table = currentSlide()?.objects.find((o) => o.id === at.objectId);
  const len = isTable(table) ? (table.table.cells[next]?.text?.length ?? 0) : 0;
  const range = { start: 0, end: len, caret: len };
  setTextRange(range);
  if (editing) startInlineEditing(at.objectId, range, next);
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
function CanvasTextEditor({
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

/** An empty box of a layout and what it asks for. */
function EmptyBox({
  o,
  prompt,
  scale,
  readOnly,
}: {
  o: TextObject;
  prompt: Prompt;
  scale: number;
  readOnly: boolean;
}) {
  const { align, valign } = o.style;
  return (
    <div
      className="ed-prompt"
      style={{
        left: o.box.x * scale,
        top: o.box.y * scale,
        width: o.box.w * scale,
        height: o.box.h * scale,
        transform: o.box.rotation ? `rotate(${o.box.rotation}deg)` : undefined,
        color: rgbaCss(prompt.color),
        borderColor: 'currentColor',
        fontSize: prompt.size,
        justifyContent: align === 'center' ? 'center' : align === 'right' ? 'flex-end' : 'flex-start',
        textAlign: align === 'center' || align === 'right' ? align : undefined,
        alignItems: valign === 'middle' ? 'center' : valign === 'bottom' ? 'flex-end' : 'flex-start',
        padding: `0 ${8 * scale}px`,
      }}
    >
      {readOnly ? '' : prompt.text}
    </div>
  );
}
