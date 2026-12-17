import {
  type ImageObject,
  newId,
  type Rgba,
  type ShapeObject,
  type SlideObject,
  TEXT_WARPS,
  type TextObject,
  type TextWarpPreset,
  type Theme,
} from '@ordo/domain';
import { type DeckSwatch, pickDeckColour } from '../pickDeckColour.ts';
import { applyLook, DEFAULT_LOOK, textLook } from '../textLooks.ts';
import { clampWarpAdj } from '../warpAdjLabels.ts';

/*
 * The pure insert and restyle ops of tracks W, S and E (design-editor-tools §4.2), landed by track I as typed
 * stubs so that each track fills its own functions and no two tracks edit the same lines. Each stub throws
 * `NOT_BUILT` until its track builds it; nothing calls one while that track's switch (`editorTools.ts`) is off.
 * Every op is pure: it returns new objects (written with `change()`, one undo step) and writes only fields
 * 0.14.0 already validates (§4.1).
 */

/** What a stub throws: its track has not built it yet. */
export const NOT_BUILT = 'not built';

/** The slide's background as the insert defaults see it (`pickDeckColour`). */
export type InsertBackground =
  | { kind: 'solid'; color: Rgba }
  | { kind: 'gradient'; stops: readonly Rgba[] }
  | { kind: 'media' };

/** Where an insert goes: the centre of the visible slide area (`placeAtCentre`). */
export interface InsertAt {
  readonly cx: number;
  readonly cy: number;
}

const stub = (name: string): never => {
  throw new Error(`${name}: ${NOT_BUILT}`);
};

/** W: the size a WordArt insert takes (design §3.1). */
export const WORDART_BOX = { w: 1200, h: 300 } as const;
export const WORDART_SIZE_PX = 120;

/**
 * W: a WordArt text box with look `lookId` (an unknown id: the default look), "Your words", unbent (a bend is
 * chosen on the selected object afterwards), 1200 x 300 centred on `at`, 120 px bold in the theme's font, centred.
 * Its colour: white (light on dark, P9); on a light background a deck colour with 4.5:1 (else black) with the
 * outline and glow switched to white; a gradient look sets one of its stops as `color`.
 */
export function newWordArt(
  theme: Theme,
  lookId: string,
  at: InsertAt,
  bg: InsertBackground,
  swatches: readonly DeckSwatch[] = [],
): TextObject {
  const BLACK: Rgba = { r: 0, g: 0, b: 0, a: 1 };
  const WHITE: Rgba = { r: 255, g: 255, b: 255, a: 1 };
  const look = textLook(lookId) ?? textLook(DEFAULT_LOOK)!;
  const light = bg.kind !== 'media' && pickDeckColour([], bg, 4.5, WHITE).from === 'white';
  const color = light ? pickDeckColour(swatches, bg, 4.5, BLACK).color : WHITE;
  const base = {
    ...theme.textBoxDefaults,
    fontSizePx: WORDART_SIZE_PX,
    fontWeight: 700,
    align: 'center' as const,
    valign: 'middle' as const,
    color,
  };
  let style = applyLook(base, look.id);
  if (light && !look.paint) {
    if (style.outline) style = { ...style, outline: { ...style.outline, color: WHITE } };
    if (style.glow) style = { ...style, glow: { ...style.glow, color: { ...WHITE, a: style.glow.color.a } } };
  }
  const cx = Number.isFinite(at.cx) ? at.cx : 960;
  const cy = Number.isFinite(at.cy) ? at.cy : 540;
  return {
    id: newId(),
    type: 'text',
    box: {
      x: Math.round(cx - WORDART_BOX.w / 2),
      y: Math.round(cy - WORDART_BOX.h / 2),
      w: WORDART_BOX.w,
      h: WORDART_BOX.h,
      rotation: 0,
    },
    text: 'Your words',
    style,
    opacity: 1,
  };
}

/** S: a preset shape `preset` at the visible centre, deck-coloured. */
export function newPresetShape(_preset: string, _at: InsertAt, _fill: Rgba): ShapeObject {
  return stub('newPresetShape');
}

/** S: a line with an arrow head (Lines & arrows row). */
export function newArrow(_kind: 'arrow' | 'double', _at: InsertAt, _color: Rgba): ShapeObject {
  return stub('newArrow');
}

/** S: a callout or banner plus its text box in the preset's text rectangle (one `change()`). */
export function newCalloutPair(
  _theme: Theme,
  _preset: string,
  _at: InsertAt,
  _fill: Rgba,
): [ShapeObject, TextObject] {
  return stub('newCalloutPair');
}

/** S: a progress bar as three plain objects: track, fill and label (one `change()`). */
export function newProgressBar(
  _theme: Theme,
  _goal: number,
  _raised: number,
  _prefix: string,
  _at: InsertAt,
  _fill: Rgba,
): [ShapeObject, ShapeObject, TextObject] {
  return stub('newProgressBar');
}

/**
 * W: set (or with `undefined`, remove) a text object's bend. A new preset starts at its default adjust values
 * (the old preset's values belong to its own handles); the same preset keeps them. A name that is not one of the
 * 40 changes nothing. Values are clamped (`clampWarpAdj`).
 */
export function withWarp(o: TextObject, preset: string | undefined): TextObject {
  if (preset === undefined) {
    if (!('warp' in o)) return o;
    const { warp: _, ...rest } = o;
    return rest as TextObject;
  }
  if (!(TEXT_WARPS as readonly string[]).includes(preset)) return o;
  const keep = o.warp?.preset === preset ? o.warp.adj : undefined;
  const warp = clampWarpAdj(
    keep ? { preset: o.warp!.preset, adj: keep } : { preset: preset as TextWarpPreset },
  );
  return warp ? { ...o, warp } : o;
}

/** S: change a shape's geometry to `preset`, keeping its paint (design §3.2). */
export function withPreset(_o: ShapeObject, _preset: string): ShapeObject {
  return stub('withPreset');
}

/** S: set a preset shape's adjust value (clamped to the preset's bounds). */
export function withAdj(_o: ShapeObject, _name: string, _value: number): ShapeObject {
  return stub('withAdj');
}

/** E: set (or with `undefined`, remove) one effect of a shape or a picture. */
export function withEffect<T extends ShapeObject | ImageObject>(_o: T, _effect: string, _value: unknown): T {
  return stub('withEffect');
}

/** S: crop a picture to a preset shape (or with `undefined`, remove the mask). */
export function withMask(_o: ImageObject, _preset: string | undefined): ImageObject {
  return stub('withMask');
}

/** Every stub above, for the test that pins they throw until built. */
export const INSERT_OPS: Readonly<Record<string, (...a: never[]) => SlideObject | SlideObject[]>> = {
  newWordArt,
  newPresetShape,
  newArrow,
  newCalloutPair,
  newProgressBar,
  withWarp,
  withPreset,
  withAdj,
  withEffect,
  withMask,
};
