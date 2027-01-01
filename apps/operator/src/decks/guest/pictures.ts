import { ApiFailure, api } from '@ordo/client';
import { drawnMediaIds, type Media, type Presentation, type Slide, slideMediaIds } from '@ordo/domain';
import { shownBackground } from '@ordo/domain';
import { stillHash } from '../../services/thumbs.ts';

/** The hub's limit for one picture (guestpictures.ts), and how much of it one request brings: half of what one may, for a slow line. */
export const PICTURE_BYTES = 20 * 1024 * 1024;
export const PIECE_BYTES = 256 * 1024;
const TYPES = /^image\/(?:png|jpeg|webp|gif)$/i;

type Sections = Presentation['sections'];
export type PictureToSend = { id: string; hash: string; name: string; bytes: number };
export type ToSend = {
  sections: Sections;
  pictures: PictureToSend[];
  /** How many pictures and clips stay behind: too large, of another kind, or not in this browser any more. */
  left: number;
};

/** The picture behind a slide, if it shows one. */
const behind = (p: Pick<Presentation, 'backgroundMediaId' | 'sections'>, s: Slide) => shownBackground(p, s);

/**
 * What of a deck goes to the church: its slides, each with the background it is shown on (a drop-off takes slides only, not
 * what the deck says for all of them), and the pictures they draw.
 */
export function deckToSend(p: Presentation, media: readonly Media[]): ToSend {
  const byId = new Map(media.map((m) => [m.id, m]));
  const sections = p.sections.map((sec) => ({
    ...sec,
    slides: sec.slides.map((s) => {
      const bg = behind(p, s);
      return bg ? { ...s, backgroundMediaId: bg } : s;
    }),
  }));
  const pictures = new Map<string, PictureToSend>();
  const left = new Set<string>();
  for (const s of sections.flatMap((x) => x.slides)) {
    const bg = behind(p, s);
    for (const id of [...drawnMediaIds(s), ...slideMediaIds(s), ...(bg ? [bg] : [])]) {
      const m = byId.get(id);
      const hash = m?.kind === 'image' ? stillHash(m) : undefined;
      const file = m && hash ? [m.delivery, m.original, m.poster].find((f) => f?.hash === hash) : undefined;
      if (m && hash && file && TYPES.test(file.mime) && file.bytes <= PICTURE_BYTES)
        pictures.set(id, { id, hash, name: m.name, bytes: file.bytes });
      else left.add(id);
    }
  }
  return { sections, pictures: [...pictures.values()], left: left.size };
}

/** One picture in pieces, from where the hub has it. */
async function sendPicture(at: string, hash: string, file: Blob): Promise<void> {
  let offset = 0;
  let stuck = 0;
  for (;;) {
    const path = `${at}/pictures/${hash}?offset=${offset}&bytes=${file.size}`;
    try {
      const r = await api<{ have: number; done: boolean }>(path, {
        method: 'PUT',
        headers: { 'content-type': 'application/offset+octet-stream' },
        body: file.slice(offset, offset + PIECE_BYTES),
      });
      if (r.done) return;
      stuck = r.have > offset ? 0 : stuck + 1;
      offset = r.have;
      if (stuck > 3) throw new Error('A picture could not be sent. Try again.');
    } catch (e) {
      // The line broke, the hub is starting again, or it still has the piece from before: a few times.
      const passing = !(e instanceof ApiFailure) || (e.status >= 500 && e.status !== 507) || e.status === 409;
      if (!passing || ++stuck > 3) throw e;
      await new Promise((r) => setTimeout(r, 500 * 2 ** stuck));
    }
  }
}

/** Sends the pictures and returns those that arrived. One that the hub does not take as a picture stays behind. */
export async function sendPictures(
  at: string,
  pictures: readonly PictureToSend[],
  read: (hash: string) => Promise<Blob>,
  progress: (n: number) => void,
): Promise<PictureToSend[]> {
  const there = new Set<string>();
  const refused = new Set<string>();
  for (const [i, p] of pictures.entries()) {
    progress(i + 1);
    if (there.has(p.hash) || refused.has(p.hash)) continue;
    const file = await read(p.hash).catch(() => undefined);
    try {
      if (!file) refused.add(p.hash);
      else {
        await sendPicture(at, p.hash, file);
        there.add(p.hash);
      }
    } catch (e) {
      if (!(e instanceof ApiFailure && e.code === 'bad_picture')) throw e;
      refused.add(p.hash);
    }
  }
  return pictures.filter((p) => there.has(p.hash));
}
