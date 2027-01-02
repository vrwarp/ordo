/** Imports (SongSelect, ProPresenter, documents), their jobs, and what this hub can do. Library process. */
import { rm, stat } from 'node:fs/promises';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { PHONE_IMPORT_BYTES } from '@ordo/protocol';
import { badRequest, HttpError } from './errors.ts';
import { asBooth } from './enforce.ts';
import {
  MAX_INLINE_BYTES,
  NO_LIBREOFFICE_PICTURES,
  NO_PDF_IMPORT,
  PPTX_MIME,
  pro7TooLarge,
} from './imports.ts';
import { CLIENT_SCENE_LIMITS } from './pptx/clientScene.ts';
import { readHead, sniff } from './store.ts';
import { validate } from './validate.ts';
import {
  documentImportForm,
  documentKind,
  needLibreOffice,
  type DocumentImportForm,
} from './documentImport.ts';
import type { LibraryKit } from './libraryKit.ts';
import { readMultipart } from './multipart.ts';
import { appOf, isCapped, params, routeFn, sessionRole, type LibraryApiCtx } from './routeKit.ts';

const Pro7ExistingField = z.enum(['keep', 'overwrite']).optional();
const SongselectBody = z
  .object({ text: z.string().max(1_000_000), title: z.string().max(300).optional() })
  .strict();

export function registerImportRoutes(app: FastifyInstance, hub: LibraryApiCtx, kit: LibraryKit): void {
  const { lib } = hub;
  const route = routeFn(app, { paced: true });
  const { by, room, capabilitiesAnswer } = kit;

  route('POST', '/import/songselect', 'edit', 'full', 'booth', async (req, reply) => {
    await room(req);
    let text: string;
    let title: string | undefined;
    if (req.isMultipart()) {
      const { files, fields } = await readMultipart(hub, req, { maxFiles: 1, limit: 2 * 1024 * 1024 });
      const f = files[0];
      if (!f) throw badRequest('No file');
      const { readFile } = await import('node:fs/promises');
      const buf = await readFile(f.path);
      await rm(f.path, { force: true });
      text =
        buf[0] === 0xff && buf[1] === 0xfe
          ? buf.subarray(2).toString('utf16le')
          : buf[0] === 0xfe && buf[1] === 0xff
            ? Buffer.from(buf.subarray(2)).swap16().toString('utf16le')
            : buf.toString('utf8');
      title = fields.title;
    } else {
      const b = validate(SongselectBody, req.body);
      text = b.text;
      title = b.title;
    }
    const song = asBooth(req.viewer, () => hub.imports.songselect(text, { title, by: by(req) }));
    return reply.code(201).send(song);
  });
  route('POST', '/import/pro7', 'edit', 'full', 'booth', async (req, reply) => {
    await room(req);
    // A ProPresenter Configuration goes into the settings: only who may `PUT /settings` brings one in.
    const maySet = sessionRole(req.principal) === 'operate';
    if (req.isMultipart()) {
      const { files, fields } = await readMultipart(hub, req, { maxFiles: 1 });
      const f = files[0];
      if (!f) throw badRequest('No file');
      const existing = Pro7ExistingField.safeParse(fields.existing || undefined);
      if (!existing.success) {
        await rm(f.path, { force: true });
        throw badRequest('existing is "keep" or "overwrite"');
      }
      const head = await readHead(f.path);
      const s = sniff(head);
      const isZip = s?.kind === 'zip';
      const isPro = /\.(pro|proplaylist|probundle)$/i.test(f.filename);
      if (!isZip && !isPro) {
        await rm(f.path, { force: true });
        throw new HttpError(
          415,
          'unsupported',
          'Upload a .pro, .proPlaylist, .probundle, or .zip file of the ProPresenter library.',
        );
      }
      // A single document is read into memory by the job: past MAX_INLINE_BYTES it is refused here, unread.
      if (!isZip) {
        const size = (await stat(f.path)).size;
        if (size > MAX_INLINE_BYTES) {
          await rm(f.path, { force: true });
          throw pro7TooLarge(f.filename, size);
        }
      }
      const job = asBooth(req.viewer, () =>
        hub.imports.queuePro7FromUpload(f.path, f.filename, maySet, existing.data),
      );
      return reply.code(202).send(job);
    }
    const b = validate(
      z.object({ path: z.string().min(1).max(1000), existing: Pro7ExistingField }).strict(),
      req.body,
    );
    return reply
      .code(202)
      .send(await asBooth(req.viewer, () => hub.imports.queuePro7FromPath(b.path, maySet, b.existing)));
  });
  // A phone may too (design/28 §17.11): it makes a new deck and changes none.
  route('POST', '/import/document', 'decks', 'light', 'filtered', async (req, reply) => {
    await room(req);
    // A scene parsed in the browser (`clientScene`) is optional: past `CLIENT_SCENE_LIMITS.bytes` it is dropped
    // before it is stored, and the hub parses the deck itself (design/27 §12).
    const { files, fields, dropped } = await readMultipart(hub, req, {
      maxFiles: 2,
      limit: isCapped(req.principal) ? PHONE_IMPORT_BYTES : 1024 ** 3,
      optional: { clientScene: CLIENT_SCENE_LIMITS.bytes },
    });
    if (dropped.length)
      hub.log.info({ fields: dropped }, 'import/document: a client scene over its size bound was dropped');
    const f = files.find((x) => x.fieldname !== 'clientScene') ?? files[0];
    const sceneFile = files.find((x) => x.fieldname === 'clientScene' && x !== f);
    const cleanupFiles = async () => {
      await Promise.all(files.map((x) => rm(x.path, { force: true })));
    };
    if (!f) {
      await cleanupFiles();
      throw badRequest('No document');
    }
    // How a PowerPoint is imported (optional form fields): editable slides unless pictures are asked for.
    let form: DocumentImportForm;
    try {
      form = documentImportForm(fields);
      if (form.into?.folderId) lib.access.needFolder(req.viewer, form.into.folderId);
    } catch (e) {
      await cleanupFiles();
      throw e;
    }
    const what = documentKind(await readHead(f.path), f.filename);
    if ('refused' in what) {
      await cleanupFiles();
      throw new HttpError(415, 'unsupported', what.refused);
    }
    const kind = what.kind;
    // M9: what this hub's tools cannot do is refused before anything is stored (the upload removed first).
    const tools = hub.imports.tools;
    await tools.settled();
    if (kind === 'pptx' && form.renderer === 'libreoffice')
      try {
        needLibreOffice(tools, NO_LIBREOFFICE_PICTURES);
      } catch (e) {
        await cleanupFiles();
        throw e;
      }
    if (kind === 'pdf' && !tools.has('pdftoppm')) {
      await cleanupFiles();
      throw new HttpError(501, 'pdf_unavailable', NO_PDF_IMPORT);
    }
    const ref = await hub.store.put(f.path, {
      ext: kind,
      mime: kind === 'pdf' ? 'application/pdf' : PPTX_MIME,
      hash: f.hash,
      bytes: f.bytes,
    });
    lib.access.uploaded(req.viewer, ref.hash);
    if (kind === 'pptx' && form.renderer === 'native') {
      let sceneHash: string | undefined;
      if (sceneFile) {
        const sceneRef = await hub.store.put(sceneFile.path, {
          ext: 'json',
          mime: 'application/json',
          hash: sceneFile.hash,
          bytes: sceneFile.bytes,
        });
        sceneHash = sceneRef.hash;
      }
      return reply
        .code(202)
        .send(hub.imports.pptx.queueNative(ref.hash, f.filename, form.options, sceneHash, form.into));
    }
    if (sceneFile) await rm(sceneFile.path, { force: true });
    // A PDF is always pictures: the PowerPoint choice does not apply to it.
    const renderer = form.renderer === 'native' ? 'libreoffice' : form.renderer;
    return reply.code(202).send(hub.imports.queueDocument(ref.hash, f.filename, kind, form.into));
  });

  // What this hub's server tools allow (design/27 M9: LibreOffice is optional): the operator offers only what
  // works. Not in the public /health: no tool versions to the world.
  route('GET', '/capabilities', 'decks', 'light', 'none', async () => {
    await hub.imports.tools.settled();
    return capabilitiesAnswer();
  });

  route('GET', '/jobs', 'decks', 'full', 'filtered', async (req) =>
    hub.jobs.list(undefined, lib.access.visible(req.viewer, 'job', appOf(req))?.keys()),
  );
  route('GET', '/jobs/:id', 'decks', 'light', { of: 'job', need: 'view' }, async (req) =>
    hub.jobs.get(params(req).id!),
  );
}
