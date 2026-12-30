/** Drop-off links: decks guests send in, and what becomes of them (Bridges B1 and B3). Library process. */
import { Readable } from 'node:stream';
import { Presentation } from '@ordo/domain';
import { API_PREFIX } from '@ordo/protocol';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { cookieOpts, OPEN_BODY_LIMIT } from './booth.ts';
import { badRequest } from './errors.ts';
import { GuestPictures, PICTURES_MAX } from './guestpictures.ts';
import { DROPOFF_DAYS_MAX, Dropoffs } from './dropoffs.ts';
import { sendFile } from './send.ts';
import { validate } from './validate.ts';
import type { LibraryKit } from './libraryKit.ts';
import { GUEST_SUBMIT_BODY_LIMIT, params, routeFn, type LibraryApiCtx } from './routeKit.ts';

const DropoffCreateBody = z
  .object({
    title: z.string().trim().min(1).max(120),
    days: z.number().int().min(1).max(DROPOFF_DAYS_MAX).optional(),
    targetBooth: z.boolean().optional(),
    folderId: z.string().max(200).optional(),
  })
  .strict();
const DropoffSubmitBody = z
  .object({
    guestName: z.string().trim().min(1).max(60),
    title: z.string().trim().min(1).max(160),
    sections: Presentation.shape.sections,
    receipt: z.string().max(120).optional(),
    pictures: z
      .array(
        z
          .object({
            id: z.string().min(1).max(200),
            hash: z.string().regex(/^[0-9a-f]{64}$/),
            name: z.string().max(300),
          })
          .strict(),
      )
      .max(PICTURES_MAX)
      .optional(),
  })
  .strict();
/** Where a piece of a guest's picture goes, and how long all of it is. */
const PicturePieceQuery = z.object({
  offset: z.coerce.number().int().min(0),
  bytes: z.coerce.number().int().min(1),
});

export function registerDropoffRoutes(app: FastifyInstance, hub: LibraryApiCtx, kit: LibraryKit): void {
  const { lib } = hub;
  const route = routeFn(app, { paced: true });
  const { by, room } = kit;
  const guestPictures = new GuestPictures(lib, hub.store);
  const dropoffs = new Dropoffs(lib, undefined, guestPictures);
  const sweepPictures = () =>
    void guestPictures.sweep().catch((err) => hub.log.warn({ err }, "guests' pictures were not cleared"));
  sweepPictures();

  const DROPOFF_COOKIE = 'ordo_dropoff';
  const dropoffIn = (req: FastifyRequest) => dropoffs.open(params(req).id!, req.cookies[DROPOFF_COOKIE]);

  route('GET', '/dropoffs', 'decks', 'full', 'filtered', async (req) => {
    const res = {
      links: dropoffs.listLinks(req.viewer),
      submissions: dropoffs.listSubmissions(req.viewer),
    };
    sweepPictures();
    return res;
  });
  route('POST', '/dropoffs', 'decks', 'full', 'filtered', async (req, reply) => {
    const b = validate(DropoffCreateBody, req.body);
    if (b.folderId) lib.access.needFolder(req.viewer, b.folderId);
    const p = req.principal?.kind === 'session' ? req.principal.person : undefined;
    const made = dropoffs.createLink(b, { id: p?.id, name: p?.name ?? 'Church team' });
    return reply.code(201).send(made);
  });
  route('DELETE', '/dropoffs/:id', 'decks', 'full', 'none', async (req, reply) => {
    dropoffs.revokeLink(params(req).id!);
    sweepPictures();
    return reply.code(204).send();
  });
  route('GET', '/dropoffs/submissions/:subId', 'decks', 'full', 'filtered', async (req) =>
    dropoffs.getSubmission(params(req).subId!, req.viewer),
  );
  // A picture of a deck that nobody accepted yet: never kept by the browser, and nothing but a picture.
  route(
    'GET',
    '/dropoffs/submissions/:subId/pictures/:hash',
    'decks',
    'full',
    'filtered',
    async (req, reply) => {
      const { subId, hash } = params(req);
      const f = dropoffs.picture(subId!, hash!);
      reply.header('X-Content-Type-Options', 'nosniff');
      return sendFile(req, reply, f.path, { mime: f.mime, etag: `"${hash}"`, cacheControl: 'no-store' });
    },
  );
  route('POST', '/dropoffs/submissions/:subId/accept', 'decks', 'full', 'filtered', async (req) => {
    await hub.disk.assertRoom(dropoffs.picturesBytes(params(req).subId!));
    const body =
      req.body && typeof req.body === 'object'
        ? validate(
            z
              .object({ shareWithBooth: z.boolean().optional(), rev: z.number().int().positive().optional() })
              .strict(),
            req.body,
          )
        : {};
    const p = req.principal?.kind === 'session' ? req.principal.person : undefined;
    return dropoffs.accept(
      params(req).subId!,
      {
        savedBy: p?.name ?? by(req),
        shareWithBooth: body.shareWithBooth,
        viewer: req.viewer,
        rev: body.rev,
      },
      hub.media,
    );
  });
  route('DELETE', '/dropoffs/submissions/:subId', 'decks', 'full', 'none', async (req, reply) => {
    const { rev } = validate(
      z.object({ rev: z.coerce.number().int().positive().optional() }),
      req.query ?? {},
    );
    dropoffs.dismissSubmission(params(req).subId!, rev);
    sweepPictures();
    return reply.code(204).send();
  });

  route(
    'POST',
    '/dropoff/:id/open',
    'public',
    'view',
    'link',
    async (req, reply) => {
      const { secret } = validate(z.object({ secret: z.string().max(120) }).strict(), req.body);
      const l = dropoffs.open(params(req).id!, secret);
      reply.setCookie(DROPOFF_COOKIE, secret, {
        ...cookieOpts(req, Math.max(1, Math.floor((l.expires - Date.now()) / 1000))),
        sameSite: 'strict',
        path: `${API_PREFIX}/dropoff/${l.id}`,
      });
      return reply.code(204).send();
    },
    { bodyLimit: OPEN_BODY_LIMIT },
  );
  route('GET', '/dropoff/:id', 'public', 'view', 'link', async (req, reply) => {
    const l = dropoffIn(req);
    reply.header('Cache-Control', 'no-store');
    return {
      id: l.id,
      title: l.title,
      sponsorName: l.sponsorName,
      targetBooth: l.targetBooth,
      expiresAt: l.expiresAt,
    };
  });
  route('PUT', '/dropoff/:id/pictures/:hash', 'public', 'view', 'link', async (req) => {
    await room(req);
    const l = dropoffIn(req);
    const at = validate(PicturePieceQuery, req.query);
    if (!(req.body instanceof Readable)) throw badRequest('A piece of a picture is needed.');
    return guestPictures.add(l.id, params(req).hash!, at, req.body);
  });
  route(
    'POST',
    '/dropoff/:id/submit',
    'public',
    'view',
    'link',
    async (req, reply) => {
      const l = dropoffIn(req);
      const b = validate(DropoffSubmitBody, req.body);
      const res = dropoffs.submit(l, b);
      return reply.code(201).send(res);
    },
    { bodyLimit: GUEST_SUBMIT_BODY_LIMIT },
  );
}
