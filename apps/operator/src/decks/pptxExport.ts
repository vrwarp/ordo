import { dressedSlide, type Media, type Presentation, SLIDE_LINK, slideWords } from '@ordo/domain';
import { type LinkArea, linkAreas } from '../lib/linkAreas.ts';
import { writeZip } from '../lib/zip.ts';
import { drawSlide, plainNotes, shownSlides } from '../services/slidePictures.ts';

/**
 * A deck as a PowerPoint file (design/31 W11, J12): each slide a full-slide picture, so it looks as ordo's screens
 * showed it, with its words as the picture's description, its notes as real notes and its links as clear areas over the picture.
 */
const NS =
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const CT = 'application/vnd.openxmlformats-officedocument.presentationml';
const W = 12_192_000;
const H = 6_858_000;

/** Text for XML: what it cannot hold goes. */
export function xmlText(s: string): string {
  return s
    .replace(/[^\t\n\r\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

type Rel = [id: string, type: string, target: string, outside?: boolean];
const rels = (list: readonly Rel[]) =>
  `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list
    .map(
      ([id, type, target, outside]) =>
        `<Relationship Id="${id}" Type="${REL}/${type}" Target="${xmlText(target)}"${outside ? ' TargetMode="External"' : ''}/>`,
    )
    .join('')}</Relationships>`;

const GROUP =
  '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
const MAP =
  '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>';
const BG = '<p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg>';

function theme(name: string): string {
  const c = (n: string, v: string) => `<a:${n}><a:srgbClr val="${v}"/></a:${n}>`;
  const font = '<a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/>';
  const fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  const line = `<a:ln w="6350">${fill}<a:prstDash val="solid"/></a:ln>`;
  const fx = '<a:effectStyle><a:effectLst/></a:effectStyle>';
  return `${HEAD}<a:theme ${NS.split(' xmlns:r')[0]} name="${name}"><a:themeElements><a:clrScheme name="ordo">${[
    c('dk1', '000000'),
    c('lt1', 'FFFFFF'),
    c('dk2', '44546A'),
    c('lt2', 'E7E6E6'),
    c('accent1', '4472C4'),
    c('accent2', 'ED7D31'),
    c('accent3', 'A5A5A5'),
    c('accent4', 'FFC000'),
    c('accent5', '5B9BD5'),
    c('accent6', '70AD47'),
    c('hlink', '0563C1'),
    c('folHlink', '954F72'),
  ].join(
    '',
  )}</a:clrScheme><a:fontScheme name="ordo"><a:majorFont>${font}</a:majorFont><a:minorFont>${font}</a:minorFont></a:fontScheme><a:fmtScheme name="ordo"><a:fillStyleLst>${fill.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${line.repeat(3)}</a:lnStyleLst><a:effectStyleLst>${fx.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${fill.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
}

const place = (x: number, y: number, cx: number, cy: number) =>
  `<p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>`;

/** The notes page's two placeholders: the slide's picture and the words. */
function notesShapes(words?: string): string {
  const paras = (words ?? '')
    .split('\n')
    .map((l) => (l ? `<a:p><a:r><a:rPr lang="en-US"/><a:t>${xmlText(l)}</a:t></a:r></a:p>` : '<a:p/>'))
    .join('');
  const img = place(685_800, 1_143_000, 5_486_400, 3_086_100);
  const body = place(685_800, 4_400_550, 5_486_400, 3_600_450);
  return `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr>${words === undefined ? `${img}</p:spPr>` : '<p:spPr/>'}</p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr>${words === undefined ? `${body}</p:spPr>` : '<p:spPr/>'}<p:txBody><a:bodyPr/><a:lstStyle/>${paras}</p:txBody></p:sp>`;
}

export type PptxSlide = {
  id?: string;
  picture: Blob;
  words: string;
  notes: string;
  links?: readonly LinkArea[];
};

/** What a click on a clear area over the picture opens. */
function hotspot(a: LinkArea, k: number, toSlide: boolean): string {
  const emu = (v: number) => Math.round(v * (W / 1920));
  return `<p:sp><p:nvSpPr><p:cNvPr id="${10 + k}" name="Link ${k + 1}"><a:hlinkClick r:id="rIdL${k + 1}"${toSlide ? ' action="ppaction://hlinksldjump"' : ''}/></p:cNvPr><p:cNvSpPr/><p:nvPr/></p:nvSpPr>${place(emu(a.x), emu(a.y), emu(a.w), emu(a.h))}<a:solidFill><a:srgbClr val="FFFFFF"><a:alpha val="0"/></a:srgbClr></a:solidFill><a:ln><a:noFill/></a:ln></p:spPr></p:sp>`;
}

/** The file's parts, for `writeZip`. */
export function pptxParts(
  title: string,
  slides: readonly PptxSlide[],
): { name: string; data: Blob | string }[] {
  const n = slides.map((_, i) => i + 1);
  const withNotes = slides.some((s) => s.notes);
  const type = (part: string, t: string) => `<Override PartName="/${part}" ContentType="${t}"/>`;
  const files: { name: string; data: Blob | string }[] = [
    {
      name: '[Content_Types].xml',
      data: `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpeg" ContentType="image/jpeg"/>${[
        type('ppt/presentation.xml', `${CT}.presentation.main+xml`),
        type('ppt/slideMasters/slideMaster1.xml', `${CT}.slideMaster+xml`),
        type('ppt/slideLayouts/slideLayout1.xml', `${CT}.slideLayout+xml`),
        type('ppt/theme/theme1.xml', 'application/vnd.openxmlformats-officedocument.theme+xml'),
        type('docProps/core.xml', 'application/vnd.openxmlformats-package.core-properties+xml'),
        ...(withNotes
          ? [
              type('ppt/notesMasters/notesMaster1.xml', `${CT}.notesMaster+xml`),
              type('ppt/theme/theme2.xml', 'application/vnd.openxmlformats-officedocument.theme+xml'),
            ]
          : []),
        ...n.map((i) => type(`ppt/slides/slide${i}.xml`, `${CT}.slide+xml`)),
        ...n
          .filter((i) => slides[i - 1]!.notes)
          .map((i) => type(`ppt/notesSlides/notesSlide${i}.xml`, `${CT}.notesSlide+xml`)),
      ].join('')}</Types>`,
    },
    {
      name: '_rels/.rels',
      data: `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="ppt/presentation.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`,
    },
    {
      name: 'docProps/core.xml',
      data: `${HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${xmlText(title)}</dc:title></cp:coreProperties>`,
    },
    {
      name: 'ppt/presentation.xml',
      data: `${HEAD}<p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>${withNotes ? '<p:notesMasterIdLst><p:notesMasterId r:id="rId2"/></p:notesMasterIdLst>' : ''}<p:sldIdLst>${n.map((i) => `<p:sldId id="${255 + i}" r:id="rId${i + 2}"/>`).join('')}</p:sldIdLst><p:sldSz cx="${W}" cy="${H}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
    },
    {
      name: 'ppt/_rels/presentation.xml.rels',
      data: rels([
        ['rId1', 'slideMaster', 'slideMasters/slideMaster1.xml'],
        ...(withNotes
          ? [['rId2', 'notesMaster', 'notesMasters/notesMaster1.xml'] as [string, string, string]]
          : []),
        ...n.map((i): [string, string, string] => [`rId${i + 2}`, 'slide', `slides/slide${i}.xml`]),
        ['rIdT', 'theme', 'theme/theme1.xml'],
      ]),
    },
    { name: 'ppt/theme/theme1.xml', data: theme('ordo') },
    {
      name: 'ppt/slideMasters/slideMaster1.xml',
      data: `${HEAD}<p:sldMaster ${NS}><p:cSld>${BG}<p:spTree>${GROUP}</p:spTree></p:cSld>${MAP}<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`,
    },
    {
      name: 'ppt/slideMasters/_rels/slideMaster1.xml.rels',
      data: rels([
        ['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'],
        ['rId2', 'theme', '../theme/theme1.xml'],
      ]),
    },
    {
      name: 'ppt/slideLayouts/slideLayout1.xml',
      data: `${HEAD}<p:sldLayout ${NS} type="blank" preserve="1"><p:cSld name="Blank"><p:spTree>${GROUP}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`,
    },
    {
      name: 'ppt/slideLayouts/_rels/slideLayout1.xml.rels',
      data: rels([['rId1', 'slideMaster', '../slideMasters/slideMaster1.xml']]),
    },
  ];
  if (withNotes)
    files.push(
      {
        name: 'ppt/notesMasters/notesMaster1.xml',
        data: `${HEAD}<p:notesMaster ${NS}><p:cSld>${BG}<p:spTree>${GROUP}${notesShapes()}</p:spTree></p:cSld>${MAP}</p:notesMaster>`,
      },
      {
        name: 'ppt/notesMasters/_rels/notesMaster1.xml.rels',
        data: rels([['rId1', 'theme', '../theme/theme2.xml']]),
      },
      { name: 'ppt/theme/theme2.xml', data: theme('ordo notes') },
    );
  slides.forEach((s, k) => {
    const i = k + 1;
    const links = (s.links ?? []).flatMap((a) => {
      if (!a.link.startsWith(SLIDE_LINK)) return [{ a, to: a.link, slide: false }];
      const at = slides.findIndex((x) => x.id === a.link.slice(SLIDE_LINK.length));
      return at < 0 ? [] : [{ a, to: `slide${at + 1}.xml`, slide: true }];
    });
    files.push(
      {
        name: `ppt/slides/slide${i}.xml`,
        data: `${HEAD}<p:sld ${NS}><p:cSld><p:spTree>${GROUP}<p:pic><p:nvPicPr><p:cNvPr id="2" name="Slide ${i}" descr="${xmlText(s.words.replace(/\s+/g, ' ').slice(0, 2000))}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>${place(0, 0, W, H)}</p:spPr></p:pic>${links.map((l, x) => hotspot(l.a, x, l.slide)).join('')}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`,
      },
      {
        name: `ppt/slides/_rels/slide${i}.xml.rels`,
        data: rels([
          ['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'],
          ['rId2', 'image', `../media/image${i}.jpeg`],
          ...(s.notes ? [['rId3', 'notesSlide', `../notesSlides/notesSlide${i}.xml`] as Rel] : []),
          ...links.map((l, x): Rel => [`rIdL${x + 1}`, l.slide ? 'slide' : 'hyperlink', l.to, !l.slide]),
        ]),
      },
      { name: `ppt/media/image${i}.jpeg`, data: s.picture },
    );
    if (s.notes)
      files.push(
        {
          name: `ppt/notesSlides/notesSlide${i}.xml`,
          data: `${HEAD}<p:notes ${NS}><p:cSld><p:spTree>${GROUP}${notesShapes(s.notes)}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>`,
        },
        {
          name: `ppt/notesSlides/_rels/notesSlide${i}.xml.rels`,
          data: rels([
            ['rId1', 'notesMaster', '../notesMasters/notesMaster1.xml'],
            ['rId2', 'slide', `../slides/slide${i}.xml`],
          ]),
        },
      );
  });
  return files;
}

export async function deckToPptx(
  p: Presentation,
  media: (id: string) => Media | undefined,
  onProgress: (frac: number) => void,
): Promise<Blob> {
  const list = shownSlides(p);
  const slides: PptxSlide[] = [];
  for (const s of list) {
    const shown = dressedSlide(p, s);
    slides.push({
      id: s.id,
      picture: await drawSlide(shown, p, media),
      words: slideWords(shown),
      links: linkAreas(shown),
      notes: plainNotes(s),
    });
    onProgress(slides.length / list.length);
  }
  return writeZip(
    pptxParts(p.title, slides),
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  );
}
