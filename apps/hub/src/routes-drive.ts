/** Google Drive's picker (design/48): what the page cannot fetch itself. Library process. */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { DriveSlides } from './drive.ts';
import { notFound } from './errors.ts';
import { PPTX_MIME } from './imports.ts';
import { routeFn, type LibraryApiCtx } from './routeKit.ts';
import { validate } from './validate.ts';

const Body = z
  .object({
    id: z.string().regex(/^[\w-]{1,200}$/),
    token: z.string().regex(/^[\w.~+/=-]{1,4096}$/),
    resourceKey: z
      .string()
      .regex(/^[\w-]{1,200}$/)
      .optional(),
  })
  .strict();

export function registerDriveRoutes(app: FastifyInstance, hub: LibraryApiCtx): void {
  const route = routeFn(app, { paced: true });
  const slides = new DriveSlides(hub.cfg.fetch);
  route('POST', '/drive/slides', 'decks', 'light', 'none', async (req, reply) => {
    if (!hub.cfg.drive) throw notFound('Google Drive is not set up on this hub');
    return reply
      .header('cache-control', 'no-store')
      .type(PPTX_MIME)
      .send(await slides.open(validate(Body, req.body)));
  });
}
