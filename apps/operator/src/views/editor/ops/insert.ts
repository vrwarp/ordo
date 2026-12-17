import type { ImageObject, Rgba, ShapeObject, SlideObject, TextObject, Theme } from '@ordo/domain';
import { applyEffect, type EffectName } from '../effects.ts';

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

/** W: a WordArt text box with look `lookId`, "Your words", unbent. */
export function newWordArt(_theme: Theme, _lookId: string, _at: InsertAt, _bg: InsertBackground): TextObject {
  return stub('newWordArt');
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

/** W: set (or with `undefined`, remove) a text object's bend. */
export function withWarp(_o: TextObject, _preset: string | undefined): TextObject {
  return stub('withWarp');
}

/** S: change a shape's geometry to `preset`, keeping its paint (design §3.2). */
export function withPreset(_o: ShapeObject, _preset: string): ShapeObject {
  return stub('withPreset');
}

/** S: set a preset shape's adjust value (clamped to the preset's bounds). */
export function withAdj(_o: ShapeObject, _name: string, _value: number): ShapeObject {
  return stub('withAdj');
}

/**
 * E: set (or with `undefined`, remove) one effect of a shape or a picture, bounded (`effects.ts` `applyEffect`: an
 * effect the object does not take leaves it as it is).
 */
export function withEffect<T extends ShapeObject | ImageObject>(o: T, effect: EffectName, value: unknown): T {
  return applyEffect(o, effect, value);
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
