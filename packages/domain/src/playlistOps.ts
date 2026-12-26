import { newId } from './ids.ts';
import type { Media, Playlist, PlaylistItem, Presentation } from './schemas.ts';
import { zonedToMs } from './time.ts';

/** One change of a playlist, as a phone makes it (design/28 §3.7). `after`: the item it goes behind; null: to the top. */
export type PlaylistOp =
  | { k: 'move'; itemId: string; after: string | null }
  | { k: 'add'; item: PlaylistItem; after: string | null }
  | { k: 'remove'; itemId: string }
  /** The order of a song in this service: one of its arrangements, or sections of its own; neither: the song's own. */
  | { k: 'arrangement'; itemId: string; arrangementId?: string; sections?: string[] }
  | { k: 'hide'; itemId: string; hiddenSlides: string[] }
  | { k: 'background'; itemId: string; mediaId?: string };

/** Behind `after`, at the top for null, and at the end when that item is gone. */
function placed(items: readonly PlaylistItem[], it: PlaylistItem, after: string | null): PlaylistItem[] {
  const at = after === null ? 0 : items.findIndex((x) => x.id === after) + 1 || items.length;
  return [...items.slice(0, at), it, ...items.slice(at)];
}

type DeckItem = Extract<PlaylistItem, { kind: 'presentation' }>;

function changed(it: DeckItem, op: PlaylistOp): DeckItem {
  switch (op.k) {
    case 'arrangement': {
      const { arrangementId: _a, sections: _s, ...rest } = it;
      return {
        ...rest,
        ...(op.arrangementId === undefined ? {} : { arrangementId: op.arrangementId }),
        ...(op.sections === undefined ? {} : { sections: op.sections }),
      };
    }
    case 'hide': {
      const { hiddenSlides: _h, ...rest } = it;
      return op.hiddenSlides.length ? { ...rest, hiddenSlides: op.hiddenSlides } : rest;
    }
    case 'background': {
      const { backgroundMediaId: _b, ...rest } = it;
      return op.mediaId ? { ...rest, backgroundMediaId: op.mediaId } : rest;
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
  const it = p.items.find((x) => x.id === id);
  if (op.k === 'add') return it ? p : { ...p, items: placed(p.items, op.item, op.after) };
  if (!it) return p;
  const others = p.items.filter((x) => x !== it);
  if (op.k === 'remove') return { ...p, items: others };
  if (op.k === 'move') return op.after === id ? p : { ...p, items: placed(others, it, op.after) };
  if (it.kind !== 'presentation') return p;
  return { ...p, items: p.items.map((x) => (x === it ? changed(it, op) : x)) };
}

/** What takes `op` back, once it is made in `p`; undefined: it changes nothing there. */
export function undoPlaylistOp(p: Playlist, op: PlaylistOp): PlaylistOp | undefined {
  if (applyPlaylistOp(p, op) === p) return undefined;
  if (op.k === 'add') return { k: 'remove', itemId: op.item.id };
  const at = p.items.findIndex((x) => x.id === op.itemId);
  const it = p.items[at]!;
  const after = p.items[at - 1]?.id ?? null;
  if (op.k === 'remove') return { k: 'add', item: it, after };
  if (op.k === 'move') return { k: 'move', itemId: it.id, after };
  if (it.kind !== 'presentation') return undefined;
  if (op.k === 'hide') return { k: 'hide', itemId: it.id, hiddenSlides: it.hiddenSlides ?? [] };
  if (op.k === 'background') return { k: 'background', itemId: it.id, mediaId: it.backgroundMediaId };
  return { k: 'arrangement', itemId: it.id, arrangementId: it.arrangementId, sections: it.sections };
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
    items: p.items.map((it): PlaylistItem => {
      if (it.kind === 'presentation') {
        const { skipped: _s, hiddenSlides: _h, ...rest } = it;
        return { ...rest, id: newId() };
      }
      const { skipped: _s, ...rest } = it;
      return { ...rest, id: newId() };
    }),
  };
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
      use: 'item' | 'background' | 'music';
    }
  | { what: 'fonts_missing'; families: string[] }
  | { what: 'slides_hidden'; n: number }
);

export function planReadiness(
  playlist: Pick<Playlist, 'items'>,
  from: {
    presentation: (id: string) => Presentation | undefined;
    media: (id: string) => Media | undefined;
    /** The families a deck names that the library has not; absent: not looked at. */
    missingFonts?: (p: Presentation) => string[];
  },
): PlanFinding[] {
  const out: PlanFinding[] = [];
  const looked = (itemId: string, mediaId: string | undefined, use: 'item' | 'background' | 'music') => {
    if (!mediaId) return;
    const m = from.media(mediaId);
    if (m?.state === 'ready') return;
    const what = !m ? 'media_missing' : m.state === 'failed' ? 'media_failed' : 'media_pending';
    // An item plays without its music.
    out.push({ level: use === 'music' ? 'check' : 'stop', itemId, what, mediaId, use });
  };
  for (const it of playlist.items) {
    if (it.kind === 'media') looked(it.id, it.mediaId, 'item');
    if (it.kind !== 'presentation') continue;
    const p = from.presentation(it.presentationId);
    if (!p) {
      out.push({ level: 'stop', itemId: it.id, what: 'deck_missing', deck: it.presentationId });
      continue;
    }
    looked(it.id, it.backgroundMediaId ?? p.backgroundMediaId, 'background');
    looked(it.id, it.audioMediaId, 'music');
    const families = from.missingFonts?.(p) ?? [];
    if (families.length) out.push({ level: 'check', itemId: it.id, what: 'fonts_missing', families });
    const hidden = new Set(it.hiddenSlides);
    const n = hidden.size
      ? p.sections.reduce((sum, s) => sum + s.slides.filter((x) => hidden.has(x.id)).length, 0)
      : 0;
    if (n) out.push({ level: 'note', itemId: it.id, what: 'slides_hidden', n });
  }
  return out;
}
