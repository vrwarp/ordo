/** Media: uploads, trims, stills, sharing and versions. Library process. */
import { appendFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { type Media, MediaTrim, CountdownSpec, GeneratedSpec, MidiTrigger, newId } from '@ordo/domain';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { mediaPatchRefusal } from './capfields.ts';
import { writeTx } from './db.ts';
import { badRequest, conflict, HttpError, locked, notFound } from './errors.ts';
import { MAX_SVG_RASTER_BYTES } from './media/service.ts';
import { logAccess } from './accesslog.ts';
import { checkNewId, namedTo, savedByName } from './enforce.ts';
import { MediaHistory } from './mediahistory.ts';
import { MAX_UPLOAD_BYTES } from './store.ts';
import { validate } from './validate.ts';
import type { LibraryKit } from './libraryKit.ts';
import { mediaInUseMessage, playlistsUsingMedia, presentationsUsingMedia } from './mediaUsers.ts';
import { keepDeckFile, readMultipart } from './multipart.ts';
import { params, refuseFields, routeFn, type LibraryApiCtx } from './routeKit.ts';

const MediaPatch = z
  .object({
    rev: z.number().int().min(0).optional(),
    name: z.string().min(1).max(200).optional(),
    tags: z.array(z.string().max(50)).max(50).optional(),
    loop: z.boolean().optional(),
    isBackground: z.boolean().optional(),
    midi: MidiTrigger.nullable().optional(),
    audio: z
      .object({ pairId: z.string().max(200).optional(), gainDb: z.number().min(-60).max(24).optional() })
      .strict()
      .optional(),
  })
  .strict();
/** The field `name` of an upload, "generated" or "countdown": its recipe as JSON. */
function recipeField<T>(schema: z.ZodType<T>, name: string, text: string | undefined) {
  if (text === undefined) return undefined;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw badRequest(`The field "${name}" is not JSON`);
  }
  return validate(schema, raw, name);
}
const MediaTrimPatch = z
  .object({
    trim: MediaTrim.nullable(),
  })
  .strict();
const UploadCreate = z
  .object({
    name: z.string().min(1).max(300),
    size: z.number().int().min(1).max(MAX_UPLOAD_BYTES),
    isBackground: z.boolean().optional(),
    tags: z.array(z.string().max(50)).max(50).optional(),
    /** The media item it was while the hub was away. */
    id: z.string().min(1).max(100).optional(),
    loop: z.boolean().optional(),
    /** Not a media item but a file of a deck: its PowerPoint. */
    kept: z.boolean().optional(),
  })
  .strict();

export function registerMediaRoutes(app: FastifyInstance, hub: LibraryApiCtx, kit: LibraryKit): void {
  const { lib, live } = hub;
  const route = routeFn(app, { paced: true });
  const { by, taken, changeOf, takenBefore, fromTrash, drafts, trash, mine, room } = kit;
  /** A media item that was made while the hub was away keeps its id: decks and playlists name it. */
  const ownId = (req: FastifyRequest, id: string | undefined) => {
    if (!id || !changeOf(req)) return {};
    fromTrash(req, 'media', id);
    if (lib.media.has(id)) throw conflict('This media item already exists');
    checkNewId(lib, req.viewer, 'media', id);
    return { id, inserted: (m: Media) => taken.add('media', changeOf(req), m.id) };
  };
  const mediaHistory = new MediaHistory(lib.db);
  /**
   * A running service keeps the files it shows (services.ts). For the moment between Go live and the library hearing of
   * it, a clip of its is not touched.
   */
  const assertPinned = (id: string) => {
    if (!live.locks().media.has(id)) return;
    const m = lib.media.get(id);
    if (m && !lib.services.pinsFile(m.original.hash))
      throw locked('A service with this file just started. Try again in a moment.');
  };

  route('GET', '/media', 'decks', 'view', 'filtered', async (req) => mine(req, 'media', lib.media.list()));
  route('GET', '/media/:id', 'decks', 'view', { of: 'media', need: 'view' }, async (req) =>
    lib.media.must(params(req).id!),
  );
  route('POST', '/media', 'decks', 'light', 'filtered', async (req, reply) => {
    await room(req);
    const { files: parts, fields } = await readMultipart(hub, req);
    // An SVG may come with its still (field "raster"): a PNG the uploading client drew, kept as the file
    // outputs draw (design/12 "Media pipeline"). One SVG per upload then. A countdown's is its picture without numbers.
    const again = takenBefore(req, 'media');
    if (again) {
      await Promise.all(parts.map((f) => rm(f.path, { force: true })));
      return lib.media.must(again);
    }
    const files = parts.filter((f) => f.fieldname !== 'raster');
    const rasters = parts.filter((f) => f.fieldname === 'raster');
    const out: Media[] = [];
    try {
      if (!files.length) throw badRequest('No file in the upload');
      if (rasters.length && (rasters.length > 1 || files.length > 1))
        throw badRequest('A still image must include exactly one file.');
      // The recipe of a generated background comes with its still, so the item never exists without it.
      const generated = recipeField(GeneratedSpec, 'generated', fields.generated);
      const countdown = recipeField(CountdownSpec, 'countdown', fields.countdown);
      if (generated && files.length > 1)
        throw badRequest('A generated background comes with exactly one file');
      if (countdown && (files.length > 1 || generated))
        throw badRequest('A countdown comes with exactly one file');
      if (fields.id && files.length > 1) throw badRequest('An item with an id comes with exactly one file');
      for (let i = 0; i < files.length; i++) {
        const f = files[i]!;
        const raster = rasters[0];
        out.push(
          await hub.media.ingest(f, f.filename, {
            // A name the user wrote is not a file name: a slash or a dot in it stays.
            ...(files.length === 1 && fields.name?.trim() ? { title: fields.name.trim().slice(0, 200) } : {}),
            isBackground: fields.isBackground === 'true' || fields.isBackground === '1',
            tags: fields.tags
              ? fields.tags
                  .split(',')
                  .map((t) => t.trim())
                  .filter(Boolean)
              : [],
            ...(raster ? { raster } : {}),
            ...(generated ? { generated } : {}),
            ...(countdown ? { countdown } : {}),
            loop: fields.loop === 'true',
            ...ownId(req, fields.id),
          }),
        );
        files[i] = { ...f, path: '' };
        if (raster) rasters[0] = { ...raster, path: '' };
      }
    } finally {
      await Promise.all([...files, ...rasters].filter((f) => f.path).map((f) => rm(f.path, { force: true })));
    }
    return reply.code(201).send(out.length === 1 ? out[0] : out);
  });
  route('PUT', '/media/:id', 'decks', 'light', { of: 'media', need: 'edit' }, async (req) => {
    const id = params(req).id!;
    const patch = validate(MediaPatch, req.body);
    const cur = lib.media.must(id);
    const next: Media = {
      ...cur,
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.tags !== undefined ? { tags: patch.tags } : {}),
      ...(patch.loop !== undefined ? { loop: patch.loop } : {}),
      ...(patch.isBackground !== undefined ? { isBackground: patch.isBackground } : {}),
      ...(patch.midi !== undefined ? { midi: patch.midi ?? undefined } : {}),
      ...(patch.audio !== undefined
        ? {
            audio: {
              ...cur.audio,
              gainDb: patch.audio.gainDb ?? cur.audio?.gainDb ?? 0,
              pairId: patch.audio.pairId,
            },
          }
        : {}),
    };
    refuseFields(req, () => mediaPatchRefusal(cur, next));
    const pair = next.audio?.pairId;
    if (pair && pair !== cur.audio?.pairId) lib.access.need(req.viewer, 'media', pair, 'view');
    const saved = writeTx(lib.db, () => {
      const saved = lib.media.update(id, next, patch.rev);
      mediaHistory.saved(cur, saved, by(req));
      return saved;
    });
    lib.emit([{ kind: 'media', id, rev: saved.rev, entity: saved }]);
    return saved;
  });
  // What was set on it before. Going back is a save like any other, with the values of that version.
  route('GET', '/media/:id/revisions', 'decks', 'full', { of: 'media', need: 'edit' }, async (req) => {
    const id = params(req).id!;
    lib.media.mustExist(id);
    return savedByName(req.viewer, mediaHistory.list(id));
  });
  route('GET', '/media/:id/revisions/:rev', 'decks', 'full', { of: 'media', need: 'edit' }, async (req) =>
    mediaHistory.revision(params(req).id!, Number(params(req).rev)),
  );
  route('DELETE', '/media/:id', 'decks', 'full', { of: 'media', need: 'manage' }, async (req, reply) => {
    const id = params(req).id!;
    assertPinned(id);
    const m = lib.media.must(id);
    // A missing picture refuses goLive (design/27 §11 item 15): media that stored presentations or playlists
    // use (an item's media, background or music) is deleted only with `?force=1`, which the operator sends
    // once the user has confirmed.
    // A draft that uses it needs it too (design/28 §17.4), whoever's it is.
    const all = presentationsUsingMedia(lib, id);
    all.push(
      ...drafts.usingMedia(
        id,
        all.map((d) => d.id),
      ),
    );
    const {
      decks: users,
      playlists: lists,
      more,
    } = namedTo(lib, req.viewer, all, playlistsUsingMedia(lib, id));
    // A deck they cannot see still needs it (a copy someone made while this one was shared): no confirming takes it away.
    if (((users.length || lists.length) && !isForced(req.query)) || more)
      throw new HttpError(409, 'media_in_use', mediaInUseMessage(m.name, users, lists, more), {
        presentations: users,
        playlists: lists,
        ...(more ? { more } : {}),
      });
    // One that is still made ready would come back unfinished.
    if (m.state === 'ready') {
      trash.put(req, 'media', id);
      return reply.code(204).send();
    }
    lib.media.delete(id);
    lib.emit([{ kind: 'media', id, deleted: true }]);
    for (const h of [m.original.hash, m.delivery?.hash, m.poster?.hash]) await hub.store.release(h);
    return reply.code(204).send();
  });
  // "Add to shared media" (design/34 §4.3): from now on the church's, for everyone. Nothing about who had it stays.
  route('POST', '/media/:id/share', 'decks', 'full', { of: 'media', need: 'manage' }, async (req) => {
    const id = params(req).id!;
    const m = lib.media.must(id);
    if (lib.access.church('media', id)) return m;
    writeTx(lib.db, () => {
      lib.access.setOwner('media', id, null);
      logAccess(lib.db, {
        by: req.principal,
        what: 'share',
        about: 'an image or clip: added to shared media',
        ip: req.ip,
      });
    });
    lib.emit([]);
    return m;
  });
  route('POST', '/media/:id/retry', 'decks', 'full', { of: 'media', need: 'edit' }, async (req) =>
    hub.media.retry(params(req).id!),
  );
  route('PUT', '/media/:id/trim', 'decks', 'full', { of: 'media', need: 'edit' }, async (req) => {
    await room(req);
    const id = params(req).id!;
    assertPinned(id);
    const body = validate(MediaTrimPatch, req.body);
    const cur = lib.media.must(id);
    const m = await hub.media.retrim(id, body.trim);
    mediaHistory.saved(cur, m, by(req));
    return m;
  });
  // An SVG's still sent after the SVG (field "raster"): the resumable upload carries the SVG alone, then the
  // uploading client draws its still and sends it here (design/12 "Media pipeline", MediaService.attachStill).
  route('PUT', '/media/:id/still', 'decks', 'light', { of: 'media', need: 'edit' }, async (req) => {
    await room(req);
    const id = params(req).id!;
    const { files } = await readMultipart(hub, req, { maxFiles: 1, limit: MAX_SVG_RASTER_BYTES });
    try {
      const raster = files[0];
      if (raster?.fieldname !== 'raster') throw badRequest('Send the still image alone.');
      assertPinned(id);
      return await hub.media.attachStill(id, raster);
    } finally {
      await Promise.all(files.map((f) => rm(f.path, { force: true })));
    }
  });

  // Resumable uploads: create, then PATCH chunks with Upload-Offset; the last chunk returns the Media.
  route('POST', '/media/uploads', 'decks', 'light', 'filtered', async (req, reply) => {
    const b = validate(UploadCreate, req.body);
    await hub.disk.assertRoom(b.size);
    const id = newId();
    const now = Date.now();
    lib.db
      .prepare(
        `INSERT INTO uploads (id, name, size, offset, fields, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?, ?)`,
      )
      .run(
        id,
        b.name,
        b.size,
        JSON.stringify({
          isBackground: b.isBackground,
          tags: b.tags,
          by: uploader(req),
          id: b.id,
          loop: b.loop,
          kept: b.kept,
        }),
        now,
        now,
      );
    await appendFile(join(hub.store.uploads, `${id}.part`), '');
    reply.header('Upload-Offset', '0');
    return reply.code(201).send({ id, offset: 0, size: b.size });
  });
  /**
   * Whose a resumable upload is: a person's (on any of their devices), a booth computer's (locked and opened again it has
   * another session, and the upload goes on), or a PIN session's. Without accounts, anyone's.
   */
  const uploader = (req: FastifyRequest): string | undefined => {
    const p = req.principal;
    return req.viewer.kind === 'all' || p?.kind !== 'session'
      ? undefined
      : (p.person?.id ?? p.booth?.id ?? p.sessionId);
  };
  const uploadRow = (req: FastifyRequest) => {
    const row = lib.db.prepare(`SELECT * FROM uploads WHERE id = ?`).get(params(req).id!) as
      | { id: string; name: string; size: number; offset: number; fields: string }
      | undefined;
    if (
      !row ||
      (req.viewer.kind !== 'all' && (JSON.parse(row.fields) as { by?: string }).by !== uploader(req))
    )
      throw notFound('This upload has expired. Upload the file again.');
    return row;
  };
  route('GET', '/media/uploads/:id', 'decks', 'light', 'filtered', async (req, reply) => {
    const row = uploadRow(req);
    reply.header('Upload-Offset', String(row.offset));
    return { id: row.id, offset: row.offset, size: row.size };
  });
  route('PATCH', '/media/uploads/:id', 'decks', 'light', 'filtered', async (req, reply) => {
    // The .part and its row stay when this is refused: the upload resumes when room is made.
    await room(req);
    const row = uploadRow(req);
    const offset = Number(req.headers['upload-offset']);
    if (!Number.isInteger(offset) || offset !== row.offset) {
      reply.header('Upload-Offset', String(row.offset));
      throw new HttpError(409, 'offset_mismatch', 'The upload lost its place. Try again.', {
        offset: row.offset,
      });
    }
    const path = join(hub.store.uploads, `${row.id}.part`);
    const body = req.body as Readable | Buffer | undefined;
    const src = (async function* (): AsyncGenerator<Buffer> {
      if (body && typeof (body as Readable).pipe === 'function') yield* body as Readable;
      else if (body) yield Buffer.from(body as Buffer);
      // The bytes took a while: thrown here, none of them stay.
      req.askAgain();
    })();
    // Keeps only whole, acknowledged bytes: a PATCH that fails leaves the .part at row.offset.
    const added = await hub.store.appendPart(path, row.offset, row.size - row.offset, src);
    const newOffset = row.offset + added;
    lib.db
      .prepare(`UPDATE uploads SET offset = ?, updated_at = ? WHERE id = ?`)
      .run(newOffset, Date.now(), row.id);
    reply.header('Upload-Offset', String(newOffset));
    if (newOffset < row.size) return reply.code(204).send();
    lib.db.prepare(`DELETE FROM uploads WHERE id = ?`).run(row.id);
    const fields = JSON.parse(row.fields) as {
      isBackground?: boolean;
      tags?: string[];
      id?: string;
      loop?: boolean;
      kept?: boolean;
    };
    if (fields.kept) {
      const hash = await keepDeckFile(hub.store, { path });
      lib.access.uploaded(req.viewer, hash);
      return reply.code(201).send({ hash });
    }
    const m = await hub.media.ingest({ path }, row.name, {
      ...(fields.id ? { title: row.name } : {}),
      isBackground: fields.isBackground,
      tags: fields.tags,
      loop: fields.loop,
      ...ownId(req, fields.id),
    });
    return reply.code(201).send(m);
  });
}

function isForced(query: unknown): boolean {
  const v = query && typeof query === 'object' ? (query as Record<string, unknown>).force : undefined;
  return v === '1' || v === 'true';
}
