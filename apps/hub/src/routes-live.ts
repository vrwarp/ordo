/** The live API: health, sign-in and the running service. Served by the live process. */
import { ActionId, LiveCommand, type LiveState, newId } from '@ordo/domain';
import { actionToEvent } from '@ordo/live-state';
import {
  APP_VERSION,
  type AuthMeRes,
  LIVE_PREPARE_PATH,
  LIVE_PREPARE_WAIT_MS,
  LivePrepareReq,
  type LivePrepareRes,
  LiveSummaryRes,
  type ManifestRes,
  type OutputConfigRes,
  type OutputHealthEntry,
} from '@ordo/protocol';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { meBooth, registerSignIn, seenBooth, whereFrom } from './booth.ts';
import { HttpError, unauthorized } from './errors.ts';
import { LiveRejection } from './livesource.ts';
import { mayBooth } from './access.ts';
import { whoOf } from './liveaside.ts';
import { validate } from './validate.ts';
import { SESSION_CAPS, isCapped, routeFn, type LiveApiCtx } from './routeKit.ts';

const ActionBody = z
  .object({
    id: ActionId,
    arg: z.union([z.number().int().min(-1_000_000).max(1_000_000), z.string().max(500)]).optional(),
  })
  .strict();
const AloneBody = z
  .object({ playlistId: z.string().max(200), name: z.string().max(500), at: z.number().finite() })
  .partial();
const LiveEventsBody = z.object({ id: z.string().max(200).optional(), event: z.unknown() }).strict();

/** What the diagnostics export collects from the live side. */
export type LiveDiag = {
  journal: unknown[];
  health: Record<string, OutputHealthEntry>;
  sockets: number;
  seq: number;
  mode: string;
  playlist?: string;
  /** The live process's log lines (two-process mode only). */
  log?: string[];
  extra?: Record<string, unknown>;
};

/**
 * GET /live/summary: the venue's service as an edit-profile device needs it (design/15 "iPad editing"): no
 * tokens, no full state. `locked`: the decks the service shows a version of (LiveService.locks); they can be edited. The output is
 * validated so a change to the live state can never leak more than the contract says. `label`: the live cue's
 * label (slide text), for full sessions only (the iPad's chip); a phone never gets it (design/28 §10 item 9).
 * `playlist: false`: without the playlist's id and name either, for someone who may not open Booth (design/34 §6).
 */
export function liveSummary(
  state: LiveState,
  locked: Iterable<string>,
  opts: { label: boolean; playlist?: boolean; started?: LiveSummaryRes['started'] } = { label: true },
): LiveSummaryRes {
  const r = state.mode === 'live' ? state.resolved : undefined;
  const cue = r && state.live !== undefined ? state.cues[state.live] : undefined;
  return LiveSummaryRes.parse({
    seq: state.seq,
    mode: r ? 'live' : 'idle',
    ...(r && opts.playlist !== false ? { playlistId: r.playlist.id, playlistName: r.playlist.name } : {}),
    ...(opts.label && cue?.label ? { liveLabel: cue.label.slice(0, 1000) } : {}),
    lockedPresentationIds: r ? [...locked] : [],
    ...(r && opts.started ? { started: opts.started } : {}),
  });
}

/**
 * The routes the service depends on at 10:00 on Sunday (design/25): served by the live process, so a
 * library-process failure cannot stop a GO, an output reconnect or a manifest fetch.
 */
export function registerLiveApi(app: FastifyInstance, ctx: LiveApiCtx): void {
  const { auth, live, cfg } = ctx;
  const route = routeFn(app, { paced: false });
  route('GET', '/auth/me', 'public', 'view', 'none', async (req, reply): Promise<AuthMeRes> => {
    const p = req.principal;
    return {
      role: p?.role === 'decks' ? null : (p?.role ?? null),
      setupRequired: auth.setupRequired(),
      version: APP_VERSION,
      domain: cfg.domain,
      // A capped session's cap; the caps this hub grants, signed in or not (a client sends `cap` only to a hub
      // that lists it: an older hub refuses the key).
      ...(p?.kind === 'session' && p.cap !== 'full' ? { cap: p.cap } : {}),
      caps: [...SESSION_CAPS],
      ...(ctx.guestsEnabled?.() ? { guestDecks: true } : {}),
      ...(cfg.castAppId ? { cast: cfg.castAppId } : {}),
      ...(cfg.drive && p?.kind === 'session' ? { drive: cfg.drive } : {}),
      ...(cfg.accounts.on ? whoAsks(req, reply) : {}),
    };
  });
  /** What a hub with accounts adds: how one may sign in here, the person signed in, and the booth computer this is. */
  const whoAsks = (req: FastifyRequest, reply: FastifyReply): Partial<AuthMeRes> => {
    const p = req.principal?.kind === 'session' ? req.principal : undefined;
    let here: ReturnType<typeof whereFrom> | undefined;
    try {
      here = whereFrom(auth, cfg, req);
      if (here.booth) seenBooth(auth, req, reply, here.booth);
    } catch (e) {
      // ordo.db cannot be read for a moment: the PIN is offered, and typing it says what is wrong.
      ctx.log.warn({ err: (e as Error).message }, 'booth computers unreadable');
    }
    return {
      accounts: { google: !!cfg.accounts.google, pinHere: here?.pinCounts ?? true },
      ...(p?.person && p.until !== undefined
        ? { person: { ...p.person, until: new Date(p.until).toISOString(), keep: p.keep === true } }
        : {}),
      ...(here?.booth ? { boothComputer: meBooth(here.booth) } : {}),
    };
  };
  registerSignIn(route, ctx);
  route('GET', '/output/config', 'token', 'full', 'none', async (req): Promise<OutputConfigRes> => {
    const p = req.principal;
    if (p?.kind !== 'token') throw unauthorized();
    const res = ctx.outputConfig(p.outputId);
    if (!res) throw unauthorized();
    return res;
  });
  route('GET', '/live', 'live', 'full', 'booth', async () => ({ seq: live.state.seq, state: live.state }));
  // `edit` admits both session roles (an operate session satisfies it too); never output tokens.
  const startedFor = (req: FastifyRequest): LiveSummaryRes['started'] => {
    const s = live.aside.started;
    if (!s || s.playlistId !== live.state.resolved?.playlist.id) return undefined;
    const me = whoOf(req.principal, req.ip);
    const by = s.who?.booth?.name ?? s.who?.person;
    return {
      id: s.id,
      ...(s.at === undefined ? {} : { at: s.at }),
      ...(by ? { by: by.slice(0, 200) } : {}),
      here: !!s.who && (s.who.booth ? s.who.booth.id === me.booth?.id : s.who.session === me.session),
    };
  };
  route('GET', '/live/summary', 'decks', 'view', 'filtered', async (req): Promise<LiveSummaryRes> => {
    const locked = live.locks().presentations;
    if (mayBooth(req.viewer)) {
      const full = !isCapped(req.principal);
      return liveSummary(live.state, locked, { label: full, started: full ? startedFor(req) : undefined });
    }
    // Someone without Booth learns that a service runs and which of the decks they see are held by it, no more.
    const state = live.state;
    const seen = new Set(locked.size ? await ctx.seenOf(req.viewer, [...locked]) : []);
    return liveSummary(
      state,
      [...locked].filter((id) => seen.has(id)),
      { label: false, playlist: false },
    );
  });
  route('GET', '/cache/manifest', 'live', 'full', 'booth', async (): Promise<ManifestRes> => {
    const r = live.state.mode === 'live' ? live.state.resolved : undefined;
    return r ? { manifestId: r.manifestId, files: r.files, resolved: r } : null;
  });
  const submit = async (req: FastifyRequest, cmd: unknown, id: string | undefined) => {
    const c = validate(LiveCommand, cmd, 'event');
    try {
      return {
        seq: await live.submitQueued(c as never, { role: 'operate', id, who: whoOf(req.principal, req.ip) }),
      };
    } catch (e) {
      if (e instanceof LiveRejection) throw new HttpError(409, 'rejected', e.message);
      throw e;
    }
  };
  // Going live prepared beside the running service (design/29 M8): fetched and checked off the GO path.
  route('POST', LIVE_PREPARE_PATH, 'operate', 'full', 'booth', async (req): Promise<LivePrepareRes> => {
    const b = validate(LivePrepareReq, req.body);
    return live.prep.prepareWait(b.playlistId, {
      saved: b.saved,
      seen: b.seen,
      waitMs: LIVE_PREPARE_WAIT_MS,
    });
  });
  route('POST', '/live/events', 'operate', 'full', 'booth', async (req) => {
    const body = (req.body ?? {}) as { event?: unknown };
    if (body && typeof body === 'object' && 'event' in body) {
      const b = validate(LiveEventsBody, body);
      return submit(req, b.event, b.id);
    }
    return submit(req, body, undefined);
  });
  route('POST', '/live/alone', 'operate', 'full', 'booth', async (req) => {
    const { name, ...b } = validate(AloneBody, req.body ?? {});
    ctx.setAlone?.(name === undefined ? undefined : { ...b, name });
    return { ok: true };
  });
  route('POST', '/actions', 'operate', 'full', 'booth', async (req) => {
    const a = validate(ActionBody, req.body);
    const ev = actionToEvent(live.state, a, live.now() + 33, {
      messagePresets: live.messagePresets(),
      newId,
    });
    if (!ev) return { seq: live.state.seq, ignored: true };
    return submit(req, ev, `action:${a.id}`);
  });
  route('GET', '/health', 'public', 'view', 'none', async () => ({
    ok: true,
    version: APP_VERSION,
    uptimeS: Math.round(process.uptime()),
    seq: live.state.seq,
    mode: live.state.mode,
    // Whether the hub makes use of pictures of heavy slides ('on' | 'off': a state, no tool and no version).
    prerender: ctx.cfg.prerender.on ? 'on' : 'off',
    // ADR 0019: false while the live state could not be saved (the disk is full) and the service runs in memory.
    liveSaved: live.storage().ok,
    ...ctx.healthExtra?.(),
  }));
}
