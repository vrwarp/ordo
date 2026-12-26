import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, open, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Slide, TextObject } from '@ordo/domain';
import { blankFont } from '@ordo/renderer/text/blankface.ts';
import { sfntMetrics } from '@ordo/pptx-scene';
import { MAX_XML_PART_BYTES as converterPartCap } from '@ordo/pptx-scene/opc.ts';
import { PPTX_LIMITS } from '../../../apps/hub/src/pptx/shared.ts';
import pptxgen from 'pptxgenjs';
import { afterAll, describe, expect, it } from 'vitest';
import { familiesOf, fcFamily, fcMatch, isStandIn } from './fonts.ts';
import { findOnPath } from './hub-import.ts';
import {
  caseless,
  convertDeck,
  convertDeckIsolated,
  MAX_XML_PART_BYTES,
  MAX_XML_TOTAL_BYTES,
  type NativeDeck,
  NativeRenderer,
  picturesNeeded,
  sniffPicture,
  spilledPictureSize,
  spillPart,
  still,
  unhintedFontconfig,
} from './native.ts';
import { dataUri, testPicture } from './png.ts';
import { beatsBlack, type DeckScore, featureRows, nativeStats } from './report.ts';
import { findChromium } from '../../find-chromium.ts';

const dirs: string[] = [];
afterAll(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))));

async function work(): Promise<string> {
  const d = await mkdtemp(join(tmpdir(), 'ordo-pptx-fidelity-'));
  dirs.push(d);
  return d;
}

/** A deck: a shown slide with a background, text and a picture, a hidden slide, then a shown one. */
async function deck(layout: 'LAYOUT_16x9' | 'LAYOUT_4x3'): Promise<string> {
  const p = new pptxgen();
  p.layout = layout;
  const s1 = p.addSlide();
  s1.background = { color: '1F2937' };
  s1.addText('Amazing grace', {
    x: 0.5,
    y: 0.5,
    w: 6,
    h: 1,
    fontFace: 'Arial',
    fontSize: 40,
    color: 'FFFFFF',
  });
  s1.addImage({ data: dataUri(testPicture(320, 180)), x: 1, y: 2, w: 4, h: 2.25 });
  const hidden = p.addSlide();
  hidden.hidden = true;
  hidden.addText('Hidden', { x: 1, y: 1, w: 4, h: 1, fontSize: 30 });
  p.addSlide().addText('How sweet the sound', { x: 1, y: 1, w: 6, h: 1, fontSize: 32, bold: true });
  const dir = await work();
  const file = join(dir, 'deck.pptx');
  await writeFile(file, (await p.write({ outputType: 'nodebuffer' })) as Buffer);
  return file;
}

/** A deck for text features and policies: outlined text with a verse number, plain text, Hebrew. */
async function textDeck(): Promise<string> {
  const p = new pptxgen();
  p.layout = 'LAYOUT_16x9';
  p.addSlide().addText(
    [
      { text: '16', options: { superscript: true } },
      { text: ' For God so loved the world', options: {} },
    ],
    { x: 0.5, y: 0.5, w: 9, h: 1.5, fontSize: 40, color: 'FFFFFF', outline: { size: 1.5, color: '000000' } },
  );
  p.addSlide().addText('How sweet the sound', { x: 1, y: 1, w: 6, h: 1, fontSize: 32 });
  p.addSlide().addText('שלום עולם', { x: 1, y: 1, w: 6, h: 1, fontSize: 32, rtlMode: true });
  const dir = await work();
  const file = join(dir, 'text.pptx');
  await writeFile(file, (await p.write({ outputType: 'nodebuffer' })) as Buffer);
  return file;
}

const slide = (objects: Slide['objects'], extra: Partial<Slide> = {}): Slide => ({
  id: 's',
  objects,
  ...extra,
});

describe('native column helpers', () => {
  it('keeps XML in memory within the per-part budget and spills everything else', () => {
    expect(spillPart('ppt/slides/slide1.xml', 1000)).toBe(false);
    expect(spillPart('ppt/slides/_rels/slide1.xml.rels', 1000)).toBe(false);
    // The converter's own part cap (32 MiB, `MAX_XML_PART_BYTES` of @ordo/pptx-scene): a 12 MiB part is read, one past it spilled.
    expect(spillPart('ppt/slides/slide1.xml', 12 * 1024 * 1024)).toBe(false);
    expect(spillPart('ppt/slides/slide1.xml', 32 * 1024 * 1024)).toBe(false);
    expect(spillPart('ppt/slides/slide1.xml', 32 * 1024 * 1024 + 1)).toBe(true);
    expect(MAX_XML_PART_BYTES).toBe(converterPartCap);
    // ... and the XML it keeps in all is what the hub reads whole (design/29 B6: 256 MiB; the hub's import reads 1 GiB slide by slide,
    // which the harness's one worker cannot), so the census reads what the hub's whole-deck steps read.
    expect(MAX_XML_TOTAL_BYTES).toBe(PPTX_LIMITS.xmlWholeBytes);
    expect(spillPart('ppt/media/image1.png', 10)).toBe(true);
    expect(spillPart('ppt/embeddings/oleObject1.bin', 10)).toBe(true);
  });

  it("draws a slide's motion background as its poster: a still, as LibreOffice draws it", () => {
    const poster = {
      id: 'poster',
      type: 'image' as const,
      box: { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 },
      mediaId: 'pptxmedia:1',
      fit: 'stretch' as const,
      opacity: 1,
      radius: 0,
    };
    const emitted = {
      index: 0,
      hidden: false,
      slide: slide([], { backgroundMediaId: 'pptxmedia:clip1' }),
      classification: { tier: 'T1' as const, class: 'native' as const, reasons: [] },
      digest: '',
      notes: [],
      ms: 0,
      clips: [
        {
          role: 'background' as const,
          kind: 'video' as const,
          id: 'pptxmedia:clip1',
          part: 'ppt/media/a.mp4',
          poster,
        },
      ],
    };
    const s = still(emitted);
    expect(s.backgroundMediaId).toBeUndefined();
    expect(s.objects).toEqual([poster]);
    expect(still({ ...emitted, clips: [] })).toBe(emitted.slide);
  });

  it('draws only the picture types Chromium decodes', () => {
    expect(sniffPicture(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10]))).toBe('png');
    expect(sniffPicture(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('jpeg');
    expect(sniffPicture(new TextEncoder().encode('GIF89a'))).toBe('gif');
    expect(sniffPicture(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 '))).toBe('webp');
    expect(sniffPicture(new TextEncoder().encode('BM\0\0'))).toBe('bmp');
    // EMF, TIFF: not offered to the page.
    expect(sniffPicture(new Uint8Array([1, 0, 0, 0, 0x6c, 0, 0, 0]))).toBeUndefined();
    expect(sniffPicture(new TextEncoder().encode('II*\0'))).toBeUndefined();
    expect(sniffPicture(new Uint8Array())).toBeUndefined();
    // SVG (0.16.0 N6, an svgBlip without a raster): offered with the switch on, drawn by the page through an <img>,
    // as an output draws it; a prolog and comments before the root are fine. Off: not offered, as 0.15.0.
    const svg = new TextEncoder().encode(`<?xml version="1.0"?>\n<!-- ${'x'.repeat(100)} -->\n<svg xmlns`);
    expect(sniffPicture(svg)).toBe('svg');
    expect(sniffPicture(new TextEncoder().encode('<svg xmlns'), true)).toBe('svg');
    expect(sniffPicture(new TextEncoder().encode('<svg xmlns'), false)).toBeUndefined();
  });

  it('finds every fontFamily and fallback family, keys like __proto__ staying plain keys', () => {
    const style = { fontFamily: ' Calibri ', fontWeight: 700, fallbackFonts: ['Carlito', ' ', 7] };
    const s = JSON.parse(
      JSON.stringify(
        slide([
          {
            id: 't',
            type: 'text',
            box: { x: 0, y: 0, w: 10, h: 10, rotation: 0 },
            text: 'x',
            style,
            opacity: 1,
          } as unknown as Slide['objects'][number],
        ]),
      ).replace('"opacity":1', '"opacity":1,"__proto__":{"fontFamily":"Evil"}'),
    ) as Slide;
    expect([...familiesOf([s])].sort()).toEqual(['Calibri', 'Carlito', 'Evil']);
  });

  it('sizes each picture by its widest and tallest use at 3840 px', () => {
    const img = (id: string, w: number, h: number, crop?: object) =>
      ({
        id,
        type: 'image',
        box: { x: 0, y: 0, w, h, rotation: 0 },
        mediaId: id,
        fit: 'stretch',
        opacity: 1,
        radius: 0,
        ...(crop ? { crop } : {}),
      }) as Slide['objects'][number];
    const need = picturesNeeded([
      slide([img('a', 960, 100), img('b', 400, 300, { l: 0.25, r: 0.25, t: 0, b: 0.5 })], {
        backgroundMediaId: 'bg',
      }),
      slide([img('a', 100, 540)]),
    ]);
    expect(need.get('a')).toEqual({ w: 1920, h: 1080 });
    expect(need.get('b')).toEqual({ w: 1600, h: 1200 });
    expect(need.get('bg')).toEqual({ w: 3840, h: 2160 });
  });
});

describe('convertDeck', () => {
  it('writes slides.json and the pictures, keyed by the shown index', async () => {
    const dir = await work();
    const out = join(dir, 'native');
    await mkdir(out);
    const d = await convertDeck(await deck('LAYOUT_16x9'), out);
    expect(d.error).toBeUndefined();
    expect(d.slides.map((s) => [s.hidden, s.shown])).toEqual([
      [false, 0],
      [true, undefined],
      [false, 1],
    ]);
    for (const s of d.slides) {
      expect(s.tier).toMatch(/^(T[1-5]|fallback)$/);
      expect(s.convertMs).toBeGreaterThanOrEqual(0);
    }
    expect(d.slideRect).toEqual({ x: 0, y: 0, w: 1920, h: 1080 });
    expect(d.media).toHaveLength(1);
    expect(d.media[0]).toMatchObject({ file: 'media/1.png', type: 'png' });
    expect(existsSync(join(out, 'media/1.png'))).toBe(true);
    expect(existsSync(join(out, '.parts'))).toBe(false);
    const json = JSON.parse(await readFile(join(out, 'slides.json'), 'utf8')) as typeof d;
    expect(json.slides).toHaveLength(3);
    expect(
      json.slides[0]!.slide.objects.some((o) => o.type === 'image' && o.mediaId === d.media[0]!.id),
    ).toBe(true);
  });

  it("records each slide's text features and the LibreOffice policies that change it", async () => {
    const file = await textDeck();
    const dir = await work();
    const d = await convertDeck(file, dir);
    expect(d.slides.map((s) => s.textFeatures)).toEqual([
      ['superSub', 'mixedRuns'],
      [],
      ['rtl', 'rtlScriptText'],
    ]);
    expect(d.textFeatures).toEqual(['superSub', 'rtl', 'rtlScriptText', 'mixedRuns']);
    expect(d.slides.map((s) => s.compat)).toEqual([
      ['textOutline', 'textPlace'],
      ['textPlace'],
      ['textPlace'],
    ]);
    // Without --lo-compat only the rules are kept.
    expect(d.slides.some((s) => s.compatSlide)).toBe(false);
    const lo = await convertDeck(file, await work(), { loCompat: true });
    const [first, second] = lo.slides;
    const outlined = (s: Slide) => s.objects.some((o) => o.type === 'text' && o.style.outline);
    expect(outlined(first!.slide)).toBe(true);
    expect(outlined(first!.compatSlide!)).toBe(false);
    // The second's text is only placed otherwise: its baselines (`textPlace`).
    expect(outlined(second!.compatSlide!)).toBe(outlined(second!.slide));
    expect(JSON.stringify(second!.slide)).toContain('fontAscent');
    expect(JSON.stringify(second!.compatSlide)).not.toContain('fontAscent');
  });

  it("emits a hub without LibreOffice from its own parse where the guard gave pictures to LibreOffice's art", async () => {
    // Slide 1: 20 distinct pictures, past the render clamp's 16; slide 2: one more picture after them.
    const p = new pptxgen();
    p.layout = 'LAYOUT_16x9';
    const s1 = p.addSlide();
    for (let i = 0; i < 20; i++)
      s1.addImage({
        data: dataUri(testPicture(64 + i, 36, i / 20)),
        x: (i % 5) * 2,
        y: Math.floor(i / 5),
        w: 1.5,
        h: 0.8,
      });
    p.addSlide().addImage({ data: dataUri(testPicture(90, 50, 0.5)), x: 1, y: 1, w: 4, h: 2.25 });
    const dir = await work();
    const file = join(dir, 'guard.pptx');
    await writeFile(file, (await p.write({ outputType: 'nodebuffer' })) as Buffer);
    const d = await convertDeck(file, await work(), { noLibreOffice: true });
    const ids = (sl: Slide | undefined) =>
      (sl?.objects ?? []).flatMap((o) => (o.type === 'image' ? [o.mediaId] : []));
    const [first, second] = d.slides;
    // With LibreOffice: 15 drawn and its art (the clamp's 16); without: the 16 the clamp draws, the rest listed.
    expect(new Set(ids(first!.slide)).size).toBe(15);
    expect(first!.reasons).toContain('art:budget:pictures');
    expect(new Set(ids(first!.noLoSlide)).size).toBe(16);
    expect(first!.missing).toEqual(['decoration']);
    // Every picture either way has its file, and slide 2's is the same picture on both kinds of hub.
    const files = new Map(d.media.map((m) => [m.id, m.file]));
    for (const id of [...ids(first!.slide), ...ids(first!.noLoSlide), ...ids(second!.slide)])
      expect(files.get(id), id).toBeDefined();
    expect(second!.noLoSlide).toBeUndefined();
    expect(new Set(d.media.map((m) => m.part)).size).toBe(d.media.length);
  });

  it('turns a deck it cannot read into a note', async () => {
    const dir = await work();
    const bad = join(dir, 'bad.pptx');
    await writeFile(bad, 'not a zip');
    const d = await convertDeck(bad, dir);
    expect(d.error).toBeTruthy();
    expect(d.slides).toEqual([]);
    expect(d.notes.join('\n')).toMatch(/converter failed/);
    expect(JSON.parse(await readFile(join(dir, 'slides.json'), 'utf8')).error).toBe(d.error);
  });

  it('reads the pixel size of a spilled picture from its header, and whether it may be transparent', async () => {
    const dir = await work();
    const file = join(dir, 'p.png');
    await writeFile(file, testPicture(320, 180));
    expect(spilledPictureSize(file)).toMatchObject({ w: 320, h: 180 });
    expect(typeof spilledPictureSize(file)?.alpha).toBe('boolean');
    expect(spilledPictureSize(join(dir, 'missing.png'))).toBeUndefined();
    expect(spilledPictureSize(undefined)).toBeUndefined();
  });

  it('finds spilled parts without case, the first of a clash winning, from an index built once', () => {
    const index = caseless(
      new Map([
        ['ppt/media/Image1.PNG', '/spill/1'],
        ['ppt/media/image1.png', '/spill/2'],
      ]),
    );
    expect(index.get('ppt/media/image1.png')).toBe('/spill/1');
    expect(index.size).toBe(1);
  });

  it('converts a deck in its worker thread', async () => {
    const dir = await work();
    const d = await convertDeckIsolated(await deck('LAYOUT_16x9'), dir, { timeoutMs: 60_000 });
    expect(d.error).toBeUndefined();
    expect(d.slides).toHaveLength(3);
  }, 90_000);

  it.skipIf(process.platform === 'win32')(
    'isolates a conversion: one that never ends times out, is a note, and its spill folder is removed',
    async () => {
      // A named pipe nobody writes: opening the deck blocks for good, so the conversion provably hangs.
      const dir = await work();
      const fifo = join(dir, 'hangs.pptx');
      execFileSync('mkfifo', [fifo]);
      await mkdir(join(dir, '.parts'));
      const d = await convertDeckIsolated(fifo, dir, { timeoutMs: 2_000 });
      expect(d.error).toBe('timed out after 2 s');
      expect(d.slides).toEqual([]);
      expect(d.notes).toEqual(['converter failed: timed out after 2 s']);
      expect(existsSync(join(dir, '.parts'))).toBe(false);
      expect(JSON.parse(await readFile(join(dir, 'slides.json'), 'utf8')).error).toBe(d.error);
      // Release the blocked open (it holds a thread of the process's I/O pool), then the next deck converts
      // in a fresh worker.
      await (await open(fifo, 'w')).close();
      const next = await convertDeckIsolated(await deck('LAYOUT_16x9'), await work(), { timeoutMs: 60_000 });
      expect(next.slides).toHaveLength(3);
    },
    90_000,
  );
});

const chromium = await findChromium();

describe.skipIf(!chromium)('NativeRenderer (headless Chromium)', () => {
  const pngSize = (b: Buffer) => [b.readUInt32BE(16), b.readUInt32BE(20)];

  it("draws text with the font's own advances, whatever hinting the machine's fontconfig asks for", async () => {
    // A machine whose fontconfig asks for full hinting: the full headless browser takes it from fontconfig and
    // rounds every advance at the drawing size. The page must measure what the font says (FaceMetrics x size),
    // as the outputs do.
    const face = await fcMatch('sans-serif');
    const base = unhintedFontconfig();
    if (!face || !base) return; // no fontconfig here: nothing to override
    await rm(base.dir, { recursive: true, force: true });
    const dir = await work();
    const hinted = join(dir, 'hinted.conf');
    await writeFile(
      hinted,
      `<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "fonts.dtd"><fontconfig>
<include ignore_missing="yes">${process.env.FONTCONFIG_FILE || '/etc/fonts/fonts.conf'}</include>
<match target="font"><edit name="hinting" mode="assign"><bool>true</bool></edit>
<edit name="hintstyle" mode="assign"><const>hintfull</const></edit></match></fontconfig>`,
    );
    const bytes = await readFile(face.file);
    const metrics = sfntMetrics(new Uint8Array(bytes), face.index);
    const texts = ['For God so loved the world, that he gave his one', "and only Son. For God didn't send"];
    const px = 58.67;
    const own = texts.map(
      (t) => [...t].reduce((w, ch) => w + (metrics?.advance(ch.codePointAt(0)!) ?? 0), 0) * px,
    );
    const before = process.env.FONTCONFIG_FILE;
    process.env.FONTCONFIG_FILE = hinted;
    let r: NativeRenderer;
    try {
      r = await NativeRenderer.start(chromium!);
    } finally {
      if (before === undefined) delete process.env.FONTCONFIG_FILE;
      else process.env.FONTCONFIG_FILE = before;
    }
    try {
      const page = await (r as unknown as { browser: import('@playwright/test').Browser }).browser.newPage();
      const widths = await page.evaluate(
        async ({ b64, texts, px }) => {
          const data = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
          const f = new FontFace('HarnessProbe', data.buffer);
          await f.load();
          document.fonts.add(f);
          const c = document.createElement('canvas').getContext('2d')!;
          c.font = `${px}px HarnessProbe`;
          c.fontKerning = 'none';
          return texts.map((t) => c.measureText(t).width);
        },
        { b64: bytes.toString('base64'), texts, px },
      );
      // Within 0.05 % of the font's advances (shaping rounds positions to 1/64 px); hinting moves a line by
      // 0.2 % to 0.6 %.
      for (const [i, w] of widths.entries()) expect(Math.abs(w / own[i]! - 1), texts[i]).toBeLessThan(0.0005);
    } finally {
      await r.close();
    }
  }, 60_000);

  it('draws every shown slide cut to the slide area, with raster timings', async () => {
    const r = await NativeRenderer.start(chromium!);
    try {
      for (const [layout, size] of [
        ['LAYOUT_16x9', [1920, 1080]],
        ['LAYOUT_4x3', [1440, 1080]],
      ] as const) {
        const dir = await work();
        const d = await convertDeck(await deck(layout), dir);
        const drawn = await r.renderDeck(d, dir, { repeats: 1 });
        expect(drawn.notes).toEqual([]);
        expect(drawn.slides.map((s) => [s.shown, s.png, s.error])).toEqual([
          [0, 'slide-0001.png', undefined],
          [1, 'slide-0002.png', undefined],
        ]);
        expect((await readdir(dir)).filter((f) => f.endsWith('.png')).sort()).toEqual([
          'slide-0001.png',
          'slide-0002.png',
        ]);
        const first = await readFile(join(dir, 'slide-0001.png'));
        expect(pngSize(first)).toEqual(size);
        for (const s of drawn.slides) {
          expect(s.rasterMs!['1920']).toBeGreaterThan(0);
          expect(s.rasterMs!['3840']).toBeGreaterThan(0);
          // The slowest warm draw beside the median (r2a must a4: a median hides one slow draw a cue).
          for (const w of ['1920', '3840'] as const)
            expect(s.rasterMaxMs![w]).toBeGreaterThanOrEqual(s.rasterMs![w]);
          // Each object drawn cold on its own: the largest, and which object it was.
          expect(s.maxObjectMs!['1920']).toBeGreaterThan(0);
          expect(s.maxObjectMs!['3840']).toBeGreaterThan(0);
          const ids = d.slides.find((x) => x.shown === s.shown)!.slide.objects.map((o) => o.id);
          expect(ids).toContain(s.maxObjectId);
        }
        expect(drawn.fonts!.loaded).toBe(drawn.fonts!.offered);
        expect(drawn.fonts!.loaded).toBeGreaterThan(0);
      }
    } finally {
      await r.close();
    }
  }, 120_000);

  it("reads the deck's geometry files before it draws (a traced outline with a hole, in a file)", async () => {
    const p = new pptxgen();
    p.layout = 'LAYOUT_16x9';
    const ring = (r: number, n: number) =>
      Array.from({ length: n }, (_, i) => ({
        x: 2 + r * Math.cos((2 * Math.PI * i) / n),
        y: 2 + r * Math.sin((2 * Math.PI * i) / n),
        ...(i === 0 ? { moveTo: true } : {}),
      }));
    const points = [...ring(2, 400), { close: true as const }, ...ring(0.6, 200), { close: true as const }];
    const slide = p.addSlide();
    // pptxgenjs writes custGeom from `points`; its types do not list the shape's name.
    slide.addShape('custGeom' as Parameters<typeof slide.addShape>[0], {
      x: 1,
      y: 0.5,
      w: 4,
      h: 4,
      fill: { color: 'FF0000' },
      points,
    });
    const dir = await work();
    const file = join(dir, 'outline.pptx');
    await writeFile(file, (await p.write({ outputType: 'nodebuffer' })) as Buffer);
    const d = await convertDeck(file, dir);
    expect(d.geoms).toHaveLength(1);
    const shape = d.slides[0]!.slide.objects.find((o) => o.type === 'shape' && o.geom)!;
    expect(shape.type === 'shape' && shape.geom).toEqual({ ref: d.geoms![0]!.id });
    const json = JSON.parse(await readFile(join(dir, 'slides.json'), 'utf8')) as NativeDeck;
    expect(json.geoms).toEqual(d.geoms);
    const r = await NativeRenderer.start(chromium!);
    try {
      await r.renderDeck(d, dir, { repeats: 0 });
    } finally {
      await r.close();
    }
    // 192 px per inch: the ring is red, its hole (the outline's centre) is not, as the file's paths draw it;
    // the shape's legacy form, drawn without the file, would fill the centre too.
    const rgb = (x: number, y: number) => [
      ...execFileSync('ffmpeg', [
        '-v',
        'error',
        '-i',
        join(dir, 'slide-0001.png'),
        '-vf',
        `crop=1:1:${x}:${y}`,
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgb24',
        '-',
      ]),
    ];
    expect(rgb(3 * 192 + 250, 2.5 * 192)).toEqual([255, 0, 0]);
    expect(rgb(3 * 192, 2.5 * 192)).not.toEqual([255, 0, 0]);
  }, 120_000);

  it("reads the deck's decoration files and draws its decorations (230 squares past the object budget)", async () => {
    const p = new pptxgen();
    p.layout = 'LAYOUT_16x9';
    const slide = p.addSlide();
    // 230 squares of as many colours (no two merge by look): past the slide budgets, kept only as decorations.
    const color = (i: number) => (0x103050 + i * 0x0a0713).toString(16).slice(-6).padStart(6, '0');
    for (let i = 0; i < 230; i++)
      slide.addShape('rect' as Parameters<typeof slide.addShape>[0], {
        x: 0.1 + (i % 23) * 0.42,
        y: 0.6 + Math.floor(i / 23) * 0.48,
        w: 0.3,
        h: 0.3,
        fill: { color: color(i) },
      });
    const dir = await work();
    const file = join(dir, 'crowded.pptx');
    await writeFile(file, (await p.write({ outputType: 'nodebuffer' })) as Buffer);
    const d = await convertDeck(file, dir);
    const decors = d.slides[0]!.slide.objects.filter((o) => o.type === 'shape' && o.decor);
    expect(decors.length).toBeGreaterThan(0);
    expect(d.geoms!.some((g) => g.id.startsWith('pptxdecor:'))).toBe(true);
    expect(d.slides[0]!.missing).toBeUndefined();
    const r = await NativeRenderer.start(chromium!);
    try {
      await r.renderDeck(d, dir, { repeats: 0 });
    } finally {
      await r.close();
    }
    // 192 px per inch: the topmost square's centre in its colour, as its decoration file draws it.
    const px = execFileSync('ffmpeg', [
      '-v',
      'error',
      '-i',
      join(dir, 'slide-0001.png'),
      '-vf',
      `crop=1:1:${Math.round((0.1 + (229 % 23) * 0.42 + 0.15) * 192)}:${Math.round((0.6 + 9 * 0.48 + 0.15) * 192)}`,
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgb24',
      '-',
    ]);
    const want = color(229)
      .match(/../g)!
      .map((h) => Number.parseInt(h, 16));
    expect(
      [...px].every((v, k) => Math.abs(v - want[k]!) <= 3),
      `${[...px]} vs ${want}`,
    ).toBe(true);
  }, 120_000);

  it('draws the slides asked for, both ways under --lo-compat, through the font resolver', async () => {
    const r = await NativeRenderer.start(chromium!);
    try {
      const dir = await work();
      const d = await convertDeck(await textDeck(), dir, { loCompat: true });
      const req = {
        family: 'Calibri',
        fallbacks: [],
        weight: 400,
        italic: false,
        smallCaps: false,
        sizePx: 20,
      };
      const drawn = await r.renderDeck(d, dir, {
        repeats: 0,
        only: new Set([0, 2]),
        loCompat: true,
        standIns: true,
        probe: [
          { ...req, script: '' },
          { ...req, script: 'Hebr' },
        ],
      });
      expect(drawn.notes).toEqual([]);
      expect(drawn.slides.map((s) => [s.shown, s.png, s.policyPng, s.rasterMs])).toEqual([
        [0, 'slide-0001.png', 'slide-0001.policy.png', undefined],
        [2, 'slide-0003.png', 'slide-0003.policy.png', undefined],
      ]);
      expect((await readdir(dir)).filter((f) => f.endsWith('.png')).sort()).toEqual([
        'slide-0001.png',
        'slide-0001.policy.png',
        'slide-0003.png',
        'slide-0003.policy.png',
      ]);
      // Outlined and plain letters differ: the two pictures of the first slide are not the same.
      expect(
        (await readFile(join(dir, 'slide-0001.png'))).equals(
          await readFile(join(dir, 'slide-0001.policy.png')),
        ),
      ).toBe(false);
      // Calibri resolves to an internal name (fontconfig's face), never to its own name; Hebrew text adds
      // the script fallback (a stand-in where it is not installed) after it.
      const [latin, hebrew] = drawn.probes!;
      expect(latin).toMatch(/^400 20px "o[0-9a-f]{8}", /);
      expect(latin).not.toContain('"Calibri"');
      const stack = (css: string) => css.slice('400 20px '.length).split(', ');
      expect(stack(hebrew!)).toHaveLength(stack(latin!).length + 1);
      expect(stack(hebrew!)[0]).toBe(stack(latin!)[0]);
      expect(r.scriptFallbacks().find((f) => f.family === 'Noto Sans Hebrew')?.served).toMatch(
        /^(installed|stand-in)$/,
      );
    } finally {
      await r.close();
    }
  }, 120_000);

  it("keeps PowerPoint's stored autofit scale only for a family drawn in its own widths", async () => {
    // Each slide is drawn with PowerPoint's stored 50 % (ordo's way) and without it (LibreOffice's way); the
    // short text fits at full size, so the two pictures are the same exactly when the stored scale is
    // dropped, which is when fontconfig's face for the family is a stand-in of other widths.
    const box = (fontFamily: string, fit: boolean, fallbackFonts?: string[]): Slide => {
      const o: TextObject = {
        id: 't',
        type: 'text',
        box: { x: 100, y: 100, w: 1400, h: 600, rotation: 0 },
        text: 'Amazing grace, how sweet the sound',
        style: {
          fontFamily,
          fontWeight: 400,
          fontStyle: 'normal',
          fontSizePx: 80,
          color: { r: 255, g: 255, b: 255, a: 1 },
          align: 'left',
          valign: 'top',
          lineHeight: 1.2,
          letterSpacing: 0,
          padding: 0,
          transform: 'none',
          lineModel: 'office',
          autofit: 'shrink',
          ...(fit ? { fitScale: { font: 0.5, spacing: 1 } } : {}),
          ...(fallbackFonts ? { fallbackFonts } : {}),
        },
        opacity: 1,
      };
      return slide([o]);
    };
    const cases = [
      { family: 'Aptos', fallbacks: undefined },
      { family: 'Calibri', fallbacks: ['Carlito'] },
    ];
    const deck: NativeDeck = {
      slides: cases.map((c, i) => ({
        index: i,
        shown: i,
        hidden: false,
        tier: 'T1',
        class: 'native',
        reasons: [],
        convertMs: 0,
        notes: [],
        slide: box(c.family, true, c.fallbacks),
        compatSlide: box(c.family, false, c.fallbacks),
        textFeatures: [],
        compat: ['refit'],
      })),
      slideRect: { x: 0, y: 0, w: 1920, h: 1080 },
      media: [],
      notes: [],
      embeddedFonts: false,
      textFeatures: [],
      extractMs: 0,
      parseMs: 0,
      emitMs: 0,
    };
    const r = await NativeRenderer.start(chromium!);
    try {
      const dir = await work();
      const drawn = await r.renderDeck(deck, dir, { repeats: 0, loCompat: true });
      expect(drawn.notes).toEqual([]);
      for (const [i, c] of cases.entries()) {
        const host = (await fcMatch(fcFamily(c.family)))!;
        const n = String(i + 1).padStart(4, '0');
        const ordo = await readFile(join(dir, `slide-${n}.png`));
        const lo = await readFile(join(dir, `slide-${n}.policy.png`));
        expect(ordo.equals(lo), `${c.family} drawn with ${host.family}`).toBe(isStandIn(c.family, host));
      }
    } finally {
      await r.close();
    }
  }, 120_000);

  it('draws a slide past 200 objects as an output does with `frames` (the frame under the direct part, equal to the whole slide) and cut as before without', async () => {
    const squares = (n: number, at: string): Slide['objects'] =>
      Array.from({ length: n }, (_, i) => ({
        id: `${at}${i}`,
        type: 'shape' as const,
        box: { x: 20 + (i % 20) * 90, y: 20 + Math.floor(i / 20) * 60, w: 80, h: 50, rotation: 0 },
        shape: 'rect' as const,
        fill: { r: 30 + ((i * 7) % 190), g: 40 + ((i * 13) % 170), b: 50 + ((i * 29) % 150), a: 1 },
        opacity: 1,
        radius: 0,
      }));
    const entry = (i: number, objects: Slide['objects']) => ({
      index: i,
      shown: i,
      hidden: false,
      tier: 'T1' as const,
      class: 'native' as const,
      reasons: [],
      convertMs: 0,
      notes: [],
      compat: [],
      slide: { id: `s${i}`, objects },
      textFeatures: [],
    });
    const deck: NativeDeck = {
      slides: [entry(0, squares(340, 'a')), entry(1, squares(30, 'b'))],
      slideRect: { x: 0, y: 0, w: 1920, h: 1080 },
      media: [],
      notes: [],
      embeddedFonts: false,
      textFeatures: [],
      extractMs: 0,
      parseMs: 0,
      emitMs: 0,
    };
    const r = await NativeRenderer.start(chromium!);
    try {
      const dir = await work();
      const cut = await r.renderDeck(deck, dir, { repeats: 0 });
      expect(cut.slides.map((s) => s.frame)).toEqual([undefined, undefined]);
      const cutPng = await readFile(join(dir, 'slide-0001.png'));
      const framed = await r.renderDeck(deck, dir, { repeats: 1, frames: true });
      expect(framed.notes).toEqual([]);
      const f = framed.slides[0]!.frame!;
      expect(f['1920']).toMatchObject({
        under: 140,
        direct: 200,
        why: ['objects'],
        parityMax: 0,
        parityOver2: 0,
      });
      expect(f['3840']).toMatchObject({ under: 140, direct: 200, parityMax: 0, parityOver2: 0 });
      expect(f['1920']!.makeMs).toBeGreaterThan(0);
      // The whole slide is on the page: the cut draw left 140 squares out.
      expect((await readFile(join(dir, 'slide-0001.png'))).equals(cutPng)).toBe(false);
      // A slide within the counts is drawn as before.
      expect(framed.slides[1]!.frame).toBeUndefined();
    } finally {
      await r.close();
    }
  }, 120_000);

  it("registers the faces it is given instead of fontconfig's (an output's own faces)", async () => {
    // A face without ink (the coverage probe's blank face) given for the deck's family: its text then draws
    // nothing, as on an empty slide, where fontconfig's face for the family (or the generic chain) draws
    // letters.
    const text: TextObject = {
      id: 't',
      type: 'text',
      box: { x: 100, y: 100, w: 1400, h: 600, rotation: 0 },
      text: 'Amazing grace, how sweet the sound',
      style: {
        fontFamily: 'Calibri',
        fontWeight: 400,
        fontStyle: 'normal',
        fontSizePx: 80,
        color: { r: 255, g: 255, b: 255, a: 1 },
        align: 'left',
        valign: 'top',
        lineHeight: 1.2,
        letterSpacing: 0,
        padding: 0,
        transform: 'none',
        lineModel: 'office',
      },
      opacity: 1,
    };
    const shown = (i: number, s: Slide): NativeDeck['slides'][number] => ({
      index: i,
      shown: i,
      hidden: false,
      tier: 'T1',
      class: 'native',
      reasons: [],
      convertMs: 0,
      notes: [],
      slide: s,
      textFeatures: [],
      compat: [],
    });
    const deck: NativeDeck = {
      slides: [shown(0, slide([text])), shown(1, slide([]))],
      slideRect: { x: 0, y: 0, w: 1920, h: 1080 },
      media: [],
      notes: [],
      embeddedFonts: false,
      textFeatures: [],
      extractMs: 0,
      parseMs: 0,
      emitMs: 0,
    };
    const blank = Buffer.from(blankFont());
    const fontDir = await work();
    const file = join(fontDir, 'blank.ttf');
    await writeFile(file, blank);
    const hash = createHash('sha256').update(blank).digest('hex');
    const fonts = [{ family: 'Calibri', weight: 400, style: 'normal' as const, hash, file }];
    const req = {
      family: 'Calibri',
      fallbacks: [],
      weight: 400,
      italic: false,
      smallCaps: false,
      sizePx: 20,
    };
    const png = (dir: string, n: number) => readFile(join(dir, `slide-000${n}.png`));
    const r = await NativeRenderer.start(chromium!);
    try {
      const given = await work();
      const drawn = await r.renderDeck(deck, given, { repeats: 0, fonts, probe: [{ ...req, script: '' }] });
      expect(drawn.notes).toEqual([]);
      expect(drawn.fonts).toEqual({ offered: 1, loaded: 1 });
      expect(drawn.probes![0]).toMatch(/^400 20px "o[0-9a-f]{8}", /);
      expect((await png(given, 1)).equals(await png(given, 2)), 'the text drawn without ink').toBe(true);
      const host = await work();
      await r.renderDeck(deck, host, { repeats: 0 });
      expect((await png(host, 1)).equals(await png(host, 2)), "the text in fontconfig's face").toBe(false);
    } finally {
      await r.close();
    }
  }, 120_000);
});

describe('report numbers', () => {
  const deckScore = (name: string, extra: Partial<DeckScore>, slides: DeckScore['perSlide']): DeckScore => ({
    name,
    slides: slides.length,
    notes: [],
    perSlide: slides,
    nativeSlides: slides.length,
    ...extra,
  });

  it('shares count every shown slide; means leave decks with embedded fonts out', () => {
    const decks = [
      deckScore('a', { nativeSsim: 0.9, features: ['kern'], worship: true }, [
        { n: 1, tier: 'T1', class: 'native', reasons: [], nativeSsim: 0.9, blackSsim: 0.1, convertMs: 1 },
        { n: 2, tier: 'T2', class: 'native', reasons: ['bullet'], nativeSsim: 0.8, blackSsim: 0.85 },
      ]),
      deckScore('b', { nativeSsim: 0.2, embeddedFonts: true, features: ['kern'] }, [
        { n: 1, tier: 'T1', class: 'native', reasons: [], nativeSsim: 0.2, blackSsim: 0.1 },
      ]),
    ];
    const st = nativeStats(decks);
    expect(st.slides).toBe(3);
    expect(st.scored).toBe(2);
    expect(st.meanNative).toBeCloseTo(0.85);
    expect(st.beatsBlack).toBe(0.5);
    const t1 = st.tiers.find((t) => t.key === 'T1')!;
    expect(t1.count).toBe(2);
    expect(t1.share).toBeCloseTo(2 / 3);
    expect(t1.native).toBeCloseTo(0.9);
    expect(st.tiers.map((t) => t.key)).toEqual(['T1', 'T2']);
    expect(featureRows(decks)).toEqual([{ key: 'kern', count: 1, share: 1, native: 0.9 }]);
  });

  it('counts a native picture that matches the page as beating black, even when black ties it', () => {
    expect(beatsBlack({ n: 1, nativeSsim: 1, blackSsim: 1 })).toBe(true);
    expect(beatsBlack({ n: 1, nativeSsim: 0.6, blackSsim: 0.6 })).toBe(false);
    expect(beatsBlack({ n: 1, nativeSsim: 0.61, blackSsim: 0.6 })).toBe(true);
    expect(beatsBlack({ n: 1, blackSsim: 0.6 })).toBe(false);
  });
});

/** The harness's own command line (`main.ts`) through tsx, in this checkout. */
function harness(args: string[]): void {
  const tsx = createRequire(import.meta.url).resolve('tsx/package.json');
  const loader = pathToFileURL(join(dirname(tsx), 'dist', 'loader.mjs')).href;
  const main = fileURLToPath(new URL('./main.ts', import.meta.url));
  execFileSync(process.execPath, ['--import', loader, main, ...args], {
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 240_000,
  });
}

/**
 * One slide holding a table and nothing else (pptxgenjs, Calibri). Its head row's runs carry an outline on filled
 * text (`a:ln`), which LibreOffice does not draw: the harness's `textOutline` policy removes it from the compat
 * drawing only, so the two drawings of the table differ (its rows do not: every hub stores LibreOffice's).
 */
async function tableOnlyDeck(): Promise<string> {
  const p = new pptxgen();
  p.layout = 'LAYOUT_16x9';
  const head = ['Day', 'Reading', 'Hymn', 'Prayer'];
  const body = [1, 2, 3, 4].map((d) => [
    `Day ${d}`,
    `Psalm ${d * 3}, verses 1-9`,
    `Hymn ${100 + d}`,
    'For the church',
  ]);
  p.addSlide().addTable(
    [head, ...body].map((r, i) =>
      r.map((text) => ({
        text,
        options: i === 0 ? { bold: true, outline: { size: 1.5, color: 'C00000' } } : { bold: false },
      })),
    ),
    {
      x: 0.5,
      y: 0.5,
      w: 9,
      colW: [1.5, 3, 2, 2.5],
      fontFace: 'Calibri',
      fontSize: 18,
      border: { type: 'solid', pt: 1, color: '666666' },
    },
  );
  const dir = await work();
  const file = join(dir, 'table.pptx');
  await writeFile(file, (await p.write({ outputType: 'nodebuffer' })) as Buffer);
  return file;
}

describe.skipIf(!chromium || !(await findOnPath('soffice')))("main.ts: a table slide's hub columns", () => {
  it('score the slide as both kinds of hub store it (the table object as stored), not the compat drawing', async () => {
    const out = await work();
    harness([
      ...['--engine', 'native', '--no-ppv', '--lo-compat', '--no-libreoffice', '--before', 'hub'],
      ...['--chromium', chromium!, '--out', out, await tableOnlyDeck()],
    ]);
    const summary = JSON.parse(await readFile(join(out, 'summary.json'), 'utf8')) as { decks: DeckScore[] };
    const [s] = summary.decks[0]!.perSlide;
    // The converter's drawing under the LibreOffice policies (its head row without the outlines) is not what a
    // hub stores. Its rows are the same in both: every hub stores LibreOffice's.
    expect(s!.compat).toContain('textOutline');
    expect(s!.policySsim).toBeDefined();
    expect(s!.policySsim).not.toBe(s!.nativeSsim);
    // Neither hub was asked (the table object is stored native on both): both columns score the stored slide.
    expect(s!.beforeHubFrom).toBeUndefined();
    expect({ noLo: s!.noLoSsim, beforeHub: s!.beforeHubSsim }).toEqual({
      noLo: s!.policySsim,
      beforeHub: s!.policySsim,
    });
    // The slide is marked as one that holds a table object (what `--stored-tables` selects in older runs).
    expect((s as { table?: boolean }).table).toBe(true);
  }, 300_000);
});
