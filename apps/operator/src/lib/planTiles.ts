import {
  decksOf,
  entriesOf,
  expandCues,
  type Media,
  type Plan,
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
  it: Plan['items'][number],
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
export function extractPlanTiles(
  plan: Plan,
  presMap: ReadonlyMap<string, Presentation>,
  mediaMap: ReadonlyMap<string, Media>,
): PreviewTile[] {
  return plan.items.flatMap((it) => tilesForItem(it, presMap, mediaMap));
}

/** The library's media as `expandCues` reads them: made once for all cards. */
const records = new WeakMap<ReadonlyMap<string, Media>, Record<string, Media>>();

/**
 * The tiles with what really is behind each slide when the plan is played in order: a slide without a background
 * shows the one that runs before it.
 */
export function tilesOverRunning(
  tiles: PreviewTile[],
  plan: Plan,
  presMap: ReadonlyMap<string, Presentation>,
  mediaMap: ReadonlyMap<string, Media>,
): PreviewTile[] {
  const decks = plan.items.flatMap(decksOf);
  if (!decks.length) return tiles;
  const presentations: Record<string, Presentation> = {};
  for (const { presentationId: id } of decks) {
    const p = presMap.get(id);
    if (p) presentations[id] = shownDeck(p);
  }
  let media = records.get(mediaMap);
  if (!media) records.set(mediaMap, (media = Object.fromEntries(mediaMap)));
  const cues = expandCues({ plan, presentations, media });
  const behind = runningBackgrounds(cues, (id) => mediaMap.get(id), plan.items);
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

/** Minimum width (px) for each slide tile inside a desktop plan card. */
export const PLAN_TILE_MIN_WIDTH = 280;
const PLAN_TILES_PER_ROW = 3;
const PLAN_TILE_GAP = 6;
/** Horizontal chrome inside `.pl-card` (`.pl-card-visual` 10px×2 padding + 2px card border). */
const PLAN_CARD_CHROME_X = 22;
/** Minimum width (px) for a desktop plan card so 3 tiles stay >= 280px wide (874px). */
export const PLAN_CARD_MIN_WIDTH =
  PLAN_TILES_PER_ROW * PLAN_TILE_MIN_WIDTH + (PLAN_TILES_PER_ROW - 1) * PLAN_TILE_GAP + PLAN_CARD_CHROME_X;
export const PLAN_MASONRY_GAP = 16;

/** How many desktop masonry columns fit within `availableWidth` while keeping each card >= `PLAN_CARD_MIN_WIDTH`. */
export function computeMasonryColumnCount(availableWidth: number): number {
  if (!Number.isFinite(availableWidth) || availableWidth <= 0) return 1;
  return Math.max(
    1,
    Math.floor((availableWidth + PLAN_MASONRY_GAP) / (PLAN_CARD_MIN_WIDTH + PLAN_MASONRY_GAP)),
  );
}

/** Estimate relative height in mini-row units for shortest-column L->R Masonry packing. */
export function estimatePlanCardHeight(tileCount: number): number {
  const rows = tileCount === 0 ? 1 : Math.ceil(tileCount / PLAN_TILES_PER_ROW);
  return 2.2 + rows;
}
