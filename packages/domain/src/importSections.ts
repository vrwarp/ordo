import type {
  HeaderPart,
  ItemAction,
  Playlist,
  PlaylistItem,
  ServicePart,
  TriggerAction,
} from './schemas.ts';
import { SERVICE_PARTS_MAX } from './schemas.ts';
import { SERVICE_PART_KINDS } from './triggers.ts';

/*
 * What a ProPresenter import offers: its headings as sections, in place of the slides that ran their macros
 * (design/47 §8). The import works it out; nothing changes until somebody takes it.
 */

/** What changes in one playlist. An item that is not there any more is passed over. */
export type SectionsIn = {
  playlistId: string;
  headers: { id: string; part: HeaderPart }[];
  /** Rows whose trigger is the section's now: they go. With `keep`, what the section cannot do stays in the row. */
  rows: { id: string; keep?: TriggerAction[] }[];
  /** Items whose macro is a section's now, with what is left of their trigger. */
  items: { id: string; keep?: ItemAction[]; timer?: true; countdown?: true }[];
  /** For a playlist without one (HH:MM): what the countdown of its Pre-service went to. */
  serviceTime?: string;
};
export type SectionsOffer = {
  /** The sections as they would be in the settings, new ones and changed ones. */
  parts: ServicePart[];
  /** Lighting presets that are not marked yet, and by their name move the lights one scene on or back. */
  steps: { presetId: string; step: 'next' | 'prev' }[];
  playlists: SectionsIn[];
};

/** Whether a section of this kind does it, so that a row or item need not. */
export function partDoes(kind: ServicePart['kind'], a: TriggerAction): boolean {
  const { fields, does } = SERVICE_PART_KINDS[kind];
  switch (a.do) {
    case 'lights':
    case 'stageLook':
      return true;
    case 'stageTimer':
      return fields.includes('minutes');
    case 'music':
      return a.play !== undefined ? fields.includes('musicId') : does.includes('fade');
    case 'countdown':
      return does.includes('countdown');
    case 'clear':
      // What a message was for ends with its section, so nobody misses that one.
      return a.what === 'messages' || (a.what === 'background' && does.includes('background'));
    case 'screen':
      return false;
  }
}

/** The church's sections with those of an offer: one that is there keeps its place. */
export function withOfferedParts(
  parts: readonly ServicePart[],
  offered: readonly ServicePart[],
): ServicePart[] {
  const fresh = offered.filter((o) => !parts.some((p) => p.id === o.id));
  return [...parts.map((p) => offered.find((o) => o.id === p.id) ?? p), ...fresh].slice(0, SERVICE_PARTS_MAX);
}

/** The playlist with its sections; undefined when none of these headings is there, or each is a section already. */
export function withOfferedSections(playlist: Playlist, to: SectionsIn): Playlist | undefined {
  const parts = new Map(to.headers.map((h) => [h.id, h.part]));
  if (!playlist.items.some((it) => it.kind === 'header' && !it.part && parts.has(it.id))) return undefined;
  const rows = new Map(to.rows.map((r) => [r.id, r]));
  const changed = new Map(to.items.map((i) => [i.id, i]));
  let inSection = false;
  const items = playlist.items.flatMap((it): PlaylistItem[] => {
    if (it.kind === 'header') {
      const part = it.part ?? parts.get(it.id);
      inSection = !!part;
      return [part ? { ...it, part } : it];
    }
    const row = rows.get(it.id);
    if (row && it.kind === 'trigger') return row.keep?.length ? [{ ...it, actions: row.keep }] : [];
    const item = changed.get(it.id);
    if (item && it.kind === 'presentation') {
      const { trigger: _t, stageTimer, countdownTimer, ...rest } = it;
      return [
        {
          ...rest,
          ...(item.keep?.length ? { trigger: item.keep } : {}),
          ...(stageTimer && !item.timer ? { stageTimer } : {}),
          ...(countdownTimer && !item.countdown ? { countdownTimer } : {}),
        },
      ];
    }
    // The loop that was made of the row before it took what the row did.
    if (it.kind === 'loop' && inSection && it.trigger) {
      const { trigger, ...rest } = it;
      const keep = trigger.filter((a) => a.do !== 'lights' && a.do !== 'stageLook');
      return [keep.length ? { ...rest, trigger: keep } : rest];
    }
    return [it];
  });
  return {
    ...playlist,
    items,
    ...(!playlist.serviceTime && to.serviceTime ? { serviceTime: to.serviceTime } : {}),
  };
}
