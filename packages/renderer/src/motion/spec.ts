import type { GeneratedSpec } from '@ordo/domain';
import { DUSTS, GRACES } from './dusts.ts';
import { FIELDS } from './fields.ts';
import { LIGHTS } from './lights.ts';
import { SHADES } from './shades.ts';
import { SHAPES, SYMBOL_STYLES, SYMBOLS } from './shapes.ts';

/** A generated background as the engine draws it: every option known to this build, every number in its range. */
export type MotionScene = {
  field: string;
  light?: string;
  shade?: string;
  shape?: string;
  shapeBlend: string;
  dust?: string;
  dustBlend: string;
  symbol?: string;
  symbolStyle?: string;
  grace?: string;
  /** The finished layers softened (`finish: 'thin'`). */
  haze: boolean;
  water: boolean;
  shadow: boolean;
  /** The symbol stands on the plain's low hill (light 'hill'), whose program draws its shadow. */
  onHill: boolean;
  /** Ground, body and light in Oklab, three numbers each. */
  palette: readonly [Float32Array, Float32Array, Float32Array];
  energy: number;
  sun: number;
  x: number;
  y?: number;
  height?: number;
  seed: number;
};

const has = (table: object, k: string | undefined) => k === undefined || Object.hasOwn(table, k);
const clamp = (n: number, lo: number, hi: number) => (n >= lo ? Math.min(n, hi) : lo);

/** sRGB '#rrggbb' to Oklab. */
export function oklab(hex: string): Float32Array {
  const v = Number.parseInt(hex.slice(1), 16);
  const lin = (x: number) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
  const r = lin(((v >> 16) & 255) / 255);
  const g = lin(((v >> 8) & 255) / 255);
  const b = lin((v & 255) / 255);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return new Float32Array([
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ]);
}

/**
 * The recipe as this build draws it, or undefined when it holds anything this build does not know (a later
 * version, an option added since): a screen then keeps the still, which is whole, rather than move a picture
 * with a part missing. Numbers are clamped again here (design/25: clamp at the point of use).
 */
export function motionScene(spec: GeneratedSpec): MotionScene | undefined {
  if (spec.v !== 1) return undefined;
  if (
    !Object.hasOwn(FIELDS, spec.field) ||
    !has(LIGHTS, spec.light) ||
    !has(SHADES, spec.shade) ||
    !has(SHAPES, spec.shape) ||
    !has(DUSTS, spec.dust) ||
    !has(SYMBOLS, spec.symbol) ||
    !has(SYMBOL_STYLES, spec.symbolStyle) ||
    !has(GRACES, spec.grace)
  )
    return undefined;
  const shapeBlend = spec.shapeBlend ?? 'add';
  const dustBlend = spec.dustBlend ?? 'add';
  if (shapeBlend !== 'add' && shapeBlend !== 'reveal') return undefined;
  if (dustBlend !== 'add' && dustBlend !== 'reveal') return undefined;
  if (spec.finish !== undefined && spec.finish !== 'thin') return undefined;
  const onHill = spec.light === 'hill';
  if ((onHill || spec.symbolStyle) && !spec.symbol) return undefined;
  if (!spec.colors.every((c) => /^#[0-9a-f]{6}$/i.test(c))) return undefined;
  const scene: MotionScene = {
    field: spec.field,
    light: spec.light,
    shade: spec.shade,
    shape: spec.shape,
    shapeBlend,
    dust: spec.dust,
    dustBlend,
    symbol: spec.symbol,
    symbolStyle: spec.symbolStyle,
    grace: spec.grace,
    haze: spec.finish === 'thin',
    water: spec.water === true,
    shadow: spec.shadow === true && spec.symbolStyle !== undefined,
    onHill,
    palette: [oklab(spec.colors[0]), oklab(spec.colors[1]), oklab(spec.colors[2])],
    energy: clamp(spec.energy, 0, 1),
    sun: clamp(spec.sun, 0, 1),
    x: clamp(spec.x, -1, 1),
    seed: Math.round(clamp(spec.seed, 0, 1_000_000)),
  };
  if (spec.y !== undefined) scene.y = clamp(spec.y, -1, 1);
  if (spec.height !== undefined) scene.height = clamp(spec.height, 0, 2);
  return scene;
}
