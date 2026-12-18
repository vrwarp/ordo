import {
  LOGICAL_HEIGHT,
  LOGICAL_WIDTH,
  type Presentation,
  type Rgba,
  type Shadow,
  type Slide,
  type SlideObject,
} from '@ordo/domain';
import { contrastRatio, type DeckSwatch, pickDeckColour } from './pickDeckColour.ts';
import type { InsertBackground } from './ops/insert.ts';
import { slideBackground } from './ops/slides.ts';
import { isShapeTile, type ShapeTileId } from './shapeCatalog.ts';

/*
 * Track S (design-editor-tools §3, §3.2, §3.5): what a new shape, line or progress bar looks like on the slide
 * it lands on (its background and the deck's colours), and the shape gallery's recents. Pure except the
 * recents, which read and write `localStorage` inside try/catch (a private window, blocked storage).
 */

const BLACK: Rgba = { r: 0, g: 0, b: 0, a: 1 };
const WHITE: Rgba = { r: 255, g: 255, b: 255, a: 1 };
/** Today's shape fill (`newShape`): the fallback of the deck colour rule. */
export const SHAPE_FALLBACK: Rgba = { r: 40, g: 90, b: 200, a: 1 };

const covers = (o: SlideObject) =>
  o.box.x <= 0 && o.box.y <= 0 && o.box.x + o.box.w >= LOGICAL_WIDTH && o.box.y + o.box.h >= LOGICAL_HEIGHT;

/**
 * The slide's background as the colour rule sees it: a picture or video (its background media, a slide drawn
 * from an imported picture, or a picture covering the slide) is 'media'; a background shape (role 'bg', or a
 * filled shape covering the slide at the bottom) is its colour or gradient; otherwise the editor's black.
 */
export function insertBackground(p: Presentation, s: Slide): InsertBackground {
  if (slideBackground(p, s) || s.imported?.imageMediaId) return { kind: 'media' };
  const objects = Array.isArray(s.objects) ? s.objects.slice(0, 1000) : [];
  if (objects.some((o) => o.type === 'image' && covers(o))) return { kind: 'media' };
  const bg = objects.find(
    (o) => o.type === 'shape' && (o.origin?.role === 'bg' || covers(o)) && !!(o.fill || o.gradient),
  );
  if (bg?.type === 'shape') {
    if (bg.gradient?.stops.length) return { kind: 'gradient', stops: bg.gradient.stops.map((x) => x.color) };
    if (bg.fill) return { kind: 'solid', color: bg.fill };
  }
  return { kind: 'solid', color: BLACK };
}

/** The deck's swatches as the colour rule takes them: their order (most used first) as use counts. */
export function swatchUses(colors: readonly { color: Rgba }[]): DeckSwatch[] {
  const list = Array.isArray(colors) ? colors.slice(0, 64) : [];
  return list.map((c, i) => ({ color: c.color, uses: list.length - i }));
}

/** White or black, whichever stands out more on the background (a picture or video: white). */
export function inkOn(bg: InsertBackground): Rgba {
  if (bg.kind === 'media') return WHITE;
  const stops = bg.kind === 'solid' ? [bg.color] : bg.stops.slice(0, 16);
  if (!stops.length) return WHITE;
  const worst = (c: Rgba) => Math.min(...stops.map((s) => contrastRatio(c, s)));
  return worst(WHITE) >= worst(BLACK) ? WHITE : BLACK;
}

export interface InsertColours {
  /** A new shape's fill (contrast ≥ 3:1 with the background, P9). */
  readonly fill: Rgba;
  /** A new line's or arrow's colour. */
  readonly line: Rgba;
  /** Text and outlines that must read on the background (the progress bar's label and track). */
  readonly ink: Rgba;
  /**
   * Over a picture or video only: the dark shadow that keeps a white line, arrow or progress bar readable on
   * any part of the picture (§3.2); undefined on a plain background.
   */
  readonly shadow?: Shadow;
}

/** The dark shadow under white lines and the progress bar on a picture or video background. */
export const MEDIA_SHADOW: Shadow = { dx: 0, dy: 4, blur: 12, color: { r: 0, g: 0, b: 0, a: 0.6 } };

/** New shape and line colours (`pickDeckColour(swatches, bg, 3)`; fallbacks: today's blue, then white/black). */
export function insertColours(swatches: readonly DeckSwatch[], bg: InsertBackground): InsertColours {
  const ink = inkOn(bg);
  const fill = pickDeckColour(swatches, bg, 3, SHAPE_FALLBACK).color;
  const line = pickDeckColour(swatches, bg, 3, ink).color;
  return bg.kind === 'media' ? { fill, line, ink, shadow: MEDIA_SHADOW } : { fill, line, ink };
}

// ---- recents ---------------------------------------------------------------------------------------------

export const RECENTS_KEY = 'ordo-shape-recents';
export const RECENTS_MAX = 8;

/** The storage recents use (injected by tests); undefined when the browser has none or refuses it. */
function storage(): Storage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

/** The last shapes inserted, newest first (at most 8, known tiles only). Empty when storage fails. */
export function readRecents(store: Pick<Storage, 'getItem'> | undefined = storage()): ShapeTileId[] {
  try {
    const raw = store?.getItem(RECENTS_KEY);
    if (!raw || raw.length > 2000) return [];
    const v: unknown = JSON.parse(raw);
    if (!Array.isArray(v)) return [];
    const out: string[] = [];
    for (const x of v.slice(0, 32)) if (isShapeTile(x) && !out.includes(x)) out.push(x);
    return out.slice(0, RECENTS_MAX);
  } catch {
    return [];
  }
}

/** Put `id` first in the recents; storage failures are ignored. Returns the new list. */
export function pushRecent(
  id: ShapeTileId,
  store: Pick<Storage, 'getItem' | 'setItem'> | undefined = storage(),
): ShapeTileId[] {
  if (!isShapeTile(id)) return readRecents(store);
  const next = [id, ...readRecents(store).filter((x) => x !== id)].slice(0, RECENTS_MAX);
  try {
    store?.setItem(RECENTS_KEY, JSON.stringify(next));
  } catch {
    // Private window or full storage: recents are a convenience only.
  }
  return next;
}
