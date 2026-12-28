/**
 * Messages between the supervisor and its two children over the Node IPC channel (child_process.fork).
 * Children never talk to each other over IPC: the supervisor relays, caches the last value of each kind
 * and replays it to a restarted child, so a restart never misses the locks or the library address.
 */
import type { ChildProcess } from 'node:child_process';
import type { IncomingHttpHeaders } from 'node:http';
import type { Socket } from 'node:net';
import type { AccessNotice } from './access.ts';
import type { Change } from './library.ts';
import type { RoomLive } from '@ordo/protocol';
import type { LibraryStats } from './libstats.ts';

/**
 * The live process of the hub as it is, or with the front door (`HubConfig.frontDoor`, door.ts) of the default id; every other
 * live process has its id in its name. An id is opaque: it is a folder's name and nothing else.
 */
export type LiveName = 'live' | `live:${string}`;
export type ChildName = LiveName | 'library' | 'door';
export type ChildKind = 'live' | 'library' | 'door';

/** The id whose files are those of a hub without the front door, so that the switch can be put on and off again. */
export const DEFAULT_LIVE_ID = 'main';
export const LIVE_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
export const liveName = (id: string): LiveName => (id === DEFAULT_LIVE_ID ? 'live' : `live:${id}`);
export const kindOf = (name: ChildName): ChildKind => (name === 'library' || name === 'door' ? name : 'live');

/** Edit locks and mode of the live service, as the library process needs them. */
export type LocksMsg = {
  t: 'locks';
  mode: 'idle' | 'live';
  playlistId?: string;
  /** Every playlist that is live, when there may be more than one (`mergeLocks`). */
  playlists?: string[];
  presentations: string[];
  media: string[];
  /** The playlist's name and when it went live, for the other rooms (`LivesMsg`). */
  name?: string;
  at?: number;
  /** A service this room's computer runs by itself: only named, nothing is held for it. */
  alone?: { playlistId?: string; name: string; at?: number };
  /** The font ids the frozen live copy draws with (absent from an older live process: none locked). */
  fonts?: string[];
};

/** ORDO_LIVE_LOCKS as the supervisor writes it (a LocksMsg), read defensively; undefined when it is not one. */
export function parseLocks(json: string | undefined): LocksMsg | undefined {
  if (!json) return undefined;
  try {
    const m = JSON.parse(json) as Partial<LocksMsg>;
    if (!m || typeof m !== 'object' || (m.mode !== 'idle' && m.mode !== 'live')) return undefined;
    const ids = (v: unknown) =>
      Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 100_000) : [];
    return {
      t: 'locks',
      mode: m.mode,
      ...(typeof m.playlistId === 'string' ? { playlistId: m.playlistId } : {}),
      ...(Array.isArray(m.playlists) ? { playlists: ids(m.playlists) } : {}),
      presentations: ids(m.presentations),
      media: ids(m.media),
      fonts: ids(m.fonts),
    };
  } catch {
    return undefined;
  }
}

/** What several live processes hold, as the library process hears it: all of it, and live while one of them is. */
export function mergeLocks(all: readonly LocksMsg[]): LocksMsg {
  if (all.length === 1) return all[0]!;
  const live = all.filter((m) => m.mode === 'live');
  const every = (of: (m: LocksMsg) => string[] | undefined) => [...new Set(live.flatMap((m) => of(m) ?? []))];
  const playlists = every((m) => (m.playlistId === undefined ? [] : [m.playlistId]));
  return {
    t: 'locks',
    mode: live.length ? 'live' : 'idle',
    ...(playlists.length ? { playlistId: playlists[0]! } : {}),
    playlists,
    presentations: every((m) => m.presentations),
    media: every((m) => m.media),
    fonts: every((m) => m.fonts),
  };
}

export type ChildState = 'starting' | 'up' | 'down' | 'failed' | 'stopped';
export type ProcessStatus = {
  name: ChildName;
  state: ChildState;
  pid?: number;
  /** Restarts since the supervisor started. */
  restarts: number;
  /** Crashes in the current budget window. */
  recentCrashes: number;
  lastExit?: { code: number | null; signal: string | null; at: number };
};

/** Library process -> supervisor -> live process, in order. `access`: whose access changed with them (design/34). */
export type ChangesMsg = { t: 'changes'; changes: Change[]; seq?: number; access?: AccessNotice };

/** Child -> supervisor. */
export type FromChild =
  | { t: 'ready'; url: string }
  /** Every HEARTBEAT_MS from a timer: a child whose event loop is stuck stops sending it. */
  | { t: 'beat' }
  | LocksMsg
  /** `seq`: the library sequence after these changes (the live process's read-your-writes barrier). */
  | ChangesMsg
  | { t: 'log'; level: 'info' | 'warn' | 'error'; msg: string }
  /** The library's size for hub health (design/27 §3.4), after changes, at most every few seconds. */
  | LibraryStatsMsg
  | PrerenderAddMsg
  | AppliedMsg
  | RoomsMsg
  | SocketMsg;

/** Supervisor -> child. */
export type ToChild =
  | { t: 'library'; url?: string; state: ChildState }
  /** `id`: which live process (absent: the only one). */
  | { t: 'live'; id?: string; url?: string; state: ChildState }
  | LocksMsg
  | ChangesMsg
  | { t: 'status'; processes: ProcessStatus[] }
  | { t: 'shutdown' }
  | LibraryStatsMsg
  | PrerenderAddMsg
  | AppliedMsg
  | LivesMsg
  | SocketMsg;

/** Library process -> supervisor: the rooms there are (design/39 §4). Each has a live process. */
export type RoomsMsg = { t: 'rooms'; ids: string[] };
/** Supervisor -> every live process, where there are several: what runs in each room. */
export type LivesMsg = { t: 'lives'; live: RoomLive[] };

/** Live process -> supervisor -> front door: the library's changes up to `seq` are applied there (read your writes). */
export type AppliedMsg = { t: 'applied'; id?: string; seq: number };

/**
 * Front door -> supervisor -> live process `id`, with the connection itself as the message's handle: a WebSocket's opening
 * request, not answered yet. The live process answers it and has the connection from then on, so nothing that goes
 * over it passes the front door or the supervisor. The browser sends nothing before that answer, so nothing is lost on the way.
 */
export type SocketMsg = {
  t: 'socket';
  id: string;
  req: { method: string; url: string; headers: IncomingHttpHeaders };
  /** Bytes that came with the request (none from a browser). */
  head: Uint8Array;
};

/**
 * A picture the library accepted for a key of the running service (design/29 §1.7): the `prerender.add` event the live
 * process applies. Library process -> supervisor -> live process, relayed once: an event, unlike stats, never cached
 * and never replayed to a restarted child (a restarted live process restores the picture from its own journal).
 */
export type PrerenderAddMsg = { t: 'prerender.add'; event: unknown };

/** Library process -> supervisor -> live process (cached and replayed to a restarted live process). */
export type LibraryStatsMsg = { t: 'stats'; library: LibraryStats };

export const HEARTBEAT_MS = 500;

export function sendToParent(m: FromChild): void {
  if (process.send && process.connected) {
    try {
      process.send(m);
    } catch {
      /* the supervisor is gone; 'disconnect' handles it */
    }
  }
}

/** Hand a connection over with `m`; closed when that cannot be done, as by a hub that is not there. */
export function sendSocket(
  to: Pick<NodeJS.Process | ChildProcess, 'send' | 'connected'>,
  m: SocketMsg,
  socket: Socket,
): void {
  // Until it is gone it is this process's: a client that hangs up now must not be an error nobody listens to.
  socket.on('error', () => undefined);
  // Node keeps reading it until the other process says it has it, and drops what it reads: by then the client may have its
  // answer and have sent its first message. There is no public way to stop that.
  (socket as unknown as { _handle?: { readStop?(): void } })._handle?.readStop?.();
  try {
    if (!to.send || !to.connected) socket.destroy();
    else to.send(m, socket, {}, (e) => e && socket.destroy());
  } catch {
    socket.destroy();
  }
}

export function isToChild(x: unknown): x is ToChild {
  return typeof x === 'object' && x !== null && typeof (x as { t?: unknown }).t === 'string';
}
