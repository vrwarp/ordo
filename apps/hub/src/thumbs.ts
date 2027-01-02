/**
 * The thumbnails of slides (design/52): drawn by a browser, kept here for every other one. A folder for each presentation,
 * `thumbs/<presentation>/<key>.jpg`, and nothing in the database or the content store: a thumbnail is no part of the library,
 * can be made again at any time, and is in no backup. Its name says all that decides what it looks like, so it is never out of
 * date; what nobody asks for any more goes.
 */
import { randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readdir, rename, rm, rmdir, stat, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { THUMB_SIZE } from '@ordo/domain/thumbSize.ts';
import type { Logger } from 'pino';
import { badRequest, errorMessage, HttpError } from './errors.ts';
import type { LiveView } from './liveview.ts';
import { readPictureHeader } from './pptx/pictures.ts';

export const THUMB_LIMITS = {
  /** Of one picture: what 640 × 360 comes to is some 30 KB. */
  bytes: 512 * 1024,
  /** Of them all. */
  totalBytes: 2 * 1024 ** 3,
  /** Not asked for in so long: it goes. */
  unusedMs: 60 * 86_400_000,
  /** Keys of one question of what is missing. */
  ask: 5000,
} as const;
const DAY_MS = 86_400_000;
const FIRST_TIDY_MS = 10 * 60_000;
const KEY_RE = /^[0-9a-f]{64}$/;
/** A folder's name: an id that could be anything else is none. */
const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

type Entry = { path: string; bytes: number; used: number };

export class ThumbStore {
  private dir: string;
  private live: LiveView;
  private log: Logger;
  private timer: NodeJS.Timeout | undefined;
  /** What is there, by presentation, once it was looked at: the many questions of a grid cost no folder read each. */
  private known = new Map<string, Promise<Set<string>>>();
  private bytes: number | undefined;

  constructor(dataDir: string, live: LiveView, log: Logger) {
    this.dir = join(dataDir, 'thumbs');
    this.live = live;
    this.log = log;
  }

  /** Looks once a day, the first time some minutes after the start. Returns how to stop. */
  start(): () => void {
    const look = () => {
      void this.tidy().catch((e) => this.log.warn({ err: errorMessage(e) }, 'thumbnails were not tidied'));
      this.timer = setTimeout(look, DAY_MS).unref();
    };
    this.timer = setTimeout(look, FIRST_TIDY_MS).unref();
    return () => clearTimeout(this.timer);
  }

  private folder(id: string): string {
    if (!ID_RE.test(id)) throw badRequest('This is no id of a presentation', 'bad_id');
    return join(this.dir, id);
  }

  private keys(id: string): Promise<Set<string>> {
    let k = this.known.get(id);
    if (!k) {
      k = readdir(this.folder(id)).then(
        (names) => new Set(names.filter((n) => n.endsWith('.jpg')).map((n) => n.slice(0, -4))),
        () => new Set<string>(),
      );
      this.known.set(id, k);
    }
    return k;
  }

  private file(id: string, key: string): string {
    if (!KEY_RE.test(key)) throw badRequest('key is 64 hex characters', 'bad_key');
    return join(this.folder(id), `${key}.jpg`);
  }

  /** The picture, or undefined. */
  async open(id: string, key: string) {
    const path = this.file(id, key);
    if (!(await this.keys(id)).has(key)) return undefined;
    const st = await stat(path).catch(() => undefined);
    if (!st) {
      this.known.delete(id);
      return undefined;
    }
    // When it was last of use, to the day.
    const now = new Date();
    if (now.getTime() - st.mtimeMs > DAY_MS) void utimes(path, now, now).catch(() => undefined);
    return { bytes: st.size, stream: createReadStream(path) };
  }

  /** Which of these keys have no picture. */
  async missing(id: string, keys: readonly string[]): Promise<string[]> {
    const have = await this.keys(id);
    return keys.filter((k) => !have.has(k));
  }

  /** Keep one. False: it was here already, and stays as it is. */
  async put(id: string, key: string, body: Buffer): Promise<boolean> {
    const path = this.file(id, key);
    if (!this.live.known() || this.live.mode() === 'live')
      throw new HttpError(
        503,
        'paused_during_service',
        'Thumbnails are paused during the service. Try again after End service.',
      );
    if (!body.length || body.length > THUMB_LIMITS.bytes)
      throw badRequest(`A thumbnail is at most ${THUMB_LIMITS.bytes / 1024} KB`, 'bad_picture');
    if ((await this.keys(id)).has(key)) return false;
    const dir = this.folder(id);
    await mkdir(dir, { recursive: true });
    // Never half a picture under its name.
    const tmp = join(dir, `.${randomBytes(6).toString('hex')}.part`);
    try {
      await writeFile(tmp, body);
      const h = await readPictureHeader(tmp).catch(() => undefined);
      if (h?.format !== 'jpeg' || h.width !== THUMB_SIZE.width || h.height !== THUMB_SIZE.height)
        throw badRequest(`Send a JPEG of exactly ${THUMB_SIZE.width}×${THUMB_SIZE.height}.`, 'bad_picture');
      await rename(tmp, path);
    } catch (e) {
      await rm(tmp, { force: true });
      throw e;
    }
    (await this.keys(id)).add(key);
    if (this.bytes !== undefined) this.bytes += body.length;
    return true;
  }

  /** The presentation is gone for good. */
  async forget(id: string): Promise<void> {
    this.known.delete(id);
    if (ID_RE.test(id)) await rm(join(this.dir, id), { recursive: true, force: true });
  }

  /** For hub health: counted once a day, and with each one that comes. */
  healthFields(): { thumbBytes?: number } {
    return this.bytes === undefined ? {} : { thumbBytes: this.bytes };
  }

  /** What nobody asked for in a long time goes, and the longest unasked while there is too much. Never during a service. */
  async tidy(
    now = Date.now(),
    limits: { totalBytes: number; unusedMs: number } = THUMB_LIMITS,
  ): Promise<number> {
    if (!this.live.known() || this.live.mode() === 'live') return 0;
    const all: Entry[] = [];
    for (const id of await readdir(this.dir).catch(() => [])) {
      for (const name of await readdir(join(this.dir, id)).catch(() => [])) {
        const path = join(this.dir, id, name);
        const st = await stat(path).catch(() => undefined);
        if (st?.isFile()) all.push({ path, bytes: st.size, used: st.mtimeMs });
      }
    }
    all.sort((a, b) => a.used - b.used);
    let total = all.reduce((n, e) => n + e.bytes, 0);
    let gone = 0;
    for (const e of all) {
      // A part left by a hub that was stopped while it wrote.
      const part = e.path.endsWith('.part') && now - e.used > DAY_MS;
      if (!part && now - e.used <= limits.unusedMs && total <= limits.totalBytes) continue;
      await rm(e.path, { force: true });
      total -= e.bytes;
      gone++;
    }
    this.known.clear();
    this.bytes = total;
    for (const id of await readdir(this.dir).catch(() => []))
      await rmdir(join(this.dir, id)).catch(() => undefined);
    if (gone) this.log.info({ files: gone }, 'thumbnails nobody asked for were removed');
    return gone;
  }
}
