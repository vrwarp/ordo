import {
  arrangedSections,
  LOOP_SLIDE_MAX_MS,
  LOOP_SLIDE_MIN_MS,
  newId,
  type PlaylistItem,
} from '@ordo/domain';
import { PLAYLIST_HEADERS_ON } from '@ordo/domain/serviceOrder.ts';
import type { OperatorPlaylist } from '../views/live/useOperatorPlaylist.ts';
import { type MissingDeck, missingHint, missingTitle } from './leftOut.ts';

/*
 * A playlist item's icon, title and subtitle, shared by the live view's playlist pane and the playlist editor.
 * Their own module: views/live/PlaylistPane.tsx imports the controller and startService, which the playlist
 * editor (on a phone's compact path) must not pull in (design/28 §3.1 "Code split").
 */

export const KIND_ICON: Record<PlaylistItem['kind'], string> = {
  presentation: '♪',
  media: '▶',
  timer: '⏱',
  action: '⚡',
  header: '§',
};

/** What an item's words are read from. `missing`: on a hub with accounts, why Booth does not have a deck (design/32 §4.4). */
export type ItemWords = Pick<OperatorPlaylist, 'presentation' | 'media'> & {
  missing?: (deck: string) => MissingDeck | undefined;
};

/** 0.16.0 SO-1: whether the playlist editor offers "Header" (a stored header always shows as a divider). */
export function headerAddEntry(): boolean {
  return PLAYLIST_HEADERS_ON;
}

/**
 * A header renamed (SO-1: in its row or its settings): the title trimmed and bounded as stored (200), or undefined when
 * it would not change.
 */
export function renamedHeader(
  it: Extract<PlaylistItem, { kind: 'header' }>,
  raw: string,
): Extract<PlaylistItem, { kind: 'header' }> | undefined {
  const title = raw.trim().slice(0, 200);
  return title === it.title ? undefined : { ...it, title };
}

/** A new header row (SO-1). */
export function newHeader(title: string): Extract<PlaylistItem, { kind: 'header' }> {
  return { id: newId(), kind: 'header', title: title.slice(0, 200) };
}

/**
 * The number shown beside each item (SO-1): items that are not headers count from 1, as `goToItem` counts them;
 * a header has none.
 */
export function itemNumbers(items: readonly PlaylistItem[]): (number | undefined)[] {
  let n = 0;
  return items.map((it) => (it.kind === 'header' ? undefined : ++n));
}

/** How many service items a playlist holds (SO-1): headers are dividers and are not counted. */
export function serviceItemCount(items: readonly PlaylistItem[]): number {
  let n = 0;
  for (const it of items) if (it.kind !== 'header') n++;
  return n;
}

export function formatLoopSeconds(ms: number): string {
  const clamped = Math.round(Math.max(LOOP_SLIDE_MIN_MS, Math.min(LOOP_SLIDE_MAX_MS, ms)));
  return clamped % 1000 === 0 ? `${clamped / 1000}` : `${(clamped / 1000).toFixed(1)}`;
}

export function itemTitle(it: PlaylistItem, op: ItemWords): string {
  switch (it.kind) {
    case 'presentation':
      return op.presentation(it.presentationId)?.title ?? missingTitle(op.missing?.(it.presentationId));
    case 'media':
      return op.media(it.mediaId)?.name ?? 'Missing media';
    case 'timer':
      return (
        it.timer.label ??
        (it.timer.kind === 'elapsed' ? 'Elapsed timer' : `Countdown to ${it.timer.timeOfDay}`)
      );
    case 'action':
      return `Action: ${it.action}`;
    case 'header':
      return it.title.trim() || 'Header';
  }
}

export function itemSubtitle(it: PlaylistItem, op: ItemWords): string {
  if (it.kind === 'presentation') {
    const p = op.presentation(it.presentationId);
    if (!p && op.missing) return missingHint(op.missing(it.presentationId));
    const parts: string[] = [];
    if (p?.kind === 'loop') {
      const defMs = p.loop?.defaultSlideMs ?? 8000;
      const hiddenSet = it.hiddenSlides?.length ? new Set(it.hiddenSlides) : undefined;
      const secs = arrangedSections(p, it.arrangementId, it.sections);
      let minMs = Infinity;
      let maxMs = -Infinity;
      for (const sec of secs) {
        for (const sl of sec.slides) {
          if (sl.hidden === true || hiddenSet?.has(sl.id)) continue;
          const raw =
            typeof sl.durationMs === 'number' && Number.isFinite(sl.durationMs) && sl.durationMs > 0
              ? sl.durationMs
              : defMs;
          const ms = Math.round(Math.max(LOOP_SLIDE_MIN_MS, Math.min(LOOP_SLIDE_MAX_MS, raw)));
          if (ms < minMs) minMs = ms;
          if (ms > maxMs) maxMs = ms;
        }
      }
      if (!Number.isFinite(minMs)) {
        parts.push(`Loop · ${formatLoopSeconds(defMs)}s`);
      } else if (minMs !== maxMs) {
        parts.push(`Loop · ${formatLoopSeconds(minMs)}–${formatLoopSeconds(maxMs)}s`);
      } else {
        parts.push(`Loop · ${formatLoopSeconds(minMs)}s`);
      }
    } else if (it.sections && p) {
      const byId = new Map(p.sections.map((s) => [s.id, s]));
      const seq = it.sections
        .map((id) => byId.get(id))
        .filter((s): s is NonNullable<typeof s> => Boolean(s))
        .map((s) => s.short || s.label)
        .join(' · ');
      parts.push(seq ? `Custom: ${seq}` : 'Custom order');
    } else {
      const a = p?.arrangements.find((x) => x.id === it.arrangementId) ?? p?.arrangements[0];
      if (a) parts.push(a.name);
    }
    if (it.hiddenSlides?.length) {
      parts.push(`${it.hiddenSlides.length} hidden`);
    }
    return parts.join(' · ');
  }
  if (it.kind === 'media') {
    const m = op.media(it.mediaId);
    if (!m) return '';
    const st = m.state !== 'ready' ? ` · ${m.state}` : '';
    return `${m.kind}${(it.loop ?? m.loop) ? ' · loop' : ''}${st}`;
  }
  return '';
}
