/**
 * Owners and shares of decks and folders, and handing over a person’s files (design/34 §4.2, §4.4). Library process.
 */
import {
  ACCOUNT_CODES,
  ACCOUNT_ROUTES,
  type FileNews,
  FileNewsSeen,
  HandOverReq,
  type HandOverRes,
  type MoveEffect,
  MoveReq,
  type MoveRes,
  type TrashRow,
  type OwnDeckRow,
  OwnerReq,
  ShareReq,
  type SharesRes,
  type ShareTargets,
} from '@ordo/protocol';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { mayBooth, mayDecks } from './access.ts';
import { forbidden, HttpError, locked } from './errors.ts';
import { newsSeen } from './filenews.ts';
import { Places } from './places.ts';
import { type LibraryApiCtx, routeFn } from './routes.ts';
import { type Asker, type Shared, Shares } from './shares.ts';
import { Trash } from './trash.ts';
import { validate } from './validate.ts';

const MoveQuery = z.object({
  to: z.string().max(200).optional(),
  folder: z.string().max(200).optional(),
  place: z.string().max(200).optional(),
});

export function registerShareRoutes(app: FastifyInstance, ctx: LibraryApiCtx): void {
  const route = routeFn(app, { paced: true });
  const places = new Places(ctx.lib);
  const shares = new Shares(ctx.lib, places);
  const trash = new Trash(ctx);
  const free = (decks: readonly string[]) => {
    const held = ctx.live.locks().presentations;
    if (decks.some((d) => held.has(d)))
      throw locked('This presentation is in the live playlist and is locked until the service ends');
  };
  const idOf = (req: FastifyRequest) => (req.params as { id: string }).id;
  /** Who asks. A hub without accounts has nobody to share with. */
  const asker = (req: FastifyRequest): Asker => {
    if (!ctx.cfg.accounts.on)
      throw new HttpError(
        404,
        ACCOUNT_CODES.accountsOff,
        'This hub has no accounts, so there is nobody to share with.',
      );
    return { viewer: req.viewer, principal: req.principal, ip: req.ip };
  };

  for (const [path, kind] of [
    ['presentations', 'presentation'],
    ['folders', 'folder'],
  ] as const satisfies readonly (readonly [string, Shared])[]) {
    route(
      'GET',
      `/${path}/:id/shares`,
      'decks',
      'light',
      { of: kind, need: 'view' },
      async (req): Promise<SharesRes> => shares.read(asker(req).viewer, kind, idOf(req)),
    );
    route(
      'PUT',
      `/${path}/:id/shares`,
      'decks',
      'full',
      { of: kind, need: 'view' },
      async (req): Promise<SharesRes> => {
        const by = asker(req);
        return shares.put(by, kind, idOf(req), validate(ShareReq, req.body));
      },
    );
    // An admin hands over what they may not open, so the handler asks the rule itself.
    route('PUT', `/${path}/:id/owner`, 'decks', 'full', 'filtered', async (req): Promise<SharesRes> => {
      const by = asker(req);
      return shares.setOwner(by, kind, idOf(req), validate(OwnerReq, req.body).to);
    });
    route(
      'GET',
      `/${path}/:id/move`,
      'decks',
      'full',
      { of: kind, need: 'edit' },
      async (req): Promise<MoveEffect> => {
        const { viewer } = asker(req);
        const q = validate(MoveQuery, req.query, 'query');
        const folder = q.folder || q.to || undefined;
        return shares.moveEffect(viewer, kind, idOf(req), {
          ...(folder ? { folder } : {}),
          ...(q.place ? { place: q.place } : {}),
        });
      },
    );
    route(
      'POST',
      `/${path}/:id/move`,
      'decks',
      'full',
      { of: kind, need: 'edit' },
      async (req): Promise<MoveRes> => {
        const by = asker(req);
        const to = validate(MoveReq, req.body);
        if (kind === 'presentation') free([idOf(req)]);
        const { undo, changes } = places.move(by, kind, idOf(req), to);
        ctx.lib.emit(changes);
        return { undo };
      },
    );
  }

  route('POST', `${ACCOUNT_ROUTES.moves}/:id/undo`, 'decks', 'full', 'filtered', async (req, reply) => {
    const { decks, run } = places.undo(asker(req), idOf(req));
    free(decks);
    ctx.lib.emit(run());
    return reply.code(204).send();
  });

  // The trash: `Trash` asks the rule of each entry, and one the caller may not know of is not there.
  route(
    'GET',
    ACCOUNT_ROUTES.trash,
    'decks',
    'view',
    'filtered',
    async (req): Promise<TrashRow[]> => trash.list(asker(req).viewer),
  );
  route(
    'POST',
    `${ACCOUNT_ROUTES.trash}/:id/restore`,
    'decks',
    'full',
    'filtered',
    async (req) => trash.restore(asker(req), idOf(req)).row,
  );
  route('DELETE', `${ACCOUNT_ROUTES.trash}/:id`, 'decks', 'full', 'filtered', async (req, reply) => {
    await trash.purge(asker(req), idOf(req));
    return reply.code(204).send();
  });

  // Names and addresses: for people signed in, never for a PIN. Someone with Booth only shares the church's decks.
  route('GET', ACCOUNT_ROUTES.shareTargets, 'person', 'full', 'none', async (req): Promise<ShareTargets> => {
    const { viewer } = asker(req);
    if (!mayDecks(viewer) && !mayBooth(viewer)) throw forbidden();
    return shares.targets();
  });

  route(
    'GET',
    ACCOUNT_ROUTES.ownDecks,
    'edit',
    'full',
    'filtered',
    async (req): Promise<OwnDeckRow[]> => shares.mine(asker(req).viewer),
  );
  route(
    'GET',
    ACCOUNT_ROUTES.fileNews,
    'decks',
    'light',
    'filtered',
    async (req): Promise<FileNews[]> =>
      shares.news(
        asker(req).viewer,
        req.principal?.kind === 'session' && (req.principal.cap ?? 'full') === 'full',
      ),
  );
  route('POST', ACCOUNT_ROUTES.fileNews, 'decks', 'light', 'filtered', async (req, reply) => {
    const { viewer } = asker(req);
    const seen = validate(FileNewsSeen, req.body);
    if (viewer.kind === 'person') newsSeen(ctx.lib.db, viewer, seen);
    return reply.code(204).send();
  });

  route(
    'POST',
    `${ACCOUNT_ROUTES.people}/:id/hand-over`,
    'admin',
    'full',
    'none',
    async (req): Promise<HandOverRes> => {
      const by = asker(req);
      return shares.handOver(by, idOf(req), validate(HandOverReq, req.body).to);
    },
  );
}
