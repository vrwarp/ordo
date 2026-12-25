import { DECK_LAYOUTS_MAX, DECK_THEMES_MAX, NUMBER_MARK, NUMBER_ROLE, Slide } from '@ordo/domain';
import { layoutArt } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { convertDeck, convertLayouts } from './index.ts';
import { MAX_FILE_LAYOUTS, MAX_FILE_THEMES, NUMBER_BOX_ROLE, NUMBER_TEXT } from './layouts.ts';
import { openPackage } from './opc.ts';
import { body, buildDeck, para, run, solidBg, sp, themedDeck } from './test-util.ts';

const rgb = (hex: number) => ({ r: (hex >> 16) & 255, g: (hex >> 8) & 255, b: hex & 255, a: 1 });

describe('convertLayouts', () => {
  const src = themedDeck();
  const out = convertLayouts(src, { numbered: [0] });
  const layout = (name: string) => out.layouts.find((l) => l.name === name)!;
  const texts = (s: Slide) => s.objects.flatMap((o) => (o.type === 'text' ? [o] : []));

  it('keeps the domain’s bounds and marks', () => {
    expect([MAX_FILE_THEMES, MAX_FILE_LAYOUTS]).toEqual([DECK_THEMES_MAX, DECK_LAYOUTS_MAX]);
    expect([NUMBER_TEXT, NUMBER_BOX_ROLE]).toEqual([NUMBER_MARK, NUMBER_ROLE]);
  });

  it('gives a theme for each master a slide uses, with its own mapping of the colours', () => {
    expect(out.themes.map((t) => t.name)).toEqual(['Warm & Calm', 'Theme 2']);
    expect(out.slides).toEqual([
      [0, 0],
      [1, 0],
      [2, 1],
    ]);
    const [warm, night] = out.themes;
    expect(warm!.colors).toMatchObject({ dk2: rgb(0x112233), accent1: rgb(0xaa5500), lt1: rgb(0xffffff) });
    expect(warm!.look).toEqual({
      titleFont: 'Georgia',
      bodyFont: 'Verdana',
      title: rgb(0x112233),
      body: rgb(0),
      background: rgb(0xffffff),
    });
    // The second master shows its dark colour behind its light one.
    expect(night!.look).toMatchObject({
      titleFont: 'Impact',
      body: rgb(0xf0f0f0),
      background: rgb(0x101010),
    });
  });

  it('keeps each layout once in the file’s order, without a copy or one that cannot be read', () => {
    expect(out.layouts.map((l) => [l.name, l.theme, l.used])).toEqual([
      ['Opening', 0, 1],
      ['Photo', 0, 1],
      ['Extra picture', 0, 0],
      ['Title and content', 1, 1],
    ]);
    for (const l of out.layouts) expect(Slide.safeParse(l.slide).success).toBe(true);
  });

  it('empties the boxes and keeps their place, style and first paragraph', () => {
    const [title, sub] = texts(layout('Opening').slide).filter((o) => o.origin?.ph);
    expect(title).toMatchObject({ text: '', origin: { src: 'ordo', ph: 'ctrTitle' } });
    expect(title!.style).toMatchObject({ fontFamily: 'Georgia', align: 'center', color: rgb(0x112233) });
    expect(title!.box).toMatchObject({ x: 144, y: 288, w: 1584, h: 288 });
    expect(title!.runs).toBeUndefined();
    expect(sub).toMatchObject({ text: '', origin: { src: 'ordo', ph: 'subTitle:1' } });
    expect(sub!.paras).toHaveLength(1);
    expect(sub!.paras![0]).toMatchObject({ bullet: { char: '•' } });
  });

  it('draws the background and the art once, a picture place in the theme’s text colour, a filled box as art', () => {
    const photo = layout('Photo').slide;
    expect(photo.objects[0]).toMatchObject({ type: 'shape', fill: rgb(0xffffff), origin: { role: 'bg' } });
    const place = photo.objects.find((o) => o.origin?.role === 'picture');
    expect(place).toMatchObject({
      type: 'shape',
      shape: 'rect',
      fill: { ...rgb(0), a: 0.08 },
      stroke: { width: 3, color: { ...rgb(0), a: 0.35 } },
      origin: { src: 'ordo', role: 'picture' },
    });
    expect(place).toHaveProperty('radius', expect.closeTo(96, 0));
    expect(layoutArt(photo)).toMatchObject([{ type: 'shape', fill: rgb(0xaa5500) }]);
    expect(texts(photo).map((o) => o.origin?.ph)).toEqual(['title', 'body:14']);
    const art = layoutArt(layout('Opening').slide);
    expect(art.map((o) => o.type)).toEqual(['image', 'text']);
    expect(out.media.map((m) => m.part)).toEqual(['ppt/media/logo.png', 'ppt/media/extra.png']);
  });

  it('leaves date and footer out, and keeps the number where slides show it', () => {
    const number = (s: Slide) => s.objects.filter((o) => o.origin?.role === NUMBER_ROLE);
    expect(number(layout('Opening').slide)).toMatchObject([{ type: 'text', text: '#' }]);
    expect(out.layouts.flatMap((l) => texts(l.slide)).some((o) => /^(dt|ftr)/.test(o.origin?.ph ?? ''))).toBe(
      false,
    );
    const without = convertLayouts(src);
    expect(without.layouts.flatMap((l) => number(l.slide))).toEqual([]);
  });

  it('changes nothing of the slides, and reads only the masters of the range', () => {
    const before = JSON.stringify(convertDeck(src).slides.map((s) => s.slide));
    convertLayouts(src);
    expect(JSON.stringify(convertDeck(src).slides.map((s) => s.slide))).toBe(before);
    expect(convertLayouts(src, { range: { from: 2, to: 3 } }).themes).toHaveLength(1);
    expect(convertLayouts(src, { range: { from: 0, to: 0 } })).toMatchObject({ themes: [], layouts: [] });
  });

  it('takes a master copied into the file for one theme, and stops at its time and its count', () => {
    const many = buildDeck({
      layouts: Array.from({ length: 300 }, (_, i) => ({ bg: solidBg(i.toString(16).padStart(6, '0')) })),
      slides: [{ layout: 290 }],
    });
    const all = convertLayouts(many);
    expect(all.layouts).toHaveLength(MAX_FILE_LAYOUTS);
    // The one a slide uses is kept though it is past the count.
    expect(all.layouts.at(-1)).toMatchObject({ used: 1 });
    expect(convertLayouts(many, { maxMs: -1 }).layouts).toEqual([]);
  });

  it('gives two boxes of one kind their own names', () => {
    const deck = buildDeck({
      layouts: [
        {
          shapes: [1, 2, 3]
            .map((n) => sp({ id: n, ph: 'type="body"', x: 0, y: n * 914_400, cx: 914_400, cy: 914_400 }))
            .join(''),
        },
      ],
      slides: [{}],
    });
    const [l] = convertLayouts(deck).layouts;
    expect(texts(l!.slide).map((o) => o.origin?.ph)).toEqual(['body', 'body-2', 'body-3']);
  });

  it('leaves out a layout with so much art that its boxes are lost, and keeps the one beside it', () => {
    const art = (n: number) =>
      Array.from({ length: n }, (_, i) =>
        sp({
          id: 100 + i,
          x: i * 9000,
          y: i * 5000,
          cx: 900_000,
          cy: 300_000,
          fill: `<a:solidFill><a:srgbClr val="${(4096 + i * 37).toString(16).padStart(6, '0')}"/></a:solidFill>`,
          txBody: body(para(run(`w${i}`))),
        }),
      ).join('');
    const title = sp({ id: 1, ph: 'type="title"', x: 0, y: 0, cx: 914_400, cy: 914_400 });
    const deck = buildDeck({
      layouts: [
        { shapes: art(20) + title },
        { shapes: art(101) + title },
        { bg: solidBg('112233'), shapes: art(150) + title },
      ],
      slides: [{}],
    });
    const { layouts } = convertLayouts(deck);
    expect(layouts).toHaveLength(1);
    expect(texts(layouts[0]!.slide).filter((o) => o.origin?.ph)).toHaveLength(1);
  });

  it('reads the file’s package, never one of its own', () => {
    expect(openPackage(src).has('ordo/layout0.xml')).toBe(false);
  });
});
