import { Icon } from '../../components/Icons.tsx';
import {
  type Box,
  LOGICAL_HEIGHT,
  LOGICAL_WIDTH,
  type Media,
  type Presentation,
  type Slide,
  type SlideObject,
  type TextObject,
  isPictureFrame,
  numbered,
  storedOffset,
} from '@ordo/domain';
import { drawImageFit, slideBudget, toLocalBoxPoint } from '@ordo/renderer';
import type Konva from 'konva';
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Layer, Line, Rect, Shape, Stage, Transformer } from './konva.ts';
import { useCoarsePointer } from '../../components/pointer.ts';
import { stillHash } from '../../services/thumbs.ts';
import { CanvasGuides } from './CanvasGuides.tsx';
import type { SlideRect } from './deckArea.ts';
import { canvasContent } from './canvasContent.ts';
import { useEditorTools } from './editorTools.ts';
import { useZoomPan, ZOOMED_AROUND } from './canvas/useZoomPan.ts';
import { emptyPlaceholder } from './ops/clipboard.ts';
import { useLineFollow } from './canvas/useLineFollow.tsx';
import { DrawLayer } from './canvas/DrawLayer.tsx';
import { AdjustHandles } from './AdjustHandles.tsx';
import { hasOwnPoints } from './lineCurve.ts';
import { VerseFrame, VerseOffer } from './Verses.tsx';
import { CropHandles } from './CropControl.tsx';
import {
  change,
  selectCell,
  selectObject,
  selectObjects,
  startInlineEditing,
  stopInlineEditing,
  useEditor,
  setTextRange,
} from './editorStore.ts';
import { isTypingTarget, releaseBackingField } from './editorKeys.ts';
import { TEXT_FIELD_ID } from './fieldSelection.ts';
import { isMac } from '../../components/ContextMenu.tsx';
import { dragSelection, duplicateSelection, transformSelection } from './actions.ts';
import { updateObject, updateSlide } from './ops.ts';
import { isQrPlace } from './ops/qrPlace.ts';
import { fillableFrame, heldIds, lockBadges, userLockOf } from './ops/userLock.ts';
import {
  boxFromCorner,
  clickSelection,
  groupBox,
  groupMembers,
  groupOutline,
  isLocked,
  keepsAspect,
} from './ops/group.ts';
import { holdsWords, pairOf, pairSelected, pairWords, releaseInPair, withPairBox } from './ops/shapeText.ts';
import { promptFor } from './prompts.ts';
import { useOriginalOver } from './original.ts';
import { isBackdrop as isDeckBackdrop } from './ops/deckLook.ts';
import { edgeFrame, LINE, SeenRect } from './seenLines.tsx';
import { type Guides, snapBox, snapPoint } from './snapping.ts';
import { picturesSettled, usePictureHold } from './canvasPictures.ts';
import { spellingEntries } from './spellingMenu.ts';
import { paintOn, usePaint } from './textCommands.ts';
import { useAppMode } from '../../components/appMode.ts';
import { openContextMenuAt } from '../../components/ContextMenu.tsx';
import { useSpelling, type Word } from '../../spelling/spelling.ts';
import { TableCanvasOverlay } from './TableCanvasOverlay.tsx';
import { backgroundPress, type MarqueeDrag, marqueeBox, marqueeRelease, objectHit } from './marquee.ts';
import { registerWordArtLoader } from '@ordo/renderer/text/warpLoader.ts';
import { floatingBarSpot, objectToolsSpot, rotaterSpot } from './touchGeometry.ts';
import { useWholeDraw } from './wholeDraw.ts';
import { wholeSlideKey } from './wholeState.ts';
import {
  CanvasBackingTextEditor,
  CanvasTextEditor,
  syncBackingTextarea,
  TextEditingOverlay,
} from './canvas/InlineText.tsx';
import {
  LONG_PRESS_MS,
  ObjectNode,
  liveNodeBox,
  nodeCacheRect,
  pointerOnSlide,
  type NodeHandlers,
} from './canvas/ObjectNode.tsx';
import { OffSlide } from './canvas/OffSlide.tsx';
import {
  ALL_ANCHORS,
  CORNER_ANCHORS,
  ROTATE_OFFSET,
  TOUCH_ANCHOR,
  TOUCH_ROTATE_OFFSET,
  anchorInView,
  touchAnchor,
} from './canvas/anchors.ts';
import { UserLockBadgeButton, drawUserLockBadge } from './canvas/badges.tsx';
import {
  NARROW_PANE,
  PANE_BEFORE_MEASURE,
  TABLE_RAILS,
  canvasFit,
  useMeasuredSize,
  workArea,
} from './canvas/fit.ts';
import { imageFor, useImageTick } from './canvas/images.ts';
import {
  DeckGuideLines,
  EmptyBox,
  LayoutArt,
  MarqueeBox,
  SpellingMarks,
  guideBoxes,
  type MarqueeFeed,
} from './canvas/overlays.tsx';
import {
  canvasPresses,
  cellBoxOf,
  drawnBox,
  drawnHeight,
  editTargetOf,
  isTable,
  loadTableKit,
  pressTable,
  tableBoxAfterTransform,
  tableLayoutOf,
} from './canvas/tables.ts';
import { hitTestObjectOffset, typedLine } from './canvas/text.ts';
import { useEditLayer } from './canvas/useEditLayer.ts';

// B3 WordArt: the editor draws warped text bent (flat while edited), its painter loaded with the drawers.
registerWordArtLoader();

/** Shift held while something is dragged: it goes straight across or straight up and down, whichever it has gone further. */
function alongOne(e: { shiftKey?: boolean }, dx: number, dy: number): { dx: number; dy: number } {
  if (!e.shiftKey) return { dx, dy };
  return Math.abs(dx) >= Math.abs(dy) ? { dx, dy: 0 } : { dx: 0, dy };
}

/** The 1920x1080 slide canvas, scaled to fit, with selection, transforms and snapping guides. */
export function SlideCanvas(props: {
  slide: Slide;
  backgroundMediaId?: string;
  media: (id: string) => Media | undefined;
  readOnly: boolean;
  /** Double-tap on a text box (touch): edit its text. */
  onEditText?: (objectId: string) => void;
  /**
   * A shape, or its words, pressed twice: type in it, the caret where `at` says in the words (`touch`: by a finger).
   * Whether there is anything to type in.
   */
  onTypeIn?: (objectId: string, touch: boolean, at: (wordsId: string) => number) => boolean;
  /** Touch: tools for the selected object, floated just above or below it (objectToolsSpot). */
  objectTools?: ReactNode;
  /** Desktop / Proposal B: rich contextual formatting bar floated above or below the selected object. */
  floatingBar?: ReactNode;
  /** Optional stage zoom multiplier (`'fit'` or e.g. `0.5`, `0.75`, `1`). */
  zoom?: 'fit' | number;
  /** The next size up or down was asked for (Ctrl or Cmd and the wheel, a trackpad's pinch). */
  onZoomStep?: (by: 1 | -1) => void;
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
  /** A layout: its placeholders with a prompt are outlined too, to tell them from fixed text. */
  frames?: boolean;
  /** A press on nothing: what lies behind the objects may be meant (a countdown, design/38). */
  onEmpty?: () => void;
  /** A shape or a line drawn with the draw tool (`DrawLayer`); `at`: a click, where it goes at its own size. */
  onDraw?: (objects: SlideObject[], edit: boolean, at?: { x: number; y: number } | 'middle') => void;
  /** A click on something the slide's layout draws (`dressing`), which is not the slide's own. */
  onArt?: (id: string) => void;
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
    // A press on the canvas takes the focus from a field beside it (the title, the notes, the panel), which commits what
    // was typed there. Of itself a browser does so for a mouse only: Konva keeps a finger's press to itself, and a
    // press made by a script moves no focus. The slide's own text field stays: it is typed in from here.
    const leaveField = (e: Event) => {
      const f = document.activeElement;
      if (f instanceof HTMLElement && isTypingTarget(f) && f.id !== TEXT_FIELD_ID && !el.contains(f))
        f.blur();
      const { textRange, inlineEditingId } = useEditor.getState();
      if (textRange.panel && !inlineEditingId && (e as PointerEvent).pointerType === 'mouse')
        setTextRange({ ...textRange, panel: false });
    };
    el.addEventListener('pointerdown', leaveField, true);
    el.addEventListener('gesturestart', stop);
    el.addEventListener('gesturechange', stop);
    el.addEventListener('touchmove', multi, { passive: false });
    return () => {
      ro.disconnect();
      el.removeEventListener('pointerdown', leaveField, true);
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
  /** Larger than fitted: the pane scrolls. */
  const zoomed = typeof props.zoom === 'number' && props.zoom > 1;
  const around = workArea(pane, size, zoomed ? ZOOMED_AROUND : 0);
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
  // A line, a connector or a curve is worked by its own points (`AdjustHandles`): no box, no rotation marker.
  const only = selected.length === 1 && selected[0]!.type === 'shape' ? selected[0] : undefined;
  const shapeTools = useEditorTools().shapes;
  const ownPoints = useMemo(
    () => !!only && shapeTools && !props.readOnly && !heldSel && !isLocked(only) && hasOwnPoints(only),
    [only, shapeTools, props.readOnly, heldSel],
  );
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
  // A shape with its words is one thing: resized freely by the shape, its words wrapped again in it at their size.
  // So is the frame round it while its words are typed.
  const pair = pairSelected(drawn.objects, objectIds) ?? pairOf(drawn.objects, typingIn);
  const wholeGroup =
    groupScale &&
    !pair &&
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
  const objectsLayer = useRef<Konva.Layer | null>(null);
  const { editLayerOn, onDrawn } = useEditLayer({
    objects: drawn.objects,
    objectIds,
    measured,
    nodes,
    objectsLayer,
    transformer: tr,
  });
  const artDrawn = useCallback(() => onDrawn('layout-art'), [onDrawn]);
  // The box of a shape being resized with its words: they wrap as it goes.
  const [pairBox, setPairBoxLive] = useState<Box>();
  const renderNode = (stored: SlideObject) => {
    const o = pairBox && pair?.text === stored ? pairWords(pair, pairBox) : stored;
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
        scalesText={wholeGroup}
        still={decks && isDeckBackdrop(props.slide, o)}
        onStartInlineEdit={(id, range, cell) => {
          // Where the click fell in the words shown; what is typed in is the stored text.
          const at = range && cell === undefined ? inStored(id, range.caret) : undefined;
          startInlineEditing(id, at === undefined ? range : { start: at, end: at, caret: at }, cell);
        }}
        onPickPicture={fillableFrame(o, { objectLock: lockOn }) ? props.onPickPicture : undefined}
        onTypeIn={props.readOnly || !props.onTypeIn ? undefined : typeIn}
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
    const free = (pair ? [pair.shape.id] : objectIds).filter((id) => !held.has(id));
    const ns = props.readOnly
      ? []
      : (free.length ? free : objectIds)
          .map((id) => nodes.current.get(id))
          .filter((n): n is Konva.Shape => !!n);
    t.nodes(ns);
    t.getLayer()?.batchDraw();
  }, [objectIds, slide, props.readOnly, measured, held, pair?.shape.id]);
  const [liveBox, setLiveBox] = useState<Box | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset any in-flight live preview box when selection changes
  useEffect(() => {
    setLiveBox(null);
  }, [objectIds]);
  const restBox = pair
    ? pair.shape.box
    : selected.length > 1
      ? groupBox(selected)
      : selected[0] && drawnBox(selected[0]);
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
  /** Decks: Alt (⌥), or Ctrl but on a Mac, held at the end of a drag leaves the things where they were and puts copies. */
  const copies = (e: Event) => {
    const m = e as MouseEvent;
    return decks && !props.readOnly && !props.frames && (!!m.altKey || (!!m.ctrlKey && !isMac));
  };
  const settleLines = useRef<() => void>(undefined);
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
      // A Lock cannot be dragged: a drag from it is a box select, as from empty space. The press still selects it
      // below (a click, a long press and a table's cell work as on any object); a drag puts that selection back.
      if (hit === 'locked') {
        // A finger's drag that ends on the Lock it began on is a tap to Konva too: not a click on it.
        if (kind === 'tap' && boxedFrom.current === o.id) return;
        if (kind === 'pointer') {
          boxedFrom.current = undefined;
          if (ev.button === 0 && !mods.alt) pressLocked(o.id, e as Konva.KonvaEventObject<PointerEvent>);
        }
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
      // A click on a box that asks for words types in it, as in Google Slides. (A layout's own boxes are only placed.)
      const asks = drawn.objects.find((x) => x.id === r.id);
      if (
        asks &&
        (e?.evt as PointerEvent | undefined)?.pointerType === 'mouse' &&
        !(r.moved || r.alt || r.shift || props.readOnly || props.frames) &&
        emptyPlaceholder(asks) &&
        !isLocked(asks) &&
        !held.has(asks.id)
      ) {
        startInlineEditing(asks.id, { start: 0, end: 0 });
        return;
      }
      const sel = releaseInPair({ objects: drawn.objects }, { ids: r.before }, r.id, r);
      if (sel) selectObjects(sel.ids, sel.primary);
    },
    dragStart(o, e) {
      endPress();
      // A drag starts within a few pixels, before the finger has moved off by `checkPicked`'s measure.
      checkPicked(e.evt);
      const r = release.current;
      if (r) r.moved = true;
      // Alt is a copy here (`copies`), not one thing out of its group: what a plain press would have selected goes.
      if (r?.alt && copies(e.evt)) {
        const sel = clickSelection({ objects: drawn.objects }, { ids: r.before }, o.id);
        if (sel) selectObjects(sel.ids, sel.primary);
      }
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
        const { dx, dy } = alongOne(e.evt, snapped.x - d.box.x, snapped.y - d.box.y);
        for (const [id, q] of d.from) {
          const m = nodes.current.get(id);
          // The others follow once they drag (the Transformer starts them on the first move, by this delta).
          // The words of a shape are not the Transformer's: they go along by themselves.
          if (
            m &&
            (id === o.id || id === pair?.text.id || id === pair?.shape.id || m.isDragging() || copies(e.evt))
          )
            m.position({ x: q.x + dx, y: q.y + dy });
        }
        useEditor.setState({ guides: snapped.guides });
        overlayFollow(copies(e.evt));
        return;
      }
      const b = o.box;
      const snapped = snapBox(
        { x: n.x() - b.w / 2, y: n.y() - b.h / 2, w: b.w, h: b.h, rotation: 0 },
        [...others, ...guideBoxes(props.deckGuides)],
        10,
      );
      const { dx, dy } = alongOne(e.evt, snapped.x - b.x, snapped.y - b.y);
      n.position({ x: b.x + dx + b.w / 2, y: b.y + dy + b.h / 2 });
      useEditor.setState({ guides: snapped.guides });
      overlayFollow(copies(e.evt));
    },
    dragEnd(o, e) {
      settleLines.current?.();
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
        const copy = (dx || dy) && copies(e.evt);
        if (!copy && (dx || dy)) dragSelection(dx, dy);
        else for (const [id, q] of d.from) nodes.current.get(id)?.position(q);
        if (copy) duplicateSelection({ dx, dy });
        return;
      }
      const b = o.box;
      useEditor.setState({ guides: { x: [], y: [] } });
      const x = Math.round(n.x() - b.w / 2);
      const y = Math.round(n.y() - b.h / 2);
      if (x === b.x && y === b.y) return;
      if (copies(e.evt) && useEditor.getState().objectId === o.id) {
        n.position({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
        duplicateSelection({ dx: x - b.x, dy: y - b.y });
        return;
      }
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
      setPairBoxLive(undefined);
      change((p) =>
        pair
          ? updateSlide(p, slide.id, (s) => withPairBox(s, pair.shape.id, box))
          : updateObject(p, slide.id, o.id, (ob) => ({ ...ob, box })),
      );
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
  /** A resize handle goes to the edges and middles of what is around it, as a thing moved does; a turned one goes free. */
  const snapAnchor = (_from: { x: number; y: number }, to: { x: number; y: number }, e: Event) => {
    const t = tr.current;
    const name = t?.getActiveAnchor();
    if (!t || !name || name === 'rotater' || Math.abs(t.rotation() % 360) > 0.01) return to;
    const m = e as MouseEvent;
    const own = trBox(t);
    const [left, right] = [name.includes('left'), name.includes('right')];
    const [top, bottom] = [name.includes('top'), name.includes('bottom')];
    const at = (x: boolean, y: boolean) => ({ x: own.x + (x ? own.w : 0), y: own.y + (y ? own.h : 0) });
    const keeps = (left || right) && (top || bottom) && (aspect || m.shiftKey) && !m.altKey;
    const ids = new Set(selected.map((o) => o.id));
    const snapped = snapPoint(
      { x: (to.x - around.x) / scale, y: (to.y - around.y) / scale },
      [...drawn.objects.filter((o) => !ids.has(o.id)).map((o) => o.box), ...guideBoxes(props.deckGuides)],
      {
        x: left || right,
        y: top || bottom,
        // The corner across, and this one.
        ...(keeps ? { from: at(left, top), to: at(right, bottom) } : {}),
      },
      10,
    );
    useEditor.setState({ guides: snapped.guides });
    return { x: snapped.x * scale + around.x, y: snapped.y * scale + around.y };
  };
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
  // A slide whose pictures are still to come: the slide before stays over the stage (canvasPictures.ts).
  const hold = useRef<HTMLCanvasElement>(null);
  usePictureHold(hold, slide.id, picturesSettled(asShown, props.backgroundMediaId, props.media), () =>
    (objectsLayer.current?.getStage()?.getLayers() ?? []).map((l) => l.getNativeCanvasElement()),
  );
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
    const now = inlineEditingId && `${inlineEditingId}:${inlineEditingCell ?? ''}`;
    wasEditing.current = now;
    if (was && !inlineEditingId) releaseBackingField();
    // Tab went on to another text: its field (the Object panel's too) has the keys before the next one arrives.
    if (was && now && was !== now) {
      const r = useEditor.getState().textRange;
      syncBackingTextarea(r.start, r.end, r.caret);
    }
  }, [inlineEditingId, inlineEditingCell]);
  // The editing overlay's layer: redrawn by itself (the caret's blink, a selection), and with the objects
  // when one of them moves under it (a drag, a transform). Also keeps DOM overlays (table rails, floating
  // bar, touch tools) synced in real time with the Konva node's live transform.
  const overlay = useRef<Konva.Layer>(null);
  const lines = useLineFollow(nodes, drawn.objects, size, around, scale);
  settleLines.current = lines.settle;
  const overlayFollow = (copying = false) => {
    overlay.current?.batchDraw();
    const live = new Map<string, Box>();
    // What is copied stays, and so do its lines.
    for (const o of copying ? [] : selected) {
      const n = nodes.current.get(o.id);
      if (!n) continue;
      const at = { x: n.x(), y: n.y(), scaleX: n.scaleX(), scaleY: n.scaleY(), rotation: n.rotation() };
      const b = liveNodeBox(o, o.box.h, at);
      live.set(o.id, b);
    }
    lines.follow(live);
    if (selected.length === 1 || pair) {
      const o = pair?.shape ?? selected[0]!;
      const n = nodes.current.get(o.id);
      if (n) {
        const box = liveNodeBox(o, drawnHeight(o), {
          x: n.x(),
          y: n.y(),
          scaleX: n.scaleX(),
          scaleY: n.scaleY(),
          rotation: n.rotation(),
        });
        setLiveBox(box);
        if (pair && tr.current?.isTransforming()) setPairBoxLive(box);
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
  useZoomPan(box, stageContainerRef, scale, props.onZoomStep);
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
  /** The layout's topmost object under a place of the slide that none of its own objects is at. */
  const artUnder = (pos: { x: number; y: number }): string | undefined =>
    props.dressing?.art.findLast((o) => {
      const b = toLocalBoxPoint(o.box, pos.x, pos.y);
      // A frame is its line, not all it goes around.
      const hollow = o.type === 'shape' && !o.fill && !o.gradient;
      const edge = hollow ? Math.max(12, (o.stroke?.width ?? 0) * 2) : Number.POSITIVE_INFINITY;
      const inside = Math.min(b.x, b.y, o.box.w - b.x, o.box.h - b.y);
      return inside >= -4 && inside <= edge;
    })?.id;
  const clickedArt = (pos: { x: number; y: number } | undefined | null): boolean => {
    const art = pos && props.onArt && artUnder(pos);
    if (!art) return false;
    selectObject(undefined);
    props.onArt!(art);
    return true;
  };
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
      if (clickedArt(pos)) return;
      if (backdrop) return void backdrop();
      const typing = !!useEditor.getState().inlineEditingId;
      selectObject(undefined);
      if (!typing) props.onEmpty?.();
      return;
    }
    startMarquee(pos, touch, !touch && !!ev.shiftKey, {
      clicked: (out) => {
        if (out === 'keep' || clickedArt(pos)) return;
        if (backdrop) return backdrop();
        selectObject(undefined);
        props.onEmpty?.();
      },
    });
  };
  /** The Lock the last press began a box select on, once it was dragged (its tap is then no click). */
  const boxedFrom = useRef<string | undefined>(undefined);
  /** A press on a Lock (`objectHit` 'locked'), before it selects: a drag from it box-selects, a click is the press's own. */
  const pressLocked = (id: string, e: Konva.KonvaEventObject<PointerEvent>) => {
    // A second finger (pinch) cancels the box select.
    if (marqueeRef.current) return marqueeRef.current.stop();
    const st = useEditor.getState();
    const pos = pointerOnSlide(e.target.getStage(), 1);
    if (!pos || backgroundPress(marqueeOn, { inlineEditing: !!st.inlineEditingId, touches: 1 }) !== 'marquee')
      return;
    const before = { ids: [...st.objectIds], primary: st.objectId };
    const touch = e.evt.pointerType === 'touch';
    startMarquee(pos, touch, !touch && !!e.evt.shiftKey, {
      dragged: () => {
        boxedFrom.current = id;
        endPress();
        if (release.current) release.current.moved = true;
        if (before.ids.length) selectObjects(before.ids, before.primary, canvasTools);
        else selectObject(undefined);
      },
    });
  };
  /**
   * A box select from `pos` (stage px) until the release, Escape or a second finger. `dragged`: once, when the drag
   * passes the threshold; `clicked`: a release without a drag.
   */
  const startMarquee = (
    pos: { x: number; y: number },
    touch: boolean,
    shift: boolean,
    told: { dragged?: () => void; clicked?: (out: 'clear' | 'keep') => void },
  ) => {
    const host = stageContainerRef.current;
    const at = (cx: number, cy: number) => {
      const r = host?.getBoundingClientRect();
      return r ? { x: cx - r.left, y: cy - r.top } : pos;
    };
    const drag: MarqueeDrag = { start: pos, now: pos, touch, shift };
    let boxed = false;
    const move = (x: number, y: number) => {
      const m = marqueeRef.current;
      if (!m) return;
      m.drag = { ...m.drag, now: at(x, y) };
      const box = marqueeBox(m.drag, scale);
      if (box && !boxed) {
        boxed = true;
        told.dragged?.();
      }
      marqueeFeed.current?.(box ? m.drag : undefined);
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
      if (out === 'clear' || out === 'keep') told.clicked?.(out);
      else if (out.select) selectObjects(out.select.ids, out.select.primary, canvasTools);
      else selectObject(undefined);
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
  /** Type in the shape pressed twice, or in the words of one: whether it takes any. The first press selected it. */
  const typeIn = (o: SlideObject, e: Konva.KonvaEventObject<Event>, touch: boolean): boolean => {
    if (!useEditor.getState().objectIds.includes(o.id)) return false;
    if (!pairOf(drawn.objects, o.id) && !holdsWords(o)) return false;
    const pos = pointerOnSlide(e.target.getStage(), scale);
    return props.onTypeIn!(o.id, touch, (id) => {
      const words = drawn.objects.find((x) => x.id === id);
      return pos && words?.type === 'text' ? hitTestObjectOffset(words, pos.x, pos.y) : 0;
    });
  };
  // 0.18 ES3: a member selected alone shows its group's box dashed (hidden while it is dragged or resized).
  const outline =
    groupInside && !liveBox && !props.readOnly
      ? groupOutline(
          { objects: drawn.objects },
          // A shape and its words are one member of a larger group, and alone no group to show.
          !pair
            ? objectIds
            : groupMembers({ objects: drawn.objects }, pair.shape.id).length > 2
              ? [pair.shape.id]
              : [],
          drawnBox,
        )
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
      {guides.gaps?.map((g) => {
        // A bar from thing to thing with a tick at each end, for each of the equal spaces.
        const t = 6 / scale;
        const way: [number, number][] = [
          [g.from, g.at - t],
          [g.from, g.at + t],
          [g.from, g.at],
          [g.to, g.at],
          [g.to, g.at - t],
          [g.to, g.at + t],
        ];
        return (
          <Line
            key={`gap${g.axis}${g.from}`}
            name="equal-gap"
            points={way.flatMap(([a, b]) => (g.axis === 'x' ? [a, b] : [b, a]))}
            stroke="#f0f"
            strokeWidth={2 / scale}
            listening={false}
          />
        );
      })}
      <CanvasGuides objects={drawn.objects} slideRect={props.slideRect} scale={scale} />
      <CropHandles objects={drawn.objects} scale={scale} around={around} readOnly={props.readOnly} />
      <Transformer
        ref={(t) => {
          tr.current = t;
          edgeFrame(t);
        }}
        rotateEnabled={!lockedSel && !tableSel && !heldSel && !ownPoints}
        keepRatio={aspect}
        borderEnabled={!ownPoints}
        enabledAnchors={heldSel || ownPoints ? [] : aspect ? CORNER_ANCHORS : ALL_ANCHORS}
        onTransformStart={() => {
          const t = tr.current;
          transformFrom.current = t && t.nodes().length > 1 ? trBox(t) : undefined;
        }}
        anchorDragBoundFunc={snapAnchor}
        onTransformEnd={() => {
          const t = tr.current;
          useEditor.setState({ guides: { x: [], y: [] } });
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
        onTransform={() => overlayFollow()}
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
      className={`canvasbox${painting ? ' painting' : ''}${dropping ? ' dropping' : ''}${zoomed ? ' zoomed' : ''}`}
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
          ...(zoomed ? { margin: `${around.y}px ${around.x}px` } : {}),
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
        {lines.layer}
        {props.onDraw && !props.readOnly && (
          <DrawLayer
            size={size}
            around={around}
            scale={scale}
            objects={drawn.objects}
            guides={props.deckGuides}
            onDraw={props.onDraw}
          />
        )}
        <canvas
          ref={hold}
          data-picture-hold=""
          aria-hidden="true"
          width={0}
          height={0}
          style={{
            display: 'none',
            position: 'absolute',
            left: -around.x,
            top: -around.y,
            width: size.w + 2 * around.x,
            height: size.h + 2 * around.y,
            pointerEvents: 'none',
          }}
        />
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
                <Icon name={isQrPlace(o) ? 'qr' : 'image'} size={16} />{' '}
                {isQrPlace(o) ? 'Add a QR code' : 'Add an image'}
              </button>
            )}
          </div>
        ))}
        {slide.objects.map((o) =>
          o.type === 'text' &&
          (!o.text || props.frames) &&
          o.origin?.src === 'ordo' &&
          o.origin.ph &&
          inlineEditingId !== o.id ? (
            <EmptyBox
              key={o.id}
              o={o}
              prompt={promptFor(o, slide, asShown, props.backgroundMediaId, scale, coarse)}
              scale={scale}
              readOnly={!!props.readOnly || !!o.text}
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
