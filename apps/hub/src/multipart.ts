/** Files sent in a form, received into uploads/. */
import { readFile, rm, stat } from 'node:fs/promises';
import { type Readable, Transform } from 'node:stream';
import type { MultipartFile } from '@fastify/multipart';
import type { FastifyRequest } from 'fastify';
import { badRequest, HttpError } from './errors.ts';
import type { Store } from './store.ts';
import { PPTX_MIME } from './imports.ts';
import { MAX_UPLOAD_BYTES, readHead, sniff, tooLarge } from './store.ts';
import type { LibraryApiCtx } from './routeKit.ts';

type Received = { path: string; hash: string; bytes: number; filename: string; fieldname: string };

/** Drain a multipart request: files go to uploads/ (hashed while streaming), fields are collected. */
/**
 * A file part read whole up to `limit` bytes; past it the rest of the part is read and discarded (the next
 * parts still arrive) and what was written removed: undefined. For an optional part the hub can do without
 * (`clientScene`), so a part too large never fails the upload.
 */
async function receiveOrDrop(
  hub: LibraryApiCtx,
  stream: Readable,
  limit: number,
): Promise<{ path: string; hash: string; bytes: number } | undefined> {
  let n = 0;
  let over = false;
  const capped = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      n += chunk.length;
      if (n > limit) over = true;
      cb(null, over ? undefined : chunk);
    },
  });
  stream.on('error', (e) => capped.destroy(e));
  const r = await hub.store.receive(stream.pipe(capped), Number.MAX_SAFE_INTEGER);
  if (!over) return r;
  await rm(r.path, { force: true });
  return undefined;
}

/** A small body that arrives as a stream, whole; refused once it is larger than `limit`. */
export async function readAll(body: Readable, limit: number): Promise<Buffer> {
  const parts: Buffer[] = [];
  let n = 0;
  for await (const part of body as AsyncIterable<Buffer>) {
    n += part.length;
    if (n > limit) throw new HttpError(413, 'too_large', 'That picture is too large.');
    parts.push(part);
  }
  return Buffer.concat(parts);
}

export async function readMultipart(
  hub: LibraryApiCtx,
  req: FastifyRequest,
  opts: { maxFiles?: number; limit?: number; optional?: Record<string, number> } = {},
): Promise<{ files: Received[]; fields: Record<string, string>; dropped: string[] }> {
  if (!req.isMultipart()) throw badRequest('Expected multipart/form-data');
  const files: Received[] = [];
  const fields: Record<string, string> = {};
  const dropped: string[] = [];
  try {
    for await (const part of req.parts()) {
      if (part.type === 'file') {
        const f = part as MultipartFile;
        if (files.length >= (opts.maxFiles ?? 50)) {
          f.file.resume();
          throw badRequest('Too many files');
        }
        const cap =
          opts.optional && Object.hasOwn(opts.optional, f.fieldname) ? opts.optional[f.fieldname] : undefined;
        if (cap !== undefined) {
          const kept = await receiveOrDrop(hub, f.file as Readable, cap);
          if (kept) files.push({ ...kept, filename: f.filename || 'upload', fieldname: f.fieldname });
          else dropped.push(f.fieldname);
          continue;
        }
        const r = await hub.store.receive(f.file as Readable, opts.limit ?? MAX_UPLOAD_BYTES);
        files.push({ ...r, filename: f.filename || 'upload', fieldname: f.fieldname });
      } else {
        fields[part.fieldname] = String((part as { value: unknown }).value ?? '');
      }
    }
    // The files took a while: whoever sent them may have lost their access meanwhile.
    req.askAgain();
  } catch (e) {
    await Promise.all(files.map((f) => rm(f.path, { force: true })));
    const err = e as { code?: string; statusCode?: number };
    if (err.code === 'FST_REQ_FILE_TOO_LARGE') throw tooLarge(MAX_UPLOAD_BYTES);
    throw e;
  }
  return { files, fields, dropped };
}

/** The largest outline file of a deck's shapes; a PowerPoint may be as large as any upload. */
const KEPT_JSON_MAX = 16 * 1024 * 1024;
/** Stores a file of a deck that was imported without the hub, and answers its name; the received one is gone. */
export async function keepDeckFile(
  store: Store,
  f: { path: string; hash?: string; bytes?: number },
): Promise<string> {
  const zip = sniff(await readHead(f.path))?.ext === 'zip';
  try {
    if (!zip) {
      const { size } = await stat(f.path);
      const v: unknown = size <= KEPT_JSON_MAX ? JSON.parse(await readFile(f.path, 'utf8')) : undefined;
      if (!v || typeof v !== 'object') throw new Error('not one of these files');
    }
  } catch {
    await rm(f.path, { force: true });
    throw new HttpError(415, 'unsupported_file', 'Only a PowerPoint and the outlines of its shapes go here.');
  }
  const ref = await store.put(f.path, {
    ...(zip ? { ext: 'pptx', mime: PPTX_MIME } : { ext: 'json', mime: 'application/json' }),
    hash: f.hash,
    bytes: f.bytes,
  });
  return ref.hash;
}
