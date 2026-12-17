import type { ImageObject, Rgba, ShapeObject, SlideObject, TextObject, Theme } from '@ordo/domain';
import {
  newArrow,
  newCalloutPair,
  newPresetShape,
  newProgressBar,
  withAdj,
  withMask,
  withPreset,
} from './shapes.ts';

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

/** S's ops, built (ops/shapes.ts). */
export { newArrow, newCalloutPair, newPresetShape, newProgressBar, withAdj, withMask, withPreset };

const stub = (name: string): never => {
  throw new Error(`${name}: ${NOT_BUILT}`);
};

/** W: a WordArt text box with look `lookId`, "Your words", unbent. */
export function newWordArt(_theme: Theme, _lookId: string, _at: InsertAt, _bg: InsertBackground): TextObject {
  return stub('newWordArt');
}

/** W: set (or with `undefined`, remove) a text object's bend. */
export function withWarp(_o: TextObject, _preset: string | undefined): TextObject {
  return stub('withWarp');
}

/** E: set (or with `undefined`, remove) one effect of a shape or a picture. */
export function withEffect<T extends ShapeObject | ImageObject>(_o: T, _effect: string, _value: unknown): T {
  return stub('withEffect');
}

/** Every W/S/E op, for the test that pins the ones not built yet throw (S's are built: ops/shapes.ts). */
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
