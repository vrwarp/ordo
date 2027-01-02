/**
 * How an assistant writes a slide, and reads one (design/52 §5.2): short, in px of a 1920 x 1080 slide and the words of CSS, and able to say
 * nearly all that a slide can be. What it does not say of an object it changes stays as it is, also what has no word here (an imported
 * effect, a clip), so a slide from PowerPoint comes through an edit whole.
 */
import {
  type Box,
  type BuildEffect,
  BUILD_EFFECTS,
  DEFAULT_FONT,
  type Gradient,
  hexToRgba,
  type ImageObject,
  newId,
  type Presentation,
  type Rgba,
  rgbaHex,
  type Shadow,
  type ShapeObject,
  type Slide,
  type SlideObject,
  type TextObject,
  type TextPara,
  type TextRun,
  TRANSITION_STYLES,
  WEB_PROTESTANT,
} from '@ordo/domain';
import { z } from 'zod';
import { PRESET_GEOMS as PRESETS } from '@ordo/renderer/geom/presets.gen.ts';
import { isQr, newQr, qrRefusal, withQr } from '@ordo/domain/qrObject.ts';
import { plainPath } from './path.ts';

const W = 1920;
const H = 1080;
/** What is wrong in what was sent, said so that the assistant can send it right. */
export class Wrong extends Error {}

// ---------------- what is sent ----------------
const Hex = z
  .string()
  .regex(/^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i)
  .describe('#rrggbb, or #rrggbbaa with transparency');
const Px = z.number().min(-20_000).max(20_000);
const Size = z.number().min(0).max(20_000);
const GradientIn = z
  .object({
    colors: z
      .array(z.union([Hex, z.tuple([Hex, z.number().min(0).max(1)])]))
      .min(2)
      .max(8),
    angle: z.number().min(-360).max(360).optional().describe('0 left to right, 90 top to bottom (default)'),
    radial: z.boolean().optional(),
    center: z.tuple([z.number(), z.number()]).optional().describe('of a radial one, 0 to 1'),
  })
  .strict();
const ShadowIn = z.union([
  z.boolean(),
  z.object({ x: Px.optional(), y: Px.optional(), blur: Size.optional(), color: Hex.optional() }).strict(),
]);
const StrokeIn = z
  .object({
    color: Hex,
    width: z.number().min(0).max(200).optional(),
    dash: z.enum(['solid', 'dash', 'sysDot', 'dashDot', 'longDash']).optional(),
  })
  .strict();
const Enter = z
  .object({
    effect: z.enum(BUILD_EFFECTS).optional(),
    on: z
      .enum(['click', 'with', 'after'])
      .optional()
      .describe('click (default), with the one before, or after it'),
    ms: z.number().min(0).max(10_000).optional(),
    from: z.enum(['l', 'r', 'u', 'd', 'in', 'out']).optional(),
    by_line: z.boolean().optional().describe('a text comes line by line, one click each'),
  })
  .strict();

const place = {
  id: z
    .string()
    .regex(/^[\w:.-]{1,100}$/)
    .optional()
    .describe('a short name of your own, to change it later'),
  x: Px.optional(),
  y: Px.optional(),
  w: Size.optional(),
  h: Size.optional(),
  rotate: z.number().min(-360).max(360).optional(),
  opacity: z.number().min(0).max(1).optional(),
  alt: z.string().max(500).optional(),
  enter: Enter.nullable().optional(),
};
const textLook = {
  size: z.number().min(8).max(900).optional(),
  font: z.string().max(200).optional(),
  weight: z.number().min(100).max(900).optional(),
  italic: z.boolean().optional(),
  color: Hex.optional(),
  align: z.enum(['left', 'center', 'right']).optional(),
  valign: z.enum(['top', 'middle', 'bottom']).optional(),
  line_height: z.number().min(0.5).max(4).optional(),
  letter_spacing: z.number().min(-50).max(200).optional(),
  uppercase: z.boolean().optional(),
  padding: z.number().min(0).max(400).optional(),
  text_shadow: ShadowIn.optional(),
  outline: z
    .object({ color: Hex, width: z.number().min(0).max(60) })
    .strict()
    .nullable()
    .optional(),
  text_gradient: GradientIn.nullable().optional(),
  fill: Hex.nullable().optional().describe('behind the whole box'),
  radius: Size.optional(),
  shrink: z.boolean().optional().describe('smaller letters until the words fit'),
};
const Spans = z
  .array(
    z
      .object({
        find: z.string().min(1).max(500),
        color: Hex.optional(),
        size: z.number().min(8).max(900).optional(),
        weight: z.number().min(100).max(900).optional(),
        font: z.string().max(200).optional(),
        italic: z.boolean().optional(),
        underline: z.boolean().optional(),
        strike: z.boolean().optional(),
        highlight: Hex.optional(),
      })
      .strict(),
  )
  .max(40);
const TextIn = z
  .object({
    type: z.literal('text'),
    ...place,
    ...textLook,
    text: z.string().max(20_000).optional().describe('**bold** and *italic* work; \\n begins a line'),
    spans: Spans.optional().describe('words in the text that look different'),
    bullets: z.union([z.boolean(), z.literal('number'), z.string().max(4)]).optional(),
    paragraph_gap: z.number().min(0).max(400).optional(),
  })
  .strict();
const PassageIn = z
  .object({
    type: z.literal('passage'),
    ...place,
    ...textLook,
    ref: z.string().max(100).optional().describe('John 3:16-18. ordo puts the words in'),
    translation: z.string().max(20).optional().describe('WEB-P (default), or one the church has a key for'),
    spans: Spans.optional(),
    numbers: z.boolean().optional().describe('of the verses; shown where there are several'),
    reference: z.boolean().optional().describe('false: without the line that says where it is from'),
    reference_size: z.number().min(8).max(900).optional(),
  })
  .strict();
const ShapeIn = z
  .object({
    type: z.literal('shape'),
    ...place,
    shape: z
      .string()
      .max(40)
      .optional()
      .describe('rect, ellipse, line (level, across its box), or a PowerPoint preset'),
    path: z.string().max(40_000).optional().describe('SVG path data, in place of shape, for icons and art'),
    view: z
      .tuple([z.number().positive(), z.number().positive()])
      .optional()
      .describe('the size the path is drawn in, scaled to w and h'),
    fill: Hex.nullable().optional(),
    gradient: GradientIn.nullable().optional(),
    stroke: StrokeIn.nullable().optional(),
    radius: Size.optional(),
    shadow: ShadowIn.optional(),
    glow: z.object({ color: Hex, radius: Size }).strict().nullable().optional(),
    soft_edge: Size.optional(),
    flip_h: z.boolean().optional(),
    flip_v: z.boolean().optional(),
  })
  .strict();
const ImageIn = z
  .object({
    type: z.literal('image'),
    ...place,
    media: z.string().max(200).optional().describe('the id of a picture, from ordo_find_decks'),
    fit: z.enum(['contain', 'cover', 'stretch']).optional(),
    radius: Size.optional(),
    shape: z.string().max(40).optional().describe('cut to this shape'),
    brightness: z.number().min(-1).max(1).optional(),
    shadow: ShadowIn.optional(),
    flip_h: z.boolean().optional(),
  })
  .strict();
const TableIn = z
  .object({
    type: z.literal('table'),
    ...place,
    rows: z
      .array(z.array(z.string().max(1000)).min(1).max(12))
      .min(1)
      .max(30),
    header: z.boolean().optional(),
    columns: z.array(z.number().positive()).max(12).optional().describe('widths, in any measure'),
    size: z.number().min(8).max(200).optional(),
    font: z.string().max(200).optional(),
    color: Hex.optional(),
    align: z.enum(['left', 'center', 'right']).optional(),
    header_fill: Hex.optional(),
    header_color: Hex.optional(),
    fill: Hex.optional(),
    stripe: Hex.optional(),
    line: Hex.optional(),
  })
  .strict();
const ChartIn = z
  .object({
    type: z.literal('chart'),
    ...place,
    kind: z.enum(['column', 'bar', 'line', 'area', 'pie', 'doughnut']),
    categories: z.array(z.string().max(100)).min(1).max(40),
    series: z
      .array(
        z
          .object({
            name: z.string().max(100).optional(),
            values: z.array(z.number().nullable()).max(40),
            color: Hex.optional(),
          })
          .strict(),
      )
      .min(1)
      .max(8),
    colors: z.array(Hex).max(40).optional().describe('of the slices, or of each bar'),
    stacked: z.boolean().optional(),
    values: z.boolean().optional().describe('write the values at the marks'),
    legend: z.boolean().optional(),
    axis: z.boolean().optional().describe('false: no value axis and no lines'),
    size: z.number().min(8).max(200).optional(),
    font: z.string().max(200).optional(),
    color: Hex.optional(),
  })
  .strict();
const QrIn = z
  .object({
    type: z.literal('qr'),
    ...place,
    text: z.string().min(1).max(1000).optional().describe('what it opens: a link'),
  })
  .strict();
export const ElementIn = z.discriminatedUnion('type', [
  TextIn,
  QrIn,
  PassageIn,
  ShapeIn,
  ImageIn,
  TableIn,
  ChartIn,
]);
export type ElementIn = z.infer<typeof ElementIn>;
const some = <T extends z.ZodRawShape>(o: z.ZodObject<T>) =>
  o.partial().extend({ id: z.string().min(1).max(200) });
/** A change of something that is there: its id, and only what becomes different. */
export const PatchIn = z
  .object({
    ...some(ChartIn).shape,
    ...some(TableIn).shape,
    ...some(ImageIn).shape,
    ...some(ShapeIn).shape,
    ...some(PassageIn).shape,
    ...some(TextIn).shape,
    type: z.string().max(20).optional(),
    kind: ChartIn.shape.kind.optional(),
    values: ChartIn.shape.values,
    fill: Hex.nullable().optional(),
    shape: z.string().max(40).optional(),
  })
  .partial()
  .extend({ id: z.string().min(1).max(200) })
  .strict();
export type PatchIn = z.infer<typeof PatchIn>;
export const BackgroundIn = z.union([Hex, GradientIn, z.object({ media: z.string().max(200) }).strict()]);
export type BackgroundIn = z.infer<typeof BackgroundIn>;
export const TransitionIn = z
  .object({
    style: z.enum(['cut', 'fade', ...TRANSITION_STYLES]),
    ms: z.number().min(0).max(10_000).optional(),
    from: z.enum(['l', 'r', 'u', 'd', 'in', 'out']).optional(),
  })
  .strict();

// ---------------- from what is sent to what is kept ----------------
const rgba = (hex: string): Rgba =>
  hexToRgba(hex, hex.length === 9 ? Number.parseInt(hex.slice(7), 16) / 255 : 1);
const gradientOf = (g: z.infer<typeof GradientIn>): Gradient => {
  const last = g.colors.length - 1;
  const stops = g.colors
    .map((c, i) =>
      typeof c === 'string' ? { at: i / last, color: rgba(c) } : { at: c[1], color: rgba(c[0]) },
    )
    .sort((a, b) => a.at - b.at);
  return g.radial
    ? { kind: 'radial', stops, center: { x: g.center?.[0] ?? 0.5, y: g.center?.[1] ?? 0.5 } }
    : { kind: 'linear', angle: g.angle ?? 90, stops };
};
const shadowOf = (s: z.infer<typeof ShadowIn>, soft: number): Shadow | undefined =>
  s === false
    ? undefined
    : {
        dx: (s !== true && s.x) || 0,
        dy: s === true ? soft / 3 : (s.y ?? soft / 3),
        blur: s === true ? soft : (s.blur ?? soft),
        color: rgba((s !== true && s.color) || '#00000066'),
      };
/** `o` with `v` under `k`; without it for null. Nothing was said of it: as it is. */
function put<T extends object, K extends keyof T>(o: T, k: K, v: T[K] | null | undefined): T {
  if (v === undefined) return o;
  const { [k]: _was, ...rest } = o;
  return (v === null ? rest : { ...rest, [k]: v }) as T;
}

type PlaceIn = Pick<z.infer<typeof TextIn>, 'x' | 'y' | 'w' | 'h' | 'rotate' | 'opacity' | 'alt'>;
function placed<T extends SlideObject>(o: T, e: PlaceIn): T {
  const box: Box = {
    x: e.x ?? o.box.x,
    y: e.y ?? o.box.y,
    w: e.w ?? o.box.w,
    h: e.h ?? o.box.h,
    rotation: e.rotate ?? o.box.rotation,
  };
  return put({ ...o, box, opacity: e.opacity ?? o.opacity } as T, 'alt', e.alt as T['alt']);
}

/** The words without their asterisks, and where the bold and the slanted ones are. */
function marked(text: string): { text: string; runs: TextRun[] } {
  const runs: TextRun[] = [];
  let out = '';
  let at = 0;
  for (const m of text.matchAll(
    /\*\*(?=\S)([^*]+?)(?<=\S)\*\*|(?<![*\w])\*(?=\S)([^*\n]+?)(?<=\S)\*(?![*\w])/g,
  )) {
    out += text.slice(at, m.index);
    const start = out.length;
    out += m[1] ?? m[2];
    runs.push({ start, end: out.length, ...(m[1] ? { fontWeight: 700 } : { fontStyle: 'italic' as const }) });
    at = m.index + m[0].length;
  }
  return { text: out + text.slice(at), runs };
}
/** `runs` with `add` over its range: both where they meet. */
function over(runs: readonly TextRun[], add: TextRun): TextRun[] {
  const { start, end, ...style } = add;
  const out: TextRun[] = [];
  let at = start;
  for (const r of runs) {
    if (r.end <= start || r.start >= end) {
      out.push(r);
      continue;
    }
    if (r.start < start) out.push({ ...r, end: start });
    if (r.start > at) out.push({ ...style, start: at, end: r.start });
    out.push({ ...r, ...style, start: Math.max(r.start, start), end: Math.min(r.end, end) });
    at = Math.min(r.end, end);
    if (r.end > end) out.push({ ...r, start: end });
  }
  if (at < end) out.push({ ...style, start: at, end });
  return out.sort((a, b) => a.start - b.start);
}

type LookIn = Partial<Pick<z.infer<typeof TextIn>, keyof typeof textLook>>;
function styled(o: TextObject, e: LookIn): TextObject {
  let s = { ...o.style };
  if (e.size !== undefined || e.shrink !== undefined) {
    const { fitScale: _f, fitHold: _h, ...rest } = s;
    s = rest;
  }
  s = put(s, 'fontSizePx', e.size);
  s = put(s, 'fontFamily', e.font);
  s = put(s, 'fontWeight', e.weight);
  s = put(s, 'fontStyle', e.italic === undefined ? undefined : e.italic ? 'italic' : 'normal');
  s = put(s, 'color', e.color ? rgba(e.color) : undefined);
  s = put(s, 'align', e.align);
  s = put(s, 'valign', e.valign);
  s = put(s, 'lineHeight', e.line_height);
  s = put(s, 'letterSpacing', e.letter_spacing);
  s = put(s, 'transform', e.uppercase === undefined ? undefined : e.uppercase ? 'uppercase' : 'none');
  if (e.padding !== undefined) {
    const { insets: _i, ...rest } = s;
    s = { ...rest, padding: e.padding };
  }
  s = put(s, 'shadow', e.text_shadow === undefined ? undefined : (shadowOf(e.text_shadow, 12) ?? null));
  s = put(s, 'outline', e.outline && { width: e.outline.width, color: rgba(e.outline.color) });
  if (e.outline === null) s = put(s, 'outline', null);
  s = put(s, 'paint', e.text_gradient === null ? null : e.text_gradient && gradientOf(e.text_gradient));
  if (e.fill === null) s = put(s, 'fill', null);
  else if (e.fill !== undefined || (e.radius !== undefined && s.fill))
    s = {
      ...s,
      fill: { color: e.fill ? rgba(e.fill) : s.fill!.color, radius: e.radius ?? s.fill?.radius ?? 0 },
    };
  s = put(s, 'autofit', e.shrink === undefined ? undefined : e.shrink ? 'shrink' : 'none');
  return { ...o, style: s };
}

const plainText = (id: string): TextObject => ({
  id,
  type: 'text',
  box: { x: 160, y: 160, w: 1600, h: 200, rotation: 0 },
  text: '',
  style: {
    fontFamily: DEFAULT_FONT,
    fontWeight: 400,
    fontStyle: 'normal',
    fontSizePx: 56,
    color: { r: 255, g: 255, b: 255, a: 1 },
    align: 'left',
    valign: 'top',
    lineHeight: 1.2,
    letterSpacing: 0,
    padding: 0,
    transform: 'none',
  },
  opacity: 1,
});

function bullet(b: NonNullable<z.infer<typeof TextIn>['bullets']>, size: number): TextPara {
  if (b === false) return { bullet: null };
  const spec = b === 'number' ? { auto: 'arabicPeriod' } : { char: b === true || !b ? '•' : b };
  return { bullet: spec, indentPx: size, firstLinePx: -size };
}

/** Words of the text in a look of their own. */
function marks(out: TextObject, spans: z.infer<typeof Spans>): TextObject {
  let runs = out.runs ?? [];
  for (const s of spans) {
    const size = s.size && s.size / out.style.fontSizePx;
    const look = {
      ...(s.color ? { color: rgba(s.color) } : {}),
      ...(size ? { sizeScale: Math.min(50, Math.max(0.01, size)) } : {}),
      ...(s.weight ? { fontWeight: s.weight } : {}),
      ...(s.font ? { fontFamily: s.font } : {}),
      ...(s.italic === undefined ? {} : { fontStyle: s.italic ? ('italic' as const) : ('normal' as const) }),
      ...(s.underline ? { underline: true } : {}),
      ...(s.strike ? { strike: true } : {}),
      ...(s.highlight ? { highlight: rgba(s.highlight) } : {}),
    };
    const find = marked(s.find).text;
    let at = out.text.indexOf(find);
    if (at < 0)
      throw new Wrong(
        `"${s.find}" is not in the text of ${out.id}. spans.find must be words of it, exactly.`,
      );
    for (; at >= 0; at = out.text.indexOf(find, at + find.length))
      runs = over(runs, { start: at, end: at + find.length, ...look });
  }
  return { ...out, runs };
}

function textOf(o: TextObject, e: Partial<Omit<z.infer<typeof TextIn>, 'type'>>): TextObject {
  let out = styled(o, e);
  if (e.text !== undefined) {
    const { text, runs } = marked(e.text);
    const { runs: _r, paras, passage: _p, prompt: _q, ...rest } = out;
    const para = paras?.find((p) => p) ?? undefined;
    out = {
      ...rest,
      text,
      ...(runs.length ? { runs } : {}),
      ...(para ? { paras: text.split('\n').map(() => para) } : {}),
    };
  }
  if (e.spans) out = marks(out, e.spans);
  if (e.bullets !== undefined || e.paragraph_gap !== undefined) {
    const lines = out.text.split('\n');
    const b = e.bullets === undefined ? undefined : bullet(e.bullets, out.style.fontSizePx * 0.9);
    out = {
      ...out,
      paras: lines.map((_, i) => ({
        ...out.paras?.[i],
        ...b,
        ...(e.paragraph_gap === undefined || !i ? {} : { spaceBeforePx: e.paragraph_gap }),
      })),
    };
  }
  return out;
}

export type VersesLook = { numbers?: boolean; reference?: boolean; reference_size?: number; size: number };
/** The verses a passage asks for; the hub looks them up. */
export type Verses = (
  ref: string,
  translation: string,
  o: VersesLook,
) => Promise<Pick<TextObject, 'text' | 'passage' | 'runs' | 'paras'>>;

const SIMPLE = new Set(['rect', 'ellipse', 'line']);
function geometry(
  o: ShapeObject,
  e: { shape?: string; path?: string; view?: [number, number] },
): ShapeObject {
  if (e.path !== undefined) {
    const d = plainPath(e.path);
    if (!d)
      throw new Wrong(
        `The path of ${o.id} could not be read: it has to be SVG path data that begins with M.`,
      );
    const [w, h] = e.view ?? [o.box.w, o.box.h];
    return { ...o, shape: 'rect', radius: 0, geom: { paths: [{ d, w, h }] } };
  }
  if (e.shape === undefined) return o;
  const { geom: _g, ...rest } = o;
  if (SIMPLE.has(e.shape)) return { ...rest, shape: e.shape as ShapeObject['shape'] };
  if (!PRESETS.has(e.shape))
    throw new Wrong(
      `There is no shape "${e.shape}". Draw it with path, or use one of: ${[...PRESETS.keys()].slice(0, 90).join(', ')}.`,
    );
  return { ...rest, shape: 'rect', geom: { preset: e.shape } };
}
function shapeOf(o: ShapeObject, e: Partial<Omit<z.infer<typeof ShapeIn>, 'type'>>): ShapeObject {
  let s = geometry(o, e);
  s = put(s, 'fill', e.fill === null ? null : e.fill ? rgba(e.fill) : undefined);
  if (e.fill && e.gradient === undefined) s = put(s, 'gradient', null);
  s = put(s, 'gradient', e.gradient === null ? null : e.gradient && gradientOf(e.gradient));
  if (e.gradient) s = put(s, 'fill', s.gradient!.stops[0]!.color);
  s = put(
    s,
    'stroke',
    e.stroke === null ? null : e.stroke && { width: e.stroke.width ?? 4, color: rgba(e.stroke.color) },
  );
  s = put(s, 'dash', e.stroke?.dash);
  s = put(s, 'radius', e.radius);
  s = put(s, 'shadow', e.shadow === undefined ? undefined : (shadowOf(e.shadow, 30) ?? null));
  s = put(s, 'glow', e.glow === null ? null : e.glow && { radius: e.glow.radius, color: rgba(e.glow.color) });
  s = put(s, 'softEdge', e.soft_edge);
  s = put(s, 'flipH', e.flip_h);
  return put(s, 'flipV', e.flip_v);
}
function imageOf(o: ImageObject, e: Partial<Omit<z.infer<typeof ImageIn>, 'type'>>): ImageObject {
  let s = put(o, 'mediaId', e.media);
  s = put(s, 'fit', e.fit);
  s = put(s, 'radius', e.radius);
  if (e.shape !== undefined) {
    if (e.shape !== 'rect' && e.shape !== 'ellipse' && !PRESETS.has(e.shape))
      throw new Wrong(`There is no shape "${e.shape}".`);
    s = put(s, 'mask', e.shape === 'rect' ? null : { preset: e.shape });
  }
  s = put(
    s,
    'adjust',
    e.brightness === undefined ? undefined : { brightness: e.brightness, contrast: o.adjust?.contrast ?? 0 },
  );
  s = put(s, 'shadow', e.shadow === undefined ? undefined : (shadowOf(e.shadow, 30) ?? null));
  return put(s, 'flipH', e.flip_h);
}

const clear: Rgba = { r: 0, g: 0, b: 0, a: 0 };
const plainShape = (id: string): ShapeObject => ({
  id,
  type: 'shape',
  shape: 'rect',
  box: { x: 0, y: 0, w: 400, h: 400, rotation: 0 },
  opacity: 1,
  radius: 0,
});

function tableOf(id: string, e: z.infer<typeof TableIn>): ShapeObject {
  const cols = Math.max(...e.rows.map((r) => r.length));
  if (e.rows.some((r) => r.length !== cols))
    throw new Wrong('Every row of a table has the same number of cells.');
  if (e.columns && e.columns.length !== cols)
    throw new Wrong(`columns has ${e.columns.length} widths for ${cols} columns.`);
  const size = e.size ?? 44;
  const fills = [e.header_fill ?? '#00000000', e.fill ?? '#00000000', e.stripe ?? e.fill ?? '#00000000'].map(
    (c) => ({ color: rgba(c) }),
  );
  const base = {
    ...plainText(id).style,
    fontFamily: e.font ?? DEFAULT_FONT,
    fontSizePx: size,
    color: rgba(e.color ?? '#ffffff'),
    align: e.align ?? 'left',
    valign: 'middle' as const,
    lineModel: 'office' as const,
    insets: { l: size / 2, r: size / 2, t: size / 4, b: size / 4 },
  };
  const head = e.header !== false && e.rows.length > 1;
  return {
    ...plainShape(id),
    fill: clear,
    table: {
      cols: e.columns ?? Array.from({ length: cols }, () => 1),
      rows: e.rows.map(() => size * 1.9),
      cells: e.rows.flatMap((r, i) =>
        r.map((text) => ({
          ...(text ? { text } : {}),
          fill: head && !i ? 0 : i % 2 ? 1 : 2,
          ...(head && !i ? { style: 0 } : {}),
        })),
      ),
      base,
      styles: [{ fontWeight: 700, color: rgba(e.header_color ?? e.color ?? '#ffffff') }],
      fills,
      ...(e.line
        ? {
            lineStyles: [{ width: 2, color: rgba(e.line) }],
            h: e.rows.map((_, i) => [i + 1, 0, cols, 0] as [number, number, number, number]),
          }
        : {}),
    },
  };
}

const SERIES = ['#4F8EF7', '#F5A524', '#2CA58D', '#E4572E', '#9B6DFF', '#29B6F6', '#9CCC65', '#EC407A'];
function chartOf(id: string, e: z.infer<typeof ChartIn>): ShapeObject {
  for (const s of e.series)
    if (s.values.length !== e.categories.length)
      throw new Wrong(`A series has ${s.values.length} values for ${e.categories.length} categories.`);
  const round = e.kind === 'pie' || e.kind === 'doughnut';
  const size = e.size ?? 40;
  const ink = rgba(e.color ?? '#ffffff');
  const text = { fontFamily: e.font ?? DEFAULT_FONT, fontSizePx: size, color: ink };
  const own = e.colors?.length ? e.colors : undefined;
  const fills = [
    ...e.series.map((s, i) => s.color ?? SERIES[i]!),
    ...(own ?? (round ? e.categories.map((_, i) => SERIES[i % SERIES.length]!) : [])),
  ].map((c) => ({ color: rgba(c) }));
  const slices = own || round;
  const series = e.series.map((s, i) => ({
    ...(s.name ? { name: s.name } : {}),
    values: s.values,
    fill: i,
    ...(e.kind === 'line' ? { line: i + 1 } : {}),
    ...(slices
      ? {
          points: e.categories.map(
            (_, k) =>
              [k, { fill: e.series.length + (k % (own?.length ?? e.categories.length)) }] as [
                number,
                { fill: number },
              ],
          ),
        }
      : {}),
  }));
  const bar = e.kind === 'bar' || e.kind === 'column';
  const side = e.kind === 'bar';
  return {
    ...plainShape(id),
    fill: clear,
    chart: {
      unit: 2,
      categories: e.categories,
      groups: [
        {
          kind: bar ? 'bar' : (e.kind as 'line' | 'area' | 'pie' | 'doughnut'),
          ...(bar
            ? {
                dir: side ? ('bar' as const) : ('col' as const),
                grouping: e.stacked ? ('stacked' as const) : ('clustered' as const),
                gap: 60,
                ...(e.stacked ? { overlap: 100 } : {}),
              }
            : {}),
          ...(e.kind === 'area' && e.stacked ? { grouping: 'stacked' as const } : {}),
          ...(e.kind === 'doughnut' ? { hole: 62 } : {}),
          series,
          ...(e.values
            ? {
                labels: {
                  show: ['value' as const],
                  text: 0,
                  ...(bar && !e.stacked ? { pos: 'outEnd' as const } : {}),
                },
              }
            : {}),
        },
      ],
      ...(round
        ? {}
        : {
            axes: [
              {
                dim: 'x' as const,
                kind: 'cat' as const,
                pos: side ? ('l' as const) : ('b' as const),
                line: 0,
                text: 0,
                ...(side ? { reverse: true } : {}),
              },
              {
                dim: 'y' as const,
                kind: 'val' as const,
                pos: side ? ('b' as const) : ('l' as const),
                text: 0,
                ...(e.axis === false ? { hidden: true } : { grid: 0 }),
                ...(bar ? { min: Math.min(0, ...e.series.flatMap((s) => s.values.map((v) => v ?? 0))) } : {}),
              },
            ],
          }),
      ...((e.legend ?? (round || e.series.length > 1)) ? { legend: { pos: 'b' as const, text: 0 } } : {}),
      fills,
      lines: [
        { width: 2, color: { ...ink, a: 0.25 } },
        ...e.series.map((s, i) => ({ width: 8, color: rgba(s.color ?? SERIES[i]!), cap: 'round' as const })),
      ],
      texts: [text],
    },
  };
}

const sized = (e: PlaceIn, what: string) => {
  for (const k of ['x', 'y', 'w', 'h'] as const)
    if (e[k] === undefined) throw new Wrong(`A new ${what} needs x, y, w and h; ${k} is missing.`);
};
/** Something new on a slide. */
export async function made(e: ElementIn, verses: Verses): Promise<SlideObject> {
  const id = e.id ?? newId();
  sized(e, e.type);
  switch (e.type) {
    case 'text':
      if (!e.text?.trim()) throw new Wrong('A new text needs its words.');
      return placed(textOf(plainText(id), e), e);
    case 'passage': {
      if (!e.ref) throw new Wrong('A passage needs ref, like "John 3:16-18".');
      const o = styled(plainText(id), e);
      const at = placed(
        { ...o, ...(await verses(e.ref, e.translation ?? 'WEB-P', { ...e, size: o.style.fontSizePx })) },
        e,
      );
      return e.spans ? marks(at, e.spans) : at;
    }
    case 'shape':
      if (!e.shape && !e.path) throw new Wrong('A new shape needs shape or path.');
      return shapeOf(placed(plainShape(id), e), {
        ...e,
        ...(e.fill === undefined && !e.gradient && !e.stroke ? { fill: '#ffffff' } : {}),
      });
    case 'image':
      if (!e.media) throw new Wrong('A new image needs media.');
      return placed(
        imageOf(
          {
            id,
            type: 'image',
            box: { x: 0, y: 0, w: 1, h: 1, rotation: 0 },
            mediaId: e.media,
            fit: 'cover',
            opacity: 1,
            radius: 0,
          },
          e,
        ),
        e,
      );
    case 'qr': {
      const why = qrRefusal(e.text ?? '');
      if (why) throw new Wrong(why);
      // Always a square: a phone does not read another.
      const side = Math.min(e.w!, e.h!);
      return placed({ ...newQr(e.text!), id }, { ...e, w: side, h: side });
    }
    case 'table':
      return placed(tableOf(id, e), e);
    case 'chart':
      return placed(chartOf(id, e), e);
  }
}

const licensed = (o: TextObject) => !!o.passage && o.passage.translation !== WEB_PROTESTANT;
/** Something that is there, changed. */
export async function patched(o: SlideObject, e: PatchIn, verses: Verses): Promise<SlideObject> {
  const at = placed(o, e);
  if (at.type === 'text') {
    if (e.ref !== undefined) {
      const { runs: _r, paras: _p, passage: _q, ...rest } = at;
      const o = styled(rest, e);
      const now = {
        ...o,
        ...(await verses(e.ref, e.translation ?? 'WEB-P', { ...e, size: o.style.fontSizePx })),
      };
      return e.spans ? marks(now, e.spans) : now;
    }
    // What was read of it were other words (the WEB-P): written back they would replace those on the slide.
    if (licensed(at) && (e.text !== undefined || e.spans))
      throw new Wrong(
        `${o.id} holds verses in the ${at.passage!.translation}. Its look and place can be changed, and ref puts in another passage; its words cannot be typed over.`,
      );
    return textOf(at, e);
  }
  if (at.type === 'image') return imageOf(at, e);
  if (isQr(at)) {
    const why = e.text === undefined ? undefined : qrRefusal(e.text);
    if (why) throw new Wrong(why);
    if (e.fill !== undefined || e.gradient !== undefined || e.color !== undefined)
      throw new Wrong(`${o.id} is a QR code: it stays black on white, or phones do not read it.`);
    const side = Math.min(at.box.w, at.box.h);
    const now = { ...at, box: { ...at.box, w: side, h: side } };
    return e.text === undefined ? now : withQr(now, e.text);
  }
  if (at.table || at.chart) {
    if (e.rows || e.series || e.categories || e.kind)
      throw new Wrong(`To change what is in ${o.id}, remove it and add a new one in its place.`);
    return at;
  }
  return shapeOf(at, e);
}

const isBackdrop = (o: SlideObject) => o.origin?.role === 'bg';
export function withBackground(s: Slide, b: BackgroundIn): Slide {
  const { backgroundMediaId: _m, clearBackground: _c, backgroundFromNext: _n, ...rest } = s;
  const objects = s.objects.filter((o) => !isBackdrop(o));
  if (typeof b === 'object' && 'media' in b) return { ...rest, objects, backgroundMediaId: b.media };
  const back: ShapeObject = {
    ...plainShape(newId()),
    box: { x: 0, y: 0, w: W, h: H, rotation: 0 },
    origin: { src: 'ordo', role: 'bg' },
  };
  return {
    ...rest,
    objects: [shapeOf(back, typeof b === 'string' ? { fill: b } : { gradient: b }), ...objects],
  };
}

/** What comes when, from what each element says of itself, in the order they lie. */
export function withEnter(s: Slide, said: ReadonlyMap<string, z.infer<typeof Enter> | null>): Slide {
  if (!said.size) return s;
  const kept = (s.build ?? []).filter((b) => !b.target || !said.has(b.target.objectId));
  const more: BuildEffect[] = s.objects.flatMap((o): BuildEffect[] => {
    const e = said.get(o.id);
    if (!e) return [];
    const one = (paras?: [number, number], start = e.on ?? 'click'): BuildEffect => ({
      start,
      ms: e.ms ?? 500,
      effect: e.effect ?? 'fade',
      ...(e.from ? { dir: e.from } : {}),
      target: { objectId: o.id, ...(paras ? { paras } : {}) },
    });
    if (!e.by_line || o.type !== 'text') return [one()];
    return o.text.split('\n').map((_, i) => one([i, i], i ? 'click' : e.on));
  });
  const { build: _b, ...rest } = s;
  const build = [...kept, ...more];
  return build.length ? { ...rest, build } : rest;
}
export const transitionOf = (t: z.infer<typeof TransitionIn>): NonNullable<Slide['transition']> =>
  t.style === 'cut'
    ? { kind: 'cut' }
    : {
        kind: 'crossfade',
        ms: t.ms ?? 600,
        ...(t.style === 'fade' ? {} : { style: { name: t.style, ...(t.from ? { dir: t.from } : {}) } }),
      };

// ---------------- from what is kept to what is read ----------------
const hexOf = (c: Rgba) =>
  rgbaHex(c) +
  (c.a < 1
    ? Math.round(c.a * 255)
        .toString(16)
        .padStart(2, '0')
    : '');
const gradientSaid = (g: Gradient) => ({
  colors: g.stops.map((s, i) =>
    Math.abs(s.at - i / (g.stops.length - 1)) < 0.01
      ? hexOf(s.color)
      : [hexOf(s.color), Math.round(s.at * 100) / 100],
  ),
  ...(g.kind === 'radial' ? { radial: true } : { angle: g.angle ?? 0 }),
});
/** An object in the words of `ElementIn`; what has no word there is named in `also`. */
export function said(o: SlideObject): Record<string, unknown> {
  const r = Math.round;
  const at = {
    id: o.id,
    x: r(o.box.x),
    y: r(o.box.y),
    w: r(o.box.w),
    h: r(o.box.h),
    ...(o.box.rotation ? { rotate: r(o.box.rotation) } : {}),
    ...(o.opacity < 1 ? { opacity: r(o.opacity * 100) / 100 } : {}),
  };
  const locked = o.locked ? { also: ['locked art of an imported slide'] } : {};
  if (o.type === 'text') {
    const s = o.style;
    const first = o.paras?.find((p) => p?.bullet);
    const spans = (o.runs ?? []).flatMap((x) => {
      const find = o.text.slice(x.start, x.end);
      const look = {
        ...(x.color ? { color: hexOf(x.color) } : {}),
        ...(x.sizeScale && x.sizeScale !== 1 ? { size: r(x.sizeScale * s.fontSizePx) } : {}),
        ...(x.fontWeight && x.fontWeight !== s.fontWeight ? { weight: x.fontWeight } : {}),
        ...(x.fontFamily && x.fontFamily !== s.fontFamily ? { font: x.fontFamily } : {}),
        ...(x.fontStyle === 'italic' && s.fontStyle !== 'italic' ? { italic: true } : {}),
        ...(x.underline ? { underline: true } : {}),
      };
      return find.trim() && Object.keys(look).length && !o.passage ? [{ find, ...look }] : [];
    });
    return {
      type: o.passage ? 'passage' : 'text',
      ...at,
      text: o.text,
      size: r(s.fontSizePx * (s.fitScale?.font ?? 1)),
      font: s.fontFamily,
      weight: s.fontWeight,
      color: hexOf(s.color),
      ...(s.fontStyle === 'italic' ? { italic: true } : {}),
      align: s.align,
      valign: s.valign,
      ...(s.transform === 'uppercase' ? { uppercase: true } : {}),
      ...(s.letterSpacing ? { letter_spacing: r(s.letterSpacing) } : {}),
      ...(s.fill ? { fill: hexOf(s.fill.color) } : {}),
      ...(s.paint ? { text_gradient: gradientSaid(s.paint) } : {}),
      ...(s.autofit === 'shrink' ? { shrink: true } : {}),
      ...(first ? { bullets: first.bullet?.auto ? 'number' : true } : {}),
      ...(spans.length ? { spans: spans.slice(0, 20) } : {}),
      ...(o.origin?.ph ? { placeholder: o.origin.ph } : {}),
      ...(o.warp ? { also: ['bent text'] } : {}),
      ...locked,
    };
  }
  if (o.type === 'image')
    return {
      type: 'image',
      ...at,
      media: o.mediaId,
      fit: o.fit,
      ...(o.alt ? { alt: o.alt } : {}),
      ...(o.play ? { also: ['plays a clip'] } : {}),
      ...locked,
    };
  if (isQr(o)) return { type: 'qr', ...at, text: o.qr };
  if (o.table) return { type: 'table', ...at, rows: rowsOf(o.table) };
  if (o.chart)
    return {
      type: 'chart',
      ...at,
      kind: o.chart.groups[0]?.kind,
      categories: o.chart.categories,
      series: o.chart.groups.flatMap((g) => g.series.map((s) => ({ name: s.name, values: s.values }))),
    };
  return {
    type: 'shape',
    ...at,
    shape: o.geom?.preset ?? (o.geom ? 'drawn path' : o.shape),
    ...(o.gradient ? { gradient: gradientSaid(o.gradient) } : o.fill ? { fill: hexOf(o.fill) } : {}),
    ...(o.stroke ? { stroke: { color: hexOf(o.stroke.color), width: r(o.stroke.width) } } : {}),
    ...(o.radius ? { radius: r(o.radius) } : {}),
    ...(o.origin?.role === 'picture'
      ? { also: ['an empty place for a picture'] }
      : o.decor
        ? { also: ['decoration'] }
        : {}),
    ...locked,
  };
}
function rowsOf(t: NonNullable<ShapeObject['table']>): string[][] {
  const n = t.cols.length;
  const spans = t.cells.some((c) => c.colSpan || c.rowSpan);
  return spans
    ? [t.cells.map((c) => c.text ?? '')]
    : Array.from({ length: Math.ceil(t.cells.length / n) }, (_, i) =>
        t.cells.slice(i * n, (i + 1) * n).map((c) => c.text ?? ''),
      );
}
export function backgroundSaid(s: Slide, p: Pick<Presentation, 'backgroundMediaId'>): unknown {
  const b = s.objects.find(isBackdrop);
  if (b?.type === 'shape') return b.gradient ? gradientSaid(b.gradient) : b.fill && hexOf(b.fill);
  const media = s.backgroundMediaId ?? (s.clearBackground ? undefined : p.backgroundMediaId);
  return media ? { media } : 'black';
}
export const isBack = isBackdrop;
