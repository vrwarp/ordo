/**
 * Pictures for an assistant's slides (design/52 §5.2). The assistant gets a link for a quarter of an hour: the person opens it and
 * chooses files, or an assistant with a computer of its own sends them there. What comes is a picture of that person's, like any they
 * add in Decks. The hub fetches nothing from an address an assistant names.
 *
 * The links are in memory: one that a restart ended is asked for again. Library process.
 */
import { open, rm } from 'node:fs/promises';
import type { Readable } from 'node:stream';
import type { Media } from '@ordo/domain';
import { gone, HttpError } from '../../errors.ts';
import { pictureIn } from '../../guestpictures.ts';
import { makerScope } from '../../reqctx.ts';
import type { LibraryApiCtx } from '../../routeKit.ts';
import { newSecret, sha256 } from '../../secrets.ts';
import { tooLarge } from '../../store.ts';
import type { Grant } from '../store.ts';

export const LINK_MS = 15 * 60_000;
export const PICTURE_MAX = 25 * 1024 * 1024;
/** Pictures through one link, and links that are open at once. */
const EACH = 20;
const LINKS = 200;
/** A picture is usually ready this soon; one that is not is still good to use. */
const READY_MS = 8000;

type Link = { grant: string; person: string; until: number; left: number };

export class PictureLinks {
  private links = new Map<string, Link>();
  private ctx: LibraryApiCtx;
  /** Whether the assistant that asked for a link may still work on decks. */
  private still: (grant: string) => boolean;
  private now: () => number;
  constructor(ctx: LibraryApiCtx, still: (grant: string) => boolean, now: () => number = Date.now) {
    this.ctx = ctx;
    this.still = still;
    this.now = now;
  }

  make(g: Grant): string {
    const now = this.now();
    for (const [k, l] of this.links) if (l.until < now) this.links.delete(k);
    // The oldest goes: one assistant that asks for many takes them from nobody for long.
    while (this.links.size >= LINKS) this.links.delete(this.links.keys().next().value!);
    const key = newSecret();
    this.links.set(sha256(key), { grant: g.id, person: g.person.id, until: now + LINK_MS, left: EACH });
    return key;
  }

  private link(key: string): Link {
    const l = this.links.get(sha256(key));
    if (!l || l.until < this.now() || !this.still(l.grant)) throw gone('link');
    return l;
  }

  /** Before a byte of the body is read: nobody without a link sends the hub a picture. */
  async add(key: string, name: string, bytes: number, body: Readable): Promise<Media> {
    const l = this.link(key);
    if (l.left < 1)
      throw new HttpError(413, 'pictures_full', `This link took ${EACH} pictures. Ask for a new one.`);
    if (bytes > PICTURE_MAX) throw tooLarge(PICTURE_MAX);
    const { disk, store, media, lib } = this.ctx;
    l.left--;
    let path: string | undefined;
    try {
      await disk.assertRoom(bytes);
      const got = await store.receive(body, PICTURE_MAX);
      path = got.path;
      const fh = await open(path, 'r');
      const type = await pictureIn(fh).finally(() => fh.close());
      if (!type)
        throw new HttpError(
          415,
          'bad_picture',
          'This file is not a picture that a slide can show. Send a PNG, JPEG, WebP or GIF.',
        );
      // It took a while: whoever was let out in the meantime adds nothing.
      this.link(key);
      const title =
        name
          .replace(/\.[a-z0-9]{1,5}$/i, '')
          .trim()
          .slice(0, 200) || 'Picture';
      const made = await makerScope.run({ owner: l.person, booth: false, everyone: false }, () =>
        media.ingest(got, `picture.${type.ext}`, { title }),
      );
      path = undefined;
      for (const end = Date.now() + READY_MS; Date.now() < end; ) {
        const now = lib.media.get(made.id);
        if (!now || now.state === 'ready' || now.state === 'failed') return now ?? made;
        await new Promise((r) => setTimeout(r, 100));
      }
      return made;
    } catch (e) {
      l.left++;
      if (path) await rm(path, { force: true });
      throw e;
    }
  }
}
