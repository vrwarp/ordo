/** Themes and their versions. Library process. */
import { DEFAULT_THEME, newId, Theme } from '@ordo/domain';
import type { FastifyInstance } from 'fastify';
import { conflict, gone } from './errors.ts';
import { savedByName } from './enforce.ts';
import { validate } from './validate.ts';
import type { LibraryKit } from './libraryKit.ts';
import { Meta, params, routeFn, type LibraryApiCtx } from './routeKit.ts';

const ThemeBody = Theme.extend(Meta).strict();

export function registerThemeRoutes(app: FastifyInstance, hub: LibraryApiCtx, kit: LibraryKit): void {
  const { lib } = hub;
  const route = routeFn(app, { paced: true });
  const { by } = kit;

  // themes
  route('GET', '/themes', 'decks', 'view', 'none', async () => lib.themes.list());
  route('GET', '/themes/:id', 'decks', 'view', 'none', async (req) => lib.themes.must(params(req).id!));
  route('POST', '/themes', 'edit', 'full', 'none', async (req, reply) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const t = validate(ThemeBody, { ...body, id: body.id || newId() });
    if (lib.themes.get(t.id)) throw conflict('This theme already exists');
    const saved = lib.saveTheme(t, { create: true, by: by(req) });
    lib.emit([{ kind: 'theme', id: saved.id, rev: saved.rev, entity: saved }]);
    return reply.code(201).send(saved);
  });
  route('PUT', '/themes/:id', 'edit', 'full', 'none', async (req) => {
    const id = params(req).id!;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const saved = lib.saveTheme(validate(ThemeBody, { ...body, id }), {
      expectedRev: typeof body.rev === 'number' ? body.rev : undefined,
      by: by(req),
    });
    lib.emit([{ kind: 'theme', id, rev: saved.rev, entity: saved }]);
    return saved;
  });
  route('DELETE', '/themes/:id', 'edit', 'full', 'none', async (req, reply) => {
    const id = params(req).id!;
    if (id === DEFAULT_THEME.id) throw conflict('The default theme cannot be deleted');
    if (!lib.themes.delete(id)) throw gone('theme');
    lib.db.prepare(`DELETE FROM theme_revisions WHERE theme_id = ?`).run(id);
    lib.emit([{ kind: 'theme', id, deleted: true }]);
    return reply.code(204).send();
  });
  route('GET', '/themes/:id/revisions', 'edit', 'full', 'none', async (req) => {
    lib.themes.must(params(req).id!);
    return savedByName(req.viewer, lib.themeRevisions(params(req).id!));
  });
  route('GET', '/themes/:id/revisions/:rev', 'edit', 'full', 'none', async (req) =>
    lib.themeRevision(params(req).id!, Number(params(req).rev)),
  );
  route('POST', '/themes/:id/restore/:rev', 'edit', 'full', 'none', async (req) => {
    const id = params(req).id!;
    const saved = lib.restoreThemeRevision(id, Number(params(req).rev), by(req));
    lib.emit([{ kind: 'theme', id, rev: saved.rev, entity: saved }]);
    return saved;
  });
}
