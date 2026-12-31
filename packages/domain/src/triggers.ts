import { entriesOf } from './playlistDecks.ts';
import type {
  HeaderPart,
  MidiPreset,
  Playlist,
  PlaylistItem,
  ServicePart,
  ServicePartKind,
  TriggerAction,
} from './schemas.ts';

/*
 * Sections and triggers (design/47). A section is a header with a `part`; `partActions` turns it into a list of actions,
 * and a running service knows only that list.
 */

export type HeaderItem = Extract<PlaylistItem, { kind: 'header' }>;
export type TriggerItem = Extract<PlaylistItem, { kind: 'trigger' }>;

/** What a church can set of a section. */
export type PartField = 'presetId' | 'stageLookId' | 'minutes' | 'musicId';

/** What ordo knows of each kind: its name, what is set of it, and what it does by itself. */
export const SERVICE_PART_KINDS: Record<
  ServicePartKind,
  {
    name: string;
    fields: readonly PartField[];
    does: readonly ('countdown' | 'fade' | 'messages' | 'background')[];
  }
> = {
  before: { name: 'Pre-service', fields: ['presetId', 'stageLookId', 'musicId'], does: ['countdown'] },
  worship: { name: 'Worship', fields: ['presetId', 'stageLookId', 'minutes'], does: ['fade', 'messages'] },
  announcements: { name: 'Announcements', fields: ['presetId', 'stageLookId'], does: ['background'] },
  sermon: { name: 'Sermon', fields: ['presetId', 'stageLookId', 'minutes'], does: ['background'] },
  after: { name: 'Post-service', fields: ['presetId', 'stageLookId', 'musicId'], does: [] },
  other: { name: 'Other', fields: ['presetId', 'stageLookId', 'minutes'], does: [] },
};

/** The sections of a church that has not changed them. */
export const DEFAULT_SERVICE_PARTS: readonly ServicePart[] = (
  ['before', 'worship', 'announcements', 'sermon', 'after'] as const
).map((kind) => ({ id: `part-${kind}`, name: SERVICE_PART_KINDS[kind].name, kind }));

/** The church's sections: `stored` is the settings document, absent until somebody changes one. */
export const servicePartsOf = (stored: readonly ServicePart[] | undefined): readonly ServicePart[] =>
  stored ?? DEFAULT_SERVICE_PARTS;

/** What a header's section is set to here: its own where it says something, else the church's. */
export function partSettings(own: HeaderPart, part: ServicePart): Partial<Pick<ServicePart, PartField>> {
  const out: Record<string, unknown> = {};
  for (const f of SERVICE_PART_KINDS[part.kind].fields) {
    const v = own[f] === undefined ? part[f] : own[f];
    if (v !== undefined && v !== null) out[f] = v;
  }
  return out;
}

/** The items under the header at `index`, up to the next one. */
export function underHeader(items: readonly PlaylistItem[], index: number): readonly PlaylistItem[] {
  const next = items.findIndex((it, i) => i > index && it.kind === 'header');
  return items.slice(index + 1, next < 0 ? undefined : next);
}

/** The place of the header an item is under; -1: none. */
export function headerIndexOf(items: readonly PlaylistItem[], index: number): number {
  for (let i = index; i >= 0; i--) if (items[i]?.kind === 'header') return i;
  return -1;
}

/** What the section of the header at `index` does as it begins. */
export function partActions(
  playlist: Pick<Playlist, 'items' | 'serviceTime'>,
  index: number,
  parts: readonly ServicePart[],
): TriggerAction[] {
  const header = playlist.items[index];
  const own = header?.kind === 'header' ? header.part : undefined;
  const part = own && parts.find((p) => p.id === own.typeId);
  if (!own || !part) return [];
  const set = partSettings(own, part);
  const { does } = SERVICE_PART_KINDS[part.kind];
  // A loop with a countdown or music of its own keeps to it.
  const loops = underHeader(playlist.items, index).filter((it) => it.kind === 'loop' && !it.skipped);
  const has = (f: (l: Extract<PlaylistItem, { kind: 'loop' }>) => unknown) =>
    loops.some((l) => l.kind === 'loop' && entriesOf(l).length > 0 && !!f(l));
  const out: TriggerAction[] = [];
  if (does.includes('background')) out.push({ do: 'clear', what: 'background' });
  if (does.includes('messages')) out.push({ do: 'clear', what: 'messages' });
  if (set.stageLookId) out.push({ do: 'stageLook', lookId: set.stageLookId });
  if (set.minutes) out.push({ do: 'stageTimer', lengthMs: set.minutes * 60_000, warn: true });
  if (does.includes('countdown') && playlist.serviceTime && !has((l) => l.countdownTimer))
    out.push({ do: 'countdown', timer: { kind: 'countdownTo', timeOfDay: playlist.serviceTime } });
  if (does.includes('fade')) out.push({ do: 'music' });
  else if (set.musicId && !has((l) => l.musicId || l.audioMediaId))
    out.push({ do: 'music', play: set.musicId });
  if (set.presetId) out.push({ do: 'lights', presetId: set.presetId });
  return out;
}

/**
 * A stored playlist with what its sections do in it: what a service runs from is a copy, and a section changed in the
 * settings changes the next service. Never throws: the playlist may be as it was stored, not yet validated.
 */
export function withParts<T>(playlist: T, stored: readonly ServicePart[] | undefined): T {
  const items = (playlist as { items?: unknown } | null | undefined)?.items;
  if (!Array.isArray(items)) return playlist;
  const parts = servicePartsOf(stored);
  let any = false;
  const out = (items as unknown[]).map((it, i) => {
    const h = it as Partial<HeaderItem> | null;
    if (typeof h !== 'object' || h?.kind !== 'header' || !(h.part || h.actions)) return it;
    any = true;
    const { actions: _a, ...rest } = h;
    const actions = h.part ? partActions(playlist as unknown as Playlist, i, parts) : [];
    return actions.length ? { ...rest, actions } : rest;
  });
  return any ? { ...playlist, items: out } : playlist;
}

/** What an item does as it begins, of a header what its section does (`withParts`). */
export function actionsOf(it: PlaylistItem | undefined): readonly TriggerAction[] {
  if (!it) return [];
  if (it.kind === 'header' || it.kind === 'trigger') return it.actions ?? [];
  return it.trigger ?? [];
}

/** How far these actions move the lights: a scene on is 1, a scene back -1. */
export function lightSteps(
  actions: readonly TriggerAction[],
  presets: readonly MidiPreset[] | undefined,
): number {
  let n = 0;
  for (const a of actions) {
    const step = a.do === 'lights' ? presets?.find((p) => p.id === a.presetId)?.step : undefined;
    n += step === 'next' ? 1 : step === 'prev' ? -1 : 0;
  }
  return n;
}
