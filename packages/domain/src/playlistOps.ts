import { newId } from './ids.ts';
import { changeDeck, type DeckUse, decksOf, entriesOf, findDeck, mapDecks } from './playlistDecks.ts';
import { musicStarts, withMusic } from './music.ts';
import type { Media, MusicPlaylist, Playlist, PlaylistItem, Presentation, ServicePart } from './schemas.ts';
import { zonedToMs } from './time.ts';
import { actionsOf, withParts, underHeader } from './triggers.ts';

/** One change of a playlist, as a phone makes it (design/28 §3.7). `after`: the item it goes behind; null: to the top. */
export type PlaylistOp =
  | { k: 'move'; itemId: string; after: string | null }
  | { k: 'add'; item: PlaylistItem; after: string | null }
  | { k: 'remove'; itemId: string }
  /** The deck of these three is an item's or, by its entry's id, a loop's (design/37). The order of a song in this service: one of its arrangements, or sections of its own; neither: the song's own. */
  | { k: 'arrangement'; itemId: string; arrangementId?: string; sections?: string[] }
  | { k: 'hide'; itemId: string; hiddenSlides: string[] }
  | { k: 'background'; itemId: string; mediaId?: string }
  /** The entries of a loop, reordered; those it does not name keep their place at the end. */
  | { k: 'entries'; itemId: string; order: string[] };

/** Behind `after`, at the top for null, and at the end when that item is gone. */
function placed(items: readonly PlaylistItem[], it: PlaylistItem, after: string | null): PlaylistItem[] {
  const at = after === null ? 0 : items.findIndex((x) => x.id === after) + 1 || items.length;
  return [...items.slice(0, at), it, ...items.slice(at)];
}

function changed<D extends DeckUse>(it: D, op: PlaylistOp): D {
  switch (op.k) {
    case 'arrangement': {
      const { arrangementId: _a, sections: _s, ...rest } = it;
      return {
        ...rest,
        ...(op.arrangementId === undefined ? {} : { arrangementId: op.arrangementId }),
        ...(op.sections === undefined ? {} : { sections: op.sections }),
      } as unknown as D;
    }
    case 'hide': {
      const { hiddenSlides: _h, ...rest } = it;
      return (op.hiddenSlides.length ? { ...rest, hiddenSlides: op.hiddenSlides } : rest) as unknown as D;
    }
    case 'background': {
      const { backgroundMediaId: _b, ...rest } = it;
      return (op.mediaId ? { ...rest, backgroundMediaId: op.mediaId } : rest) as unknown as D;
    }
    default:
      return it;
  }
}

/**
 * The playlist with one change made. A change of an item that is not there, and an item that is there already, change
 * nothing: then the same playlist is answered.
 */
export function applyPlaylistOp(p: Playlist, op: PlaylistOp): Playlist {
  const id = op.k === 'add' ? op.item.id : op.itemId;
  if (op.k === 'arrangement' || op.k === 'hide' || op.k === 'background')
    return findDeck(p.items, id) ? { ...p, items: changeDeck(p.items, id, (d) => changed(d, op)) } : p;
  const it = p.items.find((x) => x.id === id);
  if (op.k === 'add') return it ? p : { ...p, items: placed(p.items, op.item, op.after) };
  if (!it) return p;
  const others = p.items.filter((x) => x !== it);
  if (op.k === 'remove') return { ...p, items: others };
  if (op.k === 'move') return op.after === id ? p : { ...p, items: placed(others, it, op.after) };
  if (it.kind !== 'loop') return p;
  const rank = new Map(op.order.map((x, i) => [x, i]));
  const at = (x: string) => rank.get(x) ?? rank.size;
  const entries = [...it.entries].sort((a, b) => at(a.id) - at(b.id));
  if (entries.every((e, i) => e === it.entries[i])) return p;
  return { ...p, items: p.items.map((x) => (x === it ? { ...it, entries } : x)) };
}

/** What takes `op` back, once it is made in `p`; undefined: it changes nothing there. */
export function undoPlaylistOp(p: Playlist, op: PlaylistOp): PlaylistOp | undefined {
  if (applyPlaylistOp(p, op) === p) return undefined;
  if (op.k === 'add') return { k: 'remove', itemId: op.item.id };
  if (op.k === 'arrangement' || op.k === 'hide' || op.k === 'background') {
    const d = findDeck(p.items, op.itemId)!.deck;
    if (op.k === 'hide') return { k: 'hide', itemId: d.id, hiddenSlides: d.hiddenSlides ?? [] };
    if (op.k === 'background') return { k: 'background', itemId: d.id, mediaId: d.backgroundMediaId };
    return { k: 'arrangement', itemId: d.id, arrangementId: d.arrangementId, sections: d.sections };
  }
  const at = p.items.findIndex((x) => x.id === op.itemId);
  const it = p.items[at]!;
  const after = p.items[at - 1]?.id ?? null;
  if (op.k === 'remove') return { k: 'add', item: it, after };
  if (op.k === 'move') return { k: 'move', itemId: it.id, after };
  return { k: 'entries', itemId: it.id, order: entriesOf(it).map((e) => e.id) };
}

/**
 * The same items for another service: new ids, and nothing of what was skipped or hidden that one time. The order of a
 * song goes along.
 */
export function copiedPlaylist(
  p: Playlist,
  to: Pick<Playlist, 'name' | 'serviceDate' | 'serviceTime'>,
): Playlist {
  return {
    id: newId(),
    rev: 1,
    ...to,
    items: p.items.map((it) => {
      const copy = copiedItem(it);
      // What last time's plan said of a song comes along, and says where from until somebody has looked at it (PLAN-3).
      return copy.kind === 'presentation' && copy.band
        ? { ...copy, band: { ...copy.band, from: p.name.slice(0, 200) } }
        : copy;
    }),
  };
}

/** An item for another service, as `copiedPlaylist` has it. */
export function copiedItem<T extends PlaylistItem>(it: T): T {
  const copy = withNewIds(it) as PlaylistItem;
  delete copy.skipped;
  // What Go live worked out for that service (`withCarried`). The actions of a trigger somebody set, and they stay.
  if (copy.kind === 'header') delete copy.actions;
  if (copy.kind === 'loop') delete copy.music;
  return mapDecks(copy as T, (d) => {
    const { hiddenSlides: _h, ...deck } = d;
    return deck as typeof d;
  })!;
}

/** The same item once more: its id, and those of a loop's entries, are new. */
export function withNewIds<T extends PlaylistItem>(it: T): T {
  const entries = entriesOf(it).map((e) => ({ ...e, id: newId() }));
  return { ...it, id: newId(), ...(it.kind === 'loop' ? { entries } : {}) };
}

/** When the service begins (ms), for a playlist that has a date and a time. */
export function serviceStartsAt(
  p: Pick<Playlist, 'serviceDate' | 'serviceTime'>,
  timeZone: string,
): number | undefined {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(p.serviceDate ?? '');
  const t = /^(\d{2}):(\d{2})$/.exec(p.serviceTime ?? '');
  if (!d || !t) return undefined;
  return zonedToMs(timeZone, Number(d[1]), Number(d[2]), Number(d[3]), Number(t[1]), Number(t[2]));
}

/**
 * What is not ready in a playlist, item by item (design/28 §5.2), the same for a phone and the booth computer. `stop`: Go
 * live refuses, or leaves the item out; `check`: it runs, and something may be missed; `note`: as somebody wanted it.
 */
export type PlanFinding = {
  level: 'stop' | 'check' | 'note';
  itemId: string;
} & (
  | { what: 'deck_missing'; deck: string }
  | {
      what: 'media_missing' | 'media_failed' | 'media_pending';
      mediaId: string;
      use: 'item' | 'background' | 'music' | 'song' | 'entry';
    }
  | { what: 'loop_empty' }
  | { what: 'music_gone' }
  | { what: 'music_empty' }
  | { what: 'part_gone' }
  | { what: 'preset_gone' }
  | { what: 'stage_look_gone' }
  | { what: 'no_service_time' }
  | { what: 'fonts_missing'; families: string[] }
  | { what: 'slides_hidden'; n: number }
);

export function planReadiness(
  playlist: Pick<Playlist, 'items' | 'serviceTime'>,
  from: {
    presentation: (id: string) => Presentation | undefined;
    media: (id: string) => Media | undefined;
    /** The families a deck names that the library has not; absent: not looked at. */
    missingFonts?: (p: Presentation) => string[];
    /** The library's music playlists; absent: the music of loops that have one is not looked at. */
    music?: readonly MusicPlaylist[];
    /** The church's sections, lighting presets and looks; absent: what triggers do is not looked at. */
    parts?: readonly ServicePart[];
    presets?: readonly { id: string }[];
    looks?: readonly { id: string }[];
  },
): PlanFinding[] {
  const out: PlanFinding[] = [];
  const looked = (
    itemId: string,
    mediaId: string | undefined,
    use: 'item' | 'background' | 'music' | 'song' | 'entry',
  ) => {
    if (!mediaId) return;
    const m = from.media(mediaId);
    if (m?.state === 'ready') return;
    const what = !m ? 'media_missing' : m.state === 'failed' ? 'media_failed' : 'media_pending';
    // An item plays without its music.
    out.push({
      level: use === 'music' || use === 'song' || use === 'entry' ? 'check' : 'stop',
      itemId,
      what,
      mediaId,
      use,
    });
  };
  const parts = from.parts;
  const planned = parts ? withParts(playlist, parts) : playlist;
  for (const it of (from.music ? withMusic(planned, from.music) : planned).items) {
    const acts = actionsOf(it);
    if (
      from.presets &&
      acts.some((a) => a.do === 'lights' && !from.presets!.some((p) => p.id === a.presetId))
    )
      out.push({ level: 'check', itemId: it.id, what: 'preset_gone' });
    if (from.looks && acts.some((a) => a.do === 'stageLook' && !from.looks!.some((l) => l.id === a.lookId)))
      out.push({ level: 'check', itemId: it.id, what: 'stage_look_gone' });
    if (it.kind === 'header' && it.part && parts) {
      const part = parts.find((p) => p.id === it.part!.typeId);
      if (!part) out.push({ level: 'check', itemId: it.id, what: 'part_gone' });
      const under = underHeader(
        playlist.items,
        playlist.items.findIndex((x) => x.id === it.id),
      );
      const counts = under.some((x) => x.kind === 'loop' && !x.skipped && x.countdownTimer);
      if (part?.kind === 'before' && !playlist.serviceTime && !counts)
        out.push({ level: 'check', itemId: it.id, what: 'no_service_time' });
    }
    if (it.kind === 'media') looked(it.id, it.mediaId, 'item');
    // A loop goes on without a file that is not ready.
    for (const e of entriesOf(it)) if (e.kind === 'media') looked(it.id, e.mediaId, 'entry');
    let hiddenHere = 0;
    for (const d of decksOf(it)) {
      const p = from.presentation(d.presentationId);
      if (!p) {
        out.push({ level: 'stop', itemId: it.id, what: 'deck_missing', deck: d.presentationId });
        continue;
      }
      looked(it.id, d.backgroundMediaId ?? p.backgroundMediaId, 'background');
      if (it.kind === 'presentation') looked(it.id, it.audioMediaId, 'music');
      const families = from.missingFonts?.(p) ?? [];
      if (families.length) out.push({ level: 'check', itemId: it.id, what: 'fonts_missing', families });
      const hidden = new Set(d.hiddenSlides);
      if (hidden.size)
        hiddenHere += p.sections.reduce((sum, s) => sum + s.slides.filter((x) => hidden.has(x.id)).length, 0);
    }
    if (it.kind === 'loop') {
      const songs = it.musicId ? it.music?.songs : it.audioMediaId ? [{ mediaId: it.audioMediaId }] : [];
      for (const s of songs ?? []) looked(it.id, s.mediaId, it.musicId ? 'song' : 'music');
      if (!songs && from.music) out.push({ level: 'check', itemId: it.id, what: 'music_gone' });
      else if (it.musicId && songs && !songs.length)
        out.push({ level: 'check', itemId: it.id, what: 'music_empty' });
      if (!it.entries.length) out.push({ level: 'check', itemId: it.id, what: 'loop_empty' });
    }
    if (from.music)
      for (const { play } of musicStarts({ items: [it] })) {
        const list = from.music.find((l) => l.id === play);
        for (const s of list?.songs ?? []) looked(it.id, s.mediaId, 'song');
        const what = !list ? 'music_gone' : list.songs.length ? undefined : 'music_empty';
        if (what && !out.some((f) => f.itemId === it.id && f.what === what))
          out.push({ level: 'check', itemId: it.id, what });
      }
    if (hiddenHere) out.push({ level: 'note', itemId: it.id, what: 'slides_hidden', n: hiddenHere });
  }
  return out;
}
