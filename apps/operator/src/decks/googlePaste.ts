import { api } from '@ordo/client';
import type { FileSlides } from '../components/appMode.ts';
import type { GoogleCopy } from '../lib/googleClip.ts';
import { useVenueLive } from '../lib/venueLive.ts';
import { writeZip } from '../lib/zip.ts';
import { googlePictures, googleToPptx } from './googleSlides.ts';
import { SERVICE_RUNS } from './importing.ts';
import { slidesFrom } from './slidesFrom.ts';

const AT_ONCE = 6;
const EXT = { 'image/png': 'png', 'image/jpeg': 'jpeg', 'image/gif': 'gif' } as const;

/**
 * Slides or boxes copied in Google Slides, as a deck to take them from: made into a PowerPoint file here and read as
 * a dropped one is. The hub fetches the pictures, which are only addresses on the clipboard.
 */
export async function googleSlides(copy: GoogleCopy, tell: (frac: number) => void): Promise<FileSlides> {
  if (useVenueLive.getState().live) throw new Error(SERVICE_RUNS);
  const wanted = googlePictures(copy);
  const got = new Map<string, { data: Blob; ext: 'png' | 'jpeg' | 'gif' }>();
  let next = 0;
  let done = 0;
  const work = async () => {
    for (let p = wanted[next++]; p; p = wanted[next++]) {
      try {
        const data = await api<Blob>('/import/google-picture', { method: 'POST', json: { url: p.url } });
        const ext = EXT[data.type as keyof typeof EXT];
        if (ext) got.set(p.id, { data, ext });
      } catch {
        // Left out, and counted.
      }
      tell((++done / wanted.length) * 0.3);
    }
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, wanted.length) }, work));
  const deck = googleToPptx(copy, got);
  if (!deck)
    throw new Error('ordo couldn’t read the copied slides. Download them as a PowerPoint file instead.');
  const type = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
  const file = new File([await writeZip(deck.parts, type)], 'Google Slides.pptx', { type });
  const from = await slidesFrom(file, (f) => tell(0.3 + f * 0.7));
  return { ...from, lost: deck.lostPictures };
}
