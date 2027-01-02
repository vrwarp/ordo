/**
 * The pictures a guest sends with a deck through a drop-off link (bridge B1). They wait in `<data>/dropoffs/<link>/`, apart
 * from the library's files: no route for the library's files opens them, and nothing on a screen can name them. Accepting
 * the deck puts copies into the library like any upload; the ones here go with the submission.
 *
 * A picture comes in small pieces, so that the bodies strangers may send stay small (proxy.ts). Each piece says where it
 * goes; the answer says how much is here, which is where the next one starts, also after a lost connection.
 */
import { constants } from 'node:fs';
import { copyFile, type FileHandle, mkdir, open, readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import type { Media } from '@ordo/domain';
import { pictureSize } from '@ordo/pptx-scene';
import { badRequest, conflict, HttpError } from './errors.ts';
import type { Library } from './library.ts';
import { DECODE_LIMITS, type MediaService } from './media/service.ts';
import { hashFile, type Store, sniff, tooLarge } from './store.ts';

/** The most of a picture that one request brings. */
export const PICTURE_PIECE = 512 * 1024;
export const PICTURE_BYTES = 20 * 1024 * 1024;
/** What may wait for one link, all its submissions together. */
export const LINK_BYTES = 300 * 1024 * 1024;
export const PICTURES_MAX = 200;
/** A picture that no submission names is let go after this. */
const UNCLAIMED_MS = 60 * 60_000;
/** More than this is no picture for a slide, and would cost whoever looks at it their memory. */
const PIXELS_MAX = 100_000_000;
/** How far into a file its size is looked for: a photo's may follow a large preview of it. */
const HEAD_BYTES = 2 * 1024 * 1024;
/** What a browser draws and what cannot run anything. */
const TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const HASH = /^[0-9a-f]{64}$/;

export type SentPicture = { id: string; hash: string; name: string };
export type WaitingPicture = SentPicture & { mime: string; bytes: number; width: number; height: number };
type Row = {
  dropoff_id: string;
  hash: string;
  bytes: number;
  /** Null until all of it is here and was looked at. */
  mime: string | null;
  width: number;
  height: number;
};

/** The value with these media ids in place of others, wherever a field names media. */
export function renameMedia<T>(value: T, to: ReadonlyMap<string, string>): T {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((v) => renameMedia(v, to)) as T;
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => [
      k,
      typeof v === 'string' && /mediaid$/i.test(k) ? (to.get(v) ?? v) : renameMedia(v, to),
    ]),
  ) as T;
}

/** The picture in a file, when it is one that a slide can show: looked at from its first bytes alone. */
export async function pictureIn(
  fh: FileHandle,
): Promise<{ mime: string; ext: string; w: number; h: number } | undefined> {
  const buf = Buffer.alloc(HEAD_BYTES);
  const head = buf.subarray(0, (await fh.read(buf, 0, HEAD_BYTES, 0)).bytesRead);
  const type = sniff(head);
  const size = type && TYPES.has(type.mime) ? pictureSize(head) : undefined;
  const side = DECODE_LIMITS.imageSide;
  return type && size && size.w <= side && size.h <= side && size.w * size.h <= PIXELS_MAX
    ? { mime: type.mime, ext: type.ext, w: size.w, h: size.h }
    : undefined;
}

export class GuestPictures {
  private lib: Library;
  private store: Store;
  private now: () => number;
  private dir: string;
  /** Pictures a piece is being added to. */
  private writing = new Set<string>();

  constructor(lib: Library, store: Store, now: () => number = () => Date.now()) {
    this.lib = lib;
    this.store = store;
    this.now = now;
    this.dir = join(store.dataDir, 'dropoffs');
  }

  private path(link: string, hash: string): string {
    return this.store.abs(join('dropoffs', link, hash));
  }

  private row(link: string, hash: string): Row | undefined {
    return this.lib.db
      .prepare(`SELECT * FROM guest_pictures WHERE dropoff_id = ? AND hash = ?`)
      .get(link, hash) as Row | undefined;
  }

  private waiting(link: string): number {
    const r = this.lib.db
      .prepare(`SELECT coalesce(sum(bytes), 0) AS n FROM guest_pictures WHERE dropoff_id = ?`)
      .get(link) as { n: number };
    return r.n;
  }

  /**
   * One piece of a picture, `bytes` long in all, that starts at `offset`. `have`: how much of it is here now; a piece
   * that does not start there is left out.
   */
  async add(
    link: string,
    hash: string,
    at: { offset: number; bytes: number },
    body: Readable,
  ): Promise<{ have: number; done: boolean }> {
    if (!HASH.test(hash)) throw badRequest('Not a picture this link can take.');
    if (at.bytes > PICTURE_BYTES) throw tooLarge(PICTURE_BYTES);
    const key = `${link}/${hash}`;
    if (this.writing.has(key)) throw conflict('This picture is being sent already.');
    this.writing.add(key);
    try {
      const path = this.path(link, hash);
      const have = (await stat(path).catch(() => undefined))?.size ?? 0;
      let row = this.row(link, hash);
      if (row?.mime && have === row.bytes) {
        this.touch(link, hash);
        body.resume();
        return { have, done: true };
      }
      if (row && row.bytes !== at.bytes) throw badRequest('This picture was said to be of another size.');
      if (!row) {
        if (this.waiting(link) + at.bytes > LINK_BYTES) await this.sweep();
        // Counted and written down in one go: two pictures sent at once do not both take the last place.
        if (this.waiting(link) + at.bytes > LINK_BYTES)
          throw new HttpError(
            413,
            'pictures_full',
            'There is no room for more pictures on this link. Ask the team for a new one.',
          );
        this.lib.db
          .prepare(
            `INSERT INTO guest_pictures (dropoff_id, hash, bytes, mime, width, height, at) VALUES (?, ?, ?, NULL, 0, 0, ?)`,
          )
          .run(link, hash, at.bytes, this.now());
        row = this.row(link, hash)!;
        if (have) await rm(path, { force: true });
      }
      const from = have > at.bytes ? 0 : row.mime ? 0 : have;
      if (from !== have) await rm(path, { force: true });
      if (at.offset !== from) {
        this.touch(link, hash);
        body.resume();
        return { have: from, done: false };
      }
      await mkdir(join(this.dir, link), { recursive: true });
      const got = await this.store.appendPart(path, from, Math.min(PICTURE_PIECE, at.bytes - from), body);
      this.touch(link, hash);
      if (from + got < at.bytes) return { have: from + got, done: false };
      await this.look(link, hash);
      return { have: at.bytes, done: true };
    } finally {
      this.writing.delete(key);
    }
  }

  private touch(link: string, hash: string): void {
    this.lib.db
      .prepare(`UPDATE guest_pictures SET at = ? WHERE dropoff_id = ? AND hash = ?`)
      .run(this.now(), link, hash);
  }

  /** All of it is here: is it the picture it was said to be, and one that a slide can show? */
  private async look(link: string, hash: string): Promise<void> {
    const path = this.path(link, hash);
    const fh = await open(path, 'r');
    const type = await pictureIn(fh).finally(() => fh.close());
    if (!type || (await hashFile(path)).hash !== hash) {
      this.lib.db.prepare(`DELETE FROM guest_pictures WHERE dropoff_id = ? AND hash = ?`).run(link, hash);
      await rm(path, { force: true });
      throw new HttpError(400, 'bad_picture', 'This file is not a picture that a slide can show.');
    }
    this.lib.db
      .prepare(`UPDATE guest_pictures SET mime = ?, width = ?, height = ? WHERE dropoff_id = ? AND hash = ?`)
      .run(type.mime, type.w, type.h, link, hash);
  }

  /** Refuses a submission that names a picture which did not come, or has gone since. */
  need(link: string, pictures: readonly SentPicture[]): void {
    for (const p of pictures)
      if (!this.row(link, p.hash)?.mime)
        throw new HttpError(409, 'pictures_missing', 'Not all pictures arrived. Send the slides again.');
  }

  /** What is here of a submission's pictures. */
  of(link: string, pictures: readonly SentPicture[]): WaitingPicture[] {
    return pictures.flatMap((p) => {
      const r = this.row(link, p.hash);
      return r?.mime ? [{ ...p, mime: r.mime, bytes: r.bytes, width: r.width, height: r.height }] : [];
    });
  }

  fileOf(link: string, p: WaitingPicture): { path: string; mime: string } {
    return { path: this.path(link, p.hash), mime: p.mime };
  }

  /**
   * The pictures as media of whoever asks (`makerScope`), one that is there already used again. `undo` takes back what was
   * made here, for a deck that was not accepted after all.
   */
  async take(
    link: string,
    pictures: readonly WaitingPicture[],
    media: MediaService,
  ): Promise<{ ids: Map<string, string>; keep: () => void; undo: () => Promise<void> }> {
    const ids = new Map<string, string>();
    const made: Media[] = [];
    const undo = async () => {
      for (const m of made) {
        if (!this.lib.media.has(m.id)) continue;
        this.lib.media.delete(m.id);
        this.lib.emit([{ kind: 'media', id: m.id, deleted: true }]);
        await this.store.release(m.original.hash);
      }
    };
    try {
      for (const p of pictures) {
        const tmp = this.store.tmpPath(p.mime.slice('image/'.length));
        // Not here any more (a library brought back from a backup has no such files): the slide goes without it.
        const there = await copyFile(this.path(link, p.hash), tmp, constants.COPYFILE_FICLONE).then(
          () => true,
          (e: NodeJS.ErrnoException) => {
            if (e.code === 'ENOENT') return false;
            throw e;
          },
        );
        if (!there) continue;
        const r = await media.ingestOnce({ path: tmp, hash: p.hash, bytes: p.bytes }, p.name, {
          title: p.name,
          checkExtension: false,
          queue: false,
        });
        if (!r.reused) made.push(r.media);
        ids.set(p.id, r.media.id);
      }
    } catch (e) {
      await undo();
      throw e;
    }
    return { ids, undo, keep: () => made.forEach((m) => void media.queue(m.id)) };
  }

  /** Lets go of what no submission names, and of files whose link is gone. */
  async sweep(): Promise<void> {
    const old = this.lib.db
      .prepare(
        `SELECT p.dropoff_id, p.hash FROM guest_pictures p WHERE p.at <= ? AND NOT EXISTS
           (SELECT 1 FROM guest_submissions s JOIN guest_submission_pictures sp ON sp.submission_id = s.id, json_each(sp.json) j
              WHERE s.dropoff_id = p.dropoff_id AND s.status != 'dismissed' AND json_extract(j.value, '$.hash') = p.hash)`,
      )
      .all(this.now() - UNCLAIMED_MS) as Pick<Row, 'dropoff_id' | 'hash'>[];
    for (const p of old)
      if (!this.writing.has(`${p.dropoff_id}/${p.hash}`))
        this.lib.db
          .prepare(`DELETE FROM guest_pictures WHERE dropoff_id = ? AND hash = ?`)
          .run(p.dropoff_id, p.hash);
    for (const link of await readdir(this.dir).catch(() => [] as string[])) {
      const files = await readdir(join(this.dir, link)).catch(() => [] as string[]);
      let left = files.length;
      for (const f of files)
        if (!this.row(link, f) && !this.writing.has(`${link}/${f}`)) {
          await rm(join(this.dir, link, f), { force: true });
          left--;
        }
      const known = this.lib.db.prepare(`SELECT 1 FROM guest_pictures WHERE dropoff_id = ?`).get(link);
      if (!left && !known) await rm(join(this.dir, link), { recursive: true, force: true });
    }
  }
}
