/**
 * The hub supervisor (design/25 "Hub", design/12 "Processes"): a small Node parent, the container's
 * entrypoint under tini, that runs two children and does nothing else. It never touches HTTP, SQLite or
 * user data, so the code that must not crash is a few hundred lines with no inputs from the network.
 *
 * - **library** process first (it creates and migrates ordo.db), then **live** (the front door on
 *   ORDO_PORT). The live process starts anyway if the library is not ready within START_WAIT_MS.
 * - A child that exits, or whose heartbeat stops (stuck event loop: STALL_MS; until it is ready, a
 *   longer start grace so a slow cold boot is not taken for a stall), is restarted within a
 *   second (RESTART_DELAYS_MS), at most BUDGET.max times in BUDGET.windowMs. Past the budget it stays
 *   down and is reported: a failed library leaves the live service running (and /health says
 *   `library: failed`); a failed live process ends the supervisor with exit code 1, so the container
 *   restart policy takes over with its own backoff.
 * - Silent starts have their own, shorter budget: a child that never reports ready is killed at the end
 *   of its start grace, and a second silent start in a row (no ready in between) marks it failed. The
 *   crash budget alone would never fail it (two kills per minute at the 30 s grace) while a hung child
 *   held the port for most of every cycle. Once a child has come up in this supervisor's lifetime its
 *   boot time is known, and later starts get 3× that (at least MIN_START_GRACE_MS) instead of the full
 *   START_GRACE_MS, so a hung restart is noticed in seconds.
 * - IPC relay with memory: the live process's locks go to the library, library changes go to the live
 *   process, each child learns the other's address; the last value of each is replayed to a restarted child.
 * - With the front door (`SupervisorOpts.door`, off by default) a third child has ORDO_PORT (door.ts), and there is a live
 *   process for each id of `lives`, one by default. What the live processes hold is told to the library as one (`mergeLocks`), its
 *   changes go to each of them, what runs in each is told to all of them, and connections the front door hands over pass through here unread. A live process that is
 *   down for good leaves the others running; the front door, or the last of them, ends the supervisor.
 * - The library says which rooms there are (design/39 §4): from the second on there is a live process for each, and the front
 *   door with them. One that is added or removed later stops and starts what that takes (`setLives`); the rooms last heard of
 *   are in `<data>/rooms.json`, so that a start whose library is away still runs every room.
 * - Shutdown (SIGTERM/SIGINT): both children get SIGTERM, then SIGKILL after SHUTDOWN_MS.
 * - `<data>/supervisor.json` holds the current pids, states and restart counts (operators and chaos tests).
 */
import type { RoomLive } from '@ordo/protocol';
import { type ChildProcess, fork } from 'node:child_process';
import { Socket } from 'node:net';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Logger } from 'pino';
import {
  type ChildKind,
  type ChildName,
  type ChildState,
  DEFAULT_LIVE_ID,
  type FromChild,
  kindOf,
  type LibraryStatsMsg,
  LIVE_ID,
  liveName,
  type LocksMsg,
  mergeLocks,
  type ProcessStatus,
  sendSocket,
  type ToChild,
} from './ipc.ts';

export const BUDGET = { max: 5, windowMs: 60_000 };

/**
 * The clock heartbeats, silences and boot times are measured on: monotonic, so a step of the wall clock (an NTP
 * correction on a NAS, a virtual machine resumed from a snapshot: the GitHub Pages demo's VM hub, design/26) is never
 * read as a child that went silent.
 */
const monotonicMs = (): number => performance.now();
/** Delay before restart n (1-based) within the budget window; all under a second. */
export const RESTART_DELAYS_MS = [100, 200, 400, 800, 1000];
export const START_WAIT_MS = 15_000;
export const SHUTDOWN_MS = 5000;
/** How long the answer to whoever added or removed a room has to get to them before what carries it stops. */
export const ROOMS_AFTER_MS = 400;
/** No heartbeat for this long: the child is killed and restarted. The library may run long synchronous SQLite work (VACUUM INTO). */
export const STALL_MS: Record<ChildKind, number> = { live: 5000, library: 60_000, door: 5000 };
/**
 * d/svc item 8d: the library's stall watchdog shortened by `ORDO_STALL_LIBRARY_MS` (the chaos e2e's hub; a config knob,
 * not a bound: unset, `STALL_MS` holds). A whole number of ms from 1,000 to 600,000; anything else is ignored.
 */
export function stallOverrides(env: Record<string, string | undefined>): Partial<Record<ChildKind, number>> {
  const v = env.ORDO_STALL_LIBRARY_MS;
  if (v === undefined || !/^\d+$/.test(v)) return {};
  const ms = Number(v);
  return ms >= 1000 && ms <= 600_000 ? { library: ms } : {};
}
/**
 * Until a child is ready, silence is allowed this long instead: a cold boot on a slow NAS (loading the
 * bundle, opening and migrating SQLite) can take seconds before the first heartbeat, and killing it as
 * stalled would only burn the restart budget.
 */
export const START_GRACE_MS = 30_000;
/**
 * The start grace lengthened by `ORDO_START_GRACE_MS`, for a machine so slow that a cold boot of a healthy child takes
 * longer (the GitHub Pages demo's machine inside a browser tab, design/26): unset, `START_GRACE_MS` holds. A whole number
 * of ms from 30,000 to 900,000; anything else is ignored.
 */
export function startGraceOverride(env: Record<string, string | undefined>): number | undefined {
  const v = env.ORDO_START_GRACE_MS;
  if (v === undefined || !/^\d+$/.test(v)) return undefined;
  const ms = Number(v);
  return ms >= START_GRACE_MS && ms <= 900_000 ? ms : undefined;
}
/** Start grace once a boot time is known: BOOT_GRACE_FACTOR × the measured boot, at least this. */
export const MIN_START_GRACE_MS = 5000;
export const BOOT_GRACE_FACTOR = 3;
/** Consecutive starts without a ready that mark the child failed. */
export const MAX_SILENT_STARTS = 2;

type Child = {
  name: ChildName;
  kind: ChildKind;
  /** A live process's id. */
  id: string;
  /** What a live process holds, as it last said. */
  locks?: LocksMsg;
  /** The library's changes a live process has applied, for a front door that starts again. */
  applied?: number;
  proc?: ChildProcess;
  status: ProcessStatus;
  crashes: number[];
  url?: string;
  lastBeat: number;
  restartTimer?: NodeJS.Timeout;
  ready?: () => void;
  /** When the current process was forked (its boot time is measured from here). */
  spawnedAt: number;
  /** Fork-to-ready of the last start that reported ready; undefined until one did. */
  bootMs?: number;
  /** Starts killed for silence since the last ready. */
  silentStarts: number;
  /** The current process is being killed for a silent start (its exit is not an ordinary crash). */
  silentKill?: boolean;
};

export type SupervisorOpts = {
  /** Module the children run (`node <entry> __child <name>`). */
  entry: string;
  execArgv?: string[];
  env?: NodeJS.ProcessEnv;
  dataDir: string;
  log: Logger;
  budget?: { max: number; windowMs: number };
  restartDelaysMs?: number[];
  stallMs?: Partial<Record<ChildKind, number>>;
  /** Silence allowed before a child is ready (default START_GRACE_MS, never below its stall timeout). */
  startGraceMs?: number;
  /** Least start grace once a child's boot time is known (default MIN_START_GRACE_MS). */
  minStartGraceMs?: number;
  /** A front door with ORDO_PORT, and the live processes behind it (`HubConfig.frontDoor`). Default: no. */
  door?: boolean;
  /** The live processes' ids, only with `door`. Default: DEFAULT_LIVE_ID alone. */
  lives?: readonly string[];
  /** Follow the rooms the library has. Default: no. */
  rooms?: boolean;
  /** Called when a child exhausted its budget. Default: exit 1 for the door and the last live one, else nothing. */
  onGiveUp?(name: ChildName): void;
};

export class Supervisor {
  readonly secret = randomBytes(24).toString('base64url');
  /** In the order they start: the library, the live processes, the front door. */
  private children = new Map<ChildName, Child>();
  /** The library's last size report, replayed to a restarted live process (its health shows it). */
  private stats?: LibraryStatsMsg;
  private stopping = false;
  private watchdog?: NodeJS.Timeout;

  private opts: SupervisorOpts;
  /** Is there a front door? */
  private door: boolean;
  /** One change of the rooms after the other. */
  private changing: Promise<void> = Promise.resolve();
  constructor(opts: SupervisorOpts) {
    this.opts = opts;
    mkdirSync(opts.dataDir, { recursive: true });
    const known = opts.rooms ? this.lastRooms() : undefined;
    this.door = !!opts.door || (known?.length ?? 0) > 1;
    const ids = this.door ? (known ?? opts.lives ?? [DEFAULT_LIVE_ID]) : [DEFAULT_LIVE_ID];
    if (!ids.length || new Set(ids).size !== ids.length || ids.some((id) => !LIVE_ID.test(id)))
      throw new Error(`not ids of live processes: ${ids.join(', ')}`);
    this.have(ids);
  }

  private child(name: ChildName, id = ''): Child {
    return {
      name,
      kind: kindOf(name),
      id,
      status: { name, state: 'stopped', restarts: 0, recentCrashes: 0 },
      crashes: [],
      lastBeat: 0,
      spawnedAt: 0,
      silentStarts: 0,
    };
  }

  /** The children there are to be, in the order they start; those that are there stay as they are. */
  private have(ids: readonly string[]): void {
    const was = this.children;
    const keep = (name: ChildName, id?: string) => {
      this.children.set(name, was.get(name) ?? this.child(name, id));
    };
    this.children = new Map();
    keep('library');
    for (const id of ids) keep(liveName(id), id);
    if (this.door) keep('door');
  }

  private get roomsFile(): string {
    return join(this.opts.dataDir, 'rooms.json');
  }
  private lastRooms(): string[] | undefined {
    try {
      const ids = JSON.parse(readFileSync(this.roomsFile, 'utf8')) as unknown;
      return Array.isArray(ids) && ids.length && ids.every((id) => typeof id === 'string' && LIVE_ID.test(id))
        ? ids
        : undefined;
    } catch {
      return undefined;
    }
  }

  /** The library said which rooms there are. */
  private onRooms(ids: string[]): void {
    if (!this.opts.rooms || !ids.length || ids.some((id) => !LIVE_ID.test(id))) return;
    if (JSON.stringify(ids) !== JSON.stringify(this.lastRooms() ?? [DEFAULT_LIVE_ID]))
      try {
        writeFileSync(`${this.roomsFile}.tmp`, JSON.stringify(ids));
        renameSync(`${this.roomsFile}.tmp`, this.roomsFile);
      } catch (e) {
        this.opts.log.warn({ err: (e as Error).message }, 'could not note the rooms');
      }
    this.changing = this.changing.then(() => this.setLives(ids)).catch(() => undefined);
  }

  /**
   * A live process for each of these, started or stopped as it takes. The first change to more than one starts the only live
   * process again, because the front door takes ORDO_PORT over; after that only the front door starts again, and every
   * connection of a room that stays goes on.
   */
  private async setLives(ids: readonly string[]): Promise<void> {
    const now = this.lives.map((c) => c.id);
    if (this.stopping || (ids.length === now.length && ids.every((id) => now.includes(id)))) return;
    // Before the start of the live processes nothing runs that would have to go; later, whoever changed it gets the answer first.
    if (this.watchdog) await new Promise((r) => setTimeout(r, ROOMS_AFTER_MS));
    if (this.stopping) return;
    this.opts.log.info({ rooms: ids }, 'the rooms changed');
    const before = [...this.children.values()];
    const behind = this.door;
    this.door = behind || ids.length > 1;
    this.have(ids);
    const go = before.filter(
      (c) => c.kind === 'door' || (c.kind === 'live' && (!behind || !ids.includes(c.id))),
    );
    await Promise.all(go.map((c) => this.stop(c)));
    for (const c of go) if (c.kind === 'live') this.tell(c);
    this.sendLocks();
    if (!this.watchdog) return;
    for (const c of this.children.values())
      if (!c.proc && !c.restartTimer && c.kind !== 'library') this.spawn(c.name);
    this.publish();
  }

  /** Stops one child, for as long as the others run. */
  private async stop(c: Child): Promise<void> {
    clearTimeout(c.restartTimer);
    c.restartTimer = undefined;
    const p = c.proc;
    c.proc = undefined;
    c.url = undefined;
    c.locks = undefined;
    c.applied = undefined;
    c.status = { ...c.status, pid: undefined, state: 'stopped' };
    if (!p) return;
    await this.end(c, p);
  }

  private end(c: Child, p: ChildProcess): Promise<void> {
    return new Promise<void>((resolve) => {
      const t = setTimeout(() => {
        this.opts.log.warn({ child: c.name }, 'child did not stop in time; killing it');
        p.kill('SIGKILL');
      }, SHUTDOWN_MS);
      p.once('exit', () => {
        clearTimeout(t);
        resolve();
      });
      p.kill('SIGTERM');
    });
  }

  private get library(): Child {
    return this.children.get('library')!;
  }

  private get lives(): Child[] {
    return [...this.children.values()].filter((c) => c.kind === 'live');
  }

  /** What all live processes hold; undefined until each has said it (one that is down for good cannot). */
  private locks(): LocksMsg | undefined {
    const known = this.lives.filter((c) => c.locks || c.status.state !== 'failed');
    return known.length && known.every((c) => c.locks) ? mergeLocks(known.map((c) => c.locks!)) : undefined;
  }

  /** A live process's address as the others are told it: its id only where there may be several. */
  private where(c: Child): ToChild {
    const id = this.door ? { id: c.id } : {};
    return { t: 'live', ...id, url: c.url, state: c.status.state };
  }

  status(): ProcessStatus[] {
    return [...this.children.values()].map((c) => ({ ...c.status }));
  }

  async start(): Promise<void> {
    const libReady = new Promise<void>((r) => {
      this.library.ready = r;
    });
    this.spawn('library');
    const t = new Promise<void>((r) => setTimeout(r, START_WAIT_MS).unref());
    await Promise.race([libReady, t]);
    if (this.library.status.state !== 'up')
      this.opts.log.warn('library process not ready; starting the live process anyway');
    for (const c of this.children.values()) if (c.kind !== 'library') this.spawn(c.name);
    this.watchdog = setInterval(() => this.checkHeartbeats(), 1000);
    this.watchdog.unref();
  }

  private spawn(name: ChildName): void {
    const c = this.children.get(name)!;
    if (this.stopping) return;
    const lib = this.library;
    const main = this.lives[0]!;
    const locks = this.locks();
    const up = (o: Child) => o.url && o.status.state === 'up';
    const env: NodeJS.ProcessEnv = {
      ...(this.opts.env ?? process.env),
      ORDO_INTERNAL_SECRET: this.secret,
      ...(c.kind !== 'library' && up(lib) ? { ORDO_LIBRARY_URL: lib.url } : {}),
      ...(c.kind === 'library' && up(main) ? { ORDO_LIVE_URL: main.url } : {}),
      ...(c.kind === 'library' && locks ? { ORDO_LIVE_LOCKS: JSON.stringify(locks) } : {}),
    };
    let proc: ChildProcess;
    try {
      proc = fork(this.opts.entry, ['__child', c.kind, ...this.childArgs(c)], {
        env,
        execArgv: this.opts.execArgv ?? process.execArgv,
        stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
        serialization: 'advanced',
      });
    } catch (e) {
      this.opts.log.error({ child: name, err: (e as Error).message }, 'could not start child process');
      this.onExit(c, undefined, 1, null);
      return;
    }
    c.proc = proc;
    c.url = undefined;
    c.lastBeat = monotonicMs();
    c.spawnedAt = c.lastBeat;
    c.silentKill = false;
    c.status = { ...c.status, state: 'starting', pid: proc.pid };
    this.opts.log.info({ child: name, pid: proc.pid }, 'child process started');
    proc.on('message', (m: FromChild, handle) => this.onMessage(c, proc, m, handle));
    proc.on('exit', (code, signal) => this.onExit(c, proc, code, signal));
    proc.on('error', (e) => this.opts.log.error({ child: name, err: e.message }, 'child process error'));
    this.publish();
  }

  /** With the front door, a live process is told its id and the door all of them. */
  private childArgs(c: Child): string[] {
    if (!this.door || c.kind === 'library') return [];
    return c.kind === 'live' ? [c.id] : this.lives.map((l) => l.id);
  }

  private sendKind(kind: ChildKind, m: ToChild): void {
    for (const c of this.children.values()) if (c.kind === kind) this.send(c, m);
  }

  private send(c: Child, m: ToChild): void {
    if (c.status.state !== 'up') return;
    const p = c.proc;
    if (!p?.connected) return;
    try {
      p.send(m);
    } catch {
      /* exiting */
    }
  }

  private onMessage(c: Child, proc: ChildProcess, m: FromChild, handle?: unknown): void {
    if (c.proc !== proc || !m || typeof m !== 'object') {
      if (handle instanceof Socket) handle.destroy();
      return;
    }
    c.lastBeat = monotonicMs();
    switch (m.t) {
      case 'beat':
        return;
      case 'ready': {
        c.url = m.url;
        c.status = { ...c.status, state: 'up' };
        c.bootMs = monotonicMs() - c.spawnedAt;
        c.silentStarts = 0;
        this.opts.log.info(
          { child: c.name, pid: proc.pid, url: m.url, bootMs: c.bootMs },
          'child process ready',
        );
        c.ready?.();
        c.ready = undefined;
        const lib = this.library;
        if (c.kind === 'library') {
          for (const kind of ['live', 'door'] as const)
            this.sendKind(kind, { t: 'library', url: lib.url, state: 'up' });
          this.sendLocks();
          for (const live of this.lives)
            if (live.url && live.status.state === 'up') this.send(lib, this.where(live));
        } else {
          this.send(c, { t: 'library', url: lib.url, state: lib.status.state });
          if (c.kind === 'live') {
            for (const kind of ['library', 'door'] as const) this.sendKind(kind, this.where(c));
            if (this.stats) this.send(c, this.stats);
            this.sendLives(c);
          } else
            for (const live of this.lives) {
              this.send(c, this.where(live));
              if (live.applied !== undefined) this.send(c, { t: 'applied', id: live.id, seq: live.applied });
            }
        }
        this.publish();
        return;
      }
      case 'locks':
        if (c.kind !== 'live') return;
        c.locks = m;
        this.sendLocks();
        this.sendLives();
        return;
      case 'rooms':
        if (c.kind === 'library') this.onRooms(m.ids);
        return;
      case 'changes':
        if (c.kind !== 'library') return;
        this.sendKind('live', m);
        return;
      case 'applied':
        if (c.kind !== 'live') return;
        c.applied = m.seq;
        this.sendKind('door', { ...m, id: c.id });
        return;
      case 'socket': {
        // A connection on its way from the front door: handed on unread, or closed where nobody can take it.
        if (!(handle instanceof Socket)) return;
        const to = c.kind === 'door' ? this.lives.find((l) => l.id === m.id) : undefined;
        if (to?.status.state === 'up' && to.proc) sendSocket(to.proc, m, handle);
        else handle.destroy();
        return;
      }
      case 'log':
        this.opts.log[m.level]({ child: c.name }, m.msg);
        return;
      case 'stats':
        if (c.kind !== 'library') return;
        this.stats = m;
        this.sendKind('live', m);
        return;
      case 'prerender.add':
        // An event: relayed to the live process now, remembered by nobody. One whose service has no such picture drops it.
        if (c.kind !== 'library') return;
        this.sendKind('live', m);
        return;
    }
  }

  private sendLocks(): void {
    const m = this.locks();
    if (m) this.send(this.library, m);
  }

  /** What runs in each room, where there are several. */
  private sendLives(to?: Child): void {
    if (this.lives.length < 2) return;
    const live = this.lives.flatMap<RoomLive>(({ id, locks: l }) =>
      l?.mode === 'live'
        ? [
            {
              room: id,
              playlistId: l.playlistId,
              name: l.name ?? '',
              ...(l.at === undefined ? {} : { at: l.at }),
            },
          ]
        : l?.alone
          ? [{ room: id, ...l.alone, alone: true as const }]
          : [],
    );
    if (to) this.send(to, { t: 'lives', live });
    else this.sendKind('live', { t: 'lives', live });
  }

  /** Tell the others where a child is, or that it is not. */
  private tell(c: Child): void {
    if (c.kind === 'library')
      for (const kind of ['live', 'door'] as const)
        this.sendKind(kind, { t: 'library', state: c.status.state });
    else if (c.kind === 'live')
      for (const kind of ['library', 'door'] as const) this.sendKind(kind, this.where(c));
  }

  private onExit(
    c: Child,
    proc: ChildProcess | undefined,
    code: number | null,
    signal: NodeJS.Signals | null,
  ): void {
    if (proc && c.proc !== proc) return;
    c.proc = undefined;
    c.url = undefined;
    c.applied = undefined;
    const now = Date.now();
    c.status = { ...c.status, pid: undefined, lastExit: { code, signal, at: now } };
    if (this.stopping) {
      c.status.state = 'stopped';
      this.publish();
      return;
    }
    const budget = this.opts.budget ?? BUDGET;
    c.crashes = c.crashes.filter((t) => now - t < budget.windowMs);
    c.crashes.push(now);
    c.status.recentCrashes = c.crashes.length;
    const silent = c.silentKill === true;
    c.silentKill = false;
    if (silent && c.silentStarts >= MAX_SILENT_STARTS) {
      this.giveUp(
        c,
        { code, signal, silentStarts: c.silentStarts },
        'child process never reports ready; leaving it down',
      );
      return;
    }
    if (c.crashes.length > budget.max) {
      this.giveUp(
        c,
        { code, signal, crashes: c.crashes.length, windowS: budget.windowMs / 1000 },
        'child process keeps crashing; restart budget exhausted, leaving it down',
      );
      return;
    }
    c.status.state = 'down';
    const delays = this.opts.restartDelaysMs ?? RESTART_DELAYS_MS;
    const delay = delays[Math.min(c.crashes.length, delays.length) - 1] ?? 100;
    this.opts.log.error(
      { child: c.name, code, signal, restartInMs: delay },
      'child process exited; restarting',
    );
    this.tell(c);
    this.publish();
    c.restartTimer = setTimeout(() => {
      c.restartTimer = undefined;
      c.status.restarts++;
      this.spawn(c.name);
    }, delay);
  }

  /** Leave a child down for good (and, for the front door and the last live process by default, end the supervisor). */
  private giveUp(c: Child, fields: Record<string, unknown>, msg: string): void {
    c.status.state = 'failed';
    this.opts.log.error({ child: c.name, ...fields }, msg);
    this.tell(c);
    // Whatever it held stays held; one that never said what it holds no longer keeps the library waiting.
    if (c.kind === 'live') this.sendLocks();
    this.publish();
    if (this.opts.onGiveUp) this.opts.onGiveUp(c.name);
    else if (c.kind === 'door' || this.lives.every((l) => l.status.state === 'failed'))
      void this.shutdown(`${c.kind} process failed`).then(() => process.exit(1));
  }

  /** Silence allowed before ready: the full grace until a boot time is known, then 3× that boot. */
  startGrace(name: ChildName): number {
    const c = this.children.get(name)!;
    const stall = this.opts.stallMs?.[c.kind] ?? STALL_MS[c.kind];
    const full = this.opts.startGraceMs ?? START_GRACE_MS;
    const grace =
      c.bootMs === undefined
        ? full
        : Math.min(
            full,
            Math.max(this.opts.minStartGraceMs ?? MIN_START_GRACE_MS, BOOT_GRACE_FACTOR * c.bootMs),
          );
    return Math.max(stall, grace);
  }

  private checkHeartbeats(): void {
    const now = monotonicMs();
    for (const c of this.children.values()) {
      if (!c.proc || this.stopping) continue;
      const stall = this.opts.stallMs?.[c.kind] ?? STALL_MS[c.kind];
      const starting = c.status.state === 'starting';
      const limit = starting ? this.startGrace(c.name) : stall;
      if (now - c.lastBeat > limit) {
        if (starting) {
          c.silentStarts++;
          c.silentKill = true;
        }
        this.opts.log.error(
          {
            child: c.name,
            pid: c.proc.pid,
            silentMs: now - c.lastBeat,
            starting,
            ...(starting ? { graceMs: limit, silentStarts: c.silentStarts } : {}),
          },
          starting ? 'child process silent while starting; killing it' : 'child process stalled; killing it',
        );
        c.lastBeat = now;
        c.proc.kill('SIGKILL');
      }
    }
  }

  /** Kill a child as if it crashed (chaos tests, diagnostics). */
  kill(name: ChildName, signal: NodeJS.Signals = 'SIGKILL'): void {
    this.children.get(name)?.proc?.kill(signal);
  }

  /** Tell the children the current states, and write supervisor.json. */
  private publish(): void {
    const processes = this.status();
    for (const c of this.children.values()) if (c.kind !== 'door') this.send(c, { t: 'status', processes });
    const file = join(this.opts.dataDir, 'supervisor.json');
    try {
      writeFileSync(`${file}.tmp`, JSON.stringify({ pid: process.pid, at: Date.now(), processes }, null, 1));
      renameSync(`${file}.tmp`, file);
    } catch {
      /* the data dir may be read-only for a moment; the status is informative only */
    }
  }

  async shutdown(reason: string): Promise<void> {
    if (this.stopping) return;
    this.stopping = true;
    clearInterval(this.watchdog);
    this.opts.log.info({ reason }, 'supervisor shutting down');
    const waits = [...this.children.values()].map((c) => {
      clearTimeout(c.restartTimer);
      return c.proc ? this.end(c, c.proc) : Promise.resolve();
    });
    await Promise.all(waits);
    this.publish();
  }
}

/** States as a compact string for logs. */
export function describe(states: { name: ChildName; state: ChildState }[]): string {
  return states.map((s) => `${s.name}=${s.state}`).join(' ');
}
