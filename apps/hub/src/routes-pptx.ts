/** What is particular to decks that came from PowerPoint: making a slide editable, the reference PDF, importing again. Library process. */
import { rm } from 'node:fs/promises';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { badRequest, HttpError } from './errors.ts';
import { NO_LIBREOFFICE_REFERENCE, NO_PDF_TOOLS } from './pptx/fallback.ts';
import { planReimport } from './pptx/reimport.ts';
import { unpictureRefusal } from './pptx/unpicture.ts';
import { readHead, sniff } from './store.ts';
import { validate } from './validate.ts';
import { MAX_REFERENCE_PDF_BYTES, needLibreOffice } from './documentImport.ts';
import type { LibraryKit } from './libraryKit.ts';
import { readMultipart } from './multipart.ts';
import { params, routeFn, type LibraryApiCtx } from './routeKit.ts';

/**
 * 'Show PowerPoint picture' (`PptxReferencePayload.showPicture`): the slides switched to the picture once it
 * is stored; absent: every slide. The editor's 'Show original' sends `[]` (pictures only, nothing switched).
 */
const PptxReferenceBody = z
  .object({ showPicture: z.array(z.string().min(1).max(200)).max(5_000).optional() })
  .strict();
/** 'Re-import from PowerPoint' (`PptxReimportReq`; M4 item F): slide ids, each list at most 5,000. */
const SlideIds = z.array(z.string().min(1).max(200)).max(5_000);
const PptxReimportBody = z
  .object({
    slideIds: SlideIds.optional(),
    reset: SlideIds.optional(),
    keep: SlideIds.optional(),
    // Q57.d: 'Reset slide' converts the slide again without the picture step (`PptxReimportReq.rasters`).
    rasters: z.literal('off').optional(),
    // B5 Part A: "Make shapes editable" of one picture (`PptxReimportReq.unpicture`; `unpictureRefusal`).
    unpicture: z.string().min(1).max(200).optional(),
  })
  .strict()
  .refine((b) => b.rasters === undefined || (b.slideIds !== undefined && b.slideIds.length > 0), {
    message: 'rasters is for Reset slide: it needs slideIds',
  });

export function registerPptxRoutes(app: FastifyInstance, hub: LibraryApiCtx, kit: LibraryKit): void {
  const { lib } = hub;
  const route = routeFn(app, { paced: true });
  const { by, room } = kit;

  route(
    'POST',
    '/presentations/:id/slides/:slideId/make-editable',
    'decks',
    'full',
    { of: 'presentation', need: 'edit' },
    async (req, reply) => {
      const id = params(req).id!;
      // A legacy PowerPoint page whose deck is stored is rebuilt natively (M4 item F): 202 and the job.
      const job = hub.imports.makeEditableNative(id, params(req).slideId!, by(req));
      if (job) return reply.code(202).send(job);
      return hub.imports.makeEditable(id, params(req).slideId!, by(req));
    },
  );
  // 'Show PowerPoint picture' (design/27 §5 "Operator fallback"): LibreOffice pictures of every shown slide,
  // or (M9, multipart with one PDF) the pages of PowerPoint's own PDF export, which needs no LibreOffice.
  route(
    'POST',
    '/presentations/:id/pptx-reference',
    'decks',
    'full',
    { of: 'presentation', need: 'edit' },
    async (req, reply) => {
      await room(req);
      const id = params(req).id!;
      const p = lib.presentations.must(id);
      const fileId = p.source?.kind === 'pptx' ? p.source.fileId : undefined;
      const stored = !!fileId && !!lib.files.getFile(fileId);
      const tools = hub.imports.tools;
      if (req.isMultipart()) {
        const { files, fields } = await readMultipart(hub, req, {
          maxFiles: 1,
          limit: MAX_REFERENCE_PDF_BYTES,
        });
        const f = files[0];
        let showPicture: string[] | undefined;
        try {
          if (!f) throw badRequest('No PDF');
          if (!stored) throw badRequest('This presentation has no stored PowerPoint file', 'no_pptx');
          // The upload took a while: the presentation may be shared no longer.
          lib.access.need(req.viewer, 'presentation', id, 'edit');
          if (sniff(await readHead(f.path))?.kind !== 'pdf')
            throw new HttpError(
              415,
              'unsupported',
              'Add a PDF exported from PowerPoint (File → Export → PDF).',
            );
          await tools.settled();
          if (!tools.has('pdfinfo')) throw new HttpError(501, 'pdf_unavailable', NO_PDF_TOOLS);
          if (fields.showPicture !== undefined) {
            let v: unknown;
            try {
              v = JSON.parse(fields.showPicture);
            } catch {
              throw badRequest('showPicture must be a JSON array of slide ids');
            }
            showPicture = validate(PptxReferenceBody, { showPicture: v }).showPicture;
          }
        } catch (e) {
          if (f) await rm(f.path, { force: true });
          throw e;
        }
        const ref = await hub.store.put(f.path, {
          ext: 'pdf',
          mime: 'application/pdf',
          hash: f.hash,
          bytes: f.bytes,
        });
        lib.access.uploaded(req.viewer, ref.hash);
        return reply
          .code(202)
          .send(hub.imports.pptx.queueReference(id, fileId!, by(req), showPicture, ref.hash));
      }
      if (!stored) throw badRequest('This presentation has no stored PowerPoint file', 'no_pptx');
      const body = validate(PptxReferenceBody, req.body ?? {});
      // M9: LibreOffice draws these; a hub without it says how to get PowerPoint's own pictures instead.
      await tools.settled();
      needLibreOffice(tools, NO_LIBREOFFICE_REFERENCE);
      return reply.code(202).send(hub.imports.pptx.queueReference(id, fileId!, by(req), body.showPicture));
    },
  );
  // 'Re-import from PowerPoint' (design/27 §11, M4 item F): the plan, then the job on the stored deck.
  const storedDeck = (id: string) => {
    const p = lib.presentations.must(id);
    const fileId = p.source?.kind === 'pptx' ? p.source.fileId : undefined;
    if (!fileId || !lib.files.getFile(fileId))
      throw badRequest('This presentation has no stored PowerPoint file', 'no_pptx');
    return { p, fileId };
  };
  route(
    'GET',
    '/presentations/:id/pptx-reimport',
    'decks',
    'full',
    { of: 'presentation', need: 'edit' },
    async (req) => {
      const { p } = storedDeck(params(req).id!);
      const tags = (mediaId: string) => lib.media.get(mediaId)?.tags;
      return planReimport(p, {}, tags);
    },
  );
  route(
    'POST',
    '/presentations/:id/pptx-reimport',
    'decks',
    'full',
    { of: 'presentation', need: 'edit' },
    async (req, reply) => {
      await room(req);
      const id = params(req).id!;
      const { fileId } = storedDeck(id);
      const body = validate(PptxReimportBody, req.body ?? {});
      const refused = unpictureRefusal(body);
      if (refused) throw badRequest(refused.message, refused.code);
      return reply.code(202).send(hub.imports.pptx.queueReimport(id, fileId, body, by(req)));
    },
  );
}
