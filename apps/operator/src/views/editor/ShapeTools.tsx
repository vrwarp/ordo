import { useFieldTag } from '../../components/fieldTag.ts';
import type { ImageObject, ShapeObject, SlideObject, Theme } from '@ordo/domain';
import { PRESET_GEOMS, pathData, presetGeometry } from '@ordo/renderer/geom/index.ts';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../../components/Icons.tsx';
import { isCoarsePointer, useCoarsePointer } from '../../components/pointer.ts';
import { selectObject, useEditor } from './editorStore.ts';
import { useEditorTools } from './editorTools.ts';
import { writeObject } from './objectWrite.ts';
import { GRID_KEYS, InsertPopover, wrapMove } from './InsertPopover.tsx';
import { createFrameWriter, setPreviewOverride } from './lockedWrite.ts';
import type { ObjectBarContext } from './objectBars.ts';
import {
  canFlip,
  canMaskWith,
  newArrow,
  newCalloutPair,
  newPresetShape,
  newProgressBar,
  PREFIX_MAX,
  PROGRESS_DEFAULTS,
  PROGRESS_MAX,
  withAdj,
  withFlip,
  withMask,
  tileOf,
  withPreset,
} from './ops/shapes.ts';
import { pairOf } from './ops/shapeText.ts';
import { adjLabel } from './shapeAdjLabels.ts';
import {
  allShapes,
  allShapesCount,
  isLinePreset,
  LINE_TILES,
  SHAPE_ROWS,
  type ShapeTileId,
  searchShapes,
  shapeLabel,
  WITH_TEXT,
} from './shapeCatalog.ts';
import { adjValue, effectiveAdj, shapeHandles } from './shapeHandles.ts';
import { type InsertColours, pushRecent, readRecents, SHAPE_FALLBACK } from './shapeInsert.ts';

/*
 * Track S's views (design-editor-tools §3.2, §3.5): the shape gallery (curated rows, All shapes, search,
 * recents, a caption strip naming the focused or pressed tile, long-press names without inserting), its three
 * uses (insert, Change shape, Crop to shape), the progress bar's two-number gallery, the Object panel's
 * Shape name + Change shape + Adjust sliders, the Arrange flips, and the shape bar's Change shape action.
 * Every write goes through the lock read at call time (`lockedWrite`, frame writers for sliders), slider drags
 * coalesce on `geom:${id}:adj`, and hover previews (desktop, Change shape only) go through the editor's
 * previewOverride seam, never the draft.
 */

const WHITE = { r: 255, g: 255, b: 255, a: 1 };
/** A press at least this long names a tile without inserting it (§3.2). */
export const LONG_PRESS_MS = 450;
/** Tiles per row of the gallery's grid (arrow keys move by row). */
const HOVER_MS = 80;

// ---- tile icons ------------------------------------------------------------------------------------------

const iconMemo = new Map<string, { fill: string; stroke: string }>();

/** A preset's outline as SVG path data, at a 36 x 36 (or 36 x 24) box, memoised. */
function presetIcon(id: string): { fill: string; stroke: string } {
  const hit = iconMemo.get(id);
  if (hit) return hit;
  const tall = PRESET_GEOMS.has(id) && !isLinePreset(id);
  const w = 32;
  const h = tall ? 32 : 22;
  const built = presetGeometry(id, w, h);
  const fill: string[] = [];
  const stroke: string[] = [];
  for (const p of built?.paths ?? []) {
    const d = pathData(p, 2);
    if (p.fill !== 'none') fill.push(d);
    if (p.stroke) stroke.push(d);
  }
  const out = { fill: fill.join(' '), stroke: stroke.join(' ') };
  if (iconMemo.size > 400) iconMemo.clear();
  iconMemo.set(id, out);
  return out;
}

/** A gallery tile's picture: the preset's outline, or a line with its heads. */
export function ShapeIcon({ id }: { id: ShapeTileId }) {
  if ((LINE_TILES as readonly string[]).includes(id)) {
    return (
      <svg width="28" height="28" viewBox="0 0 36 36" aria-hidden="true">
        <line x1="5" y1="30" x2="31" y2="6" stroke="currentColor" strokeWidth="2.5" />
        {id !== 'line' && <path d="M31 6 L22 9 L28 15 Z" fill="currentColor" />}
        {id === 'doubleArrow' && <path d="M5 30 L14 27 L8 21 Z" fill="currentColor" />}
      </svg>
    );
  }
  const { fill, stroke } = presetIcon(id);
  const line = isLinePreset(id);
  const tall = !line;
  return (
    <svg width="28" height="28" viewBox="0 0 36 36" aria-hidden="true">
      <g transform={`translate(2 ${tall ? 2 : 7})`}>
        {fill && <path d={fill} fill="currentColor" fillOpacity={0.55} fillRule="evenodd" />}
        {stroke && <path d={stroke} fill="none" stroke="currentColor" strokeWidth={line ? 2.2 : 1.4} />}
      </g>
    </svg>
  );
}

/**
 * A tile press on a touch screen: a press shorter than LONG_PRESS_MS is a tap (it picks the tile); a longer
 * one only names it in the caption (§3.2). A mouse click never calls `down`, so it is always a tap. The times are the
 * events' own (`timeStamp`), not when a busy page came to handle them: a quick tap handled late is still a tap.
 */
export function longPress(ms: number = LONG_PRESS_MS) {
  let start: number | undefined;
  let end: number | undefined;
  return {
    down(at: number) {
      start = at;
      end = undefined;
    },
    up(at: number) {
      end = at;
    },
    cancel() {
      start = undefined;
    },
    /** At the click (made at `at`): whether it was a tap (pick) rather than a long press (name only). */
    tap(at: number): boolean {
      const s = start;
      start = undefined;
      return s === undefined || (end ?? at) - s < ms;
    },
  };
}

// ---- the gallery -----------------------------------------------------------------------------------------

export type ShapeGalleryMode = 'insert' | 'change' | 'mask';

export interface ShapeGalleryProps {
  readonly mode: ShapeGalleryMode;
  /** A tile was chosen (mask: undefined = None). */
  onPick(id: ShapeTileId | undefined): void;
  /** Hover preview on a fine pointer (change); undefined ends it. */
  onPreview?(id: ShapeTileId | undefined): void;
  /** The current shape (pressed tile). */
  readonly current?: ShapeTileId;
  /** Only the lines and arrows (the island's Line). */
  readonly lines?: boolean;
  readonly disabled?: boolean;
}

type Section = { id: string; label: string; tiles: readonly ShapeTileId[] };

const allowed = (mode: ShapeGalleryMode) => (id: ShapeTileId) =>
  mode !== 'mask' || ((LINE_TILES as readonly string[]).includes(id) ? false : canMaskWith(id));

/**
 * The shape gallery (§3.2): headings always visible, tiles 44 px at least, arrow keys move through every tile
 * shown, Enter or a click picks; on a fine pointer the first tile takes focus on open and typing a letter
 * moves to Search; on a coarse pointer nothing takes focus (the keyboard would cover the gallery) and a long
 * press names a tile without picking it. The foot names the tile under the pointer or the keyboard's focus (the few
 * lines have a tooltip and no foot). `All 187 >` (then `< Fewer`) replaces the content with every preset in
 * PowerPoint's nine categories. Inserting, the lines have their own entry beside Shape (`lines`: the
 * tiles alone), so Shape starts at Basic; Search and All shapes find them there too.
 */
export function ShapeGallery({ mode, onPick, onPreview, current, lines, disabled }: ShapeGalleryProps) {
  const coarse = useCoarsePointer();
  const [query, setQuery] = useState('');
  const [all, setAll] = useState(false);
  const [caption, setCaption] = useState('');
  const [at, setAt] = useState(0);
  const [recents] = useState(() => (mode === 'insert' && !lines ? readRecents() : []));
  const tiles = useRef<(HTMLButtonElement | null)[]>([]);
  const search = useRef<HTMLInputElement>(null);
  const press = useRef(longPress());
  const hover = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const sections: Section[] = useMemo(() => {
    const ok = allowed(mode);
    if (query.trim()) return [{ id: 'results', label: 'Results', tiles: searchShapes(query).filter(ok) }];
    if (all) return allShapes().map((c) => ({ id: c.id, label: c.label, tiles: c.tiles.filter(ok) }));
    const shown = SHAPE_ROWS.filter((r) => (r.id === 'lines' ? lines || mode === 'change' : !lines));
    const rows: Section[] = shown.map((r) => ({
      id: r.id,
      label: r.label,
      tiles: r.tiles.filter(ok),
    }));
    return recents.length ? [{ id: 'recent', label: 'Recent', tiles: recents.filter(ok) }, ...rows] : rows;
  }, [query, all, mode, lines, recents]);
  const flat = sections.flatMap((s) => s.tiles);

  // Open: the first tile takes focus on a fine pointer.
  // biome-ignore lint/correctness/useExhaustiveDependencies: on open and view change only
  useEffect(() => {
    if (isCoarsePointer()) return;
    setAt(0);
    tiles.current[0]?.focus();
  }, [all]);
  useEffect(
    () => () => {
      if (hover.current) clearTimeout(hover.current);
    },
    [],
  );

  const endPreview = () => {
    if (hover.current) clearTimeout(hover.current);
    hover.current = undefined;
    onPreview?.(undefined);
  };
  const pick = (id: ShapeTileId | undefined) => {
    endPreview();
    if (!disabled) onPick(id);
  };
  let n = -1;
  return (
    <div
      className="ins-gallery shp-gallery"
      data-gallery={lines ? 'line' : mode === 'insert' ? 'shape' : `shape-${mode}`}
    >
      {!lines && (
        <div className="shp-head">
          <input
            ref={search}
            type="search"
            className="shp-search"
            placeholder="Search"
            aria-label="Search shapes"
            value={query}
            maxLength={40}
            onChange={(e) => {
              setQuery(e.target.value);
              setAt(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown' && flat.length) {
                e.preventDefault();
                tiles.current[0]?.focus();
              }
            }}
          />
        </div>
      )}
      <div
        className="shp-body"
        role="grid"
        aria-label={
          mode === 'mask'
            ? 'Crop to shape'
            : mode === 'change'
              ? 'Change shape'
              : lines
                ? 'Lines and arrows'
                : 'Shapes'
        }
        onMouseLeave={() => {
          endPreview();
          setCaption('');
        }}
        onKeyDown={(e) => {
          if (GRID_KEYS.has(e.key)) {
            e.preventDefault();
            const next = wrapMove(
              tiles.current
                .slice(0, flat.length)
                .map((t) => ({ x: t?.offsetLeft ?? 0, y: t?.offsetTop ?? 0 })),
              at,
              e.key,
            );
            setAt(next);
            tiles.current[next]?.focus();
            return;
          }
          // Typing a letter searches (desktop: the first tile has the focus).
          if (
            !lines &&
            e.key.length === 1 &&
            /[a-z0-9]/i.test(e.key) &&
            !e.ctrlKey &&
            !e.metaKey &&
            !e.altKey
          ) {
            e.preventDefault();
            setQuery(query + e.key);
            search.current?.focus();
          }
        }}
      >
        {mode === 'mask' && (
          <div className="shp-row" role="row">
            <button
              type="button"
              role="gridcell"
              className={`shp-tile shp-none${current === undefined ? ' on' : ''}`}
              data-shape-tile="none"
              aria-label="No shape (uncropped)"
              aria-pressed={current === undefined}
              disabled={disabled}
              onClick={() => pick(undefined)}
            >
              <Icon name="close" size={16} />
            </button>
          </div>
        )}
        {sections.map((s) => (
          <div key={s.id} className="shp-section">
            {!lines && <div className="shp-row-label">{s.label}</div>}
            <div className="shp-row" role="row">
              {s.tiles.length === 0 && <span className="muted small">No shapes match.</span>}
              {s.tiles.map((id) => {
                n++;
                const i = n;
                const name = shapeLabel(id);
                // A recent tile repeats one below: its own name keeps every tile's name unique.
                const aria = s.id === 'recent' ? `Recent: ${name}` : name;
                return (
                  <button
                    key={`${s.id}:${id}`}
                    ref={(el) => {
                      tiles.current[i] = el;
                    }}
                    type="button"
                    role="gridcell"
                    tabIndex={i === at ? 0 : -1}
                    className={`shp-tile${current === id ? ' on' : ''}`}
                    data-shape-tile={id}
                    aria-label={aria}
                    aria-pressed={mode === 'insert' ? undefined : current === id}
                    title={lines && !coarse ? name : undefined}
                    disabled={disabled}
                    onFocus={(e) => {
                      setAt(i);
                      // Not for the focus the first tile is given on opening with the mouse.
                      if (e.currentTarget.matches(':focus-visible')) setCaption(name);
                    }}
                    onMouseEnter={() => {
                      if (!lines && !coarse) setCaption(name);
                      if (!onPreview || coarse || disabled) return;
                      if (hover.current) clearTimeout(hover.current);
                      hover.current = setTimeout(() => onPreview(id), HOVER_MS);
                    }}
                    onPointerDown={(e) => {
                      if (e.pointerType === 'mouse') return;
                      setCaption(name);
                      press.current.down(e.timeStamp);
                    }}
                    onPointerUp={(e) => press.current.up(e.timeStamp)}
                    onPointerCancel={() => press.current.cancel()}
                    onContextMenu={(e) => {
                      // A long press on a touch screen opens the context menu: it names, never inserts.
                      if (coarse) e.preventDefault();
                    }}
                    onClick={(e) => {
                      if (press.current.tap(e.timeStamp)) pick(id);
                    }}
                  >
                    <ShapeIcon id={id} />
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      {(!lines || coarse || caption) && (
        <div className="shp-foot">
          <span className="shp-caption" aria-live="polite" data-shape-caption>
            {caption || (coarse ? `Tap a ${lines ? 'line' : 'shape'}; hold to see its name` : '')}
          </span>
          {!query && !lines && (
            <button
              type="button"
              className="small ghost shp-all"
              aria-label={all ? 'Fewer shapes' : `All ${allShapesCount()} shapes`}
              onClick={() => setAll(!all)}
            >
              {all && <Icon name="chevronLeft" size={14} />}
              {all ? 'Fewer' : `All ${allShapesCount()}`}
              {!all && <Icon name="chevronRight" size={14} />}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// ---- insert galleries ------------------------------------------------------------------------------------

export interface ShapeInsertProps {
  readonly theme: Theme;
  readonly colours?: InsertColours;
  /** Insert these (one `change()`); `edit`: the last is a text box to type into (callouts). */
  onInsert(objects: SlideObject[], opts?: { edit?: boolean; draw?: boolean }): void;
  /** Line's gallery: the lines and arrows alone. */
  readonly lines?: boolean;
}

const AT = { cx: 960, cy: 540 };

/** The objects a shape tile inserts: a callout or banner with its words, a line, or a filled shape. */
export function shapeInsert(
  theme: Theme,
  id: ShapeTileId,
  colours: InsertColours | undefined,
): { objects: SlideObject[]; edit: boolean } {
  const fill = colours?.fill ?? SHAPE_FALLBACK;
  const line = colours?.line ?? WHITE;
  if (WITH_TEXT.has(id)) return { objects: newCalloutPair(theme, id, AT, fill), edit: true };
  // Over a picture or video, lines and connectors are white with a dark shadow (§3.2).
  const shadow = colours?.shadow;
  if (id === 'line' || id === 'arrow' || id === 'doubleArrow')
    return { objects: [newArrow(id === 'doubleArrow' ? 'double' : id, AT, line, shadow)], edit: false };
  return { objects: [newPresetShape(id, AT, isLinePreset(id) ? line : fill, shadow)], edit: false };
}

/** Shape v and Line v: the gallery; a tile is drawn on the slide (or inserted) once and the host closes the gallery (P3). */
export function ShapeInsertGallery({ theme, colours, onInsert, lines }: ShapeInsertProps) {
  const done = useRef(false);
  // A tile picked with the keyboard goes in at once: drawing takes a pointer.
  const keyed = useRef(false);
  return (
    <div
      style={{ display: 'contents' }}
      onKeyDownCapture={() => {
        keyed.current = true;
      }}
      onPointerDownCapture={() => {
        keyed.current = false;
      }}
    >
      <ShapeGallery
        mode="insert"
        lines={lines}
        onPick={(id) => {
          if (!id || done.current) return;
          done.current = true;
          pushRecent(id);
          const { objects, edit } = shapeInsert(theme, id, colours);
          onInsert(objects, { edit, draw: !keyed.current });
        }}
      />
    </div>
  );
}

/** A number typed in a field: finite, 0 to PROGRESS_MAX, else undefined. */
export function amountOf(s: string): number | undefined {
  const v = Number(String(s).replace(/[,\s]/g, '').slice(0, 20));
  return Number.isFinite(v) && v >= 0 && v <= PROGRESS_MAX ? v : undefined;
}

/** Progress v (§3.5): Goal and Raised (and a prefix such as "$"), then Insert. */
export function ProgressGallery({ theme, colours, onInsert }: ShapeInsertProps) {
  const [goal, setGoal] = useState(String(PROGRESS_DEFAULTS.goal));
  const [raised, setRaised] = useState(String(PROGRESS_DEFAULTS.raised));
  const [prefix, setPrefix] = useState('$');
  const done = useRef(false);
  const g = amountOf(goal);
  const r = amountOf(raised);
  const why =
    g === undefined || g <= 0 ? 'Enter a goal above 0.' : r === undefined ? 'Enter the amount raised.' : '';
  const insert = () => {
    if (why || done.current || g === undefined || r === undefined) return;
    done.current = true;
    onInsert(
      newProgressBar(
        theme,
        g,
        r,
        prefix,
        AT,
        colours?.fill ?? SHAPE_FALLBACK,
        colours?.ink ?? WHITE,
        undefined,
        colours?.shadow,
      ),
    );
  };
  return (
    <form
      className="ins-gallery prog-gallery"
      data-gallery="progress"
      onSubmit={(e) => {
        e.preventDefault();
        insert();
      }}
    >
      <label className="prog-field">
        <span>Goal</span>
        <input inputMode="decimal" value={goal} maxLength={20} onChange={(e) => setGoal(e.target.value)} />
      </label>
      <label className="prog-field">
        <span>Raised</span>
        <input
          inputMode="decimal"
          value={raised}
          maxLength={20}
          onChange={(e) => setRaised(e.target.value)}
        />
      </label>
      <label className="prog-field">
        <span>Before numbers</span>
        <input value={prefix} maxLength={PREFIX_MAX} onChange={(e) => setPrefix(e.target.value)} />
      </label>
      <span className="muted small" role="status">
        {why || 'A bar, its fill, and a label. Edit the label and drag the fill to update it later.'}
      </span>
      <button type="submit" className="small primary" disabled={!!why}>
        Insert progress bar
      </button>
    </form>
  );
}

// ---- Change shape and Crop to shape ----------------------------------------------------------------------

/** The current tile of a shape (`tileOf`): its preset, else its legacy kind (rounded: Rounded rectangle; heads: Arrow). */
export function currentTile(o: ShapeObject): ShapeTileId | undefined {
  return tileOf(o);
}

/** A button that opens a style gallery (stays open on touch, closes on a desktop click, §P3). */
function GalleryButton(props: {
  label: string;
  /** The choice in force, after the label. */
  value?: string;
  className?: string;
  disabled?: boolean;
  dataAttr: string;
  children: (close: () => void) => ReactNode;
  onClose?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const close = () => {
    setOpen(false);
    props.onClose?.();
  };
  return (
    <>
      <button
        ref={btn}
        type="button"
        className={props.className ?? 'small'}
        disabled={props.disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-shape-action={props.dataAttr}
        onClick={() => (open ? close() : setOpen(true))}
      >
        {props.value ? `${props.label}: ${props.value}` : props.label}
        <Icon name="chevronDown" size={12} />
      </button>
      <InsertPopover
        anchor={btn}
        open={open && !props.disabled}
        onClose={close}
        label={props.label}
        width={420}
      >
        {props.children(close)}
      </InsertPopover>
    </>
  );
}

/**
 * Change shape v (bar and panel): the shape gallery over a shape; a tile writes `withPreset` (one undo step);
 * on a fine pointer, resting on a tile previews it on the canvas (never the draft).
 */
export function ChangeShapeButton(props: {
  o: ShapeObject;
  slideId: string;
  disabled: boolean;
  write: (fn: (x: SlideObject) => SlideObject) => void;
  className?: string;
}) {
  const { o, slideId } = props;
  const tools = useEditorTools();
  const preview = (id: ShapeTileId | undefined) =>
    setPreviewOverride(id ? { slideId, id: o.id, object: withPreset(o, id) } : undefined, tools.insert);
  return (
    <GalleryButton
      label="Change shape"
      className={props.className}
      disabled={props.disabled}
      dataAttr="change-shape"
      onClose={() => preview(undefined)}
    >
      {(close) => (
        <ShapeGallery
          mode="change"
          current={currentTile(o)}
          disabled={props.disabled}
          onPreview={preview}
          onPick={(id) => {
            if (!id) return;
            props.write((x) => (x.type === 'shape' ? withPreset(x, id) : x));
            if (!isCoarsePointer()) close();
          }}
        />
      )}
    </GalleryButton>
  );
}

/** Change shape's gallery on its own, beside the right-click menu. */
export function ChangeShapePicker(props: { o: ShapeObject; slideId: string; close: () => void }) {
  const { o, slideId, close } = props;
  const tools = useEditorTools();
  const on = tools.insert;
  const preview = (id: ShapeTileId | undefined) =>
    setPreviewOverride(id ? { slideId, id: o.id, object: withPreset(o, id) } : undefined, on);
  // The menu can close with a tile still shown on the canvas.
  useEffect(() => () => setPreviewOverride(undefined, on), [on]);
  return (
    <ShapeGallery
      mode="change"
      current={currentTile(o)}
      onPreview={preview}
      onPick={(id) => {
        if (!id) return;
        close();
        writeObject(slideId, o.id, (x) => (x.type === 'shape' ? withPreset(x, id) : x));
      }}
    />
  );
}

/** Crop to shape's gallery on its own, beside the right-click menu. */
export function CropShapePicker(props: { o: ImageObject; slideId: string; close: () => void }) {
  return (
    <ShapeGallery
      mode="mask"
      current={props.o.mask?.preset}
      onPick={(id) => {
        props.close();
        writeObject(props.slideId, props.o.id, (x) => (x.type === 'image' ? withMask(x, id) : x));
      }}
    />
  );
}

/** Crop to shape v (picture section and bar): the closed shapes, None first; no hover preview (pixels). */
export function CropToShapeButton(props: {
  o: ImageObject;
  disabled: boolean;
  write: (fn: (x: SlideObject) => SlideObject) => void;
  /** In the floating bar: the words alone, so that a pick does not move the controls after it. */
  inBar?: boolean;
}) {
  const { o } = props;
  return (
    <GalleryButton
      label="Crop to shape"
      value={o.mask && !props.inBar ? (o.mask.preset ? shapeLabel(o.mask.preset) : 'Freeform') : undefined}
      className={props.inBar ? 'small ghost' : undefined}
      disabled={props.disabled}
      dataAttr="crop-to-shape"
    >
      {(close) => (
        <ShapeGallery
          mode="mask"
          current={o.mask?.preset}
          disabled={props.disabled}
          onPick={(id) => {
            props.write((x) => (x.type === 'image' ? withMask(x, id) : x));
            if (!isCoarsePointer()) close();
          }}
        />
      )}
    </GalleryButton>
  );
}

// ---- panel: shape name, Change shape, Adjust -------------------------------------------------------------

/** An adjust slider's readout: an angle in degrees, else a share of the shape (1/100,000 → %). */
function readout(axis: string, v: number): string {
  return axis === 'ang' ? `${Math.round(v / 60_000)}°` : `${Math.round(v / 1000)}%`;
}

/** The text box placed on a callout (its centre inside the shape's box), topmost first. */
export function calloutWords(objects: readonly SlideObject[], shape: ShapeObject): SlideObject | undefined {
  const b = shape.box;
  return [...objects]
    .reverse()
    .find(
      (o) =>
        o.type === 'text' &&
        o.box.x + o.box.w / 2 >= b.x &&
        o.box.x + o.box.w / 2 <= b.x + b.w &&
        o.box.y + o.box.h / 2 >= b.y &&
        o.box.y + o.box.h / 2 <= b.y + b.h,
    );
}

/**
 * The Shape section's geometry with track S on (§3.2): the shape's name with `Change shape`, then Adjust: one
 * slider per adjust value a handle moves and the label table names (others are never shown). A slider drag is
 * one undo step (`geom:${id}:adj`) and one write per frame, read against the lock when it runs.
 */
export function ShapeGeometryEditor(props: {
  o: ShapeObject;
  disabled: boolean;
  set: (fn: (x: SlideObject) => SlideObject, key?: string) => void;
}) {
  const { o, disabled, set } = props;
  const slideId = useEditor((s) => s.slideId) ?? '';
  const objects = useEditor((s) => {
    const sl = s.draft?.sections.flatMap((x) => x.slides).find((x) => x.id === s.slideId);
    return sl?.objects;
  });
  const preset = o.geom?.preset;
  const pairs = effectiveAdj(o.geom);
  const handles = preset ? shapeHandles(preset, o.box.w, o.box.h, pairs) : [];
  const refs = handles
    .flatMap((h) => h.refs)
    .filter((r, i, all) => all.findIndex((x) => x.name === r.name) === i && !!adjLabel(preset, r.name));
  // The panel's setter as it is now (it reads the lock when it runs); one writer per object.
  const setNow = useRef(set);
  setNow.current = set;
  const writer = useMemo(
    () =>
      createFrameWriter<{ name: string; v: number; id: string }>(({ name, v, id }) =>
        setNow.current((x) => (x.type === 'shape' ? withAdj(x, name, v) : x), `geom:${id}:adj`),
      ),
    [],
  );
  useEffect(() => () => writer.dispose(), [writer]);
  // Words in the shape's group are its own: the panel switches to them (ObjectPanel.tsx).
  const words =
    preset && WITH_TEXT.has(preset) && objects && !pairOf(objects, o.id)
      ? calloutWords(objects, o)
      : undefined;
  const tag = useFieldTag();
  return (
    <div className="col shp-geom" style={{ gap: 6 }} data-shape-geom-edit data-field={tag('geom')}>
      {/* The shape's name is the panel's title. */}
      <div className="row">
        <ChangeShapeButton o={o} slideId={slideId} disabled={disabled} write={(fn) => set(fn)} />
      </div>
      {refs.length > 0 && (
        <div className="col" style={{ gap: 4 }} role="group" aria-label="Adjust" data-shape-adjust>
          <span className="small muted">Adjust</span>
          {refs.map((r) => {
            const v = adjValue(preset!, o.box.w, o.box.h, pairs, r.name);
            const label = adjLabel(preset, r.name)!;
            return (
              <label key={r.name} className="shp-adj" data-adj-slider={r.name}>
                <span className="small">{label}</span>
                <input
                  type="range"
                  aria-label={label}
                  min={Math.ceil(r.lo)}
                  max={Math.floor(r.hi)}
                  step={1}
                  value={Math.round(Math.min(r.hi, Math.max(r.lo, v)))}
                  disabled={disabled}
                  onChange={(e) => writer.push({ name: r.name, v: Number(e.target.value), id: o.id })}
                  onPointerUp={() => writer.flush()}
                  onKeyUp={() => writer.flush()}
                  onBlur={() => writer.flush()}
                />
                <span className="small mono shp-readout">{readout(r.axis, v)}</span>
              </label>
            );
          })}
        </div>
      )}
      {words && (
        <div
          className="row small"
          style={{ gap: 8, alignItems: 'center' }}
          data-callout-words
          data-action={tag('select-callout-words')}
        >
          <span className="grow muted">Words are a separate text box</span>
          <button type="button" className="small" onClick={() => selectObject(words.id)}>
            Select
          </button>
        </div>
      )}
    </div>
  );
}

/** Position and size: Flip horizontal and Flip vertical for shapes and pictures (§3.2: orientation, not an effect). */
export function FlipButtons(props: {
  o: SlideObject;
  disabled: boolean;
  set: (fn: (x: SlideObject) => SlideObject) => void;
}) {
  const { o } = props;
  const tag = useFieldTag();
  if ((o.type !== 'shape' && o.type !== 'image') || !canFlip(o)) return null;
  return (
    <div className="row wrap shp-flips" role="group" aria-label="Flip" data-arrange-flip>
      <button
        type="button"
        data-field={tag('flipH')}
        className={o.flipH ? 'small on' : 'small'}
        aria-pressed={!!o.flipH}
        disabled={props.disabled}
        onClick={() => props.set((x) => withFlip(x, 'h'))}
      >
        Flip horizontal
      </button>
      <button
        type="button"
        data-field={tag('flipV')}
        className={o.flipV ? 'small on' : 'small'}
        aria-pressed={!!o.flipV}
        disabled={props.disabled}
        onClick={() => props.set((x) => withFlip(x, 'v'))}
      >
        Flip vertical
      </button>
    </div>
  );
}

// ---- floating bar ----------------------------------------------------------------------------------------

/** The shape bar's first action with S on: Change shape v (replaces the legacy select and the name pill). */
export function ShapeBarChangeShape({ o, off, setObj, slideId }: ObjectBarContext) {
  if (o.type !== 'shape') return null;
  return (
    <ChangeShapeButton
      o={o}
      slideId={slideId}
      disabled={off}
      className="small ghost"
      write={(fn) => setObj(fn)}
    />
  );
}

/** The picture bar's Crop to shape v (a bar slot after Crop; pictures, not videos: CropControl.tsx). */
export function PictureBarCropToShape({ o, off, setObj }: ObjectBarContext) {
  const tools = useEditorTools();
  if (!tools.shapes || o.type !== 'image' || o.play) return null;
  return <CropToShapeButton o={o} disabled={off} inBar write={(fn) => setObj(fn)} />;
}
