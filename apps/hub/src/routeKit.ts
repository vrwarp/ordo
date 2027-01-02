/** What every file of the API uses to declare its routes: their context, `routeFn`, and who asks from which room and app. */
import type { IncomingMessage } from 'node:http';
import { MAIN_ROOM } from '@ordo/domain';
import {
  API_PREFIX,
  HEADER_APP,
  OrdoApp,
  type OutputConfigRes,
  type RoomLive,
  SessionCap,
} from '@ordo/protocol';
import { noRoom, roomOf } from './roomof.ts';
import type { FastifyInstance, FastifyRequest, HTTPMethods, RouteHandlerMethod } from 'fastify';
import { z } from 'zod';
import type { Logger } from 'pino';
import type { Access, Auth, Principal } from './auth.ts';
import type { Backups } from './backup.ts';
import { type FieldRefusal, fieldRefusalError } from './capfields.ts';
import type { HubConfig } from './config.ts';
import type { DiskFloor } from './diskfloor.ts';
import { forbidden } from './errors.ts';
import type { FontService } from './fonts/service.ts';
import type { ImportService } from './imports.ts';
import type { PrerenderKeys } from './prerenderkeys.ts';
import type { PrerenderStore } from './prerenders.ts';
import type { ThumbStore } from './thumbs.ts';
import type { SlideFiles } from './slidefiles.ts';
import type { JobQueue } from './jobs.ts';
import type { Library } from './library.ts';
import type { LiveService } from './live.ts';
import type { LogRing } from './log.ts';
import type { MediaService } from './media/service.ts';
import { type Maker, makerScope, pacedScope } from './reqctx.ts';
import type { Guard } from './http.ts';
import { makerOf, teamOwner, type Viewer, worksInBooth } from './access.ts';
import type { Store } from './store.ts';
import type { LiveView } from './liveview.ts';
import type { LiveDiag } from './routes-live.ts';

/** Server-managed fields a client may echo back with an entity it read; their values are ignored. */
export const Meta = {
  rev: z.number().int().min(0).optional(),
  createdAt: z.string().max(100).optional(),
  updatedAt: z.string().max(100).optional(),
};

/** Everything the library API needs. In one process it is the Hub; in the library process, libproc.ts. */
export type LibraryApiCtx = {
  cfg: HubConfig;
  lib: Library;
  auth: Auth;
  store: Store;
  jobs: JobQueue;
  media: MediaService;
  fonts: FontService;
  imports: ImportService;
  backups: Backups;
  log: Logger;
  ring: LogRing;
  /** The free-space floor of the data volume (diskfloor.ts): the routes that store a file ask it first. */
  disk: DiskFloor;
  /** Slide files: the heads and pages of pre-rendered slides (slidefiles.ts). */
  slideFiles: SlideFiles;
  /** The keys of pre-rendered slides, computed before a save (prerenderkeys.ts). */
  prerenderKeys: PrerenderKeys;
  /** The pictures of pre-rendered slides (prerenders.ts). */
  prerenders: PrerenderStore;
  /** The thumbnails of slides (thumbs.ts). */
  thumbs: ThumbStore;
  live: LiveView;
  /** Close the sockets of an output whose token changed (the live process also notices on its own). */
  disconnectOutput(outputId: string, reason: string): void;
  /** The live side's journal and health for the diagnostics export; undefined when unreachable. */
  liveDiag(): Promise<LiveDiag | undefined>;
  /** Rooms were added or removed: the processes follow. Absent: this hub is one process and has one room. */
  roomsChanged?(): void;
  /** Extra fields for hub.json in the diagnostics export (process supervision state). */
  diagExtra?(): Record<string, unknown>;
};

/** Everything the live API needs. */
export type LiveApiCtx = {
  cfg: HubConfig;
  auth: Auth;
  live: LiveService;
  log: Logger;
  outputConfig(outputId: string): OutputConfigRes | undefined;
  /** Whether unauthenticated visitors may open browser-local Guest Decks (`settings.guests.enabled`). */
  guestsEnabled?(): boolean;
  /**
   * Which of these decks a person without Booth may see, for `/live/summary` (design/34 §6). Asked of the library, which
   * has the records; an empty list when it does not answer.
   */
  seenOf(v: Viewer, decks: readonly string[]): Promise<readonly string[]>;
  /** A computer runs a service of this room by itself, or does no longer (design/39 §8). */
  setAlone?(what: { playlistId?: string; name: string; at?: number } | undefined): void;
  /** The room this process is of, and what runs in every room, on a hub that may have several. */
  roomsNow?(): { here: string; live: readonly RoomLive[] };
  /** Extra fields for GET /health (process supervision state). */
  healthExtra?(): Record<string, unknown>;
};

/** What the caller may do in Booth; undefined: nothing (nobody, an output, a person with Decks only). */
export function sessionRole(p: Principal | null): 'operate' | 'edit' | undefined {
  return p?.kind === 'session' && p.role !== 'decks' ? p.role : undefined;
}

/** A session below full (a phone): its whole-document saves are checked per field (capfields.ts). */
export function isCapped(p: Principal | null): boolean {
  return p?.kind === 'session' && p.cap !== 'full';
}

/** `POST /presentations/:id/editing` (design/31 W4). */
export const EditingId = z.string().min(1).max(100);
export const GUEST_SUBMIT_BODY_LIMIT = 512 * 1024;

/** Throw the per-field refusal for a capped session's save, if any. */
export function refuseFields(req: FastifyRequest, check: () => FieldRefusal | undefined): void {
  if (!isCapped(req.principal)) return;
  const r = check();
  if (r) throw fieldRefusalError(r);
}

/** The caps this hub grants (`AuthMeRes.caps`). */
export const SESSION_CAPS = SessionCap.options;

/**
 * A route of the API: its access role and the lowest session cap it accepts (design/28 §3.2; both checked in
 * http.ts, the process does not start without them). With `paced` (the library API only), a capped session's
 * request runs inside the paced scope (reqctx.ts), so every heavy job it queues waits while a service is live.
 * The live process's routes never enter it: the first `AsyncLocalStorage.run` turns on promise tracking for the
 * whole process for good (Node 22), which slowed a GO and its read by about 2x once a phone polled
 * /live/summary (review of P0, measured), and the live process queues no jobs.
 */
export function routeFn(app: FastifyInstance, opts: { paced: boolean }) {
  return (
    method: HTTPMethods | HTTPMethods[],
    url: string,
    access: Access,
    cap: SessionCap,
    guard: Guard,
    handler: RouteHandlerMethod,
    extra: { bodyLimit?: number; onRequest?: () => Promise<void> } = {},
  ) =>
    app.route({
      method,
      url: API_PREFIX + url,
      config: { access, cap, guard },
      ...(extra.bodyLimit !== undefined ? { bodyLimit: extra.bodyLimit } : {}),
      ...(extra.onRequest ? { onRequest: extra.onRequest } : {}),
      handler: opts.paced
        ? function (req, reply) {
            const p = req.principal;
            const run = () =>
              p?.kind === 'session' && p.cap !== 'full'
                ? pacedScope.run(true, () => handler.call(this, req, reply))
                : handler.call(this, req, reply);
            // Whose the things this request makes are (design/34 §4.2): on a hub without accounts everything is the
            // church's, and no scope is entered.
            return req.viewer.kind === 'all' ? run() : makerScope.run(makerFor(req), run);
          }
        : handler,
    });
}

/**
 * Whose what this request makes is. `?place=` (`mine`, `booth` or a team's id) says where it is made, for a page of Decks
 * that shows a place (design/35 §6); somebody who is not in it cannot make things for it.
 */
function makerFor(req: FastifyRequest): Maker {
  const plain = makerOf(req.principal, appOf(req));
  const place = req.method === 'POST' ? (req.query as Record<string, unknown> | undefined)?.place : undefined;
  if (typeof place !== 'string' || !place || place === 'mine') return plain;
  const v = req.viewer;
  if (place === 'booth') {
    if (!worksInBooth(v)) throw forbidden('Only somebody who works in Booth can make things there.');
    return { owner: null, booth: true, everyone: false };
  }
  if (v.kind !== 'person' || !v.decks || !v.teams.includes(place))
    throw forbidden('Only somebody in this team can make things there.');
  return { owner: teamOwner(place), booth: false, everyone: false };
}

export const roomIds = (lib: Pick<Library, 'rooms'>): string[] => {
  const ids = lib.rooms().map((r) => r.id);
  return ids.length ? ids : [MAIN_ROOM];
};
/** The room a request is for; refused when it names one that is gone. */
export function roomFor(lib: Pick<Library, 'rooms'>, req: IncomingMessage): string {
  const room = roomOf(req, roomIds(lib));
  if (room === undefined) throw noRoom();
  return room;
}

/** Which app a request says it is from (`HEADER_APP`); it opens nothing, it only narrows (design/34 §4.4). */
export function appOf(req: FastifyRequest): OrdoApp | undefined {
  return OrdoApp.safeParse(req.headers[HEADER_APP]).data;
}

export const params = (req: FastifyRequest) => req.params as Record<string, string>;
