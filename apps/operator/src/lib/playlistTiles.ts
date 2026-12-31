import {
  decksOf,
  entriesOf,
  expandCues,
  type Media,
  type Playlist,
  type Presentation,
  runningBackgrounds,
  type Slide,
  shownDeck,
  withoutBackdrops,
} from '@ordo/domain';

export type PreviewTile = {
  key: string;
  label: string;
  band: 'song' | 'deck' | 'loop';
  slide?: Slide;
  presentationId?: string;
  isSong: boolean;
  bgMediaId?: string;
};

function firstVisibleSlide(p: Presentation): Slide | undefined {
  let first: Slide | undefined;
  for (const sec of p.sections) {
    for (const sl of sec.slides) {
      if (!first) first = sl;
      if (!sl.hidden) return sl;
    }
  }
  return first;
}

/**
 * The slide's own background, matching `slideBackground` in `@ordo/domain` (`cues.ts`):
 * a PowerPoint slide's background that is missing from `mediaMap` falls back to the item or deck background.
 */
function slideOwnBackground(
  slide: Slide | undefined,
  mediaMap: ReadonlyMap<string, Media>,
): string | undefined {
  const id = slide?.backgroundMediaId;
  return id && slide.pptx && !mediaMap.has(id) ? undefined : id;
}

function presentationTile(
  key: string,
  raw: Presentation,
  itemBgMediaId: string | undefined,
  mediaMap: ReadonlyMap<string, Media>,
  bandOverride?: 'loop',
): PreviewTile {
  const p = shownDeck(raw);
  const isSong = p.kind === 'song';
  const rawSlide = firstVisibleSlide(p);
  const slideOwnBg = slideOwnBackground(rawSlide, mediaMap);
  const bgMediaId = slideOwnBg ?? itemBgMediaId ?? p.backgroundMediaId;
  const slide = rawSlide && !slideOwnBg && itemBgMediaId ? withoutBackdrops(rawSlide) : rawSlide;
  return {
    key,
    label: p.title,
    band: bandOverride ?? (isSong ? 'song' : 'deck'),
    slide,
    presentationId: p.id,
    isSong,
    bgMediaId,
  };
}

function tilesForItem(
  it: Playlist['items'][number],
  presMap: ReadonlyMap<string, Presentation>,
  mediaMap: ReadonlyMap<string, Media>,
): PreviewTile[] {
  if (it.skipped || it.kind === 'header' || it.kind === 'trigger') return [];
  if (it.kind === 'presentation') {
    const raw = presMap.get(it.presentationId);
    if (!raw) return [];
    return [presentationTile(it.id, raw, it.backgroundMediaId, mediaMap)];
  }
  if (it.kind === 'loop') {
    const out: PreviewTile[] = [];
    for (const e of entriesOf(it)) {
      if (e.kind === 'presentation') {
        const raw = presMap.get(e.presentationId);
        if (!raw) continue;
        out.push(presentationTile(e.id, raw, e.backgroundMediaId, mediaMap, 'loop'));
      } else {
        const m = mediaMap.get(e.mediaId);
        if (!m || m.kind === 'audio') continue;
        out.push({
          key: e.id,
          label: m.name,
          band: 'loop',
          isSong: false,
          bgMediaId: m.id,
        });
      }
    }
    return out;
  }
  if (it.kind === 'media') {
    const m = mediaMap.get(it.mediaId);
    if (!m || m.kind === 'audio') return [];
    return [
      {
        key: it.id,
        label: m.name,
        band: 'deck',
        isSong: false,
        bgMediaId: m.id,
      },
    ];
  }
  if (it.kind === 'timer' && it.mediaId) {
    const m = mediaMap.get(it.mediaId);
    return [
      {
        key: it.id,
        label: it.timer.label ?? m?.name ?? 'Countdown',
        band: 'deck',
        isSong: false,
        bgMediaId: it.mediaId,
      },
    ];
  }
  return [];
}

/**
 * Extracts one visual preview tile per song (title/first slide) and per deck / loop entry / visual media item
 * in chronological service order — zero hero-extraction guesswork and zero `+X more` overlays.
 */
export function extractPlaylistTiles(
  playlist: Playlist,
  presMap: ReadonlyMap<string, Presentation>,
  mediaMap: ReadonlyMap<string, Media>,
): PreviewTile[] {
  return playlist.items.flatMap((it) => tilesForItem(it, presMap, mediaMap));
}

/** The library's media as `expandCues` reads them: made once for all cards. */
const records = new WeakMap<ReadonlyMap<string, Media>, Record<string, Media>>();

/**
 * The tiles with what really is behind each slide, where a deck of the playlist keeps the background that runs before it.
 * Such a playlist is laid out as for a service; for any other the tiles are right as they are.
 */
export function tilesOverRunning(
  tiles: PreviewTile[],
  playlist: Playlist,
  presMap: ReadonlyMap<string, Presentation>,
  mediaMap: ReadonlyMap<string, Media>,
): PreviewTile[] {
  const decks = playlist.items.flatMap(decksOf);
  if (!decks.some((d) => d.keepBackground)) return tiles;
  const presentations: Record<string, Presentation> = {};
  for (const { presentationId: id } of decks) {
    const p = presMap.get(id);
    if (p) presentations[id] = shownDeck(p);
  }
  let media = records.get(mediaMap);
  if (!media) records.set(mediaMap, (media = Object.fromEntries(mediaMap)));
  const cues = expandCues({ playlist, presentations, media });
  const behind = runningBackgrounds(cues, (id) => mediaMap.get(id), playlist.items);
  /** By item (or entry of a loop) and slide, the first time it is shown. */
  const at = new Map<string, number>();
  for (const c of cues) {
    const key = `${c.entryId ?? c.itemId} ${c.slideId}`;
    if (c.kind === 'slide' && !at.has(key)) at.set(key, c.index);
  }
  return tiles.map((t) => {
    const i = t.slide && at.get(`${t.key} ${t.slide.id}`);
    return i === undefined ? t : { ...t, bgMediaId: behind[i] };
  });
}

/** Minimum width (px) for each slide tile inside a desktop playlist card. */
export const PLAYLIST_TILE_MIN_WIDTH = 280;
const PLAYLIST_TILES_PER_ROW = 3;
const PLAYLIST_TILE_GAP = 6;
/** Horizontal chrome inside `.pl-card` (`.pl-card-visual` 10px×2 padding + 2px card border). */
const PLAYLIST_CARD_CHROME_X = 22;
/** Minimum width (px) for a desktop playlist card so 3 tiles stay >= 280px wide (874px). */
export const PLAYLIST_CARD_MIN_WIDTH =
  PLAYLIST_TILES_PER_ROW * PLAYLIST_TILE_MIN_WIDTH +
  (PLAYLIST_TILES_PER_ROW - 1) * PLAYLIST_TILE_GAP +
  PLAYLIST_CARD_CHROME_X;
export const PLAYLIST_MASONRY_GAP = 16;

/** How many desktop masonry columns fit within `availableWidth` while keeping each card >= `PLAYLIST_CARD_MIN_WIDTH`. */
export function computeMasonryColumnCount(availableWidth: number): number {
  if (!Number.isFinite(availableWidth) || availableWidth <= 0) return 1;
  return Math.max(
    1,
    Math.floor((availableWidth + PLAYLIST_MASONRY_GAP) / (PLAYLIST_CARD_MIN_WIDTH + PLAYLIST_MASONRY_GAP)),
  );
}

/** Estimate relative height in mini-row units for shortest-column L->R Masonry packing. */
export function estimatePlaylistCardHeight(tileCount: number): number {
  const rows = tileCount === 0 ? 1 : Math.ceil(tileCount / PLAYLIST_TILES_PER_ROW);
  return 2.2 + rows;
}
