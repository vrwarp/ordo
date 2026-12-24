import { fileUrl } from '@ordo/client';
import type { Media, Presentation, Slide } from '@ordo/domain';
import { SlideFileHead, SlideFilePage, slideFromFile } from '@ordo/domain/slidefile.ts';
import { slideImages, stillHash, thumbs } from './thumbs.ts';

async function part(hash: string): Promise<unknown> {
  const r = await fetch(fileUrl(hash), { credentials: 'same-origin' });
  if (!r.ok) throw new Error('A slide could not be read from the hub.');
  return r.json();
}

/** A very heavy slide is stored as a simple copy beside a file of its own (design/29): the slide of the file. */
async function wholeSlide(slide: Slide): Promise<Slide> {
  const ref = slide.prerender?.file?.ref;
  if (!ref) return slide;
  const head = SlideFileHead.parse(await part(ref));
  const pages: SlideFilePage[] = [];
  for (const name of head.pages) pages.push(SlideFilePage.parse(await part(name)));
  return slideFromFile(slide, head, pages);
}

/** A slide drawn at full size, as the audience sees it (a JPEG): for print and the exports (design/31 W6, W11). */
export async function drawSlide(
  stored: Slide,
  deck: Pick<Presentation, 'id' | 'backgroundMediaId'>,
  media: (id: string) => Media | undefined,
  width = 1920,
): Promise<Blob> {
  const slide = await wholeSlide(stored);
  const bgId = slide.backgroundMediaId ?? deck.backgroundMediaId;
  const bg = bgId && !slide.clearBackground ? stillHash(media(bgId)) : undefined;
  const fontScope = thumbs.scopeOf(deck.id);
  const picture = await thumbs.draw({
    slide,
    isSong: false,
    images: slideImages(slide, media),
    width,
    height: Math.round((width * 9) / 16),
    ...(bg ? { bg } : {}),
    ...(fontScope ? { fontScope } : {}),
  });
  if (!picture) throw new Error('A slide could not be drawn.');
  return picture;
}

/** The slides a show shows, in order. */
export const shownSlides = (p: Pick<Presentation, 'sections'>): Slide[] =>
  p.sections.flatMap((s) => s.slides).filter((s) => !s.hidden);

/** Notes as plain text (`**words**` are a highlight on ordo's screens). */
export const plainNotes = (s: Slide): string => (s.notes ?? '').replaceAll('**', '').trim();
