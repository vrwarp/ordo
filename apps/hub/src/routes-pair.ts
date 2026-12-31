/** "Present on another computer": a deck opened elsewhere with a code (Bridge B5). Library process. */
import { API_PREFIX } from '@ordo/protocol';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { OPEN_BODY_LIMIT, setGuestCookie } from './booth.ts';
import { notFound } from './errors.ts';
import { sendStored } from './send.ts';
import { validate } from './validate.ts';
import type { LibraryKit } from './libraryKit.ts';
import { params, routeFn, type LibraryApiCtx } from './routeKit.ts';

const PairCreateBody = z
  .object({
    notes: z.boolean().optional(),
  })
  .strict();
const PairClaimBody = z
  .object({
    code: z.string().trim().min(6).max(12),
  })
  .strict();

export function registerPairRoutes(app: FastifyInstance, hub: LibraryApiCtx, kit: LibraryKit): void {
  const route = routeFn(app, { paced: true });
  const { pairing, deckOf } = kit;

  const PAIR_COOKIE = 'ordo_pair';
  route(
    'POST',
    '/presentations/:id/pair',
    'decks',
    'light',
    { of: 'presentation', need: 'view' },
    async (req, reply) => {
      const b = req.body && typeof req.body === 'object' ? validate(PairCreateBody, req.body) : {};
      const made = pairing.create(deckOf(req), b, req.viewer);
      return reply.code(201).send(made);
    },
  );
  route('GET', '/pair/active', 'decks', 'light', 'filtered', async (req) => {
    const deckId =
      typeof (req.query as Record<string, unknown>).deckId === 'string'
        ? String((req.query as Record<string, unknown>).deckId)
        : undefined;
    return pairing.listActive(req.viewer, deckId);
  });
  route('DELETE', '/pair/:id', 'decks', 'light', 'filtered', async (req, reply) => {
    pairing.revoke(params(req).id!, req.viewer);
    return reply.code(204).send();
  });
  route(
    'POST',
    '/pair/claim',
    'public',
    'view',
    'link',
    async (req, reply) => {
      const { code } = validate(PairClaimBody, req.body);
      const claimed = pairing.claim(code, req.ip);
      setGuestCookie(req, reply, PAIR_COOKIE, claimed.secret, {
        path: `/pair/${claimed.id}`,
        leftMs: claimed.expiresAt - Date.now(),
      });
      return { id: claimed.id, expiresAt: new Date(claimed.expiresAt).toISOString() };
    },
    { bodyLimit: OPEN_BODY_LIMIT },
  );
  // "End" on the room computer: its cookie is no good to whoever sits down there next.
  route('POST', '/pair/:id/end', 'public', 'view', 'link', async (req, reply) => {
    const id = params(req).id!;
    pairing.end(id, req.cookies[PAIR_COOKIE]);
    reply.clearCookie(PAIR_COOKIE, { path: `${API_PREFIX}/pair/${id}` });
    return reply.code(204).send();
  });
  const PAIR_SEND_LIMIT = 16 * 1024 * 1024;
  const abortOf = (req: { raw: { on(ev: 'close', fn: () => void): void; destroyed?: boolean } }) => {
    const ac = new AbortController();
    if (req.raw.destroyed) ac.abort();
    else req.raw.on('close', () => ac.abort());
    return ac.signal;
  };
  const afterOf = (req: { query: unknown }) => {
    const raw = Number((req.query as Record<string, unknown> | undefined)?.after ?? 0);
    return Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : 0;
  };
  const waitOf = (req: { query: unknown }) => {
    const raw = (req.query as Record<string, unknown> | undefined)?.wait;
    if (raw === undefined) return undefined;
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0 ? Math.min(25_000, Math.floor(n)) : undefined;
  };

  route(
    'POST',
    '/presentations/pair/:id/send',
    'decks',
    'light',
    'filtered',
    async (req, reply) => {
      pairing.sendToRoom(params(req).id!, req.viewer, req.body);
      return reply.code(204).send();
    },
    { bodyLimit: PAIR_SEND_LIMIT },
  );
  route('GET', '/presentations/pair/:id/inbox', 'decks', 'light', 'filtered', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    return pairing.pollForSpeaker(params(req).id!, req.viewer, afterOf(req), waitOf(req), abortOf(req));
  });
  route('GET', '/pair/:id/events', 'public', 'view', 'link', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    return pairing.pollForRoom(
      params(req).id!,
      req.cookies[PAIR_COOKIE],
      afterOf(req),
      waitOf(req),
      abortOf(req),
    );
  });
  route(
    'POST',
    '/pair/:id/reply',
    'public',
    'view',
    'link',
    async (req, reply) => {
      pairing.sendToSpeaker(params(req).id!, req.cookies[PAIR_COOKIE], req.body);
      return reply.code(204).send();
    },
    { bodyLimit: OPEN_BODY_LIMIT },
  );
  route('GET', '/pair/:id', 'public', 'view', 'link', async (req, reply) => {
    const v = pairing.view(params(req).id!, req.cookies[PAIR_COOKIE]);
    reply.header('Cache-Control', 'no-store');
    return reply.type('application/json; charset=utf-8').send(v.json);
  });
  route('GET', '/pair/:id/files/:hash', 'public', 'view', 'link', async (req, reply) => {
    const hash = params(req).hash!;
    const f = pairing.file(params(req).id!, req.cookies[PAIR_COOKIE], hash);
    if (!f) throw notFound();
    // The room computer is nobody's: its browser keeps none of the pictures.
    return sendStored(req, reply, hub.store.abs(f.path), f, 'no-store');
  });
}
