/**
 * The layouts and themes a PowerPoint file brings for new slides (design/31 §4.7): read (`readLayouts`), placed in the
 * presentation within its bounds (`placeLayouts`), and the browser's whole import with them. Decks are synthetic.
 */
import {
  DECK_LAYOUTS_MAX,
  DECK_THEMES_BYTES,
  isPictureFrame,
  jsonBytes,
  Presentation,
  type Slide,
} from '@ordo/domain';
import { imageRel, buildDeck, partText, pictureBg, themedDeck } from '@ordo/pptx-scene/test-util.ts';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { importPptxClient } from './pptx-client.ts';
import {
  FILE_LAYOUTS_MAX,
  keptLayouts,
  layoutFileRefs,
  numberedSlides,
  type PlacedLayouts,
  placed,
  placeLayouts,
  readLayouts,
} from './pptx-layouts.ts';

type Parts = Map<string, Uint8Array>;

async function zip(parts: Parts): Promise<Uint8Array<ArrayBuffer>> {
  const z = new JSZip();
  for (const [k, v] of parts) z.file(k, v);
  return new Uint8Array(await z.generateAsync({ type: 'uint8array' }));
}

const empty = (): Presentation =>
  Presentation.parse({
    id: 'p',
    rev: 1,
    title: 'Deck',
    kind: 'slides',
    meta: { tags: [] },
    sections: [],
    arrangements: [],
    archived: false,
  });
const plain = { hasAlpha: () => false, onWhite: () => [] };
const slidesOf = (p: Presentation): Slide[] => p.sections.flatMap((s) => s.slides);

describe('placeLayouts', () => {
  const read = () => placed(readLayouts(themedDeck(), { numbered: [0] })!.layouts);
  const stored = new Map([
    ['ppt/media/logo.png', 'media-logo'],
    ['ppt/media/extra.png', 'media-extra'],
  ]);

  it('gives themes and layouts of new ids that name each other, each picture as stored', () => {
    const p = empty();
    const a = placeLayouts(p, read(), stored, plain)!;
    const b = placeLayouts(p, read(), stored, plain)!;
    expect(p).toEqual(empty());
    expect(a.themes.map((t) => t.name)).toEqual(['Warm & Calm', 'Theme 2']);
    expect(a.layouts.map((l) => [l.name, l.plain, l.theme])).toEqual([
      ['Opening', true, a.themes[0]!.id],
      ['Photo', true, a.themes[0]!.id],
      ['Extra picture', true, a.themes[0]!.id],
      ['Title and content', true, a.themes[1]!.id],
    ]);
    expect([...a.of]).toEqual([
      [0, a.themes[0]!.id],
      [1, a.themes[0]!.id],
      [2, a.themes[1]!.id],
    ]);
    const ids = (x: typeof a) => [
      ...x.themes.map((t) => t.id),
      ...x.layouts.flatMap((l) => [l.id, l.slide.id, ...l.slide.objects.map((o) => o.id)]),
    ];
    expect(new Set([...ids(a), ...ids(b)]).size).toBe(ids(a).length * 2);
    expect(JSON.stringify(a)).toContain('media-logo');
    expect(JSON.stringify(a)).not.toContain('pptxmedia:');
    expect(a.layouts[1]!.slide.objects.filter(isPictureFrame)).toHaveLength(1);
    // The stored presentation takes them as they are.
    expect(
      Presentation.parse({ ...p, meta: { ...p.meta, themes: a.themes, layouts: a.layouts } }).meta,
    ).toMatchObject({
      themes: a.themes,
      layouts: a.layouts,
    });
  });

  it('leaves out a picture that was not stored, and puts a background with alpha on white', () => {
    const l = readLayouts(
      buildDeck({
        layouts: [{ bg: pictureBg('rId2'), rels: [imageRel('rId2', 'back.png')] }],
        slides: [{}],
        media: { 'ppt/media/back.png': new Uint8Array(0) },
      }),
      { pictureSize: () => ({ w: 1920, h: 1080, alpha: false }) },
    )!.layouts;
    const none = placeLayouts(empty(), placed(l), new Map(), plain)!;
    expect(JSON.stringify(none)).not.toMatch(/pptxmedia:|mediaId/i);
    const at = new Map([['ppt/media/back.png', 'm']]);
    expect(placeLayouts(empty(), placed(l), at, plain)!.layouts[0]!.slide.backgroundMediaId).toBe('m');
    const white = placeLayouts(empty(), placed(l), at, {
      hasAlpha: () => true,
      onWhite: (mediaId) => [
        {
          id: 'x',
          type: 'image',
          box: { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 },
          mediaId,
          fit: 'cover',
          opacity: 1,
          radius: 0,
        },
      ],
    })!.layouts[0]!.slide;
    expect(white.backgroundMediaId).toBeUndefined();
    expect(white.objects[0]).toMatchObject({ type: 'image', mediaId: 'm' });
  });

  it('keeps to its bytes: the layouts that slides use first, in the file’s order', () => {
    const l = read();
    const big = l.layouts[1]!;
    const text = 'w'.repeat(9_000);
    const heavy = (used: number, i: number): PlacedLayouts['layouts'][number] => ({
      ...big,
      name: `L${i}`,
      used,
      slide: {
        ...big.slide,
        objects: [
          ...Array.from({ length: 5 }, () => ({
            ...big.slide.objects.find((o) => o.type === 'text')!,
            text,
            origin: { src: 'pptx' as const, role: 'deco' as const },
          })),
        ],
      } as Slide,
    });
    const many = { ...l, layouts: Array.from({ length: 60 }, (_, i) => heavy(i === 55 ? 3 : 0, i)) };
    const r = placeLayouts(empty(), many, stored, plain)!;
    expect(jsonBytes(r.themes) + jsonBytes(r.layouts)).toBeLessThanOrEqual(DECK_THEMES_BYTES);
    expect(r.layouts.length).toBeGreaterThan(5);
    expect(r.layouts.length).toBeLessThan(60);
    expect(r.layouts.at(-1)!.name).toBe('L55');
    expect(placeLayouts(empty(), many, stored, { ...plain, reserve: 1e9 })).toBeUndefined();
  });

  it('leaves room for the deck’s own layouts, and names beforehand those it has room for', () => {
    const l = read();
    const n = DECK_LAYOUTS_MAX;
    const many = {
      ...l,
      layouts: Array.from({ length: n }, (_, i) => ({
        ...l.layouts[3]!,
        name: `L${i}`,
        used: i === n - 1 ? 1 : 0,
      })),
    };
    const r = placeLayouts(empty(), many, stored, plain)!;
    expect(r.layouts).toHaveLength(FILE_LAYOUTS_MAX);
    expect(n - r.layouts.length).toBe(8);
    expect(keptLayouts(many).layouts.map((x) => x.name)).toEqual(r.layouts.map((x) => x.name));
    expect(keptLayouts(l)).toBe(l);
  });

  it('drops one malformed entry, not the list', () => {
    const l = read();
    const bad = { ...l, layouts: [{ ...l.layouts[0]!, theme: 9 }, ...l.layouts.slice(1)] };
    expect(placeLayouts(empty(), bad, stored, plain)!.layouts).toHaveLength(3);
    const themes = [{ ...l.themes[0]!, look: {} as never }, l.themes[1]!];
    const r = placeLayouts(empty(), { ...l, themes }, stored, plain)!;
    expect(r.themes).toHaveLength(1);
    expect(r.layouts.map((x) => x.name)).toEqual(['Title and content']);
    expect([...r.of.keys()]).toEqual([2]);
  });
});

describe('readLayouts', () => {
  it('answers undefined for a deck it cannot read', () => {
    expect(readLayouts(new Map(), {})).toBeUndefined();
    expect(readLayouts(buildDeck({ slides: [] }), {})).toBeUndefined();
  });
  it('names no shape file it does not give', () => {
    const r = readLayouts(themedDeck(), {})!;
    const files = new Set(r.files.map((f) => f.hash));
    expect(layoutFileRefs(placed(r.layouts)).every((x) => files.has(x))).toBe(true);
  });
});

describe('the browser’s import with layouts', () => {
  it('keeps the file’s layouts and themes; each slide names its theme; pictures are taken once', async () => {
    const r = await importPptxClient(await zip(themedDeck()), 'Themed.pptx');
    const p = r.presentation;
    const { themes, layouts } = p.meta;
    expect(themes!.map((t) => t.name)).toEqual(['Warm & Calm', 'Theme 2']);
    expect(layouts).toHaveLength(4);
    expect(slidesOf(p).map((s) => s.theme)).toEqual([themes![0]!.id, themes![0]!.id, themes![1]!.id]);
    expect(slidesOf(p).every((s) => s.layout === undefined)).toBe(true);
    expect(numberedSlides(r.clientScene.slides)).toEqual([0]);
    expect(JSON.stringify(p)).not.toContain('pptxgeom:');
    // The logo of slide 1 and its layout is one picture; the one only a layout shows is there too.
    expect(r.pictures.size).toBe(2);
    const keys = [...r.pictures.values()].map((x) => x.key);
    // (the caller stores them under these keys)
    const named = [...JSON.stringify(layouts).matchAll(/"mediaId":"([^"]+)"/g)].map((m) => m[1]);
    expect(new Set(named)).toEqual(new Set(keys));
  });

  it('gives the slides of a file whose layouts cannot be read, as without them', async () => {
    const deck = themedDeck() as Parts;
    const bytes = await zip(deck);
    const whole = await importPptxClient(bytes, 'A.pptx');
    const strip = (s: Slide) => {
      const { id: _i, theme: _t, lyricObjectId: _y, pptx, objects, ...rest } = s;
      const { digest: _d, fileId: _f, ...provenance } = pptx!;
      return { ...rest, provenance, objects: objects.map(({ id: _o, ...o }) => o) };
    };
    for (const k of deck.keys()) if (/slideLayout5/.test(k)) deck.delete(k);
    expect(partText(deck, 'ppt/slideMasters/_rels/slideMaster1.xml.rels')).toContain('slideLayout5.xml');
    const less = await importPptxClient(await zip(deck), 'A.pptx');
    expect(less.presentation.meta.layouts).toHaveLength(4);
    expect(slidesOf(less.presentation).map(strip)).toEqual(slidesOf(whole.presentation).map(strip));
  });
});
