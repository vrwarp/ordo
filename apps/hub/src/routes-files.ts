/** Stored files, slide files and pictures of heavy slides. Library process. */
import { rm } from 'node:fs/promises';
import type { Readable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { badRequest, HttpError, notFound } from './errors.ts';
import { PICTURE_SIZES } from './prerenders.ts';
import { mayBooth } from './access.ts';
import { PastFiles } from './pastservices.ts';
import { isActiveMime, sendFile } from './send.ts';
import { validate } from './validate.ts';
import type { LibraryKit } from './libraryKit.ts';
import { keepDeckFile, readMultipart } from './multipart.ts';
import { params, routeFn, sessionRole, type LibraryApiCtx } from './routeKit.ts';

/** A slide file part's body: 256 KiB of canonical JSON (`SLIDE_FILE_LIMITS.pageBytes`) and slack for whitespace. */
const SLIDE_PART_BODY_LIMIT = 256 * 1024 + 8 * 1024;

export function registerFileRoutes(app: FastifyInstance, hub: LibraryApiCtx, kit: LibraryKit): void {
  const { lib, cfg } = hub;
  const route = routeFn(app, { paced: true });
  const { room } = kit;

  /**
   * The files of a deck that was imported while the hub was away (design/42 §5): its PowerPoint and its shapes' outlines,
   * each named by what is in it. The deck that names them follows; until then nobody can open them.
   */
  route('POST', '/files/kept', 'decks', 'full', 'filtered', async (req, reply) => {
    await room(req);
    const { files } = await readMultipart(hub, req);
    const hashes: string[] = [];
    try {
      for (const f of files) {
        const hash = await keepDeckFile(hub.store, f);
        lib.access.uploaded(req.viewer, hash);
        hashes.push(hash);
      }
    } finally {
      await Promise.all(files.map((f) => rm(f.path, { force: true })));
    }
    return reply.code(201).send({ hashes });
  });
  route('POST', '/files/have', 'decks', 'light', 'filtered', async (req) => {
    const { hashes } = validate(
      z.object({ hashes: z.array(z.string().regex(/^[0-9a-f]{64}$/)).max(5000) }).strict(),
      req.body,
    );
    // One that they may not open is as good as none: they send theirs, which shows that they have it.
    return { have: hashes.filter((h) => !!lib.getFile(h) && lib.access.mayOpenFile(req.viewer, h)) };
  });
  const pastFiles = new PastFiles(lib, cfg.dataDir);
  route('GET', '/files/:hash', 'any', 'view', 'filtered', async (req, reply) => {
    const hash = params(req).hash!;
    if (!/^[0-9a-f]{64}$/.test(hash)) throw notFound();
    const f = lib.getFile(hash);
    // An output draws what the service shows it, whatever that is, and Booth sees what it draws, whatever was unshared
    // since. Anyone else opens what something in their sight names.
    const may =
      req.principal?.kind === 'token' ||
      (mayBooth(req.viewer) && hub.live.serves?.(hash) === true) ||
      lib.access.mayOpenFile(req.viewer, hash) ||
      (mayBooth(req.viewer) && (await pastFiles.shows(hash)));
    if (!f || !may) throw notFound();
    return sendFile(req, reply, hub.store.abs(f.path), {
      mime: f.mime,
      etag: `"${hash}"`,
      cacheControl: 'private, max-age=31536000, immutable',
      download: isActiveMime(f.mime),
    });
  });

  // A slide file's page or head (design/29 §1.3): canonical JSON, at most 256 KiB a page, checked in the CPU pool.
  // Pages first, then the head; the hub names a part by what it stores and refuses a name that differs.
  route(
    'PUT',
    '/files/slide/:hash',
    'decks',
    'full',
    'filtered',
    async (req, reply) => {
      await room(req);
      const hash = params(req).hash!;
      if (!/^[0-9a-f]{64}$/.test(hash)) throw badRequest('The name is the SHA-256 of the part', 'bad_name');
      const body = req.body;
      if (!body || typeof body !== 'object' || Array.isArray(body))
        throw badRequest('Send a slide page or head as JSON', 'bad_page');
      const isHead = Array.isArray((body as { pages?: unknown }).pages);
      const out = isHead
        ? await hub.slideFiles.putHead(hash, body, req.viewer)
        : await hub.slideFiles.putPage(hash, body, req.viewer);
      return reply.code(out.status).send({
        hash: out.hash,
        bytes: out.bytes,
        ...(out.count !== undefined ? { count: out.count } : {}),
      });
    },
    { bodyLimit: SLIDE_PART_BODY_LIMIT },
  );

  // The pictures of pre-rendered slides (design/29 §1.3): a cache the screens can do without, so never an edit:
  // accepted for a locked presentation too, paused for the others while a service is live.
  const KEY_RE = /^[0-9a-f]{64}$/;
  route(
    'PUT',
    '/presentations/:id/prerenders/:key',
    'decks',
    'full',
    { of: 'presentation', need: 'edit' },
    async (req, reply) => {
      await room(req);
      const { id, key } = params(req);
      const q = req.query as Record<string, unknown>;
      const body = req.body as Readable | undefined;
      if (!body || typeof body.pipe !== 'function')
        throw badRequest('Send the image as image/png or image/webp.', 'bad_picture');
      const madeBy = typeof q.madeBy === 'string' && q.madeBy ? q.madeBy.slice(0, 120) : undefined;
      try {
        const out = await hub.prerenders.put(id!, KEY_RE.test(key!) ? key! : '', Number(q.size), body, {
          role: sessionRole(req.principal) ?? 'edit',
          madeBy,
          still: () => void req.askAgain(),
          // The optional kind of the picture (hook H4): 'slide' is the only one yet; any other value is refused 400.
          kind: typeof q.kind === 'string' ? q.kind : undefined,
        });
        return reply.code(out.status).send(out.body);
      } catch (e) {
        // A body refused part-way (past 32 MiB) leaves unread bytes on the connection: close it with the answer, or
        // the next request on it is read as the rest of the body.
        if (e instanceof HttpError && e.status === 413) reply.header('Connection', 'close');
        throw e;
      }
    },
  );
  route(
    'GET',
    '/presentations/:id/prerenders',
    'decks',
    'full',
    { of: 'presentation', need: 'view' },
    async (req) => hub.prerenders.list(params(req).id!),
  );
  route(
    'DELETE',
    '/presentations/:id/prerenders/:key',
    'decks',
    'full',
    { of: 'presentation', need: 'edit' },
    async (req, reply) => {
      const { id, key } = params(req);
      // validated before the lock check, so a malformed call is 400 in both modes (`size=abc` deleted nothing and said 204)
      if (!KEY_RE.test(key!)) throw badRequest('key is 64 hex characters', 'bad_key');
      const raw = (req.query as Record<string, unknown>).size;
      const size = raw === undefined ? undefined : Number(raw);
      if (size !== undefined && !PICTURE_SIZES[size])
        throw badRequest('size is 3840, 1920 or 640', 'bad_size');
      await hub.prerenders.remove(id!, key!, size);
      return reply.code(204).send();
    },
  );
  route(
    'POST',
    '/presentations/:id/prerenders/:key/failed',
    'decks',
    'full',
    { of: 'presentation', need: 'edit' },
    async (req) => {
      const b = validate(
        z.object({ reason: z.string().min(1).max(200), madeBy: z.string().max(120).optional() }).strict(),
        req.body,
      );
      const { id, key } = params(req);
      if (!KEY_RE.test(key!)) throw badRequest('key is 64 hex characters', 'bad_key');
      hub.prerenders.fail(id!, key!, b.reason, b.madeBy);
      return { ok: true };
    },
  );
}
