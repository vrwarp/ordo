/** The rooms of the church, and the one this computer is set to (design/39 §4). A church with one room has none of this. */
import { api, apiRoom } from '@ordo/client';
import { MAIN_ROOM, newId, type Room } from '@ordo/domain';
import { HEADER_ROOM, type LiveSummaryRes, type RoomLive, ROUTES } from '@ordo/protocol';
import { useLibrary } from './library.ts';
import { useLive } from './live.ts';

const NONE: readonly Room[] = [];
export const useRooms = (): readonly Room[] => useLibrary((s) => s.data.settings.rooms ?? NONE);
export const rooms = (): readonly Room[] => useLibrary.getState().data.settings.rooms ?? NONE;

export const thisRoomId = (): string => apiRoom() ?? MAIN_ROOM;
/** This computer's room; undefined in a church with one. */
export const thisRoom = (): Room | undefined => rooms().find((r) => r.id === thisRoomId());
export const useThisRoom = (): Room | undefined => useRooms().find((r) => r.id === thisRoomId());

/** What runs in a room, as the hub said last. */
export const liveIn = (id: string): RoomLive | undefined =>
  useLive.getState().rooms.find((l) => l.room === id);

/** A request for another room than this page's. */
const inRoom = (id: string) => ({ headers: { [HEADER_ROOM]: id } });

/** Ends the service of another room. Gives back its id, to ask which fixes were left out. */
export async function endIn(id: string): Promise<string | undefined> {
  const started = await api<LiveSummaryRes>(ROUTES.liveSummary, inRoom(id)).then(
    (r) => r.started,
    () => undefined,
  );
  await api('/live/events', {
    method: 'POST',
    ...inRoom(id),
    json: { id: newId(), event: { k: 'endService', at: Date.now() } },
  });
  return started?.id;
}

const LONG_MS = 12 * 3_600_000;
/** Whether a service has run so long that somebody probably forgot to end it. */
export const isForgotten = (l: RoomLive | undefined, now: number): boolean =>
  l?.at !== undefined && now - l.at > LONG_MS;
