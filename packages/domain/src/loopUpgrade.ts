import type { Playlist, PlaylistItem, Presentation } from './schemas.ts';

/*
 * Moving over to loops in the playlist (design/37 §6): a library loop becomes a deck, and what showed it in a playlist a
 * loop that holds that deck. Pure; the hub does it once, for a whole library.
 */

/** The library loops there were, with the time each gave its slides. */
export type FormerLoops = ReadonlyMap<string, number>;

/** What a loop without a time of its own had. */
export const LOOP_DEFAULT_MS = 8000;

/** A presentation item that shows a former loop, as a loop with that deck in it; any other item as it is. */
export function loopedItem(item: PlaylistItem, former: FormerLoops): PlaylistItem {
  if (item?.kind !== 'presentation') return item;
  const defaultSlideMs = former.get(item.presentationId);
  if (defaultSlideMs === undefined) return item;
  const {
    id,
    kind: _k,
    // It meant nothing in a loop.
    clicks: _c,
    presentationId,
    arrangementId,
    sections,
    hiddenSlides,
    backgroundMediaId,
    keepBackground,
    // Music, countdown, lighting, transition, showMedia and skipped are the loop's.
    ...own
  } = item;
  return {
    ...own,
    id,
    kind: 'loop',
    defaultSlideMs,
    entries: [
      {
        id: `${id}-1`.slice(-200),
        kind: 'presentation',
        presentationId,
        ...(arrangementId === undefined ? {} : { arrangementId }),
        ...(sections === undefined ? {} : { sections }),
        ...(hiddenSlides === undefined ? {} : { hiddenSlides }),
        ...(backgroundMediaId === undefined ? {} : { backgroundMediaId }),
        ...(keepBackground === undefined ? {} : { keepBackground }),
      },
    ],
  };
}

/** A playlist with its former loops made loops; the same playlist when it has none. */
export function loopedPlaylist<P extends Pick<Playlist, 'items'>>(p: P, former: FormerLoops): P {
  if (!former.size || !Array.isArray(p?.items)) return p;
  const items = p.items.map((it) => loopedItem(it, former));
  return items.every((it, i) => it === p.items[i]) ? p : { ...p, items };
}

/** A library loop as the deck it is from now on; the slides keep their own times. Anything else as it is. */
export function unlooped<P extends Pick<Presentation, 'kind' | 'loop'>>(p: P): P {
  if (p?.kind !== 'loop') return p;
  const { loop: _l, ...rest } = p;
  return { ...rest, kind: 'slides' } as P;
}

/** The time a library loop gives its slides. */
export function loopTimeOf(p: Pick<Presentation, 'loop'>): number {
  const ms = p.loop?.defaultSlideMs;
  return typeof ms === 'number' && Number.isFinite(ms) && ms > 0 ? ms : LOOP_DEFAULT_MS;
}
