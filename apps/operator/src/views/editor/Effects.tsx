import type { Box, Glow, ImageObject, Reflection, Shadow, ShapeObject, SlideObject } from '@ordo/domain';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { ColorPill } from '../../components/ColorPicker.tsx';
import {
  DIRECTIONS,
  EFFECT_LABEL,
  type EffectName,
  type EffectSwitches,
  effectRows,
  effectsTarget,
  fxKey,
  GLOW_TILES,
  glowOf,
  glowTileOf,
  INNER_SHADOW_TILES,
  innerShadowTileOf,
  pixelHeavy,
  RANGES,
  REFLECTION_ON,
  reflectionTileOf,
  SHADOW_TILES,
  SOFT_EDGE_TILES,
  shadowDirection,
  shadowDistance,
  shadowTileOf,
  softEdgePx,
  softEdgeShareOf,
  softEdgeTileOf,
  within,
  withShadowDirection,
  withShadowDistance,
  withShadowSoftness,
} from './effects.ts';
import { setEditorUi, useEditor } from './editorStore.ts';
import { useEditorTools } from './editorTools.ts';
import { InsertPopover } from './InsertPopover.tsx';
import { ShapeShadowField } from './ObjectShapeFields.tsx';
import { gestureKey } from './history.ts';
import { createFrameWriter, everyMs, lockedWrite, onLockEngage, setPreviewOverride } from './lockedWrite.ts';
import { type ObjectBarContext, registerBarAction } from './objectBars.ts';
import type { ObjectSectionContext } from './objectSections.ts';
import type { InsertBackground } from './ops/insert.ts';
import { withEffect } from './ops/insert.ts';
import { PresetTiles } from './PresetTiles.tsx';

/*
 * Track E (design-editor-tools §3.3): the Effects of pictures and shapes. Level 1 is a row of plain-word tiles per
 * effect, None first (picture: Shadow, Soft edges, Reflection; shape: Shadow, Glow with its colour, Soft edges); one
 * "Options" disclosure holds level 2 (shadow softness and distance with four direction chips and a colour; inner
 * shadow on pictures; glow size; reflection size and gap; soft edge size), two plain sliders per effect, the number
 * only in a readout. The bar's `Effects ▾` (desktop, through track I's slot registry) holds two rows and "More
 * effects…", which opens this section in the Object panel.
 *
 * A row shows only when E's switch and the effect's draw switch are both on (`effectRows`). Writes go through the
 * section's or the bar's setter inside `lockedWrite` (the live lock is read when the write runs); a tile is one
 * undo step; a slider drag coalesces into one step and one journal write under `fx:<id>:<effect>`, one write per
 * frame (pixel-heavy picture soft edge and inner shadow: one per 100 ms) plus one on release, and a pending write is
 * dropped when the lock engages, the selection changes or the section unmounts. Desktop hover previews only the
 * cheap effects (never picture soft edge or inner shadow).
 */

type FxObject = ShapeObject | ImageObject;
type Setter = (fn: (x: SlideObject) => SlideObject, key?: string) => void;

/** The draw switches, injected by tests (default: the build's `PICTURE_SHADOW_ON`, `PICTURE_FX_ON`). */
export type DrawSwitches = Omit<EffectSwitches, 'effects'>;

const BLACK_BG: InsertBackground = { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } };

/** The slide's background as a new glow's colour sees it (a slide without a picture is drawn on black). */
function backgroundOf(ctx: {
  slide?: { backgroundMediaId?: string };
  draft?: { backgroundMediaId?: string };
}) {
  return ctx.slide?.backgroundMediaId || ctx.draft?.backgroundMediaId
    ? ({ kind: 'media' } as const)
    : BLACK_BG;
}

/** One effect's write: `value` (undefined: None) through the setter, inside the lock check at call time. */
export function writeFx(set: Setter, effect: EffectName, value: unknown, key?: string): void {
  lockedWrite(() =>
    set(
      (x) =>
        x.type === 'image' || x.type === 'shape'
          ? (withEffect(x as FxObject, effect, value) as SlideObject)
          : x,
      key,
    ),
  );
}

/** Tile rows: a preview of `effect` at `value` on a fine pointer, for the cheap effects only (§4.3). */
function previewer(o: FxObject, slideId: string, effect: EffectName, insert: boolean) {
  const target = effectsTarget(o);
  if (!target || pixelHeavy(target, effect)) return undefined;
  return (value: unknown) =>
    setPreviewOverride(
      value === undefined && !(effect in o)
        ? undefined
        : { slideId, id: o.id, object: withEffect(o, effect, value) as SlideObject },
      insert,
    );
}

// ---- level 1: the tile rows ------------------------------------------------------------------------------------

interface RowProps {
  o: FxObject;
  slideId: string;
  disabled: boolean;
  set: Setter;
  bg: InsertBackground;
  /** After a tile is picked (the bar's popover closes on a click, as menus do on desktop, P3). */
  picked?: () => void;
}

function ShadowRow({ o, slideId, disabled, set, picked }: RowProps) {
  const tools = useEditorTools();
  const preview = previewer(o, slideId, 'shadow', tools.insert);
  return (
    <PresetTiles<keyof typeof SHADOW_TILES>
      label={EFFECT_LABEL.shadow}
      tiles={[
        { id: 'subtle', label: 'Subtle', value: 'subtle' },
        { id: 'strong', label: 'Strong', value: 'strong' },
      ]}
      current={shadowTileOf(o.shadow) as keyof typeof SHADOW_TILES | undefined}
      disabled={disabled}
      onPick={(t) => {
        setPreviewOverride(undefined);
        writeFx(set, 'shadow', t ? SHADOW_TILES[t] : undefined);
        picked?.();
      }}
      onPreview={preview && ((t) => preview(t ? SHADOW_TILES[t] : undefined))}
    />
  );
}

function GlowRow({ o, slideId, disabled, set, bg, picked }: RowProps) {
  const tools = useEditorTools();
  if (o.type !== 'shape') return null;
  const preview = previewer(o, slideId, 'glow', tools.insert);
  const glowAt = (t: keyof typeof GLOW_TILES) => glowOf(GLOW_TILES[t], o.glow?.color, bg);
  return (
    <div className="fx-row-with-colour">
      <PresetTiles<keyof typeof GLOW_TILES>
        label={EFFECT_LABEL.glow}
        tiles={[
          { id: 'small', label: 'Small', value: 'small' },
          { id: 'medium', label: 'Medium', value: 'medium' },
          { id: 'large', label: 'Large', value: 'large' },
        ]}
        current={glowTileOf(o.glow) as keyof typeof GLOW_TILES | undefined}
        disabled={disabled}
        onPick={(t) => {
          setPreviewOverride(undefined);
          writeFx(set, 'glow', t ? glowAt(t) : undefined);
          picked?.();
        }}
        onPreview={preview && ((t) => preview(t ? glowAt(t) : undefined))}
      />
      {o.glow && (
        <span className="fx-colour" data-fx-colour="glow">
          <ColorPill
            value={o.glow.color}
            disabled={disabled}
            ariaLabel="Glow colour"
            onChange={(color) =>
              writeFx(set, 'glow', { ...(o.glow as Glow), color }, fxKey(o.id, 'glow', 'colour'))
            }
          />
        </span>
      )}
    </div>
  );
}

function SoftEdgeRow({ o, slideId, disabled, set, picked }: RowProps) {
  const tools = useEditorTools();
  const preview = previewer(o, slideId, 'softEdge', tools.insert);
  const px = (t: keyof typeof SOFT_EDGE_TILES) => softEdgePx(o.box as Box, SOFT_EDGE_TILES[t]);
  return (
    <PresetTiles<keyof typeof SOFT_EDGE_TILES>
      label={EFFECT_LABEL.softEdge}
      tiles={[
        { id: 'small', label: 'Small', value: 'small' },
        { id: 'medium', label: 'Medium', value: 'medium' },
        { id: 'large', label: 'Large', value: 'large' },
      ]}
      current={softEdgeTileOf(o.box as Box, o.softEdge) as keyof typeof SOFT_EDGE_TILES | undefined}
      disabled={disabled}
      onPick={(t) => {
        setPreviewOverride(undefined);
        writeFx(set, 'softEdge', t ? px(t) : undefined);
        picked?.();
      }}
      onPreview={preview && ((t) => preview(t ? px(t) : undefined))}
    />
  );
}

function ReflectionRow({ o, slideId, disabled, set, picked }: RowProps) {
  const tools = useEditorTools();
  if (o.type !== 'image') return null;
  const preview = previewer(o, slideId, 'reflection', tools.insert);
  return (
    <PresetTiles<'on'>
      label={EFFECT_LABEL.reflection}
      none="Off"
      tiles={[{ id: 'on', label: 'On', value: 'on' }]}
      current={reflectionTileOf(o.reflection) as 'on' | undefined}
      disabled={disabled}
      onPick={(t) => {
        setPreviewOverride(undefined);
        writeFx(set, 'reflection', t ? REFLECTION_ON : undefined);
        picked?.();
      }}
      onPreview={preview && ((t) => preview(t ? REFLECTION_ON : undefined))}
    />
  );
}

function InnerShadowRow({ o, disabled, set }: RowProps) {
  if (o.type !== 'image') return null;
  return (
    <PresetTiles<keyof typeof INNER_SHADOW_TILES>
      label={EFFECT_LABEL.innerShadow}
      tiles={[
        { id: 'soft', label: 'Soft', value: 'soft' },
        { id: 'strong', label: 'Strong', value: 'strong' },
      ]}
      current={innerShadowTileOf(o.innerShadow) as keyof typeof INNER_SHADOW_TILES | undefined}
      disabled={disabled}
      onPick={(t) => writeFx(set, 'innerShadow', t ? INNER_SHADOW_TILES[t] : undefined)}
    />
  );
}

// ---- level 2: sliders through the frame writer -----------------------------------------------------------------

/** Pointer drags of every Options slider, numbered: a drag's writes share one undo key (`gestureKey`). */
let gestures = 0;

/**
 * A slider's writer: one write per frame (or per 100 ms for pixel-heavy edits, `heavy`) plus one on release
 * (`flush`), each through `lockedWrite`; the lock engaging drops a pending value. A value pushed for one object is
 * never written to another: it carries the object's id and is dropped unless `currentId()` is still that id when it
 * is written. `write` gets the undo key: `undoKey` for keys pressed (they merge within 800 ms), and between `begin`
 * (pointer down) and `end` (pointer up, cancel or blur) the drag's own `gestureKey(undoKey, n)`, so a drag is one
 * undo step however long it rests and the next drag is its own (deepen E).
 */
export function createFxWriter(
  currentId: () => string,
  write: (v: number, key: string | undefined) => void,
  opts: { heavy?: boolean; schedule?: (fn: () => void) => () => void; undoKey?: string } = {},
) {
  const w = createFrameWriter<{ id: string; v: number; key: string | undefined }>(
    (p) => {
      if (p.id === currentId()) write(p.v, p.key);
    },
    { schedule: opts.schedule ?? (opts.heavy ? everyMs(100) : undefined) },
  );
  let gesture: number | undefined;
  const keyNow = () =>
    opts.undoKey === undefined || gesture === undefined ? opts.undoKey : gestureKey(opts.undoKey, gesture);
  return {
    /** A pointer drag starts: its writes are one undo step. */
    begin: () => {
      gesture = ++gestures;
    },
    push: (v: number) => w.push({ id: currentId(), v, key: keyNow() }),
    flush: () => w.flush(),
    /** The drag ends: what is pending is written (under the drag's key), and later keys pressed merge as keys. */
    end: () => {
      w.flush();
      gesture = undefined;
    },
    cancel: () => w.cancel(),
    dispose: () => w.dispose(),
  };
}

/** `createFxWriter` for a slider of `o`; the pending value is also dropped when the object or slide changes. */
function useFxWriter(
  o: FxObject,
  slideId: string,
  heavy: boolean,
  undoKey: string | undefined,
  write: (v: number, key: string | undefined) => void,
) {
  const latest = useRef({ id: o.id, write });
  latest.current = { id: o.id, write };
  const w = useMemo(
    () =>
      createFxWriter(
        () => latest.current.id,
        (v, k) => latest.current.write(v, k),
        { heavy, undoKey },
      ),
    [heavy, undoKey],
  );
  useEffect(() => () => w.dispose(), [w]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: drop a pending value when the object or slide changes
  useEffect(() => () => w.cancel(), [o.id, slideId]);
  return w;
}

function FxSlider({
  o,
  slideId,
  label,
  name = label,
  value,
  range,
  step = 1,
  shown: show = (v) => `${Math.round(v)} px`,
  heavy = false,
  disabled,
  undoKey,
  onValue,
}: {
  o: FxObject;
  slideId: string;
  label: string;
  /** The slider's accessible name when its visible label is shared ("Size"). */
  name?: string;
  value: number;
  range: readonly [number, number];
  step?: number;
  shown?: (v: number) => string;
  heavy?: boolean;
  disabled: boolean;
  /** The control's undo key (`fxKey(id, effect, control)`); a pointer drag writes it as one gesture. */
  undoKey: string;
  onValue(v: number, key: string | undefined): void;
}) {
  const w = useFxWriter(o, slideId, heavy, undoKey, onValue);
  const [shown, setShown] = useState(value);
  useEffect(() => setShown(value), [value]);
  // The lock engaging mid-drag drops the pending write (the frame writer); the readout goes back to what is stored.
  useEffect(() => onLockEngage(() => setShown(value)), [value]);
  const [lo, hi] = range;
  return (
    <label className="fx-slider">
      <span>{label}</span>
      <input
        type="range"
        min={lo}
        max={hi}
        step={step}
        // A stored value outside the range (an imported one) shows at the end; the readout shows it as it is.
        value={within(shown, lo, hi, lo)}
        disabled={disabled}
        aria-label={name}
        onPointerDown={() => w.begin()}
        onKeyDown={() => w.end()}
        onChange={(e) => {
          const v = within(Number(e.target.value), lo, hi, lo);
          setShown(v);
          w.push(v);
        }}
        onPointerUp={() => w.end()}
        onPointerCancel={() => w.end()}
        onKeyUp={() => w.flush()}
        onBlur={() => w.end()}
      />
      <output>{show(shown)}</output>
    </label>
  );
}

const pct = (v: number) => `${Math.round(v * 100)} %`;

function ShadowOptions({ o, slideId, disabled, set }: RowProps) {
  const s: Shadow = o.shadow ?? SHADOW_TILES.subtle;
  // A slider on an object with no shadow starts from Subtle's.
  const base = () => o.shadow ?? SHADOW_TILES.subtle;
  const dir = shadowDirection(s);
  return (
    <div className="fx-group" data-fx-options="shadow">
      <b className="small">{EFFECT_LABEL.shadow}</b>
      <FxSlider
        o={o}
        slideId={slideId}
        label="Softness"
        value={s.blur}
        range={RANGES.shadowSoftness}
        disabled={disabled}
        undoKey={fxKey(o.id, 'shadow', 'softness')}
        onValue={(v, k) => writeFx(set, 'shadow', withShadowSoftness(base(), v), k)}
      />
      <FxSlider
        o={o}
        slideId={slideId}
        label="Distance"
        value={shadowDistance(s)}
        range={RANGES.shadowDistance}
        disabled={disabled}
        undoKey={fxKey(o.id, 'shadow', 'distance')}
        onValue={(v, k) => writeFx(set, 'shadow', withShadowDistance(base(), v), k)}
      />
      <div className="fx-dirs" role="group" aria-label="Shadow direction">
        <span className="preset-label">Direction</span>
        {DIRECTIONS.map((d) => (
          <button
            key={d.id}
            type="button"
            className={`fx-dir${o.shadow && dir === d.id ? ' on' : ''}`}
            data-dir={d.id}
            aria-label={d.label}
            title={d.label}
            aria-pressed={!!o.shadow && dir === d.id}
            disabled={disabled}
            onClick={() => writeFx(set, 'shadow', withShadowDirection(base(), d.id))}
          >
            {d.arrow}
          </button>
        ))}
        <span className="fx-colour" data-fx-colour="shadow">
          <ColorPill
            value={s.color}
            disabled={disabled}
            ariaLabel="Shadow colour"
            onChange={(color) =>
              writeFx(set, 'shadow', { ...base(), color }, fxKey(o.id, 'shadow', 'colour'))
            }
          />
        </span>
      </div>
    </div>
  );
}

function GlowOptions({ o, slideId, disabled, set, bg }: RowProps) {
  if (o.type !== 'shape') return null;
  return (
    <div className="fx-group" data-fx-options="glow">
      <b className="small">{EFFECT_LABEL.glow}</b>
      <FxSlider
        o={o}
        slideId={slideId}
        label="Size"
        name="Glow size"
        value={o.glow?.radius ?? 0}
        range={RANGES.glowSize}
        disabled={disabled}
        undoKey={fxKey(o.id, 'glow', 'size')}
        onValue={(v, k) => writeFx(set, 'glow', v > 0 ? glowOf(v, o.glow?.color, bg) : undefined, k)}
      />
    </div>
  );
}

function ReflectionOptions({ o, slideId, disabled, set }: RowProps) {
  if (o.type !== 'image') return null;
  const r: Reflection = o.reflection ?? REFLECTION_ON;
  const base = () => o.reflection ?? REFLECTION_ON;
  return (
    <div className="fx-group" data-fx-options="reflection">
      <b className="small">{EFFECT_LABEL.reflection}</b>
      <FxSlider
        o={o}
        slideId={slideId}
        label="Size"
        name="Reflection size"
        value={r.endPos}
        range={RANGES.reflectionSize}
        step={0.05}
        shown={pct}
        disabled={disabled}
        undoKey={fxKey(o.id, 'reflection', 'size')}
        onValue={(v, k) => writeFx(set, 'reflection', { ...base(), endPos: v }, k)}
      />
      <FxSlider
        o={o}
        slideId={slideId}
        label="Gap"
        name="Reflection gap"
        value={r.dist}
        range={RANGES.reflectionGap}
        disabled={disabled}
        undoKey={fxKey(o.id, 'reflection', 'gap')}
        onValue={(v, k) => writeFx(set, 'reflection', { ...base(), dist: v }, k)}
      />
    </div>
  );
}

function SoftEdgeOptions({ o, slideId, disabled, set }: RowProps) {
  const target = effectsTarget(o);
  const box = o.box as Box;
  return (
    <div className="fx-group" data-fx-options="softEdge">
      <b className="small">{EFFECT_LABEL.softEdge}</b>
      <FxSlider
        o={o}
        slideId={slideId}
        label="Size"
        name="Soft edge size"
        value={softEdgeShareOf(box, o.softEdge)}
        range={RANGES.softEdgeShare}
        step={0.01}
        shown={pct}
        heavy={!!target && pixelHeavy(target, 'softEdge')}
        disabled={disabled}
        undoKey={fxKey(o.id, 'softEdge', 'size')}
        onValue={(v, k) => writeFx(set, 'softEdge', v > 0 ? softEdgePx(box, v) : undefined, k)}
      />
    </div>
  );
}

// ---- the panel section ---------------------------------------------------------------------------------------

/**
 * The Object panel's Effects section (`picture-effects` at 750, `shape-effects` at 1050). Nothing with E's switch off
 * (and on an object no effect applies to); `drawn` injects the draw switches for tests.
 */
export function EffectsSection(props: ObjectSectionContext & { drawn?: DrawSwitches }) {
  const { o: obj, readOnly, slideId, set, drawn } = props;
  const tools = useEditorTools();
  const target = effectsTarget(obj);
  if (!target) return null;
  const rows = effectRows(target, { effects: tools.effects, ...drawn });
  if (!rows.length) return null;
  const o = obj as FxObject;
  const has = (e: EffectName) => rows.includes(e);
  const p: RowProps = { o, slideId, disabled: readOnly, set, bg: backgroundOf(props) };
  const options: ReactNode[] = [
    has('shadow') && <ShadowOptions key="shadow" {...p} />,
    has('innerShadow') && (
      <div key="inner" className="fx-group" data-fx-options="innerShadow">
        <InnerShadowRow {...p} />
      </div>
    ),
    has('glow') && <GlowOptions key="glow" {...p} />,
    has('reflection') && <ReflectionOptions key="reflection" {...p} />,
    has('softEdge') && <SoftEdgeOptions key="softEdge" {...p} />,
  ].filter(Boolean);
  return (
    <fieldset className="col fx-section" disabled={readOnly} data-fx-section={target}>
      <h4>Effects</h4>
      {has('shadow') && <ShadowRow {...p} />}
      {has('glow') && <GlowRow {...p} />}
      {has('softEdge') && <SoftEdgeRow {...p} />}
      {has('reflection') && <ReflectionRow {...p} />}
      {options.length > 0 && (
        <details className="preset-options fx-options">
          <summary>Options</summary>
          {options}
        </details>
      )}
    </fieldset>
  );
}

/** The section ids, for the bar's "More effects…" and the focus after an insert. */
export const effectsSectionId = (o: SlideObject): string | undefined => {
  const t = effectsTarget(o);
  return t ? `${t}-effects` : undefined;
};

/** Open the Object panel at the object's Effects section (the bar's "More effects…"). */
function openEffectsSection(o: SlideObject): void {
  setEditorUi({ drawerOpen: true, tab: 'object' });
  const id = effectsSectionId(o);
  if (!id || typeof requestAnimationFrame !== 'function') return;
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      const el = document.querySelector<HTMLElement>(`[data-ed-section="${id}"]`);
      if (!el) return;
      (el.firstElementChild ?? el).scrollIntoView({ block: 'start' });
      el.querySelector<HTMLElement>('.preset-tile:not([disabled])')?.focus({ preventScroll: true });
    }),
  );
}

/**
 * The shape section's 0.14.0 Shadow toggle, shown only with E's switch off: with it on, the Effects section's Shadow
 * row stands in for it (its "on" value, `DEFAULT_SHAPE_SHADOW`, is the Subtle tile, so the behaviour is continuous).
 */
export function ShapeShadowUnlessEffects(props: Parameters<typeof ShapeShadowField>[0]) {
  return useEditorTools().effects ? null : <ShapeShadowField {...props} />;
}

// ---- the bar action (desktop, fine pointer) ----------------------------------------------------------------------

/** The bar popover's two rows: pictures Shadow and Soft edges, shapes Shadow and Glow. */
const BAR_ROWS: Record<'picture' | 'shape', readonly EffectName[]> = {
  picture: ['shadow', 'softEdge'],
  shape: ['shadow', 'glow'],
};

export function EffectsBarAction(props: ObjectBarContext & { drawn?: DrawSwitches }) {
  const { o: obj, off, setObj, slideId, draft, drawn } = props;
  const tools = useEditorTools();
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const slide = useEditor((s) => s.draft?.sections.flatMap((x) => x.slides).find((x) => x.id === slideId));
  const target = effectsTarget(obj);
  if (!target) return null;
  const rows = effectRows(target, { effects: tools.effects, ...drawn }).filter((e) =>
    BAR_ROWS[target].includes(e),
  );
  if (!rows.length) return null;
  const o = obj as FxObject;
  const p: RowProps = {
    o,
    slideId,
    disabled: off,
    set: setObj,
    bg: backgroundOf({ slide, draft }),
    picked: () => setOpen(false),
  };
  return (
    <>
      <button
        ref={anchor}
        type="button"
        className="small ghost"
        data-bar-action="effects"
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={off}
        title="Shadow, glow and soft edges"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setOpen((v) => !v)}
      >
        Effects ▾
      </button>
      <InsertPopover
        anchor={anchor}
        open={open && !off}
        onClose={() => setOpen(false)}
        label="Effects"
        width={380}
      >
        <div className="fx-pop">
          {rows.map((e) =>
            e === 'shadow' ? (
              <ShadowRow key={e} {...p} />
            ) : e === 'glow' ? (
              <GlowRow key={e} {...p} />
            ) : (
              <SoftEdgeRow key={e} {...p} />
            ),
          )}
          <button
            type="button"
            className="small ghost fx-more"
            onClick={() => {
              setOpen(false);
              setPreviewOverride(undefined);
              openEffectsSection(o);
            }}
          >
            More effects…
          </button>
        </div>
      </InsertPopover>
    </>
  );
}

// Track E: `Effects ▾` on the shape and picture bars (bar slot registry; nothing with E's switch off).
registerBarAction({
  id: 'effects',
  kind: 'shape',
  order: 300,
  Component: (c) => <EffectsBarAction {...c} />,
});
registerBarAction({
  id: 'effects',
  kind: 'picture',
  order: 300,
  Component: (c) => <EffectsBarAction {...c} />,
});
