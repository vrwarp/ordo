import { useAppMode } from '../../components/appMode.ts';
import { hasOwnPoints } from './lineCurve.ts';
import type { ArrowEnd, Gradient, LineDash, Rgba, Shadow, ShapeObject, SlideObject } from '@ordo/domain';
import { geomAdj } from '@ordo/renderer/geom/built.ts';
import { geomPathOpen } from '@ordo/renderer/geom/draw.ts';
import { evalGuides } from '@ordo/renderer/geom/eval.ts';
import { BUILTIN_COUNT, CLOSED_TOLERANCE } from '@ordo/renderer/geom/ops.ts';
import { presetGeometry } from '@ordo/renderer/geom/path.ts';
import { PRESET_GEOMS } from '@ordo/renderer/geom/presets.gen.ts';
import { resolvedGeom } from '@ordo/renderer/geom/stored.ts';
import { DASH_PATTERNS } from '@ordo/renderer/geom/outline.ts';
import { ColorPill, PaintPill, type PaintValue } from '../../components/ColorPicker.tsx';
import { Disclosure } from '../../components/Disclosure.tsx';
import { NumberField, Select } from '../../components/fields.tsx';
import { FieldHome } from '../../components/fieldTag.ts';
import { Icon } from '../../components/Icons.tsx';
import { useEditorTools } from './editorTools.ts';
import { SliderField } from './SliderField.tsx';
import { shapeLabel } from './shapeCatalog.ts';

/*
 * The Object panel's shape fields for PowerPoint shapes (design/27 §3.1 ShapeObject M6 fields, §11 "Mapping":
 * fill, stroke, dash, arrowheads and box; geometry locked until adjust handles exist; §15 M6 "Editor shape
 * fields"). `ObjectPanel` mounts them inside its Shape section, with the corner radius; the floating bar has the
 * fill's and the outline's pills and the dash.
 * - Geometry: the legacy rect/ellipse/line picker, or a stored PowerPoint geometry shown read-only: the preset's
 *   name with each adjust value (the stored one, else the preset's default), or a freeform's path count.
 * - Fill: none, a solid colour, or a linear (stops and angle) or radial (stops) gradient. Every gradient edit
 *   also writes the legacy `fill` as the first stop's colour, which is what an older build draws (§3.2).
 * - Outline: its colour and width, the dash, and an arrowhead at each end of an open outline (the only outlines that draw them).
 * - Shadow on or off (PowerPoint's outer shadow, offset to the bottom right).
 * The patches are pure functions of the shape; the components are props-only views (`o`, `disabled`, and the
 * panel's `set`), so a locked object (design/27 §11 "Locked objects") or the live lock passes `disabled`.
 */

/** ObjectPanel's update of the selected object: one change, coalesced with others of the same `key`. */
export type SetObject = (fn: (x: SlideObject) => SlideObject, key?: string) => void;

type Props = {
  o: ShapeObject;
  disabled: boolean;
  set: SetObject;
  /**
   * ed1 EO-2: names the stored path a control writes inside the options panel (`useFieldTag`, read by the caller:
   * these views are plain functions the tests call directly, so they read no context themselves).
   */
  tag?: (path: string) => string | undefined;
};

const noTag = (): undefined => undefined;

/** Apply a shape patch through the panel's `set` (an object of another type is left alone). */
function patch(set: SetObject, fn: (s: ShapeObject) => ShapeObject, key?: string): void {
  set((x) => (x.type === 'shape' ? fn(x) : x), key);
}

// ---- fill ------------------------------------------------------------------------------------------------

/** The fill a new shape fill starts with (the panel's long-standing default). */
export const DEFAULT_FILL: Rgba = { r: 40, g: 90, b: 200, a: 1 };
export type FillKind = 'none' | 'solid' | 'linear' | 'radial';

/** What fills the shape: a gradient wins over `fill`, as every drawer of the M6 fields paints it. */
export function fillKind(o: ShapeObject): FillKind {
  if (o.gradient) return o.gradient.kind === 'radial' ? 'radial' : 'linear';
  return o.fill ? 'solid' : 'none';
}

/** The Fill toggle: off drops the colour and the gradient; on keeps a fill there is, else the default. */
export function withFill(o: ShapeObject, on: boolean): ShapeObject {
  if (on) return o.fill || o.gradient ? o : { ...o, fill: DEFAULT_FILL };
  const { fill: _fill, gradient: _gradient, ...rest } = o;
  return rest;
}

/** Stops in order of position, ties in their given order (the schema's "stops are sorted by `at`"). */
function sortStops(stops: Gradient['stops']): Gradient['stops'] {
  return [...stops].sort((a, b) => a.at - b.at);
}

/** Store a gradient, its stops sorted, with the legacy `fill` its first stop's colour (design/27 §3.2). */
export function withGradient(o: ShapeObject, g: Gradient): ShapeObject {
  const stops = sortStops(g.stops);
  return { ...o, gradient: { ...g, stops }, fill: stops[0]!.color };
}

/** The fill as the paint picker shows it. */
export function shapePaint(o: ShapeObject): PaintValue {
  if (o.gradient) return { kind: 'gradient', gradient: o.gradient };
  return o.fill ? { kind: 'solid', color: o.fill } : { kind: 'none' };
}

/** The fill picked in the paint picker: none, a solid colour (no gradient left) or a gradient. */
export function withShapePaint(o: ShapeObject, next: PaintValue): ShapeObject {
  if (next.kind === 'none') return withFill(o, false);
  if (next.kind === 'gradient') return withGradient(o, next.gradient);
  const { gradient: _gradient, ...rest } = o;
  return { ...rest, fill: next.color };
}

/** The undo key of a drag in the fill's paint picker (a solid colour and a gradient are steps of their own). */
const paintKey = (id: string, next: PaintValue): string | undefined =>
  next.kind === 'none' ? undefined : `shape:${id}:${next.kind === 'solid' ? 'fill' : 'gradient'}`;

// ---- line ------------------------------------------------------------------------------------------------

/** The outline a shape gets when one is first set. */
export const DEFAULT_STROKE: NonNullable<ShapeObject['stroke']> = {
  width: 4,
  color: { r: 255, g: 255, b: 255, a: 1 },
};

/** The outline in `color` (a new one at the default width), or none (`undefined`). */
export function withStrokeColor(o: ShapeObject, color: Rgba | undefined): ShapeObject {
  if (color) return { ...o, stroke: { width: o.stroke?.width ?? DEFAULT_STROKE.width, color } };
  const { stroke: _stroke, ...rest } = o;
  return rest;
}

/** The dashes of `LineDash` (OOXML prstDash); the 'Dense' ones are the sys* patterns, with gaps of one width. */
export const DASHES: { value: LineDash; label: string }[] = [
  { value: 'solid', label: 'Solid' },
  { value: 'dot', label: 'Dotted' },
  { value: 'dash', label: 'Dashed' },
  { value: 'dashDot', label: 'Dash dot' },
  { value: 'longDash', label: 'Long dash' },
  { value: 'longDashDot', label: 'Long dash dot' },
  { value: 'longDashDotDot', label: 'Long dash dot dot' },
  { value: 'sysDot', label: 'Dense dots' },
  { value: 'sysDash', label: 'Dense dash' },
  { value: 'sysDashDot', label: 'Dense dash dot' },
  { value: 'sysDashDotDot', label: 'Dense dash dot dot' },
];

/** A solid line stores no dash, so a plain shape keeps its legacy drawing. */
export function withDash(o: ShapeObject, dash: LineDash): ShapeObject {
  if (dash !== 'solid') return o.dash === dash ? o : { ...o, dash };
  const { dash: _dash, ...rest } = o;
  return rest;
}

export type ArrowType = ArrowEnd['type'];
export type ArrowSize = NonNullable<ArrowEnd['w']>;
/** OOXML headEnd sits at an open path's start, tailEnd at its end. */
export type EndSide = 'head' | 'tail';

export const ARROW_TYPES: { value: ArrowType; label: string }[] = [
  { value: 'none', label: 'None' },
  { value: 'triangle', label: 'Triangle' },
  { value: 'stealth', label: 'Narrow arrow' },
  { value: 'arrow', label: 'Open arrow' },
  { value: 'oval', label: 'Oval' },
  { value: 'diamond', label: 'Diamond' },
];

export const ARROW_SIZES: { value: ArrowSize; label: string }[] = [
  { value: 'sm', label: 'Small' },
  { value: 'med', label: 'Medium' },
  { value: 'lg', label: 'Large' },
];

/** An arrowhead's size: its width and length when they agree (absent is 'med'), else 'mixed' (as imported). */
export function arrowSize(end: ArrowEnd | undefined): ArrowSize | 'mixed' {
  const w = end?.w ?? 'med';
  return w === (end?.len ?? 'med') ? w : 'mixed';
}

/**
 * One end's arrowhead changed. A size sets the width and the length together; 'none' removes the end (with
 * its size), and a shape with no arrowhead left stores no `ends`.
 */
export function withEnd(
  o: ShapeObject,
  side: EndSide,
  p: { type?: ArrowType; size?: ArrowSize },
): ShapeObject {
  const cur: ArrowEnd = o.ends?.[side] ?? { type: 'none' };
  const next: ArrowEnd = { ...cur, ...(p.type ? { type: p.type } : {}) };
  if (p.size) {
    next.w = p.size;
    next.len = p.size;
  }
  const ends = { ...o.ends, [side]: next };
  if (next.type === 'none') delete ends[side];
  if (ends.head || ends.tail) return { ...o, ends };
  const { ends: _ends, ...rest } = o;
  return rest;
}

const openPaths = new WeakMap<object, boolean>();

/**
 * Whether stored path data (`ShapeGeom.paths[i].d`: M L Q C Z and numbers) has an open sub-path: one with a
 * segment that is not closed by Z. The drawer also counts a sub-path that ends where it started as closed;
 * this only decides whether the arrowhead fields are offered.
 */
export function openPathData(d: string): boolean {
  const M = 0x6d;
  const Z = 0x7a;
  let segments = 0;
  for (let i = 0; i < d.length; i++) {
    const c = d.charCodeAt(i) | 0x20; // a letter in lower case; digits, signs and separators stay apart
    if (c === M) {
      if (segments > 0) return true;
    } else if (c !== Z) {
      if (c === 0x6c || c === 0x71 || c === 0x63) segments++; // l, q, c
      continue;
    }
    segments = 0;
  }
  return segments > 0;
}

/**
 * Whether the shape's outline has an open part, where arrowheads draw (closed outlines never get them, in
 * PowerPoint, LibreOffice or ordo): a legacy line, a preset with an open stroked path (arcs, brackets,
 * connectors), stored paths with an open sub-path, or a shape that already has an arrowhead.
 */
export function hasOpenOutline(o: ShapeObject): boolean {
  if (o.ends?.head || o.ends?.tail) return true;
  // A geometry stored in a file (`ShapeGeom.ref`) is read as the canvas draws it.
  const g = resolvedGeom(o.geom);
  if (!g) return o.shape === 'line';
  if (g.preset !== undefined && PRESET_GEOMS.has(g.preset)) {
    const built = presetGeometry(g.preset, Math.abs(o.box.w), Math.abs(o.box.h), geomAdj(g));
    const tol = CLOSED_TOLERANCE * Math.max(built?.w ?? 0, built?.h ?? 0);
    return !!built?.paths.some((p) => p.stroke && geomPathOpen(p, tol));
  }
  if (g.paths?.length) {
    const paths = g.paths;
    return paths.some((p, i) => {
      // A path stored in pieces (`cont`) is one outline, read whole with its first piece.
      if (p.stroke === false || (i > 0 && p.cont)) return false;
      let open = openPaths.get(p);
      if (open === undefined) {
        let d = typeof p.d === 'string' ? p.d : '';
        for (let j = i + 1; j < paths.length && paths[j]!.cont; j++) d += ` ${paths[j]!.d}`;
        open = openPathData(d);
        openPaths.set(p, open);
      }
      return open;
    });
  }
  return o.shape === 'line';
}

// ---- shadow ----------------------------------------------------------------------------------------------

/**
 * PowerPoint's 'Offset: Bottom Right' outer shadow in logical px (144 px per inch, so 1 pt = 2 px): 3 pt
 * away at 45°, blurred 4 pt, black at 40 %.
 */
export const DEFAULT_SHAPE_SHADOW: Shadow = {
  dx: 4.243,
  dy: 4.243,
  blur: 8,
  color: { r: 0, g: 0, b: 0, a: 0.4 },
};

/** The Shadow toggle: on keeps a shadow there is (an imported one), else PowerPoint's default. */
export function withShadow(o: ShapeObject, on: boolean): ShapeObject {
  if (on) return o.shadow ? o : { ...o, shadow: DEFAULT_SHAPE_SHADOW };
  const { shadow: _shadow, ...rest } = o;
  return rest;
}

// ---- geometry (read-only) --------------------------------------------------------------------------------

export type GeomInfo =
  | {
      kind: 'preset';
      name: string;
      /** Each adjust value of the preset in avLst order: the stored one, else the preset's default. */
      adjust: { name: string; value: number; stored: boolean }[];
      /** Stored pairs that name no adjust value of the preset (the drawer ignores them). */
      unused: [string, number][];
    }
  | { kind: 'custom'; paths: number }
  | { kind: 'unknown'; name: string };

/**
 * What the stored geometry is (`ShapeGeom`: a known preset wins over paths; an unknown preset with no paths
 * draws the legacy shape), or undefined for a plain shape. Adjust values are evaluated as the drawer
 * evaluates them, at the box (a stored pair replaces the first adjust value of its name).
 */
export function geomInfo(o: ShapeObject): GeomInfo | undefined {
  const g = resolvedGeom(o.geom);
  if (!g) return undefined;
  const compiled = g.preset !== undefined ? PRESET_GEOMS.get(g.preset) : undefined;
  if (g.preset !== undefined && compiled) {
    const adj = geomAdj(g) ?? [];
    const vals = evalGuides(compiled, { w: Math.abs(o.box.w), h: Math.abs(o.box.h) }, adj);
    const base = BUILTIN_COUNT + compiled.k.length;
    const names = compiled.a;
    return {
      kind: 'preset',
      name: g.preset,
      adjust: names
        .map((name, i) => ({ name, value: vals[base + i] ?? 0, stored: adj.some(([n]) => n === name) }))
        .filter((a) => a.name !== ''),
      unused: adj.filter(([n]) => !names.includes(n)).map(([n, v]): [string, number] => [n, v]),
    };
  }
  if (g.paths?.length) return { kind: 'custom', paths: g.paths.filter((p, i) => i === 0 || !p.cont).length };
  // Its geometry file not read yet: a freeform all the same.
  if (g.ref !== undefined) return { kind: 'custom', paths: 1 };
  return { kind: 'unknown', name: g.preset ?? '' };
}

/** An adjust value as the deck stores them (integers, mostly 1/100,000 of a length or 1/60,000 of a degree). */
export function adjustText(v: number): string {
  return String(Math.round(v * 100) / 100);
}

// ---- views -----------------------------------------------------------------------------------------------

const SHAPES = (['rect', 'ellipse', 'line'] as const).map((value) => ({ value, label: shapeLabel(value) }));

/** The legacy shape picker, or the stored PowerPoint geometry, read-only (design/27 §11). */
export function ShapeGeometryField({ o, disabled, set, tag = noTag }: Props) {
  const info = geomInfo(o);
  if (!info)
    return (
      <Select
        label="Shape"
        value={o.shape}
        options={SHAPES}
        field={tag('shape')}
        disabled={disabled}
        onChange={(shape) => patch(set, (s) => ({ ...s, shape }))}
      />
    );
  return (
    <div className="col" style={{ gap: 4 }} data-shape-geom={info.kind}>
      <span className="small muted">Geometry (from PowerPoint, read-only)</span>
      {info.kind === 'preset' && (
        <>
          <span className="mono" data-preset>
            {info.name}
          </span>
          {info.adjust.map((a) => (
            <span key={a.name} className="small" data-adj={a.name}>
              <span className="mono">{a.name}</span> {adjustText(a.value)}
              {!a.stored && <span className="muted"> (default)</span>}
            </span>
          ))}
          {info.unused.map(([name, v]) => (
            <span key={name} className="small muted" data-adj-unused={name}>
              <span className="mono">{name}</span> {adjustText(v)} (not used by this preset)
            </span>
          ))}
        </>
      )}
      {info.kind === 'custom' && (
        <span>
          Freeform, {info.paths} path{info.paths === 1 ? '' : 's'}
        </span>
      )}
      {info.kind === 'unknown' && (
        <span>
          <span className="mono">{info.name}</span>{' '}
          <span className="muted small">(not a known preset: drawn as {o.shape})</span>
        </span>
      )}
    </div>
  );
}

/** The + or − that ends a one-line property: gives the shape the thing, or takes it off. */
function AddRemove(props: { what: string; on: boolean; disabled: boolean; onToggle: () => void }) {
  const name = `${props.on ? 'Remove' : 'Add'} ${props.what}`;
  return (
    <button
      type="button"
      className="small prop-toggle-btn"
      aria-label={name}
      title={name}
      disabled={props.disabled}
      onClick={props.onToggle}
    >
      <Icon name={props.on ? 'minus' : 'plus'} size={12} />
    </button>
  );
}

/** The fill on one line: the paint picker (solid, linear, radial) and − while there is one, else +. */
export function ShapeFillFields({ o, disabled, set, tag = noTag }: Props) {
  const kind = fillKind(o);
  return (
    <div
      className="prop-line"
      data-fill-kind={kind}
      data-gradient={o.gradient?.kind}
      data-field={tag('fill')}
    >
      <span className="prop-line-label">Fill</span>
      <div className="row" style={{ gap: 6, alignItems: 'center' }}>
        {kind !== 'none' && (
          <PaintPill
            value={shapePaint(o)}
            modes={['solid', 'linear', 'radial']}
            disabled={disabled}
            ariaLabel="Shape fill"
            onChange={(next) => patch(set, (s) => withShapePaint(s, next), paintKey(o.id, next))}
          />
        )}
        <AddRemove
          what="fill"
          on={kind !== 'none'}
          disabled={disabled}
          onToggle={() => patch(set, (s) => withFill(s, kind === 'none'))}
        />
      </div>
    </div>
  );
}

/** The fill in the floating bar: one pill, 'None' among its choices. */
export function ShapeFillPill({ o, disabled, set, word }: Props & { word?: string }) {
  return (
    <PaintPill
      value={shapePaint(o)}
      modes={['none', 'solid', 'linear', 'radial']}
      disabled={disabled}
      compact
      face={word ? { word } : undefined}
      ariaLabel="Shape fill"
      onChange={(next) => patch(set, (s) => withShapePaint(s, next), paintKey(o.id, next))}
    />
  );
}

/** The outline's colour (`word`: in the floating bar, `PaintFace`), 'None' among its choices (not for a line, which is nothing but its outline). */
export function OutlinePill({
  o,
  disabled,
  set,
  word,
  swatchOnly,
}: Props & { word?: string; swatchOnly?: boolean }) {
  return (
    <PaintPill
      value={o.stroke ? { kind: 'solid', color: o.stroke.color } : { kind: 'none' }}
      modes={o.shape === 'line' && o.stroke ? ['solid'] : ['none', 'solid']}
      defaultSolid={DEFAULT_STROKE.color}
      disabled={disabled}
      compact
      swatchOnly={swatchOnly}
      face={word ? { word } : undefined}
      ariaLabel="Outline color"
      onChange={(next) =>
        patch(
          set,
          (s) => withStrokeColor(s, next.kind === 'solid' ? next.color : undefined),
          next.kind === 'solid' ? `shape:${o.id}:stroke` : undefined,
        )
      }
    />
  );
}

/** The outline: its colour and width, then (with an outline) its dash and, on an open one, its arrowheads. */
export function ShapeOutlineFields({
  o,
  disabled,
  set,
  tag = noTag,
  slider,
}: Props & {
  /** ed1 EO-1: the width as a slider and a field, with the slide the shape is on; without it, a field alone. */
  slider?: { slideId: string };
}) {
  const { decks } = useAppMode();
  const width = o.stroke?.width ?? 0;
  const setWidth = (v: number, key = `shape:${o.id}:strokeWidth`) =>
    patch(set, (s) => (s.stroke ? { ...s, stroke: { ...s.stroke, width: v } } : s), key);
  return (
    <>
      <div className="prop-line" data-has-stroke={!!o.stroke} data-field={tag('stroke')}>
        <span className="prop-line-label">{decks && hasOwnPoints(o) ? 'Line' : 'Outline'}</span>
        <div className="row" style={{ gap: 6, alignItems: 'center' }}>
          {/* Beside the slider the colour is its swatch alone (its hex is in the popover), so the width fits. */}
          <OutlinePill o={o} disabled={disabled} set={set} swatchOnly={!!slider} />
          {!slider ? (
            <NumberField
              ariaLabel="Outline width"
              value={width}
              min={0}
              disabled={disabled || !o.stroke}
              onChange={(v) => setWidth(v)}
              suffix="px"
              width={54}
            />
          ) : (
            <SliderField
              id={o.id}
              slideId={slider.slideId}
              name="Outline width"
              value={width}
              min={0}
              sliderMin={0}
              sliderMax={48}
              suffix="px"
              width={54}
              disabled={disabled || !o.stroke}
              undoKey={`shape:${o.id}:strokeWidth`}
              write={setWidth}
            />
          )}
        </div>
      </div>
      {o.stroke && <ShapeLineFields o={o} disabled={disabled} set={set} tag={tag} />}
    </>
  );
}

/** The dashes one press away; every other one is under 'All dash patterns'. */
const QUICK_DASHES: readonly LineDash[] = ['solid', 'dash', 'sysDot'];

/** The name of a dash, as the list has it. */
export const dashLabel = (dash: LineDash): string => DASHES.find((d) => d.value === dash)?.label ?? 'Solid';

/** A dash as it is drawn, in the text's colour. */
export function DashSample({ dash }: { dash: LineDash }) {
  return (
    <svg width="30" height="10" viewBox="0 0 30 10" aria-hidden="true">
      <line
        x1="1"
        y1="5"
        x2="29"
        y2="5"
        stroke="currentColor"
        strokeWidth="2"
        strokeDasharray={DASH_PATTERNS[dash].map((v) => v * 2).join(' ') || undefined}
      />
    </svg>
  );
}

/** The line's dash and, on an open outline, its arrowheads. */
export function ShapeLineFields({ o, disabled, set, tag = noTag }: Props) {
  const curDash = o.dash ?? 'solid';
  const openOutline = hasOpenOutline(o);
  return (
    <div className="col" style={{ gap: 6 }}>
      {/* ed1 EO-2b: the quick buttons and the full list below them are one home for the dash. */}
      <FieldHome field={tag('dash')}>
        <div className="ed-seg-bar" role="group" aria-label="Dash">
          {QUICK_DASHES.map((dash) => (
            <button
              key={dash}
              type="button"
              className={`small${curDash === dash ? ' on' : ''}`}
              disabled={disabled}
              title={dashLabel(dash)}
              aria-label={dashLabel(dash)}
              aria-pressed={curDash === dash}
              onClick={() => patch(set, (s) => withDash(s, dash))}
            >
              <DashSample dash={dash} />
            </button>
          ))}
        </div>
        <Disclosure title="All dash patterns" initial={!QUICK_DASHES.includes(curDash)}>
          <div style={{ paddingTop: 6 }}>
            <Select
              label="Dash"
              value={curDash}
              options={DASHES}
              disabled={disabled}
              onChange={(dash) => patch(set, (s) => withDash(s, dash))}
            />
          </div>
        </Disclosure>
      </FieldHome>
      {openOutline && (
        <>
          <ArrowFields o={o} side="head" disabled={disabled} set={set} tag={tag} />
          <ArrowFields o={o} side="tail" disabled={disabled} set={set} tag={tag} />
        </>
      )}
    </div>
  );
}

const SIZE_WORD: Record<ArrowSize, string> = { sm: 'small', med: 'medium', lg: 'large' };

function ArrowFields({ o, side, disabled, set, tag = noTag }: Props & { side: EndSide }) {
  const end = o.ends?.[side];
  const type = end?.type ?? 'none';
  const size = arrowSize(end);
  const sizes =
    size === 'mixed'
      ? [
          ...ARROW_SIZES,
          {
            value: 'mixed' as const,
            label: `Width ${SIZE_WORD[end?.w ?? 'med']}, length ${SIZE_WORD[end?.len ?? 'med']}`,
          },
        ]
      : ARROW_SIZES;
  return (
    <div className="row wrap" data-arrow={side} data-field={tag(`ends.${side}`)}>
      <Select
        label={side === 'head' ? 'Start arrowhead' : 'End arrowhead'}
        value={type}
        options={ARROW_TYPES}
        disabled={disabled}
        onChange={(t) => patch(set, (s) => withEnd(s, side, { type: t }))}
      />
      {type !== 'none' && (
        <Select<ArrowSize | 'mixed'>
          label="Size"
          value={size}
          options={sizes}
          disabled={disabled}
          onChange={(v) => {
            if (v !== 'mixed') patch(set, (s) => withEnd(s, side, { size: v }));
          }}
        />
      )}
    </div>
  );
}

/** The shadow on one line: its colour and − while there is one, else +. */
export function ShapeShadowField({ o, disabled, set, tag = noTag }: Props) {
  return (
    <div className="prop-line" data-has-shadow={!!o.shadow} data-field={tag('shadow')}>
      <span className="prop-line-label">Shadow</span>
      <div className="row" style={{ gap: 6, alignItems: 'center' }}>
        {o.shadow && (
          <ColorPill
            value={o.shadow.color}
            disabled={disabled}
            ariaLabel="Shadow color"
            onChange={(color) =>
              patch(
                set,
                (s) => (s.shadow ? { ...s, shadow: { ...s.shadow, color } } : s),
                `shape:${o.id}:shadow`,
              )
            }
          />
        )}
        <AddRemove
          what="shadow"
          on={!!o.shadow}
          disabled={disabled}
          onToggle={() => patch(set, (s) => withShadow(s, !o.shadow))}
        />
      </div>
    </div>
  );
}

/**
 * The shape section's 0.14.0 Shadow toggle, shown only with E's switch off: with it on, the Effects section's Shadow
 * row stands in for it (its "on" value, `DEFAULT_SHAPE_SHADOW`, is the Subtle tile, so the behaviour is continuous).
 * Here, not in Effects.tsx, which loads on first use (deepen 2, BND).
 */
export function ShapeShadowUnlessEffects(props: Props) {
  return useEditorTools().effects ? null : <ShapeShadowField {...props} />;
}
