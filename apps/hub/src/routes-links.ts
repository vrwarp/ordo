/** Comments on a deck, and links to it for people without an account. Library process. */
import { Slide } from '@ordo/domain';
import { API_PREFIX } from '@ordo/protocol';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { cookieOpts, OPEN_BODY_LIMIT } from './booth.ts';
import { writeTx } from './db.ts';
import { HttpError, notFound } from './errors.ts';
import { onlyLooks } from './access.ts';
import { logAccess } from './accesslog.ts';
import { noteChange } from './filenews.ts';
import { LINK_DAYS_MAX } from './sharing.ts';
import { mediaMotion, movingOn } from './pptx/shared.ts';
import { replanOnSave } from './prerenderplan.ts';
import { isActiveMime, sendFile } from './send.ts';
import { validate } from './validate.ts';
import type { LibraryKit } from './libraryKit.ts';
import { EditingId, GUEST_SUBMIT_BODY_LIMIT, params, routeFn, type LibraryApiCtx } from './routeKit.ts';

/** Comments and links of a deck (design/31 W11). */
const CommentBody = z
  .object({
    slideId: EditingId,
    replyTo: EditingId.optional(),
    name: z.string().max(100).default(''),
    text: z.string().max(4000),
  })
  .strict();
const LinkBody = z
  .object({
    can: z.enum(['view', 'comment', 'edit']),
    notes: z.boolean(),
    days: z.number().int().min(1).max(LINK_DAYS_MAX),
  })
  .strict();
const GuestSlidePatchBody = z
  .object({
    guestName: z.string().trim().max(60).optional(),
    objects: Slide.shape.objects.optional(),
    notes: z.string().max(20_000).optional(),
    /** The version of the deck the page was shown. */
    rev: z.number().int().optional(),
  })
  .strict();

export function registerLinkRoutes(app: FastifyInstance, hub: LibraryApiCtx, kit: LibraryKit): void {
  const { lib } = hub;
  const route = routeFn(app, { paced: true });
  const { sharing, nameOf, userOf, deckOf } = kit;

  /** The deck's comments, like its notes, are not for someone who only looks at Booth. */
  const looks = (req: FastifyRequest) =>
    onlyLooks(req.viewer, lib.access.grants('presentation', params(req).id!));
  route(
    'GET',
    '/presentations/:id/comments',
    'decks',
    'view',
    { of: 'presentation', need: 'view' },
    async (req) => (looks(req) ? [] : sharing.comments(deckOf(req), userOf(req))),
  );
  route(
    'POST',
    '/presentations/:id/comments',
    'decks',
    'light',
    { of: 'presentation', need: 'view' },
    async (req) => {
      const b = validate(CommentBody, req.body);
      if (looks(req)) throw new HttpError(403, 'forbidden', 'You can look at this deck, not comment on it.');
      return sharing.comment(deckOf(req), { ...b, name: nameOf(req) ?? b.name }, undefined, userOf(req));
    },
  );
  route(
    'PUT',
    '/presentations/:id/comments/:comment',
    'decks',
    'light',
    { of: 'presentation', need: 'edit' },
    async (req) => {
      const b = validate(z.object({ resolved: z.boolean(), name: z.string().max(100) }).strict(), req.body);
      const name = nameOf(req) ?? b.name;
      return sharing.resolve(deckOf(req), params(req).comment!, b.resolved ? name : undefined, userOf(req));
    },
  );
  route(
    'DELETE',
    '/presentations/:id/comments/:comment',
    'decks',
    'full',
    { of: 'presentation', need: 'view' },
    async (req) => {
      const deck = deckOf(req);
      // Whoever may only look at the deck takes back their own words, nobody else's.
      if (!sharing.wrote(deck, params(req).comment!, userOf(req)))
        lib.access.need(req.viewer, 'presentation', deck, 'edit');
      return sharing.removeComment(deck, params(req).comment!, userOf(req));
    },
  );
  // Links to one deck (ADR 0022), made and ended by an editor.
  const linkTold = (req: FastifyRequest, link: string, was?: string, now?: string): boolean =>
    lib.access.on &&
    noteChange(lib.db, req.principal, { kind: 'presentation', id: deckOf(req) }, `link:${link}`, was, now);
  /** The deck again, for its owner's page: who has it is the same, what they are told is not. */
  const tellOwner = (deck: string): void => {
    const entity = lib.presentations.get(deck);
    if (entity) lib.emit([{ kind: 'presentation', id: deck, rev: entity.rev, entity }]);
  };
  route(
    'GET',
    '/presentations/:id/links',
    'decks',
    'full',
    { of: 'presentation', need: 'share' },
    async (req) => sharing.links(deckOf(req)),
  );
  route(
    'POST',
    '/presentations/:id/links',
    'decks',
    'full',
    { of: 'presentation', need: 'share' },
    async (req, reply) => {
      const b = validate(LinkBody, req.body);
      const { made, told } = writeTx(lib.db, () => {
        // With accounts, the history of access says who gave a deck to people without one: never which deck.
        if (lib.access.on) logAccess(lib.db, { by: req.principal, what: 'link', ip: req.ip });
        const made = sharing.createLink(deckOf(req), b, userOf(req));
        return { made, told: linkTold(req, made.id, undefined, made.can) };
      });
      if (told) tellOwner(deckOf(req));
      return reply.code(201).send(made);
    },
  );
  route(
    'DELETE',
    '/presentations/:id/links/:link',
    'decks',
    'full',
    { of: 'presentation', need: 'share' },
    async (req, reply) => {
      const q = req.query as Record<string, unknown>;
      const link = params(req).link!;
      const told = writeTx(lib.db, () => {
        const was = sharing.links(deckOf(req)).find((l) => l.id === link)?.can;
        if (!sharing.endLink(deckOf(req), link, { comments: q.comments === '1' })) return false;
        if (lib.access.on) logAccess(lib.db, { by: req.principal, what: 'link_ended', ip: req.ip });
        return linkTold(req, link, was);
      });
      if (told) tellOwner(deckOf(req));
      return reply.code(204).send();
    },
  );
  /*
   * What a link opens, without a PIN. The secret comes once, in a body (it is in the page's fragment, which no
   * browser sends), and then as a cookie for this link's own path: never in a URL, so never in a log. Each request
   * checks the link again, so ending one works at once.
   */
  const LINK_COOKIE = 'ordo_link';
  const linkIn = (req: FastifyRequest) => sharing.open(params(req).link!, req.cookies[LINK_COOKIE]);
  route(
    'POST',
    '/shared/:link/open',
    'public',
    'view',
    'link',
    async (req, reply) => {
      const { secret } = validate(z.object({ secret: z.string().max(100) }).strict(), req.body);
      const l = sharing.open(params(req).link!, secret);
      reply.setCookie(LINK_COOKIE, secret, {
        ...cookieOpts(req, Math.max(1, Math.floor((l.expires - Date.now()) / 1000))),
        sameSite: 'strict',
        path: `${API_PREFIX}/shared/${l.id}`,
      });
      return reply.code(204).send();
    },
    { bodyLimit: OPEN_BODY_LIMIT },
  );
  // `?rev=`: the deck the page has; 204 while it is still that one.
  route('GET', '/shared/:link', 'public', 'view', 'link', async (req, reply) => {
    const v = sharing.view(linkIn(req));
    reply.header('Cache-Control', 'no-store');
    if ((req.query as Record<string, unknown>).rev === String(v.deck.rev)) return reply.code(204).send();
    return reply.type('application/json; charset=utf-8').send(v.json);
  });
  route('GET', '/shared/:link/files/:hash', 'public', 'view', 'link', async (req, reply) => {
    const hash = params(req).hash!;
    const f = sharing.file(linkIn(req), hash);
    if (!f) throw notFound();
    return sendFile(req, reply, hub.store.abs(f.path), {
      mime: f.mime,
      etag: `"${hash}"`,
      cacheControl: 'private, max-age=3600',
      download: isActiveMime(f.mime),
    });
  });
  const commentLink = (req: FastifyRequest) => {
    const l = linkIn(req);
    if (l.can !== 'comment' && l.can !== 'edit')
      throw new HttpError(403, 'view_only', 'This link is view-only.');
    return l;
  };
  route('GET', '/shared/:link/comments', 'public', 'view', 'link', async (req) =>
    sharing.guestComments(commentLink(req)),
  );
  route(
    'POST',
    '/shared/:link/comments',
    'public',
    'view',
    'link',
    async (req) => {
      const l = commentLink(req);
      const b = validate(CommentBody, req.body);
      return sharing.guestComment(l, b);
    },
    { bodyLimit: OPEN_BODY_LIMIT },
  );
  // Phase 3 (Bridge B4): Scoped single-deck edit pass — saves one visible slide with Guest (<name>) attribution.
  route(
    'PUT',
    '/shared/:link/slides/:slideId',
    'public',
    'view',
    'link',
    async (req, reply) => {
      const l = linkIn(req);
      const b = validate(GuestSlidePatchBody, req.body);
      const v = sharing.guestSaveSlide(l, params(req).slideId!, b, b.guestName ?? 'Guest', (p) =>
        replanOnSave(p, { moving: movingOn(hub.cfg), isMotion: mediaMotion(lib) }),
      );
      return reply.type('application/json; charset=utf-8').send(v.json);
    },
    { bodyLimit: GUEST_SUBMIT_BODY_LIMIT },
  );
}
