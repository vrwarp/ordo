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

function tilesForItem(
  it: Playlist['items'][number],
  presMap: ReadonlyMap<string, Presentation>,
  mediaMap: ReadonlyMap<string, Media>,
): PreviewTile[] {
  if (it.skipped || it.kind === 'header' || it.kind === 'trigger') return [];
  if (it.kind === 'presentation') {
    const raw = presMap.get(it.presentationId);
    if (!raw) return [];
    const p = shownDeck(raw);
    const isSong = p.kind === 'song';
    return [
      {
        key: it.id,
        label: p.title,
        band: isSong ? 'song' : 'deck',
        slide: firstVisibleSlide(p),
        presentationId: p.id,
        isSong,
        bgMediaId: it.backgroundMediaId ?? p.backgroundMediaId,
      },
    ];
  }
  if (it.kind === 'loop') {
    const out: PreviewTile[] = [];
    for (const e of entriesOf(it)) {
      if (e.kind === 'presentation') {
        const raw = presMap.get(e.presentationId);
        if (!raw) continue;
        const p = shownDeck(raw);
        out.push({
          key: e.id,
          label: p.title,
          band: 'loop',
          slide: firstVisibleSlide(p),
          presentationId: p.id,
          isSong: p.kind === 'song',
          bgMediaId: e.backgroundMediaId ?? p.backgroundMediaId,
        });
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

/** Estimate relative height in mini-row units for shortest-column L->R Masonry packing. */
export function estimatePlaylistCardHeight(tileCount: number): number {
  const rows = tileCount === 0 ? 1 : Math.ceil(tileCount / 3);
  return 2.2 + rows;
}
