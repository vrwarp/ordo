/** Playlists, their folders and versions, and past services. Library process. */
import { LiveFixes, newId, Playlist, copiedPlaylist } from '@ordo/domain';
import { HeldService, type LeftOutRes, type PlaylistRestoreRes, type ServiceFixesRes } from '@ordo/protocol';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { playlistRefusal } from './capfields.ts';
import { writeTx } from './db.ts';
import { badRequest, conflict, gone, notFound } from './errors.ts';
import { FolderSchema } from './library.ts';
import { checkPlaylist, playlistCheck, savedByName, itemStillThere } from './enforce.ts';
import { pastService, pastServices, playlistOfService } from './pastservices.ts';
import { nameOf as personOf, whoOf } from './liveaside.ts';
import { namedIn, writeServiceCopy } from './services.ts';
import { saveLiveFixes } from './livefixes.ts';
import { validate } from './validate.ts';
import type { LibraryKit } from './libraryKit.ts';
import { Meta, params, refuseFields, roomFor, routeFn, type LibraryApiCtx } from './routeKit.ts';

const PlaylistBody = Playlist.strict();
const PlaylistCopyBody = Playlist.pick({ name: true, serviceDate: true, serviceTime: true }).strict();
const PlaylistFolderBody = FolderSchema.extend(Meta)
  .extend({ name: z.string().trim().min(1).max(200) })
  .strict()
  .transform(({ createdAt: _c, updatedAt: _u, ...f }) => f);

export function registerPlaylistRoutes(app: FastifyInstance, hub: LibraryApiCtx, kit: LibraryKit): void {
  const { lib, cfg } = hub;
  const route = routeFn(app, { paced: true });
  const { askedOf, by, taken, changeOf, takenBefore, atLeast, fromTrash, drafts, trash, room } = kit;

  // playlists
  route('GET', '/services/:id/left-out', 'operate', 'full', 'booth', async (req): Promise<LeftOutRes> => {
    const r = await lib.services.ended(params(req).id!, 8000);
    if (!r) throw notFound('This service');
    return { done: r.endedAt !== undefined, leftOut: r.leftOut };
  });
  route('GET', '/playlists', 'edit', 'view', 'booth', async () => lib.playlists.list());
  route('GET', '/playlists/:id', 'edit', 'view', 'booth', async (req) => lib.playlists.must(params(req).id!));
  // The items Go live will leave out, and why: Booth is not told of a deck that is taken out of it (design/34 §4.4).
  route('GET', '/playlists/:id/check', 'edit', 'view', 'booth', async (req) =>
    playlistCheck(lib, req.viewer, lib.playlists.must(params(req).id!), drafts),
  );
  route('POST', '/playlists', 'edit', 'light', 'filtered', async (req, reply) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const p = validate(PlaylistBody, { ...body, id: body.id || newId(), rev: 1 });
    const again = takenBefore(req, 'playlist');
    if (again) return lib.playlists.must(again);
    const back = fromTrash(req, 'playlist', p.id);
    if (!back && lib.playlists.get(p.id)) throw conflict('This playlist already exists');
    refuseFields(req, () => playlistRefusal(undefined, p));
    checkPlaylist(lib, req.viewer, p);
    const saved = writeTx(lib.db, () => {
      const made = back
        ? lib.playlists.update(p.id, p, undefined, by(req), atLeast(req))
        : lib.playlists.insert(p, by(req), atLeast(req));
      taken.add('playlist', changeOf(req), made.id);
      return made;
    });
    lib.emit([{ kind: 'playlist', id: saved.id, rev: saved.rev, entity: saved }]);
    return reply.code(201).send(saved);
  });
  route('PUT', '/playlists/:id', 'edit', 'light', 'filtered', async (req) => {
    const id = params(req).id!;
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (typeof body.rev !== 'number') throw badRequest('rev is required');
    const next = validate(PlaylistBody, { ...body, id });
    const { rev } = body;
    if (takenBefore(req, 'playlist') === id) return lib.playlists.must(id);
    askedOf(req, lib.playlists.rev(id), 'This playlist');
    refuseFields(req, () => {
      const stored = lib.playlists.get(id);
      return stored && stored.rev === body.rev ? playlistRefusal(stored, next) : undefined;
    });
    checkPlaylist(lib, req.viewer, next);
    const saved = writeTx(lib.db, () => {
      const made = lib.playlists.update(id, next, rev, by(req), atLeast(req));
      taken.add('playlist', changeOf(req), id);
      return made;
    });
    lib.emit([{ kind: 'playlist', id, rev: saved.rev, entity: saved }]);
    return saved;
  });
  route('GET', '/playlists/:id/revisions', 'edit', 'light', 'booth', async (req) => {
    const id = params(req).id!;
    lib.playlists.mustExist(id);
    return savedByName(req.viewer, lib.playlistHistory.list(id));
  });
  route('GET', '/playlists/:id/revisions/:rev', 'edit', 'light', 'booth', async (req) => {
    const id = params(req).id!;
    lib.playlists.mustExist(id);
    return lib.playlistHistory.revision(id, Number(params(req).rev));
  });
  // The version goes back without the items whose deck or file is not there any more: Go live would stop at them.
  route('POST', '/playlists/:id/restore/:rev', 'edit', 'light', 'filtered', async (req) => {
    const id = params(req).id!;
    const { saved, leftOut } = writeTx(lib.db, () => {
      const cur = lib.playlists.must(id);
      const old = lib.playlistHistory.revision(id, Number(params(req).rev));
      const back = old.items.map((it) => itemStillThere(lib, it, cur));
      const items = back.flatMap((x) => (x.item ? [x.item] : []));
      const next = { ...old, items };
      refuseFields(req, () => playlistRefusal(cur, next));
      checkPlaylist(lib, req.viewer, next);
      lib.playlistHistory.close(id);
      const saved = lib.playlists.update(id, next, cur.rev, by(req));
      lib.playlistHistory.close(id);
      return { saved, leftOut: back.reduce((n, x) => n + x.gone, 0) };
    });
    lib.emit([{ kind: 'playlist', id, rev: saved.rev, entity: saved }]);
    return { playlist: saved, leftOut } satisfies PlaylistRestoreRes;
  });
  // A service that ended on the operator's PC while the hub was away: what was changed in it. The hub does this itself for
  // the services it runs (`LiveService.keepFixes`).
  route('POST', '/service-fixes', 'operate', 'full', 'booth', async (req) => {
    const fixes = validate(LiveFixes, req.body);
    const { left = [] } = await saveLiveFixes(hub, {
      fixes,
      viewer: req.viewer,
      savedBy: by(req),
      ...(fixes.service ? { service: fixes.service } : {}),
    });
    return { left } satisfies ServiceFixesRes;
  });
  /** How long the end of a service that this hub took part in may take to be told. */
  const HELD_END_MS = 5000;
  // The services this hub ran (design/39 step 3).
  route('GET', '/services', 'edit', 'full', 'booth', async () => pastServices(lib));
  // One that a computer ran by itself, once it is back: what the hub keeps of its own.
  route('POST', '/services', 'operate', 'full', 'booth', async (req, reply) => {
    await room(req);
    const { id, startedAt, endedAt, copy } = validate(HeldService, req.body);
    // Its end may still be on its way here from the screens' side.
    const now = await lib.services.ended(id, HELD_END_MS);
    if (now && now.endedAt === undefined) return reply.code(204).send();
    const json = JSON.stringify(copy);
    const { files, decks } = namedIn(copy, json);
    lib.services.held(
      {
        t: 'start',
        id,
        room: roomFor(lib, req.raw),
        at: startedAt,
        by: personOf(whoOf(req.principal, req.ip)),
        playlist: { id: copy.playlist.id, rev: copy.playlist.rev, name: copy.playlist.name.slice(0, 500) },
        decks,
        files: files.filter((h) => !!lib.files.getFile(h)),
      },
      Math.min(Math.max(startedAt, endedAt), Date.now()),
    );
    await writeServiceCopy(cfg.dataDir, id, Buffer.from(json));
    return reply.code(204).send();
  });
  route('GET', '/services/:id', 'edit', 'full', 'booth', async (req) =>
    pastService(lib, cfg.dataDir, params(req).id!),
  );
  route('POST', '/services/:id/playlist', 'edit', 'full', 'booth', async (req, reply) => {
    const id = params(req).id!;
    const { asItWas } = validate(z.object({ asItWas: z.boolean() }).strict(), req.body);
    const copy = await pastService(lib, cfg.dataDir, id);
    const made = playlistOfService(lib, copy, {
      startedAt: lib.services.get(id)!.startedAt,
      asItWas,
      by: by(req),
      check: (p) => checkPlaylist(lib, req.viewer, p),
    });
    return reply.code(201).send(made);
  });
  // The same items for another day. The hub copies them, so a phone, which may not make a timer or an action, can too.
  route('POST', '/playlists/:id/copy', 'edit', 'light', 'filtered', async (req, reply) => {
    const to = validate(PlaylistCopyBody, req.body ?? {});
    const p = copiedPlaylist(lib.playlists.must(params(req).id!), to);
    checkPlaylist(lib, req.viewer, p);
    const saved = lib.playlists.insert(p, by(req));
    lib.emit([{ kind: 'playlist', id: saved.id, rev: saved.rev, entity: saved }]);
    return reply.code(201).send(saved);
  });
  route('DELETE', '/playlists/:id', 'edit', 'full', 'booth', async (req, reply) => {
    const id = params(req).id!;
    if (!lib.playlists.has(id)) throw gone('playlist');
    trash.put(req, 'playlist', id);
    return reply.code(204).send();
  });

  // The folders playlists are in (design/40 §7). Not from a phone, which only looks.
  route('GET', '/playlist-folders', 'edit', 'view', 'booth', async () => lib.playlistFolders.list());
  route('POST', '/playlist-folders', 'edit', 'full', 'booth', async (req, reply) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const { rev: _r, ...f } = validate(PlaylistFolderBody, { ...body, id: body.id || newId() });
    return reply.code(201).send(lib.filing.create(f));
  });
  route('PUT', '/playlist-folders/:id', 'edit', 'full', 'booth', async (req) => {
    const id = params(req).id!;
    const { rev, ...f } = validate(PlaylistFolderBody, { ...((req.body ?? {}) as object), id });
    return lib.filing.update(id, f, rev);
  });
  route('DELETE', '/playlist-folders/:id', 'edit', 'full', 'booth', async (req, reply) => {
    lib.filing.remove(params(req).id!);
    return reply.code(204).send();
  });
  route('PUT', '/playlists/:id/folder', 'edit', 'full', 'booth', async (req) => {
    const { folderId } = validate(
      z.object({ folderId: z.string().min(1).max(200).nullable() }).strict(),
      req.body,
    );
    return lib.filing.file(params(req).id!, folderId ?? undefined);
  });
}
