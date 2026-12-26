import type { GeneratedSpec } from '@ordo/domain';
import { BLENDS } from './blends.ts';
import { DUSTS } from './dusts.ts';
import { FIELDS } from './fields.ts';
import { FINISHES, HAZES } from './finishes.ts';
import { GRACES } from './library/graces.ts';
import { SYMBOLS } from './library/symbols.ts';
import { LIGHTS } from './lights.ts';
import { SHADES } from './shades.ts';
import { SHAPES, SYMBOL_STYLES } from './shapes.ts';
import { MOTION_RECIPE } from './size.ts';

/** The mirrors, in the order the shaders number them (common.ts `pos`); the first is none. */
export const MIRRORS = [
  'none',
  'water',
  'sides',
  'quarters',
  'both',
  'six',
  'eight',
  'twelve',
  'glass',
  'lens',
  'tilt',
  'three',
  'five',
  'overhead',
  'slant',
  'screen',
  'reeded',
  'ripples',
  'swirl',
  'drop',
  'wide',
] as const;

/** A generated background as the engine draws it: every option known to this build, every number in its range. */
export type MotionScene = {
  field: string;
  light?: string;
  shade?: string;
  shadeBlend: string;
  shape?: string;
  shapeBlend: string;
  dust?: string;
  dustBlend: string;
  symbol?: string;
  symbolStyle?: string;
  grace?: string;
  /** The finished layers softened: one of `HAZES`, given as the recipe's finish. */
  haze?: string;
  /** Any other finish (`FINISHES`). */
  finish?: string;
  /** The place in `MIRRORS`. */
  mirror: number;
  /** The symbol's long shadow: 0 none, 1 on the ground, 2 in the air too. */
  shadow: number;
  /** The symbol stands on the plain's low hill (light 'hill'), whose program draws its shadow. */
  onHill: boolean;
  /** Ground, body and light in Oklab, three numbers each. */
  palette: readonly [Float32Array, Float32Array, Float32Array];
  /** Optional fourth accent colour in Oklab for split-toning foreground layers. */
  accent?: Float32Array;
  /** True for parchment/daylight mode (brightness floor for dark lyrics); false for dark mode. */
  lightTone: boolean;
  /** Follow song sections via `uLev` (design/32 §5.7). */
  swell: boolean;
  energy: number;
  /** Independent movement speed 0..1; undefined uses legacy `energy` curve. */
  speed?: number;
  /** Independent particle density 0..1; undefined uses legacy `energy` curve. */
  density?: number;
  /** Spatial framing scale for shadows and patterns (0.5..2, default 1). */
  scale: number;
  /** Per-layer strength multipliers (0..1, default 1). */
  lightAmt: number;
  shadeAmt: number;
  shapeAmt: number;
  dustAmt: number;
  symbolAmt: number;
  finishAmt: number;
  sun: number;
  x: number;
  y?: number;
  height?: number;
  seed: number;
  /** The way light is drawn: 1 as in 0.18.0, 2 the new light. */
  look: 1 | 2;
  /** Where the words stand (`WORDS`): the height of their middle, and how much they are cared for, 0 to 1. */
  words: readonly [number, number];
};

/** Where words stand over the picture: the middle of two lines in the default lyric box, as `p.y`; none: no words. */
export const WORDS: Record<string, readonly [number, number]> = {
  middle: [0, 1],
  top: [0.259, 1],
  bottom: [-0.259, 1],
  none: [0, 0],
};

const has = (table: object, k: string | undefined) => k === undefined || Object.hasOwn(table, k);
const clamp = (n: number, lo: number, hi: number) => (n >= lo ? Math.min(n, hi) : lo);
const HEX = /^#[0-9a-f]{6}$/i;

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
  if (spec.v !== 1 && spec.v !== MOTION_RECIPE) return undefined;
  if (
    !Object.hasOwn(FIELDS, spec.field) ||
    !has(LIGHTS, spec.light) ||
    !has(SHADES, spec.shade) ||
    !has(SHAPES, spec.shape) ||
    !has(DUSTS, spec.dust) ||
    !has(SYMBOLS, spec.symbol) ||
    !has(SYMBOL_STYLES, spec.symbolStyle) ||
    !has(GRACES, spec.grace) ||
    !has(WORDS, spec.words)
  )
    return undefined;
  const shadeBlend = spec.shadeBlend ?? 'mul';
  const shapeBlend = spec.shapeBlend ?? 'add';
  const dustBlend = spec.dustBlend ?? 'add';
  if (!has(BLENDS, shadeBlend) || !has(BLENDS, shapeBlend) || !has(BLENDS, dustBlend)) return undefined;
  const mirror = (MIRRORS as readonly string[]).indexOf(spec.mirror ?? 'none');
  const shadow = ['none', 'ground', 'air'].indexOf(spec.shadow ?? 'none');
  if (mirror < 0 || shadow < 0) return undefined;
  if (spec.tone !== undefined && spec.tone !== 'dark' && spec.tone !== 'light') return undefined;
  const haze = has(HAZES, spec.finish) ? spec.finish : undefined;
  const finish = haze ? undefined : spec.finish;
  if (!has(FINISHES, finish)) return undefined;
  if (spec.symbolStyle && !spec.symbol) return undefined;
  const onHill = spec.light === 'hill';
  if (!spec.colors.every((c) => HEX.test(c))) return undefined;
  if (spec.accent !== undefined && !HEX.test(spec.accent)) return undefined;
  const w = WORDS[spec.words ?? 'middle']!;
  const zoneAmt = spec.zoneAmt !== undefined ? clamp(spec.zoneAmt, 0, 1) : 1;
  const scene: MotionScene = {
    field: spec.field,
    light: spec.light,
    shade: spec.shade,
    shadeBlend,
    shape: spec.shape,
    shapeBlend,
    dust: spec.dust,
    dustBlend,
    // The plain's program holds a symbol for its shadow, also when none is shown.
    symbol: spec.symbol ?? (onHill ? 'cross' : undefined),
    symbolStyle: spec.symbolStyle,
    grace: spec.grace,
    haze,
    finish,
    mirror,
    shadow: spec.symbolStyle ? shadow : 0,
    onHill,
    palette: [oklab(spec.colors[0]), oklab(spec.colors[1]), oklab(spec.colors[2])],
    ...(spec.accent ? { accent: oklab(spec.accent) } : {}),
    lightTone: spec.tone === 'light',
    swell: spec.swell === true,
    energy: clamp(spec.energy, 0, 1),
    ...(spec.speed !== undefined ? { speed: clamp(spec.speed, 0, 1) } : {}),
    ...(spec.density !== undefined ? { density: clamp(spec.density, 0, 1) } : {}),
    scale: spec.scale !== undefined ? clamp(spec.scale, 0.5, 2) : 1,
    lightAmt: spec.lightAmt !== undefined ? clamp(spec.lightAmt, 0, 1) : 1,
    shadeAmt: spec.shadeAmt !== undefined ? clamp(spec.shadeAmt, 0, 1) : 1,
    shapeAmt: spec.shapeAmt !== undefined ? clamp(spec.shapeAmt, 0, 1) : 1,
    dustAmt: spec.dustAmt !== undefined ? clamp(spec.dustAmt, 0, 1) : 1,
    symbolAmt: spec.symbolAmt !== undefined ? clamp(spec.symbolAmt, 0, 1) : 1,
    finishAmt: spec.finishAmt !== undefined ? clamp(spec.finishAmt, 0, 1) : 1,
    sun: clamp(spec.sun, 0, 1),
    x: clamp(spec.x, -1, 1),
    seed: Math.round(clamp(spec.seed, 0, 1_000_000)),
    look: spec.v,
    words: [w[0], w[1] * zoneAmt],
  };
  if (spec.y !== undefined) scene.y = clamp(spec.y, -1, 1);
  if (spec.height !== undefined) scene.height = clamp(spec.height, 0, 2);
  return scene;
}
