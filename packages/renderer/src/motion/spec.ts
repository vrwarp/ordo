import type { GeneratedSpec } from '@ordo/domain';
import { BLENDS } from './blends.ts';
import { DUSTS } from './dusts.ts';
import { FIELDS } from './fields.ts';
import { FINISHES, HAZES } from './finishes.ts';
import { GRACES } from './library/graces.ts';
import { SYMBOLS } from './library/symbols.ts';
import { LIGHTS } from './lights.ts';
import { oklab } from './oklab.ts';
import { SHADES } from './shades.ts';
import { SHAPES, SYMBOL_STYLES } from './shapes.ts';
import { MOTION_RECIPE } from './size.ts';
import { canPanOn } from './sways.ts';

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
  /** What is solid passes on and on, to the left (1) or the right (-1); 0 back and forth. */
  pan: -1 | 0 | 1;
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
  /** Where the shadow and the shape stand: how far from the middle, and how large. */
  place: readonly [number, number, number];
  /** The way light is drawn: 1 as in 0.18.0, 2 the new light. */
  look: 1 | 2;
  /** Light and shadow move as a whole (sways.ts): recipes from version 3 on. */
  lively: boolean;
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

/**
 * The recipe as this build draws it, or undefined when it holds anything this build does not know (a later
 * version, an option added since): a screen then keeps the still, which is whole, rather than move a picture
 * with a part missing. Numbers are clamped again here (design/25: clamp at the point of use).
 */
export function motionScene(spec: GeneratedSpec): MotionScene | undefined {
  if (![1, 2, MOTION_RECIPE].includes(spec.v)) return undefined;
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
    pan: !spec.pan || spec.v < 3 || !canPanOn(spec.shade) ? 0 : spec.pan === 'left' ? 1 : -1,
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
    place: spec.place
      ? [clamp(spec.place[0], -1, 1), clamp(spec.place[1], -1, 1), clamp(spec.place[2], 0.2, 4)]
      : [0, 0, 1],
    look: spec.v === 1 ? 1 : 2,
    lively: spec.v >= 3,
    words: [w[0], w[1] * zoneAmt],
  };
  if (spec.y !== undefined) scene.y = clamp(spec.y, -1, 1);
  if (spec.height !== undefined) scene.height = clamp(spec.height, 0, 2);
  return scene;
}
