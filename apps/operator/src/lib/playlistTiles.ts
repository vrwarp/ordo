import {
  type Media,
  type Playlist,
  type Presentation,
  type Slide,
  entriesOf,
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
  if (it.skipped || it.kind === 'header' || it.kind === 'action') return [];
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
