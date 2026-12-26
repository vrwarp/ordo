import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { png } from './png.ts';
import {
  corpusDecks,
  deckFolder,
  deckLabel,
  deckPicked,
  embeddedFonts,
  exportSize,
  type FontUse,
  fontUses,
  goldenFolder,
  hostFonts,
  isCloudFont,
  jpegInfo,
  pairGoldens,
  pairSlides,
  parseCsv,
  parsePptwebArgs,
  parseSsimLog,
  type PptwebDeck,
  type PptwebSlide,
  pptwebFeatures,
  reliability,
  slideFonts,
  slideOrder,
  slideParts,
  slideSizeEmu,
  slideStructure,
  summarize,
  themeFonts,
} from './pptweb.ts';
import { scoreGolden } from './pptweb-score.ts';

/** A JPEG head: SOI, an APP0 of 16 bytes, then a SOF (`marker`) of `w`x`h` with 3 components sampled `y`,1x1,1x1. */
function jpegHead(w: number, h: number, y = 0x22, marker = 0xc0): Uint8Array {
  return new Uint8Array([
    0xff,
    0xd8,
    0xff,
    0xe0,
    0x00,
    0x10,
    ...new Array(14).fill(0),
    0xff,
    marker,
    0x00,
    0x11,
    0x08,
    h >> 8,
    h & 0xff,
    w >> 8,
    w & 0xff,
    0x03,
    0x01,
    y,
    0x00,
    0x02,
    0x11,
    0x01,
    0x03,
    0x11,
    0x01,
  ]);
}

describe('the corpus manifests', () => {
  it('reads CSV with quoted commas, quotes and newlines', () => {
    expect(parseCsv('a,b\n1,"x, ""y""\nz"\r\n2,\n')).toEqual([
      ['a', 'b'],
      ['1', 'x, "y"\nz'],
      ['2', ''],
    ]);
  });

  it('joins manifest.json with renderings-manifest.csv', () => {
    const csv =
      'filename,category,slides,images,status,notes\nA.pptx,church,2,2,rendered,\nB.pptx,general,0,0,zero_slides,"none, at all"\n';
    const decks = corpusDecks(
      [
        { id: 3, filename: 'A.pptx', category: 'church', slides: 2, features: 'images;transition' },
        { id: 9, filename: 'B.pptx', category: 'general', slides: 0, features: ['x'] },
        { id: 'bad', filename: 'C.pptx', category: 'general' },
      ],
      csv,
    );
    expect(decks).toEqual([
      {
        id: 3,
        filename: 'A.pptx',
        category: 'church',
        features: ['images', 'transition'],
        status: 'rendered',
        slides: 2,
      },
      { id: 9, filename: 'B.pptx', category: 'general', features: ['x'], status: 'zero_slides', slides: 0 },
    ]);
    expect(deckLabel(decks[0]!)).toBe('church#3');
    expect(deckFolder(decks[0]!)).toBe('church-003');
  });
});

describe('pairing goldens with slides', () => {
  it('finds a deck folder by its file name without the extension', () => {
    expect(goldenFolder({ category: 'edge-cases', filename: 'x.y.pptx' })).toBe('renderings/edge-cases/x.y');
  });

  it('numbers goldens slide-NN.jpg, ignoring other files', () => {
    const g = pairGoldens([
      'slide-10.jpg',
      'slide-02.jpg',
      'notes.txt',
      'slide-01.jpeg',
      'slide-00.jpg',
      'slide-x.jpg',
    ]);
    expect([...g]).toEqual([
      [1, 'slide-01.jpeg'],
      [2, 'slide-02.jpg'],
      [10, 'slide-10.jpg'],
    ]);
  });

  it('gives each golden its shown slide; a hidden slide has none', () => {
    const goldens = new Map([
      [1, 'slide-01.jpg'],
      [2, 'slide-02.jpg'],
      [3, 'slide-03.jpg'],
    ]);
    // Presentation slide 2 (index 1) hidden: shown slides are indexes 0 and 2.
    expect(pairSlides(goldens, [0, 2])).toEqual([
      { n: 1, golden: 'slide-01.jpg', shownIndex: 0 },
      { n: 2, golden: 'slide-02.jpg' },
      { n: 3, golden: 'slide-03.jpg', shownIndex: 1 },
    ]);
    expect(pairSlides(goldens, undefined).map((p) => p.shownIndex)).toEqual([0, 1, 2]);
  });
});

describe('golden sizes', () => {
  it('reads a JPEG frame size and chroma sampling', () => {
    expect(jpegInfo(jpegHead(1280, 720))).toEqual({ w: 1280, h: 720, components: 3, sampling: '4:2:0' });
    expect(jpegInfo(jpegHead(189, 113, 0x11, 0xc2))).toEqual({
      w: 189,
      h: 113,
      components: 3,
      sampling: '4:4:4',
    });
    expect(jpegInfo(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBeUndefined();
    expect(jpegInfo(jpegHead(10, 10).slice(0, 24))).toBeUndefined();
  });

  it('exports the slide at 96 dpi, each side rounded', () => {
    expect(exportSize(12192000, 6858000)).toEqual({ w: 1280, h: 720 });
    expect(exportSize(9144000, 6858000)).toEqual({ w: 960, h: 720 });
    expect(exportSize(9144000, 5143500)).toEqual({ w: 960, h: 540 });
    // 17,345,025 EMU is 1821.0 px; 8,640,000 x 5,760,000 is 907.09 x 604.72.
    expect(exportSize(17345025, 9753600)).toEqual({ w: 1821, h: 1024 });
    expect(exportSize(8640000, 5760000)).toEqual({ w: 907, h: 605 });
  });
});

const PRES = `<p:presentation><p:sldIdLst><p:sldId id="257" r:id="rId3"/><p:sldId id="256" r:id="rId2"/></p:sldIdLst>
<p:sldSz cx="12192000" cy="6858000"/><p:embeddedFontLst><p:embeddedFont><p:font typeface="Bebas Neue"/></p:embeddedFont>
<p:embeddedFont><p:font typeface="Cookie" pitchFamily="2"/></p:embeddedFont></p:embeddedFontLst></p:presentation>`;
const PRES_RELS = `<Relationships><Relationship Id="rId1" Type="http://x/slideMaster" Target="slideMasters/slideMaster1.xml"/>
<Relationship Id="rId2" Type="http://x/slide" Target="slides/slide1.xml"/>
<Relationship Id="rId3" Type="http://x/slide" Target="slides/slide2.xml"/></Relationships>`;
const THEME = `<a:theme><a:fontScheme><a:majorFont><a:latin typeface="Calibri Light"/><a:ea typeface=""/></a:majorFont>
<a:minorFont><a:latin typeface="Calibri"/><a:ea typeface="Yu Gothic"/></a:minorFont></a:fontScheme></a:theme>`;

describe('deck XML', () => {
  it('reads the slide order, size and embedded fonts', () => {
    expect(slideOrder(PRES, PRES_RELS)).toEqual(['ppt/slides/slide2.xml', 'ppt/slides/slide1.xml']);
    expect(slideSizeEmu(PRES)).toEqual({ cx: 12192000, cy: 6858000 });
    expect(embeddedFonts(PRES)).toEqual(['Bebas Neue', 'Cookie']);
    expect(embeddedFonts('<p:presentation/>')).toEqual([]);
  });

  it('reads the theme fonts', () => {
    const t = themeFonts(THEME);
    expect(t.get('+mj-lt')).toBe('Calibri Light');
    expect(t.get('+mn-lt')).toBe('Calibri');
    expect(t.get('+mn-ea')).toBe('Yu Gothic');
    expect(t.has('+mj-ea')).toBe(false);
  });

  it("finds the theme of a slide's master", () => {
    const parts: Record<string, string> = {
      'ppt/slides/slide1.xml': '<p:sld/>',
      'ppt/slides/_rels/slide1.xml.rels':
        '<Relationships><Relationship Id="r1" Type="http://x/slideLayout" Target="../slideLayouts/slideLayout2.xml"/></Relationships>',
      'ppt/slideLayouts/_rels/slideLayout2.xml.rels':
        '<Relationships><Relationship Id="r1" Type="http://x/slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>',
      'ppt/slideMasters/_rels/slideMaster1.xml.rels':
        '<Relationships><Relationship Id="r9" Type="http://x/theme" Target="../theme/theme3.xml"/></Relationships>',
      'ppt/theme/theme3.xml': THEME,
    };
    expect(slideParts('ppt/slides/slide1.xml', (n) => parts[n] ?? '').theme).toBe(THEME);
  });

  it("lists the faces of a slide's visible runs, through the theme", () => {
    const sp = (hidden: boolean, runs: string) =>
      `<p:sp><p:nvSpPr><p:cNvPr id="2" name="t"${hidden ? ' hidden="1"' : ''}/></p:nvSpPr><p:txBody><a:p>${runs}</a:p></p:txBody></p:sp>`;
    const run = (rPr: string, t: string) => `<a:r><a:rPr lang="en-US">${rPr}</a:rPr><a:t>${t}</a:t></a:r>`;
    const xml = [
      sp(false, run('<a:latin typeface="+mj-lt"/><a:ea typeface="+mn-ea"/>', 'x')),
      sp(false, run('<a:latin typeface="Carter One"/>', ' ')),
      sp(true, run('<a:latin typeface="AxeHandel"/>', 'x')),
      sp(false, run('<a:latin typeface="Bebas Neue"/>', 'x') + run('', 'y')),
      // An East Asian face counts for East Asian text only.
      sp(
        false,
        run('<a:latin typeface="Arial"/><a:ea typeface="Hiragino Sans"/><a:cs typeface="Tahoma"/>', 'abc') +
          run('<a:latin typeface="Arial"/><a:ea typeface="MS Mincho"/>', '日本'),
      ),
    ].join('');
    expect(slideFonts(xml, themeFonts(THEME))).toEqual([
      { name: 'Calibri Light', from: 'run' },
      { name: 'Bebas Neue', from: 'run' },
      { name: 'Calibri', from: 'theme' },
      { name: 'Arial', from: 'run' },
      { name: 'MS Mincho', from: 'run' },
    ]);
  });

  it('detects the features PowerPoint for the web may draw otherwise', () => {
    const rels = `<Relationships><Relationship Id="r1" Type="http://x/image" Target="../media/image1.emf"/>
<Relationship Id="r2" Type="http://x/image" Target="../media/a.GIF"/>
<Relationship Id="r3" Type="http://x/image" Target="http://example.com/a.png" TargetMode="External"/></Relationships>`;
    const xml =
      '<a:scene3d/><a:prstTxWarp prst="textNoShape"/><a:glow rad="1"/><a:pattFill prst="pct5"/><p:oleObj/><a:videoFile r:link="r9"/>';
    expect(pptwebFeatures(xml, rels)).toEqual([
      '3d',
      'glow',
      'metafile',
      'ole',
      'media',
      'pattFill',
      'gif',
      'linked',
    ]);
    expect(pptwebFeatures('<a:prstTxWarp prst="textArchUp"><a:avLst/></a:prstTxWarp>', '')).toEqual(['warp']);
    expect(pptwebFeatures('<p:sp/>', '')).toEqual([]);
  });

  it('lists what a slide is made of', () => {
    const xml =
      '<p:grpSp><p:pic><a:outerShdw/></p:pic></p:grpSp><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"/><a:tbl><a:fld id="{1}" type="slidenum"/></a:tbl><a:bodyPr vert="vert270"/>';
    expect(slideStructure(xml)).toEqual([
      'table',
      'chart',
      'picture',
      'group',
      'shadow',
      'vertText',
      'field',
    ]);
    expect(slideStructure('<p:sp/>')).toEqual([]);
  });

  it('knows the cloud fonts, with style words after a name', () => {
    expect(isCloudFont('Segoe UI')).toBe(true);
    expect(isCloudFont('segoe ui semibold')).toBe(true);
    expect(isCloudFont('Carter One')).toBe(false);
    expect(isCloudFont('Helvetica')).toBe(false);
  });
});

describe('reliability', () => {
  const host = (name: string) =>
    name === 'Arial' ? 'metric' : name === 'Pythagoras' ? 'substitute' : 'installed';
  const uses = (names: string[], embedded: string[] = []): FontUse[] =>
    fontUses(
      names.map((name) => ({ name, from: 'run' })),
      embedded,
      host,
    );

  it('uses a plain slide', () => {
    expect(reliability({ status: 'rendered', features: ['table'], fonts: uses(['Arial']) })).toEqual({
      tier: 'use',
      reasons: [],
    });
  });

  it('excludes a repaired deck and a face PowerPoint for the web substitutes', () => {
    expect(reliability({ status: 'repaired_view', features: [], fonts: [] }).tier).toBe('exclude');
    const r = reliability({ features: ['glow'], fonts: uses(['Carter One', 'Arial']) });
    expect(r).toEqual({ tier: 'exclude', reasons: ['font substituted: 1', 'glow'] });
  });

  it("does not judge by a shape's inherited (theme) face", () => {
    const fonts = fontUses([{ name: 'Gill Sans Light', from: 'theme' }], [], host);
    expect(reliability({ features: [], fonts }).tier).toBe('use');
  });

  it('keeps an embedded face', () => {
    expect(reliability({ features: [], fonts: uses(['Bebas Neue'], ['bebas neue']) }).tier).toBe('use');
  });

  it('down-weights checklist features and Mac aliases, and lists faces this machine substitutes', () => {
    expect(
      reliability({
        features: ['3d', 'mixedRuns'],
        fonts: uses(['Helvetica', 'Pythagoras'], ['Pythagoras']),
      }),
    ).toEqual({
      tier: 'down-weight',
      reasons: ['3d', 'mac font alias', 'host: 1 font(s) substituted on this machine'],
    });
  });
});

describe('scores and summaries', () => {
  it("reads ffmpeg's SSIM filters in graph order", () => {
    const log =
      '[Parsed_ssim_9 @ 0x1] SSIM Y:0.5 (3) All:0.500000 (3.0)\n[Parsed_ssim_7 @ 0x2] SSIM Y:0.9 All:0.900000 (10)\n[Parsed_ssim_8 @ 0x3] SSIM Y:1 All:1.000000 (inf)\n';
    expect(parseSsimLog(log)).toEqual([0.9, 1, 0.5]);
  });

  const s = (
    n: number,
    tier: PptwebSlide['tier'],
    native: number,
    ppv: number | undefined,
    features: string[],
  ): PptwebSlide => ({
    n,
    golden: `g${n}`,
    size: { w: 960, h: 540 },
    scores: {
      native: { ssim: native, jpeg: native, blur: native },
      ...(ppv !== undefined ? { ppv: { ssim: ppv, jpeg: ppv, blur: ppv } } : {}),
    },
    tier,
    reasons: [],
    features,
    fonts: [],
  });
  const deck = (label: string, category: string, slides: PptwebSlide[]): PptwebDeck => ({
    label,
    folder: label,
    category,
    features: ['images'],
    slides,
    embedded: [],
    notes: [],
    ms: {},
  });

  it('splits slides by whether this machine has their faces', () => {
    const f = (host: 'installed' | 'metric' | 'substitute') => ({
      name: 'X',
      from: 'theme' as const,
      embedded: false,
      cloud: true,
      host,
    });
    expect(hostFonts({ fonts: [f('installed'), f('metric')] })).toBe('host faces');
    expect(hostFonts({ fonts: [f('installed'), f('substitute')] })).toBe('host substitutes');
    expect(hostFonts({ fonts: [] })).toBe('host faces');
  });

  it('averages paired slides, leaves excluded ones out and lists the worst native slides', () => {
    const sum = summarize(
      [
        deck('church#1', 'church', [s(1, 'use', 0.9, 0.8, ['table']), s(2, 'exclude', 0.1, 0.1, ['table'])]),
        deck('general#2', 'general', [
          s(1, 'down-weight', 0.5, 0.7, ['3d', 'table']),
          s(2, 'use', 0.7, undefined, []),
        ]),
      ],
      2,
    );
    expect(sum.engines).toEqual(['native', 'ppv']);
    expect(sum.tiers).toEqual({ use: 2, 'down-weight': 1, exclude: 1 });
    // Kept: 3 slides, 2 scored by both engines.
    expect(sum.overall.slides).toBe(2);
    expect(sum.overall.means.native!.blur).toBeCloseTo(0.7);
    expect(sum.overall.means.ppv!.blur).toBeCloseTo(0.75);
    expect(sum.byCategory.map((r) => [r.key, r.slides])).toEqual([
      ['church', 1],
      ['general', 1],
    ]);
    expect(sum.byFeature.find((r) => r.key === 'table')!.slides).toBe(2);
    expect(sum.byDeckFeature).toHaveLength(1);
    expect(sum.byHostFonts.map((r) => [r.key, r.slides])).toEqual([['host faces', 2]]);
    expect(sum.worstNative.map((w) => [w.deck, w.n])).toEqual([
      ['general#2', 1],
      ['general#2', 2],
    ]);
  });
});

describe('the command line', () => {
  it('reads options', () => {
    const a = parsePptwebArgs([
      '--reference',
      'pptweb',
      '--corpus',
      'c',
      '--out',
      'o',
      '--engine',
      'lo,native',
      '--category',
      'church',
      '--deck',
      'church#7',
      '--resume',
    ]);
    expect(a).toMatchObject({
      corpus: 'c',
      out: 'o',
      engines: ['native', 'lo'],
      categories: ['church'],
      decks: ['church#7'],
      resume: true,
    });
    expect(parsePptwebArgs(['--out', 's', '--merge', 'r1', 'r2']).merge).toEqual(['r1', 'r2']);
    // The hub's page is made from the native one.
    expect(parsePptwebArgs(['--engine', 'hub']).engines).toEqual(['native', 'hub']);
    expect(() => parsePptwebArgs(['--engine', 'gpu'])).toThrow(/--engine/);
    expect(() => parsePptwebArgs(['deck.pptx'])).toThrow(/--corpus/);
    expect(() => parsePptwebArgs(['--merge'])).toThrow(/--merge/);
  });

  it('reads whose faces draw: this machine by default', () => {
    expect(parsePptwebArgs(['--corpus', 'c']).faces).toBe('host');
    expect(
      parsePptwebArgs(['--faces', 'offers', '--try-faces', 't.json', '--font-cache', 'f']),
    ).toMatchObject({ faces: 'offers', tryFaces: 't.json', fontCache: 'f' });
    expect(() => parsePptwebArgs(['--faces', 'mine'])).toThrow(/host, hub or offers/);
    expect(() => parsePptwebArgs(['--faces', 'hub', '--try-faces', 't.json'])).toThrow(/offers/);
  });

  it('picks decks by category and id', () => {
    const d = { category: 'church', id: 7 };
    expect(deckPicked(d, { categories: [], decks: [] })).toBe(true);
    expect(deckPicked(d, { categories: ['general'], decks: [] })).toBe(false);
    expect(deckPicked(d, { categories: [], decks: ['7'] })).toBe(true);
    expect(deckPicked(d, { categories: [], decks: ['#7'] })).toBe(true);
    expect(deckPicked(d, { categories: [], decks: ['general#7'] })).toBe(false);
    expect(deckPicked(d, { categories: [], decks: ['church#70'] })).toBe(false);
  });
});

const hasTools = (() => {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    execFileSync('convert', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

describe.skipIf(!hasTools)('scoring against a golden (ffmpeg, ImageMagick)', () => {
  it('scores a picture of the golden near 1 at any size, and black low', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pptweb-test-'));
    try {
      const pic = (x: number, y: number, w: number): [number, number, number, number] => {
        const v = (Math.floor((x * 8) / w) + Math.floor((y * 8) / w)) % 2 ? 230 : 30;
        return [v, 255 - v, 128, 255];
      };
      writeFileSync(
        join(dir, 'big.png'),
        png(320, 180, (x, y) => pic(x, y, 320)),
      );
      writeFileSync(
        join(dir, 'g.png'),
        png(160, 90, (x, y) => pic(x, y, 160)),
      );
      execFileSync('convert', [join(dir, 'g.png'), '-quality', '90', join(dir, 'g.jpg')]);
      writeFileSync(
        join(dir, 'black.png'),
        png(160, 90, () => [0, 0, 0, 255]),
      );
      const same = await scoreGolden(join(dir, 'g.jpg'), join(dir, 'big.png'), 160, 90, join(dir, 's'));
      expect(same.jpeg).toBeGreaterThan(0.9);
      expect(same.blur).toBeGreaterThan(0.95);
      const black = await scoreGolden(join(dir, 'g.jpg'), join(dir, 'black.png'), 160, 90, join(dir, 's'));
      expect(black.ssim).toBeLessThan(0.2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
