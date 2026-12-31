import {
  type ActionId,
  type Cue,
  countdownLabel,
  LOOP_SLIDE_MAX_MS,
  LOOP_SLIDE_MIN_MS,
  newId,
  type PlaylistItem,
  type Presentation,
  timerTitle,
} from '@ordo/domain';
import { PLAYLIST_HEADERS_ON } from '@ordo/domain/serviceOrder.ts';
import { ACTION_LABELS } from './actionLabels.ts';
import { loopName, loopSubtitle } from './loops.ts';
import { MEDIA_KIND_LABEL, MEDIA_STATE_LABEL } from './mediaKinds.ts';
import type { OperatorPlaylist } from '../views/live/useOperatorPlaylist.ts';
import { type MissingDeck, missingHint, missingTitle } from './leftOut.ts';

/*
 * A playlist item's title and subtitle, shared by the live view's playlist pane and the playlist editor.
 * Their own module: views/live/PlaylistPane.tsx imports the controller and startService, which the playlist
 * editor (on a phone's compact path) must not pull in (design/28 §3.1 "Code split").
 */

/** What an item's words are read from. `missing`: on a hub with accounts, why Booth does not have a deck (design/34 §4.4). */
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

/** The items a header is over: those after it, up to the next header, each with its place in the playlist. */
export function itemsUnderHeader(
  items: readonly PlaylistItem[],
  headerId: string,
): { item: PlaylistItem; index: number }[] {
  const out: { item: PlaylistItem; index: number }[] = [];
  const at = items.findIndex((it) => it.id === headerId);
  if (at < 0) return out;
  for (let index = at + 1; index < items.length; index++) {
    const item = items[index]!;
    if (item.kind === 'header') break;
    out.push({ item, index });
  }
  return out;
}

export function formatLoopSeconds(ms: number): string {
  const clamped = Math.round(Math.max(LOOP_SLIDE_MIN_MS, Math.min(LOOP_SLIDE_MAX_MS, ms)));
  return clamped % 1000 === 0 ? `${clamped / 1000}` : `${(clamped / 1000).toFixed(1)}`;
}

/** What an action item does when the service reaches it: there the logo is only ever shown, never hidden. */
export function playlistActionLabel(action: ActionId): string {
  return action === 'logo' ? 'Show logo' : ACTION_LABELS[action];
}

const PRESENTATION_KIND_LABEL: Record<Presentation['kind'], string> = {
  song: 'Song',
  slides: 'Slides',
  // Only a library that has not moved over yet (design/37 §6).
  loop: 'Slides',
};

/** What kind of thing an item is, in words. */
export function itemKindLabel(kind: PlaylistItem['kind'], presentation?: Presentation): string {
  if (kind === 'presentation') return PRESENTATION_KIND_LABEL[presentation?.kind ?? 'slides'];
  if (kind === 'loop') return 'Loop';
  if (kind === 'header') return 'Header';
  return kind === 'media' ? 'Media' : kind === 'timer' ? 'Timer' : 'Action';
}

/** The tag of a tile that is not a slide: a video, a picture, a sound, a timer or an action. */
export function cueKindLabel(c: Pick<Cue, 'kind' | 'mediaKind'>): string {
  return c.mediaKind ? MEDIA_KIND_LABEL[c.mediaKind] : c.kind === 'timer' ? 'Timer' : 'Action';
}

export function itemTitle(it: PlaylistItem, op: ItemWords): string {
  switch (it.kind) {
    case 'presentation':
      return op.presentation(it.presentationId)?.title ?? missingTitle(op.missing?.(it.presentationId));
    case 'loop':
      return loopName(it, op);
    case 'media':
      return op.media(it.mediaId)?.name ?? 'Missing media';
    case 'timer':
      return it.timer.label ?? timerTitle(it.timer);
    case 'action':
      return playlistActionLabel(it.action);
    case 'header':
      return it.title.trim() || 'Header';
  }
}

export function itemSubtitle(it: PlaylistItem, op: ItemWords): string {
  if (it.kind === 'loop') return loopSubtitle(it, op);
  if (it.kind === 'presentation') {
    const p = op.presentation(it.presentationId);
    if (!p && op.missing) return missingHint(op.missing(it.presentationId));
    const parts: string[] = [];
    if (it.sections && p) {
      const byId = new Map(p.sections.map((s) => [s.id, s]));
      const seq = it.sections
        .map((id) => byId.get(id))
        .filter((s): s is NonNullable<typeof s> => Boolean(s))
        .map((s) => s.short || s.label)
        .join(' · ');
      parts.push(seq ? `Custom: ${seq}` : 'Custom order');
    } else {
      // Only when there is a choice: with one arrangement its name ("Default") says nothing.
      const a = p?.arrangements.find((x) => x.id === it.arrangementId) ?? p?.arrangements[0];
      if (a && p && p.arrangements.length > 1) parts.push(a.name);
    }
    if (it.hiddenSlides?.length) {
      parts.push(`${it.hiddenSlides.length} skipped`);
    }
    return parts.join(' · ');
  }
  // Which of the countdowns fills the screens.
  if (it.kind === 'timer') {
    const m = it.mediaId ? op.media(it.mediaId) : undefined;
    if (!m?.countdown) return '';
    const counts = `, ${countdownLabel(m.countdown)}`;
    // The title says what it counts, unless it is the person's own.
    return !it.timer.label && m.name.endsWith(counts) ? m.name.slice(0, -counts.length) : m.name;
  }
  if (it.kind === 'media') {
    const m = op.media(it.mediaId);
    if (!m) return '';
    const st = m.state !== 'ready' ? ` · ${MEDIA_STATE_LABEL[m.state].toLowerCase()}` : '';
    return `${MEDIA_KIND_LABEL[m.kind]}${(it.loop ?? m.loop) ? ' · loop' : ''}${st}`;
  }
  return '';
}
