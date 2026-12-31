import { fileUrl } from '@ordo/client';
import type { Media, Presentation, Slide } from '@ordo/domain';
import { shownBackground } from '@ordo/domain';
import { SlideFileHead, SlideFilePage, slideFromFile } from '@ordo/domain/slidefile.ts';
import { slideImages, stillHash, thumbs } from './thumbs.ts';

export type SlideDrawOpts = {
  readFile?: (hash: string) => Promise<Blob>;
  cacheName?: string;
  guest?: boolean;
  /** Where pictures are that are not among the library's files, by hash. */
  urls?: Record<string, string>;
};

async function part(hash: string, readFile?: (hash: string) => Promise<Blob>): Promise<unknown> {
  if (readFile) {
    const blob = await readFile(hash);
    return JSON.parse(await blob.text());
  }
  const r = await fetch(fileUrl(hash), { credentials: 'same-origin' });
  if (!r.ok) throw new Error('A slide could not be read from the hub.');
  return r.json();
}

/** A very heavy slide is stored as a simple copy beside a file of its own (design/29): the slide of the file. */
export async function wholeSlide(slide: Slide, readFile?: (hash: string) => Promise<Blob>): Promise<Slide> {
  const ref = slide.prerender?.file?.ref;
  if (!ref) return slide;
  const head = SlideFileHead.parse(await part(ref, readFile));
  const pages: SlideFilePage[] = [];
  for (const name of head.pages) pages.push(SlideFilePage.parse(await part(name, readFile)));
  return slideFromFile(slide, head, pages);
}

/** A slide drawn at full size, as the audience sees it (a JPEG): for print and the exports (design/31 W6, W11). */
export async function drawSlide(
  stored: Slide,
  deck: Pick<Presentation, 'id' | 'backgroundMediaId'> & { sections?: { slides: Slide[] }[] },
  media: (id: string) => Media | undefined,
  width = 1920,
  opts?: SlideDrawOpts,
): Promise<Blob> {
  const slide = await wholeSlide(stored, opts?.readFile);
  const bgId = shownBackground(deck, slide);
  const bg = bgId ? stillHash(media(bgId)) : undefined;
  const fontScope = thumbs.scopeOf(deck.id);
  const picture = await thumbs.draw({
    slide,
    isSong: false,
    images: slideImages(slide, media),
    width,
    height: Math.round((width * 9) / 16),
    ...(bg ? { bg } : {}),
    ...(fontScope ? { fontScope } : {}),
    ...(opts?.cacheName ? { cacheName: opts.cacheName } : {}),
    ...(opts?.guest ? { guest: true } : {}),
    ...(opts?.urls ? { urls: opts.urls } : {}),
  });
  if (!picture) throw new Error('A slide could not be drawn.');
  return picture;
}

/** The slides a show shows, in order. */
export const shownSlides = (p: Pick<Presentation, 'sections'>): Slide[] =>
  p.sections.flatMap((s) => s.slides).filter((s) => !s.hidden);
