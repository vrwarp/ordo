/** First setup, PINs and the library snapshot. Library process. */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { DEVICE_COOKIE } from './auth.ts';
import { logLater, OPEN_BODY_LIMIT, setCookies } from './booth.ts';
import { badRequest, HttpError } from './errors.ts';
import { validate } from './validate.ts';
import type { LibraryKit } from './libraryKit.ts';
import { appOf, roomFor, routeFn, sessionRole, type LibraryApiCtx } from './routeKit.ts';

// ---- request bodies (design/25): strict at the top level (unknown keys are refused) and bounded ----
const SetupBody = z.object({ operatePin: z.string().max(64), editPin: z.string().max(64) }).strict();
const PinsBody = z
  .object({ operatePin: z.string().max(64).optional(), editPin: z.string().max(64).optional() })
  .strict();

export function registerLibraryBasics(app: FastifyInstance, hub: LibraryApiCtx, kit: LibraryKit): void {
  const { lib, auth, cfg } = hub;
  const route = routeFn(app, { paced: true });
  const { sharing, pairing } = kit;

  route(
    'POST',
    '/auth/setup',
    'public',
    'full',
    'none',
    async (req, reply) => {
      if (!auth.setupRequired()) throw new HttpError(409, 'already_setup', 'PINs are already set.');
      auth.checkRate(req.ip);
      const b = validate(SetupBody, req.body);
      const o = { ua: req.headers['user-agent'] ?? '', remember: false, device: req.cookies[DEVICE_COOKIE] };
      const s = await auth.setup(b.operatePin, b.editPin, () => auth.openSession('operate', o));
      hub.log.warn({ ip: req.ip }, 'first-run setup: PINs set');
      setCookies(req, reply, s.cookies);
      return { role: 'operate' };
    },
    { bodyLimit: OPEN_BODY_LIMIT },
  );

  route('PUT', '/auth/pins', 'operate', 'full', 'none', async (req) => {
    const b = validate(PinsBody, req.body);
    const keep = req.principal?.kind === 'session' ? req.principal.sessionId : undefined;
    if (b.operatePin) await auth.changePin('operate', b.operatePin, keep);
    if (b.editPin) {
      await auth.changePin('edit', b.editPin, keep);
      // As it ends every phone: links to a deck are doors the edit PIN opened (ADR 0022).
      sharing.endAllLinks();
      pairing.endOfPins();
    }
    const about = [b.operatePin && 'booth PIN', b.editPin && 'edit PIN'].filter(Boolean).join(' and ');
    if (about) logLater(auth, cfg, { by: req.principal, what: 'pin_changed', about, ip: req.ip });
    return { ok: true };
  });

  // `?since=<seq>` answers with deltas when the change log still covers that seq, else the full snapshot.
  route('GET', '/library/snapshot', 'decks', 'view', 'filtered', async (req) => {
    const opts = {
      withTokens: sessionRole(req.principal) === 'operate',
      viewer: req.viewer,
      app: appOf(req),
      room: roomFor(lib, req.raw),
    };
    const since = (req.query as Record<string, unknown>).since;
    if (typeof since === 'string' && since !== '') {
      const n = Number(since);
      if (!Number.isInteger(n) || n < 0) throw badRequest('since must be a non-negative integer');
      const delta = lib.changesSince(n, opts);
      if (delta) return delta;
    }
    return lib.snapshot(opts);
  });
}
