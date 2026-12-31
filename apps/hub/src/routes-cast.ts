/** A deck on a TV over Google Cast (design/46). Library process. */
import { Readable } from 'node:stream';
import { CAST_LOOP_MAX, CAST_PICTURE_MAX, HEADER_CAST } from '@ordo/protocol/cast.ts';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { OPEN_BODY_LIMIT, setGuestCookie } from './booth.ts';
import { badRequest, notFound } from './errors.ts';
import { emojiFont } from './fonts/emoji.ts';
import { sendBytes, sendStored } from './send.ts';
import { validate } from './validate.ts';
import type { LibraryKit } from './libraryKit.ts';
import { readAll } from './multipart.ts';
import { params, routeFn, type LibraryApiCtx } from './routeKit.ts';

export function registerCastRoutes(app: FastifyInstance, hub: LibraryApiCtx, kit: LibraryKit): void {
  const { lib } = hub;
  const route = routeFn(app, { paced: true });
  const { deckOf } = kit;
  const { casting } = kit.doors;

  // `/casting` is the laptop's side; `/cast` the TV's, which anyone may ask (proxy.ts OPEN_GROUP).
  const CAST_COOKIE = 'ordo_cast';
  const castKey = (req: FastifyRequest) => {
    const k = req.headers[HEADER_CAST];
    return typeof k === 'string' ? k : undefined;
  };
  route(
    'POST',
    '/presentations/:id/cast',
    'decks',
    'light',
    { of: 'presentation', need: 'view' },
    async (req, reply) => {
      const { rev } = validate(z.object({ rev: z.number().int().min(0).optional() }).strict(), req.body);
      const id = deckOf(req);
      const now = lib.presentations.must(id).rev;
      // A show may be of an older version; those are for who may edit the deck, as in its history.
      const older = rev !== undefined && rev < now && lib.access.may(req.viewer, 'presentation', id, 'edit');
      return reply
        .code(201)
        .send(casting.create(id, older ? rev : now, req.viewer.kind === 'person' ? req.viewer.id : ''));
    },
  );
  route(
    'PUT',
    '/casting/:id/pictures/:name',
    'decks',
    'light',
    'none',
    async (req, reply) => {
      const { id, name } = params(req) as { id: string; name: string };
      casting.mayPut(id, castKey(req), name);
      if (!(req.body instanceof Readable)) throw badRequest('Send the picture as a PNG or a JPEG.');
      casting.put(id, castKey(req), name, await readAll(req.body, CAST_PICTURE_MAX));
      return reply.code(204).send();
    },
    { bodyLimit: CAST_PICTURE_MAX },
  );
  route('GET', '/casting/:id/loops/:name', 'decks', 'light', 'none', async (req) => {
    const { id, name } = params(req) as { id: string; name: string };
    return { have: casting.hasLoop(id, castKey(req), name) };
  });
  route(
    'PUT',
    '/casting/:id/loops/:name',
    'decks',
    'light',
    'none',
    async (req, reply) => {
      const { id, name } = params(req) as { id: string; name: string };
      casting.mayPut(id, castKey(req), name);
      if (!(req.body instanceof Readable)) throw badRequest('Send the background as an MP4.');
      casting.putLoop(id, castKey(req), name, await readAll(req.body, CAST_LOOP_MAX));
      return reply.code(204).send();
    },
    { bodyLimit: CAST_LOOP_MAX },
  );
  route('DELETE', '/casting/:id', 'decks', 'light', 'none', async (req, reply) => {
    casting.end(params(req).id!, castKey(req));
    return reply.code(204).send();
  });
  route(
    'POST',
    '/cast/:id/open',
    'public',
    'view',
    'link',
    async (req, reply) => {
      const { secret } = validate(z.object({ secret: z.string().max(120) }).strict(), req.body);
      const id = params(req).id!;
      const left = casting.check(id, secret);
      setGuestCookie(req, reply, CAST_COOKIE, secret, {
        path: `/cast/${encodeURIComponent(id)}`,
        leftMs: left,
      });
      return reply.code(204).send();
    },
    { bodyLimit: OPEN_BODY_LIMIT },
  );
  route('GET', '/cast/:id/pictures/:name', 'public', 'view', 'link', async (req, reply) => {
    const { id, name } = params(req) as { id: string; name: string };
    const p = casting.picture(id, req.cookies[CAST_COOKIE], name);
    if (!p) throw notFound();
    // The TV's page holds what it needs; nothing of a show is left on the TV.
    reply.header('Cache-Control', 'no-store');
    return reply.type(p.mime).send(p.bytes);
  });
  route('GET', '/cast/:id/loops/:name', 'public', 'view', 'link', async (req, reply) => {
    const { id, name } = params(req) as { id: string; name: string };
    const l = casting.loopFor(id, req.cookies[CAST_COOKIE], name);
    if (!l) throw notFound();
    reply.header('Cache-Control', 'no-store');
    return sendBytes(req, reply, l, 'video/mp4');
  });
  const castRev = (req: FastifyRequest) =>
    validate(z.object({ rev: z.coerce.number().int() }), req.query).rev;
  route('GET', '/cast/:id/slides/:slide', 'public', 'view', 'link', async (req, reply) => {
    const { id, slide } = params(req) as { id: string; slide: string };
    const s = casting.slide(id, req.cookies[CAST_COOKIE], slide, castRev(req));
    if (!s) throw notFound();
    reply.header('Cache-Control', 'no-store');
    return s;
  });
  route('GET', '/cast/:id/fonts', 'public', 'view', 'link', async (req, reply) => {
    const fonts = casting.fonts(params(req).id!, req.cookies[CAST_COOKIE], castRev(req));
    if (!fonts) throw notFound();
    reply.header('Cache-Control', 'no-store');
    return fonts;
  });
  route('GET', '/cast/:id/emoji', 'public', 'view', 'link', async (req, reply) => {
    casting.check(params(req).id!, req.cookies[CAST_COOKIE]);
    const { of } = validate(z.object({ of: z.string().min(1).max(2000) }), req.query);
    reply.header('Cache-Control', 'no-store');
    return reply.type('font/ttf').send(await emojiFont(of));
  });
  route('GET', '/cast/:id/files/:hash', 'public', 'view', 'link', async (req, reply) => {
    const hash = params(req).hash!;
    const f = casting.file(params(req).id!, req.cookies[CAST_COOKIE], hash);
    if (!f) throw notFound();
    return sendStored(req, reply, hub.store.abs(f.path), f, 'no-store');
  });
}
