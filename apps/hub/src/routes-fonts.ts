/** Fonts: uploaded, from Google, and matched. Library process. */
import { rm } from 'node:fs/promises';
import { FontMatchesReq, FONTS_LIVE_MESSAGE } from '@ordo/protocol';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { badRequest, gone, locked } from './errors.ts';
import { searchGoogleFonts } from './fonts/google.ts';
import { validate } from './validate.ts';
import type { LibraryKit } from './libraryKit.ts';
import { readMultipart } from './multipart.ts';
import { appOf, params, routeFn, type LibraryApiCtx } from './routeKit.ts';

export function registerFontRoutes(app: FastifyInstance, hub: LibraryApiCtx, kit: LibraryKit): void {
  const { lib, live } = hub;
  const route = routeFn(app, { paced: true });
  const { room } = kit;

  route('GET', '/fonts', 'decks', 'view', 'filtered', async (req) => {
    const decks = lib.access.visible(req.viewer, 'presentation', appOf(req));
    // A face a deck brought along is the deck's.
    return lib.fonts.listFonts().filter((f) => !decks || !f.scope || decks.has(f.scope));
  });
  route('POST', '/fonts/upload', 'decks', 'full', 'none', async (req, reply) => {
    await room(req);
    const { files, fields } = await readMultipart(hub, req, { limit: 50 * 1024 * 1024 });
    if (!files.length) throw badRequest('No font file in the upload');
    const out = [];
    try {
      for (let i = 0; i < files.length; i++) {
        const f = files[i]!;
        out.push(await hub.fonts.addUpload(f, f.filename, files.length === 1 ? fields : {}));
        files[i] = { ...f, path: '' };
      }
    } finally {
      await Promise.all(files.filter((f) => f.path).map((f) => rm(f.path, { force: true })));
    }
    return reply.code(201).send(out);
  });
  route('DELETE', '/fonts/:id', 'edit', 'full', 'none', async (req, reply) => {
    const deck = lib.fonts.getFont(params(req).id!)?.scope;
    if (deck && !lib.access.may(req.viewer, 'presentation', deck, 'view')) throw gone('font');
    if (!(await hub.fonts.remove(params(req).id!))) throw gone('font');
    return reply.code(204).send();
  });
  route('GET', '/fonts/google/search', 'decks', 'full', 'none', async (req) =>
    searchGoogleFonts(String((req.query as Record<string, unknown>).q ?? '').slice(0, 100)),
  );
  route('POST', '/fonts/google', 'decks', 'full', 'none', async (req, reply) => {
    await room(req);
    const b = validate(z.object({ family: z.string().min(1).max(100) }).strict(), req.body);
    return reply.code(202).send(hub.fonts.queueGoogle(b.family));
  });
  // Font matches (`@ordo/domain` standins.ts): text of a missing family changes on every screen, so not during a service.
  const assertFontsChangeable = () => {
    if (live.mode() === 'live') throw locked(FONTS_LIVE_MESSAGE);
  };
  route('POST', '/fonts/matches', 'edit', 'full', 'none', async (req, reply) => {
    assertFontsChangeable();
    await room(req);
    const b = validate(FontMatchesReq, req.body);
    return reply.code(202).send(hub.fonts.queueMatches(b.families));
  });
  route('DELETE', '/fonts/matches/:family', 'edit', 'full', 'none', async (req, reply) => {
    assertFontsChangeable();
    if (!(await hub.fonts.removeMatch(params(req).family!))) throw gone('font match');
    return reply.code(204).send();
  });
}
