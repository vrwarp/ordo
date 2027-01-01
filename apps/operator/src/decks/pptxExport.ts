import {
  dressedSlide,
  type Media,
  type Presentation,
  SLIDE_LINK,
  slideWords,
  type Transition,
  withoutFrames,
} from '@ordo/domain';
import { type LinkArea, linkAreas } from '../lib/linkAreas.ts';
import { writeZip } from '../lib/zip.ts';
import { place, type PptxPart, pptxFile, type Rel, xmlText } from './pptxFile.ts';
import { transitionXml } from './transitionXml.ts';
import { drawSlide, shownSlides } from '../services/slidePictures.ts';

/**
 * A deck as a PowerPoint file (design/31 W11, J12): each slide a full-slide picture, so it looks as ordo's screens
 * showed it (finished: a picture has no clicks) and comes in as it does there, with its words as the picture's description, its notes as real notes and its links as clear areas over the picture.
 */
const W = 12_192_000;
const H = 6_858_000;

export type PptxSlide = {
  id?: string;
  picture: Blob;
  words: string;
  notes: string;
  links?: readonly LinkArea[];
  transition?: Transition;
};

/** What a click on a clear area over the picture opens. */
function hotspot(a: LinkArea, k: number, toSlide: boolean): string {
  const emu = (v: number) => Math.round(v * (W / 1920));
  return `<p:sp><p:nvSpPr><p:cNvPr id="${10 + k}" name="Link ${k + 1}"><a:hlinkClick r:id="rIdL${k + 1}"${toSlide ? ' action="ppaction://hlinksldjump"' : ''}/></p:cNvPr><p:cNvSpPr/><p:nvPr/></p:nvSpPr>${place(emu(a.x), emu(a.y), emu(a.w), emu(a.h))}<a:solidFill><a:srgbClr val="FFFFFF"><a:alpha val="0"/></a:srgbClr></a:solidFill><a:ln><a:noFill/></a:ln></p:spPr></p:sp>`;
}

/** The file's parts, for `writeZip`. */
export function pptxParts(title: string, slides: readonly PptxSlide[]): PptxPart[] {
  return pptxFile(
    title,
    slides.map((s, k) => {
      const i = k + 1;
      const links = (s.links ?? []).flatMap((a) => {
        if (!a.link.startsWith(SLIDE_LINK)) return [{ a, to: a.link, slide: false }];
        const at = slides.findIndex((x) => x.id === a.link.slice(SLIDE_LINK.length));
        return at < 0 ? [] : [{ a, to: `slide${at + 1}.xml`, slide: true }];
      });
      return {
        body: `<p:pic><p:nvPicPr><p:cNvPr id="2" name="Slide ${i}" descr="${xmlText(s.words.replace(/\s+/g, ' ').slice(0, 2000))}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>${place(0, 0, W, H)}</p:spPr></p:pic>${links.map((l, x) => hotspot(l.a, x, l.slide)).join('')}`,
        after: transitionXml(s.transition),
        rels: [
          ['rId2', 'image', `../media/image${i}.jpeg`],
          ...links.map((l, x): Rel => [`rIdL${x + 1}`, l.slide ? 'slide' : 'hyperlink', l.to, !l.slide]),
        ],
        files: [{ name: `ppt/media/image${i}.jpeg`, data: s.picture }],
        // `**words**` are a highlight on ordo's screens only.
        notes: s.notes.replaceAll('**', ''),
      };
    }),
    { w: W, h: H },
  );
}

export async function deckToPptx(
  p: Presentation,
  media: (id: string) => Media | undefined,
  onProgress: (frac: number) => void,
): Promise<Blob> {
  const list = shownSlides(p);
  const slides: PptxSlide[] = [];
  for (const s of list) {
    const shown = withoutFrames(dressedSlide(p, s));
    slides.push({
      id: s.id,
      picture: await drawSlide(shown, p, media),
      words: slideWords(shown),
      links: linkAreas(shown, true),
      transition: s.transition ?? p.transition,
      notes: (s.notes ?? '').trim(),
    });
    onProgress(slides.length / list.length);
  }
  return writeZip(
    pptxParts(p.title, slides),
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  );
}
