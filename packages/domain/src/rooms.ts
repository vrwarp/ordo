/**
 * Rooms (design/39 §4): a set-up with a service of its own. A church with one has no list of them and never sees the word.
 * The rest here says which settings a room has for itself, and how its copy of a settings document is put together.
 */
import { z } from 'zod';
import type { AudioSettings, MidiPreset, MotionSettings, Output, SurfaceSettings } from './schemas.ts';

/** The first room: what a hub with one room is. Its settings are the documents without a room's name. */
export const MAIN_ROOM = 'main';
export const RoomId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/);
export const ROOMS_MAX = 8;

export const Room = z.object({
  id: RoomId,
  name: z.string().trim().min(1).max(60),
  /** Rooms with the same screens, speakers or lights: going live here reminds of a service that runs there. */
  shares: z.array(RoomId).max(ROOMS_MAX).default([]),
  /** Who usually runs its services: the hub, or the computer by itself (a place with poor internet). */
  usual: z.enum(['shared', 'computer']).default('shared'),
});
export type Room = z.infer<typeof Room>;

/** The rooms that share equipment with `id`, whichever of the two says so. */
export const sharingWith = (rooms: readonly Room[], id: string): Room[] => {
  const own = rooms.find((r) => r.id === id);
  return rooms.filter((r) => r.id !== id && (own?.shares.includes(r.id) || r.shares.includes(id)));
};

/** The settings documents of which a room has something for itself. */
export type RoomSettings = {
  outputs: Output[];
  audio: AudioSettings;
  surfaces: SurfaceSettings;
  motion: MotionSettings;
};
export type RoomSettingsKey = keyof RoomSettings;
const KEYS: readonly string[] = ['outputs', 'audio', 'surfaces', 'motion'] satisfies RoomSettingsKey[];
export const isRoomSetting = (key: string): key is RoomSettingsKey => KEYS.includes(key);

/** The name a room's part of a settings document is stored and told of under. */
export const settingId = (key: string, room: string): string => (room === MAIN_ROOM ? key : `${key}@${room}`);
/** Which document a change with this name is to somebody in `room`; undefined: it is another room's. */
export function settingIn(id: string, room: string): string | undefined {
  const at = id.indexOf('@');
  if (at >= 0) return id.slice(at + 1) === room ? id.slice(0, at) : undefined;
  return room === MAIN_ROOM || !isRoomSetting(id) ? id : undefined;
}

/**
 * What is stored for a room, beside the church's document (the first room's). A stereo pair and a lighting preset have one name
 * everywhere, because songs point at them; a room says only where its own channels or cues are not those of the first room.
 */
type Own = {
  outputs: Output[];
  audio: Omit<AudioSettings, 'pairs' | 'previewDeviceId' | 'previewDeviceLabel' | 'musicFadeMs'> & {
    pairs: Record<string, [left: number, right: number]>;
  };
  surfaces: { midiPresets: Record<string, Pick<MidiPreset, 'cues'>> };
  motion: Pick<MotionSettings, 'moving'>;
};
export type OwnSettings<K extends RoomSettingsKey> = Own[K];

const own = <T>(r: Record<string, T> | undefined, id: string): T | undefined =>
  r && Object.hasOwn(r, id) ? r[id] : undefined;

/** A room's document: the church's with what the room has for itself. */
export function forRoom<K extends RoomSettingsKey>(
  key: K,
  church: RoomSettings[K],
  mine: OwnSettings<K> | undefined,
): RoomSettings[K];
export function forRoom(key: RoomSettingsKey, church: unknown, mine: unknown): unknown {
  switch (key) {
    case 'outputs':
      return (mine as Own['outputs'] | undefined) ?? [];
    case 'audio': {
      const m = mine as Own['audio'] | undefined;
      const c = church as AudioSettings;
      if (!m) return c;
      const { previewDeviceId, previewDeviceLabel, musicFadeMs } = c;
      return {
        ...(previewDeviceId === undefined ? {} : { previewDeviceId }),
        ...(previewDeviceLabel === undefined ? {} : { previewDeviceLabel }),
        ...m,
        ...(musicFadeMs === undefined ? {} : { musicFadeMs }),
        pairs: c.pairs.map((p) => {
          const at = own(m.pairs, p.id);
          return at ? { ...p, left: at[0], right: at[1] } : p;
        }),
      } satisfies AudioSettings;
    }
    case 'surfaces': {
      const m = mine as Own['surfaces'] | undefined;
      const c = church as SurfaceSettings;
      return {
        ...c,
        midiPresets: c.midiPresets.map((p) => ({ ...p, ...own(m?.midiPresets, p.id) })),
      } satisfies SurfaceSettings;
    }
    case 'motion':
      return {
        ...(church as MotionSettings),
        ...(mine as Own['motion'] | undefined),
      } satisfies MotionSettings;
  }
}

/** A document saved in a room, taken apart: the church's, as it is from now on, and what the room keeps. */
export function fromRoom<K extends RoomSettingsKey>(
  key: K,
  value: RoomSettings[K],
  church: RoomSettings[K],
): { church: RoomSettings[K]; own: OwnSettings<K> };
export function fromRoom(key: RoomSettingsKey, value: unknown, church: unknown): unknown {
  switch (key) {
    case 'outputs':
      return { church, own: value };
    case 'audio': {
      const { pairs, previewDeviceId, previewDeviceLabel, musicFadeMs, ...rest } = value as AudioSettings;
      const c = church as AudioSettings;
      const there = new Map(c.pairs.map((p) => [p.id, p]));
      const all = pairs.map((p) => {
        const t = there.get(p.id);
        return t ? { ...p, left: t.left, right: t.right } : p;
      });
      return {
        church: {
          ...c,
          ...(previewDeviceId === undefined ? {} : { previewDeviceId }),
          ...(previewDeviceLabel === undefined ? {} : { previewDeviceLabel }),
          ...(musicFadeMs === undefined ? {} : { musicFadeMs }),
          pairs: all,
        },
        own: {
          ...rest,
          pairs: Object.fromEntries(
            pairs.flatMap((p, i) =>
              p.left === all[i]!.left && p.right === all[i]!.right ? [] : [[p.id, [p.left, p.right]]],
            ),
          ),
        },
      };
    }
    case 'surfaces': {
      const v = value as SurfaceSettings;
      const there = new Map((church as SurfaceSettings).midiPresets.map((p) => [p.id, p]));
      const all = v.midiPresets.map((p) => ({ ...p, cues: there.get(p.id)?.cues ?? p.cues }));
      return {
        church: { ...v, midiPresets: all },
        own: {
          midiPresets: Object.fromEntries(
            v.midiPresets.flatMap((p, i) =>
              JSON.stringify(p.cues) === JSON.stringify(all[i]!.cues) ? [] : [[p.id, { cues: p.cues }]],
            ),
          ),
        },
      };
    }
    case 'motion': {
      const v = value as MotionSettings;
      return { church: { ...(church as MotionSettings), enabled: v.enabled }, own: { moving: v.moving } };
    }
  }
}
