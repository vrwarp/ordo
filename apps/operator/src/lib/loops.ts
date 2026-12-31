import {
  actionsOf,
  type Cue,
  decksOf,
  entriesOf,
  expandCues,
  type ItemAction,
  LOOP_DEFAULT_MS,
  LOOP_ENTRIES_MAX,
  LOOP_VIDEO_GRACE_MS,
  LOOP_VIDEO_UNKNOWN_MS,
  type LoopEntry,
  type LoopItem,
  loopTitle,
  type Media,
  type MusicPlaylist,
  newId,
  type Playlist,
  type PlaylistItem,
  type Presentation,
  withNewIds,
  withStageTimerLike,
} from '@ordo/domain';
import type { Pro7LoopOffer } from '@ordo/protocol';

/*
 * What the playlist pages do with loops (design/37 §5): putting decks, videos and pictures in and out of them. Pure.
 */

type Lookup = {
  presentation: (id: string) => Presentation | undefined;
  media: (id: string) => Media | undefined;
};

/** An entry as an item of its own would be, for whatever shows or changes an item. */
export function entryItem(e: LoopEntry): PlaylistItem {
  if (e.kind === 'presentation') return e;
  const { durationMs: _d, ...rest } = e;
  return rest;
}

/** The entry with what was changed on `entryItem` of it. */
function changedEntry(e: LoopEntry, it: PlaylistItem): LoopEntry {
  if (e.kind === 'presentation' && it.kind === 'presentation') return asEntry(it) ?? e;
  if (e.kind !== 'media' || it.kind !== 'media') return e;
  const { audio: _a, ...rest } = e;
  return it.audio ? { ...rest, audio: it.audio } : rest;
}

/** The item as an entry of a loop, with its id; undefined for a kind that no loop holds. */
function asEntry(it: PlaylistItem): LoopEntry | undefined {
  if (it.kind === 'media')
    return { id: it.id, kind: 'media', mediaId: it.mediaId, ...(it.audio ? { audio: it.audio } : {}) };
  if (it.kind !== 'presentation') return undefined;
  const out: LoopEntry = { id: it.id, kind: 'presentation', presentationId: it.presentationId };
  if (it.arrangementId !== undefined) out.arrangementId = it.arrangementId;
  if (it.sections !== undefined) out.sections = it.sections;
  if (it.hiddenSlides !== undefined) out.hiddenSlides = it.hiddenSlides;
  if (it.backgroundMediaId !== undefined) out.backgroundMediaId = it.backgroundMediaId;
  if (it.keepBackground !== undefined) out.keepBackground = it.keepBackground;
  return out;
}

export const LOOP_HOLDS = 'A loop holds decks, videos and pictures.';

/** Whether a loop can hold it: a deck that is no song, a video or a picture. */
export function loopable(it: PlaylistItem, op: Lookup): boolean {
  if (it.kind === 'presentation') return op.presentation(it.presentationId)?.kind !== 'song';
  // A file that is gone stays where it is.
  return it.kind === 'media' && op.media(it.mediaId)?.kind !== 'audio';
}

export const newLoop = (entries: LoopEntry[] = []): LoopItem => ({
  id: newId(),
  kind: 'loop',
  defaultSlideMs: LOOP_DEFAULT_MS,
  entries,
});

/** The two loops every service has (design/41): with the music, and before the service its countdown. */
export function serviceLoop(
  part: 'before' | 'after',
  of: Pick<Playlist, 'serviceTime'>,
  music: readonly Pick<MusicPlaylist, 'id'>[] = [],
): LoopItem {
  return withStageTimerLike({
    ...newLoop(),
    title: part === 'before' ? 'Pre-service' : 'Post-service',
    part,
    // With only one there is nothing to choose.
    ...(music.length === 1 ? { musicId: music[0]!.id } : {}),
    ...(part === 'before' && of.serviceTime
      ? { countdownTimer: { kind: 'countdownTo', timeOfDay: of.serviceTime, label: 'Service starts in' } }
      : {}),
  });
}

/** The music playlist an offer means: the one that was imported, or one that somebody made with its name. */
export const offeredMusic = (
  offer: Pro7LoopOffer,
  music: readonly MusicPlaylist[],
): MusicPlaylist | undefined =>
  music.find((l) => l.id === offer.music.id) ??
  music.find((l) => l.name.trim().toLowerCase() === offer.music.name.trim().toLowerCase());

/**
 * The playlist with the loop that an import offers (design/41 §6) in the place of its items; undefined when they are not
 * there any more, or in a loop already.
 */
export function withOfferedLoop(
  playlist: Playlist,
  offer: Pro7LoopOffer,
  music: readonly MusicPlaylist[],
): Playlist | undefined {
  const items = offer.take.map((id) => playlist.items.find((it) => it.id === id));
  const entries = items.map((it) => it && asEntry(it));
  if (!entries.length || entries.some((e) => !e) || entries.length > LOOP_ENTRIES_MAX) return undefined;
  const list = offeredMusic(offer, music);
  const does = playlist.items
    .filter((it) => offer.drop.includes(it.id) && it.kind === 'trigger')
    .flatMap(actionsOf)
    .filter((a): a is ItemAction => a.do === 'lights' || a.do === 'stageLook');
  const loop = withStageTimerLike<LoopItem>({
    ...serviceLoop(offer.part, {}, list ? [list] : []),
    entries: entries as LoopEntry[],
    ...(offer.countdownTo
      ? {
          countdownTimer: {
            kind: 'countdownTo',
            timeOfDay: offer.countdownTo,
            label: 'Service starts in',
          },
        }
      : {}),
    ...(offer.carries ? { musicCarries: true } : {}),
    // What the row that is not needed any more did besides starting the music.
    ...(does.length ? { trigger: does } : {}),
  });
  const gone = new Set([...offer.take, ...offer.drop]);
  // It stands where the first of its slides was: a header above them stays above it.
  return {
    ...playlist,
    items: playlist.items.flatMap((it) => (it.id === offer.take[0] ? [loop] : gone.has(it.id) ? [] : [it])),
  };
}

/** A loop around one item. What the item had for its start is the loop's. */
export function playAsLoop(it: PlaylistItem): LoopItem | undefined {
  const e = asEntry(it);
  if (!e || (it.kind !== 'presentation' && it.kind !== 'media')) return undefined;
  return {
    ...newLoop([{ ...e, id: newId() }]),
    id: it.id,
    ...(it.kind === 'presentation' && it.transition ? { transition: it.transition } : {}),
    ...(it.trigger ? { trigger: it.trigger } : {}),
    ...(it.showMedia ? { showMedia: true } : {}),
    ...(it.stageTimer ? { stageTimer: it.stageTimer } : {}),
    ...(it.skipped ? { skipped: true } : {}),
  };
}

/** The only entry of a loop as the item it would be without the loop. */
export function playByHand(loop: LoopItem): PlaylistItem | undefined {
  const [e] = loop.entries;
  if (!e || loop.entries.length > 1) return undefined;
  const it = entryItem(e);
  return {
    ...it,
    id: loop.id,
    ...(loop.transition && it.kind === 'presentation' ? { transition: loop.transition } : {}),
    ...(loop.showMedia ? { showMedia: true } : {}),
    ...(loop.skipped ? { skipped: true } : {}),
    ...(loop.trigger ? { trigger: loop.trigger } : {}),
    ...(loop.stageTimer ? { stageTimer: loop.stageTimer } : {}),
  } as PlaylistItem;
}

/** What goes with the loop when it is undone, in words; '' for nothing. */
export function lostWithLoop(loop: LoopItem): string {
  const lost = [
    (loop.musicId || loop.audioMediaId) && 'its music',
    loop.countdownTimer && 'its countdown',
    !loop.countdownTimer && loop.stageTimer && 'its stage timer',
  ].filter(Boolean);
  return lost.join(' and ');
}

// ---- the rows of the playlist, with the entries of the loops that are open ----

/** `end`: the place after the last entry, still in the loop. */
export type Row =
  | { k: 'item'; id: string; item: PlaylistItem; index: number }
  | { k: 'entry'; id: string; loop: LoopItem; index: number; entry: LoopEntry; at: number }
  | { k: 'end'; id: string; loop: LoopItem; index: number };

export function playlistRows(items: readonly PlaylistItem[], closed: ReadonlySet<string>): Row[] {
  return items.flatMap((item, index): Row[] => {
    const row: Row = { k: 'item', id: item.id, item, index };
    if (item.kind !== 'loop' || closed.has(item.id)) return [row];
    return [
      row,
      ...item.entries.map((entry, at): Row => ({ k: 'entry', id: entry.id, loop: item, index, entry, at })),
      { k: 'end', id: `${item.id}-end`, loop: item, index },
    ];
  });
}

/** The item with this id, or the entry of a loop as an item, changed. */
export function changeRow(
  items: readonly PlaylistItem[],
  id: string,
  fn: (it: PlaylistItem) => PlaylistItem,
): PlaylistItem[] {
  return items.map((it) => {
    if (it.id === id) return fn(it);
    if (!entriesOf(it).some((e) => e.id === id)) return it;
    const loop = it as LoopItem;
    return {
      ...loop,
      entries: loop.entries.map((e) => (e.id === id ? changedEntry(e, fn(entryItem(e))) : e)),
    };
  });
}

/** The list without the item or entry with this id. A loop stays when its last entry goes. */
export function removeRow(items: readonly PlaylistItem[], id: string): PlaylistItem[] {
  return items.flatMap((it) => {
    if (it.id === id) return [];
    if (!entriesOf(it).some((e) => e.id === id)) return [it];
    const loop = it as LoopItem;
    return [{ ...loop, entries: loop.entries.filter((e) => e.id !== id) }];
  });
}

const itemWith = (items: readonly PlaylistItem[], id: string): PlaylistItem | undefined => {
  for (const it of items) {
    if (it.id === id) return it;
    const e = entriesOf(it).find((x) => x.id === id);
    if (e) return entryItem(e);
  }
  return undefined;
};

/** What was refused of a change, or undefined. */
export type Refused = 'kind' | 'full';

/**
 * Put into the loop, before its entry number `at` (the end without one). What no loop holds, or no longer fits, goes
 * right after the loop.
 */
export function addToLoop(
  items: readonly PlaylistItem[],
  loopId: string,
  add: readonly PlaylistItem[],
  op: Lookup,
  at?: number,
): { items: PlaylistItem[]; refused?: Refused } {
  let refused: Refused | undefined;
  const out = items.flatMap((it) => {
    if (it.id !== loopId || it.kind !== 'loop') return [it];
    const into: LoopEntry[] = [];
    const after: PlaylistItem[] = [];
    for (const x of add) {
      const e = loopable(x, op) ? asEntry(x) : undefined;
      if (e && it.entries.length + into.length < LOOP_ENTRIES_MAX) into.push(e);
      else {
        refused = e ? 'full' : 'kind';
        after.push(x);
      }
    }
    const entries = [...it.entries];
    entries.splice(at ?? entries.length, 0, ...into);
    return [into.length ? { ...it, entries } : it, ...after];
  });
  return { items: out, ...(refused ? { refused } : {}) };
}

/** An entry out of its loop, right after it. */
export function takeOut(items: readonly PlaylistItem[], entryId: string): PlaylistItem[] {
  const i = items.findIndex((it) => entriesOf(it).some((e) => e.id === entryId));
  const it = i >= 0 ? itemWith(items, entryId) : undefined;
  if (!it) return [...items];
  const out = removeRow(items, entryId);
  out.splice(i + 1, 0, it);
  return out;
}

/** Rows dragged: row `from` is let go where row `to` was, the way `moveItem` counts. */
export function moveRow(
  items: readonly PlaylistItem[],
  closed: ReadonlySet<string>,
  from: number,
  to: number,
  op: Lookup,
): { items: PlaylistItem[]; refused?: Refused } {
  const rows = playlistRows(items, closed);
  const row = rows[from];
  if (!row || row.k === 'end') return { items: [...items] };
  // The row it lands under, before anything is taken out. Of a loop its own entries do not count.
  const above = rows.filter((r) => r !== row)[to - 1];
  if (row.k === 'item' && row.item.kind === 'loop') {
    const rest = items.filter((x) => x.id !== row.id);
    if (above && above.index === row.index) return { items: [...items] };
    rest.splice(above ? rest.findIndex((x) => x.id === items[above.index]!.id) + 1 : 0, 0, row.item);
    return { items: rest };
  }
  const it = row.k === 'item' ? row.item : entryItem(row.entry);
  const was = row.k === 'entry' ? row.entry : undefined;
  const rest = removeRow(items, row.id);
  const loop =
    above?.k === 'entry'
      ? above.loop
      : above?.k === 'item' && isOpen(above.item, closed)
        ? above.item
        : undefined;
  if (!loop) {
    rest.splice(above ? rest.findIndex((x) => x.id === items[above.index]!.id) + 1 : 0, 0, it);
    return { items: rest };
  }
  const entries = (rest.find((x) => x.id === loop.id) as LoopItem).entries;
  const at = above?.k === 'entry' ? entries.findIndex((e) => e.id === above.id) + 1 : 0;
  const moved = addToLoop(rest, loop.id, [it], op, at);
  // A picture keeps its time, which an item has not.
  if (was?.kind !== 'media' || was.durationMs === undefined) return moved;
  return {
    ...moved,
    items: changeEntry(moved.items, was.id, (e) => ({ ...e, durationMs: was.durationMs }) as LoopEntry),
  };
}
const isOpen = (it: PlaylistItem, closed: ReadonlySet<string>): it is LoopItem =>
  it.kind === 'loop' && !closed.has(it.id);

/** One entry of a loop, changed as the entry it is. */
export function changeEntry(
  items: readonly PlaylistItem[],
  id: string,
  fn: (e: LoopEntry) => LoopEntry,
): PlaylistItem[] {
  return items.map((it) =>
    it.kind === 'loop' && it.entries.some((e) => e.id === id)
      ? { ...it, entries: it.entries.map((e) => (e.id === id ? fn(e) : e)) }
      : it,
  );
}

/** A row a second time, right under it, with ids of its own. `id`: the new one's. */
export function duplicateRow(
  items: readonly PlaylistItem[],
  id: string,
): { items: PlaylistItem[]; id?: string } {
  let made: string | undefined;
  const out = items.flatMap((it): PlaylistItem[] => {
    if (it.id === id) {
      const copy = withNewIds(structuredClone(it));
      made = copy.id;
      return [it, copy];
    }
    const e = entriesOf(it).find((x) => x.id === id);
    if (!e || it.kind !== 'loop' || it.entries.length >= LOOP_ENTRIES_MAX) return [it];
    const copy = { ...structuredClone(e), id: newId() };
    made = copy.id;
    return [{ ...it, entries: it.entries.flatMap((x) => (x === e ? [x, copy] : [x])) }];
  });
  return { items: out, ...(made ? { id: made } : {}) };
}

// ---- words ----

const count = (n: number, one: string, many = `${one}s`) => (n ? [`${n} ${n === 1 ? one : many}`] : []);

/** "1:52" */
const clock = (ms: number) => {
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/** How long one round of these cues of a loop takes; `sure`: false with a video whose length nobody knows. */
export function roundOf(cues: readonly Cue[]): { ms: number; sure: boolean } {
  let ms = 0;
  let sure = true;
  for (const c of cues) {
    if (c.hidden || c.autoAdvanceMs === undefined) continue;
    if (c.kind !== 'media' || c.mediaKind !== 'video') ms += c.autoAdvanceMs;
    else if (c.autoAdvanceMs === LOOP_VIDEO_UNKNOWN_MS) sure = false;
    else ms += c.autoAdvanceMs - LOOP_VIDEO_GRACE_MS;
  }
  return { ms, sure };
}

/** "Loop · 3 decks, 1 video · 1:52 a round" */
export function loopSubtitle(loop: LoopItem, op: Lookup): string {
  if (!loop.entries.length) return 'Loop · empty';
  const decks = decksOf(loop);
  const presentations: Record<string, Presentation> = {};
  for (const { presentationId: id } of decks) {
    const p = op.presentation(id);
    if (p) presentations[id] = p;
  }
  const media: Record<string, Media> = {};
  const n = { video: 0, image: 0 };
  let missing = decks.filter((d) => !presentations[d.presentationId]).length;
  for (const e of loop.entries) {
    if (e.kind !== 'media') continue;
    const m = op.media(e.mediaId);
    if (!m) missing++;
    else {
      media[m.id] = m;
      if (m.kind === 'video') n.video++;
      else n.image++;
    }
  }
  const cues = expandCues({ playlist: { id: 'l', rev: 1, name: '', items: [loop] }, presentations, media });
  const { ms, sure } = roundOf(cues);
  const hidden = cues.filter((c) => c.hidden).length;
  return [
    'Loop',
    [...count(decks.length, 'deck'), ...count(n.video, 'video'), ...count(n.image, 'picture')].join(', '),
    ms > 0 || sure ? `${sure ? '' : 'over '}${clock(ms)} a round` : '',
    hidden ? `${hidden} skipped` : '',
    missing ? `${missing} missing` : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

/** What a loop is called on the pages. */
export const loopName = (loop: LoopItem, op: Lookup): string =>
  loopTitle(loop, (e) =>
    e.kind === 'presentation' ? op.presentation(e.presentationId)?.title : op.media(e.mediaId)?.name,
  );

/** The loops of the other playlists, latest services first. */
export function otherLoops(
  playlists: readonly Playlist[],
  here: string | undefined,
): { playlist: Playlist; loop: LoopItem }[] {
  return playlists
    .filter((p) => p.id !== here)
    .sort((a, b) => (b.serviceDate ?? '').localeCompare(a.serviceDate ?? ''))
    .flatMap((playlist) =>
      playlist.items.flatMap((loop) =>
        loop.kind === 'loop' && loop.entries.length ? [{ playlist, loop }] : [],
      ),
    );
}
