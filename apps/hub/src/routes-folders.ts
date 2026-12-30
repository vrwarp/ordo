/** Folders of decks and media. Library process. */
import { newId } from '@ordo/domain';
import type { FastifyInstance } from 'fastify';
import { writeTx } from './db.ts';
import { gone } from './errors.ts';
import { FolderSchema } from './library.ts';
import { checkFolderMove, checkNewId } from './enforce.ts';
import { noteMove } from './filenews.ts';
import { validate } from './validate.ts';
import type { LibraryKit } from './libraryKit.ts';
import { Meta, params, routeFn, type LibraryApiCtx } from './routeKit.ts';

const FolderBody = FolderSchema.extend(Meta).strict();

export function registerFolderRoutes(app: FastifyInstance, hub: LibraryApiCtx, kit: LibraryKit): void {
  const { lib } = hub;
  const route = routeFn(app, { paced: true });
  const { trash, mine } = kit;

  // folders
  route('GET', '/folders', 'decks', 'view', 'filtered', async (req) =>
    mine(req, 'folder', lib.folders.list()),
  );
  route('POST', '/folders', 'decks', 'full', 'filtered', async (req, reply) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const f = validate(FolderBody, { ...body, id: body.id || newId() });
    checkNewId(lib, req.viewer, 'folder', f.id);
    if (f.parentId) lib.access.needFolder(req.viewer, f.parentId);
    const saved = lib.folders.insert(f);
    lib.emit([{ kind: 'folder', id: saved.id, rev: saved.rev, entity: saved }]);
    return reply.code(201).send(saved);
  });
  route('PUT', '/folders/:id', 'decks', 'full', { of: 'folder', need: 'edit' }, async (req) => {
    const id = params(req).id!;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const f = validate(FolderBody, { ...body, id });
    const rev = typeof body.rev === 'number' ? body.rev : undefined;
    // An older version answers its 409 first: someone else's move would look like this one's.
    if (rev === undefined || lib.folders.get(id)?.rev === rev)
      checkFolderMove(lib, req.viewer, id, f.parentId || undefined);
    const saved = writeTx(lib.db, () => {
      const from = lib.folders.get(id)?.parentId;
      const saved = lib.folders.update(id, f, rev);
      if (lib.access.on) noteMove(lib, req, { kind: 'folder', id }, from, saved.parentId);
      return saved;
    });
    lib.emit([{ kind: 'folder', id, rev: saved.rev, entity: saved }]);
    return saved;
  });
  route('DELETE', '/folders/:id', 'decks', 'full', { of: 'folder', need: 'manage' }, async (req, reply) => {
    const id = params(req).id!;
    if (lib.access.on) {
      lib.folders.mustExist(id);
      trash.put(req, 'folder', id);
      return reply.code(204).send();
    }
    if (!lib.folders.delete(id)) throw gone('folder');
    lib.emit([{ kind: 'folder', id, deleted: true }]);
    return reply.code(204).send();
  });
}
