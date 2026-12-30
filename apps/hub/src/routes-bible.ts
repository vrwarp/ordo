/** Bible passages (design/31 W12). Library process. */
import { readFile } from 'node:fs/promises';
import { readTypedRef } from '@ordo/domain';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { badRequest } from './errors.ts';
import { Bible } from './bible.ts';
import { webProtestantFile } from './webProtestant.ts';
import { validate } from './validate.ts';
import { routeFn, type LibraryApiCtx } from './routeKit.ts';

export function registerBibleRoutes(app: FastifyInstance, hub: LibraryApiCtx): void {
  const { lib } = hub;
  const route = routeFn(app, { paced: true });
  const bible = new Bible(lib);

  route('GET', '/bible', 'decks', 'light', 'none', async () => ({
    configured: bible.configured(),
    ...(await bible.translations()),
  }));
  // All of the Bible that comes with ordo, for a computer that runs services without the hub (design/42 step 8).
  route('GET', '/bible/text', 'operate', 'full', 'none', async (_req, reply) =>
    reply.type('application/json').send(await readFile(webProtestantFile())),
  );
  route('GET', '/bible/credits', 'decks', 'light', 'none', () => bible.credits());
  route('GET', '/bible/passage', 'decks', 'light', 'none', async (req) => {
    const q = validate(
      z.object({ translation: z.string().max(20), ref: z.string().max(100) }).strict(),
      req.query,
    );
    const ref = readTypedRef(q.ref);
    if (!ref) throw badRequest('That is not a passage ordo can read. Write it like "John 3:16-18".');
    return bible.passage(q.translation, ref.parts);
  });
  // Write only: a key is never sent back to any browser.
  route('PUT', '/bible/keys', 'operate', 'full', 'none', async (req) => {
    const key = z
      .string()
      .max(500)
      .regex(/^[\x21-\x7e\s]*$/)
      .nullable()
      .optional();
    bible.setKeys(validate(z.object({ esv: key, apiBible: key }).strict(), req.body));
    return { configured: bible.configured(), ...(await bible.translations()) };
  });
}
