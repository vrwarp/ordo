import { readFileSync } from 'node:fs';
import type { Slide, TextObject } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { importPro7 } from './pro7.ts';

/** Regressions found with ProPresenter's own exports of these documents (`reference/propresenter`). */
const FILES = new URL('../../../reference/propresenter/files/', import.meta.url);

function read(file: string) {
  const bytes = new Uint8Array(
    readFileSync(new URL(file.split('/').map(encodeURIComponent).join('/'), FILES)),
  );
  return importPro7(new Map([[file.split('/').pop()!, bytes]]), { exportCompat: true });
}
const slidesOf = async (file: string): Promise<Slide[]> =>
  read(file).presentations[0]!.sections.flatMap((s) => s.slides);
/** The text boxes of slide `n`, counted from 1 as in the exported pictures; back to front. */
const textsOf = async (file: string, n: number) => texts((await slidesOf(file))[n - 1]!);
const pitch = (t: TextObject) => t.style.fontSizePx * t.style.lineHeight;
const texts = (s: Slide) => s.objects.filter((o): o is TextObject => o.type === 'text');

describe('importPro7 against the reference corpus', () => {
  it('ProPresenter for Windows: a clear highlight paints nothing behind the words', async () => {
    const all = (await slidesOf('j-omega/Libraries/Songs/Come Thou Fount.pro')).flatMap(texts);
    expect(all.length).toBeGreaterThan(5);
    for (const t of all) {
      expect(t.style.fill).toBeUndefined();
      for (const r of t.runs ?? []) expect(r.highlight).toBeUndefined();
    }
  });

  it('hollow text keeps its clear fill under a visible outline', async () => {
    const t = texts((await slidesOf('grace-bible/Scripture Reading.pro'))[3]!).find((x) =>
      /Salmos/.test(x.text),
    )!;
    expect(t.style.color.a).toBe(0);
    expect(t.style.outline?.color).toEqual({ r: 255, g: 255, b: 255, a: 1 });
  });

  it('turns counter-clockwise rotations into clockwise ones', async () => {
    const side = texts((await slidesOf('grace-bible/Psalm 66 (You Are Great).pro'))[5]!).filter(
      (t) => t.box.rotation,
    );
    // 270 on the left edge reads top to bottom, 90 on the right edge bottom to top.
    expect(side.map((t) => [t.box.x < 960, t.box.rotation]).sort()).toEqual([
      [false, 270],
      [true, 90],
    ]);
  });

  it.each([
    ['manual/sermon-notes-dense.pro', 1, /^Notes/, 'Times New Roman', 400],
    ['manual/text-effects-showcase.pro', 10, /^Second/, 'Georgia', 400],
    ['manual/kids-creation-story.pro', 2, /^Day 2/, 'Comic Sans MS', 700],
    ['manual/chord-chart-amazing-grace.pro', 1, /^Amazing/, 'Century Gothic', 700],
    ['grace-bible/Scripture Reading.pro', 4, /^Psalms/, 'TeX Gyre Adventor', 700],
    ['grace-bible/Promises.pro', 15, /^Seasons/, 'Avenir', 400],
  ])('%s #%i: the face that was drawn', async (file, n, words, fontFamily, fontWeight) => {
    const t = (await textsOf(file, n)).find((x) => words.test(x.text))!;
    expect(t.style).toMatchObject({ fontFamily, fontWeight, fontStyle: 'normal' });
    expect(t.style.fallbackFonts?.length).toBeGreaterThan(0);
  });

  it('strokes stand on each side of the glyphs, mitred, and cast the shadow', async () => {
    const [t] = await textsOf('manual/text-effects-showcase.pro', 1);
    expect(t!.style.outline).toEqual({
      width: 4.2,
      color: { r: 0, g: 0, b: 0, a: 1 },
      join: 'miter',
      cast: true,
    });
  });

  it('capitals lie over their ranges and nowhere else', async () => {
    const [plain] = await textsOf('manual/text-effects-showcase.pro', 9);
    expect(plain!.style.transform).toBe('none');
    expect(plain!.runs).toBeUndefined();
    const items = await textsOf('manual/builds-transitions-showcase.pro', 7);
    const caps = (w: string) => items.find((t) => t.text === w)!.runs?.map((r) => [r.start, r.end, r.caps]);
    expect(caps('Build Item 1')).toEqual([[0, 4, 'all']]);
    expect(caps('Build Item 2')).toBeUndefined();
    const lovin = await textsOf("grace-bible/_EXAMPLE Lovin' It.pro", 7);
    expect(lovin.map((t) => t.style.transform)).toEqual(['uppercase', 'uppercase']);
  });

  it('text that scales up fills its box; tracking said to be 0 stays 0', async () => {
    const [short] = await textsOf('manual/text-effects-showcase.pro', 4);
    expect(short!.style.fontSizePx).toBeCloseTo(280.2, 0);
    expect((await textsOf('manual/text-effects-showcase.pro', 10)).map((t) => t.style.letterSpacing)).toEqual(
      [0, 0],
    );
  });

  it('text ProPresenter shrank is imported at the size it is drawn at', async () => {
    const [worthy] = await textsOf('grace-bible/Libraries--Songs--Is He Worthy.pro', 5);
    expect(worthy!.style.fontSizePx).toBe(65);
    // Four lines are 86 px apart there, not 89: the renderer fits them between the margins of 20 px, as ProPresenter.
    const { t: top, b: bottom } = worthy!.style.insets!;
    expect(worthy!.box.h - top - bottom).toBeCloseTo(386.15 - 40, 1);
    expect(worthy!.style.autofit).toBe('shrink');
    const count = (await textsOf('grace-bible/_EXAMPLE Vivid Dark.pro', 7)).find((t) => t.text === '58')!;
    expect(count.style.fontSizePx).toBeCloseTo(425.9, 1);
  });

  it('gradients over text span its lines, or the box where the file says so', async () => {
    const psalm = (await textsOf('grace-bible/Scripture Reading.pro', 4)).find((t) =>
      /^Psalms/.test(t.text),
    )!;
    expect(psalm.style.paint?.angle).toBeCloseTo(66.47, 2);
    expect(psalm.style.paint?.stops.map((s) => [s.color.r, s.color.g, s.color.b])).toEqual([
      [246, 183, 144],
      [0, 91, 115],
    ]);
    expect(psalm.style.paintSpan).toBe('text');
    const title = (await textsOf('grace-bible/_EXAMPLE Vivid Dark.pro', 3)).find(
      (t) => t.text === 'Main Title',
    )!;
    expect(title.style.paint).toBeDefined();
    expect(title.style.paintSpan).toBeUndefined();
  });

  it('shows the words a link points at, and nothing for an empty source', async () => {
    const file = "grace-bible/Firm Foundation (He Won't).pro";
    expect((await textsOf(file, 4)).map((t) => t.text)).toEqual(
      expect.arrayContaining(['The rock on which I stand', 'Mi roca firme es él']),
    );
    expect(await textsOf(file, 2)).toEqual([]);
    const rows = await textsOf('grace-bible/_EXAMPLE.pro', 5);
    expect(rows).toHaveLength(9);
    expect(new Set(rows.map((t) => t.text))).toEqual(new Set(['See what God has done']));
    expect(
      read(file)
        .log.map((l) => l.message)
        .join('\n'),
    ).toMatch(/linked to another element imported as a copy/);
  });

  it('text that scrolls sideways stays on one line inside its box', async () => {
    const side = (await textsOf("grace-bible/Firm Foundation (He Won't).pro", 4)).filter(
      (t) => t.box.rotation,
    );
    expect(side).toHaveLength(2);
    for (const t of side) expect(t.style).toMatchObject({ wrap: false, overflow: 'clip' });
  });

  it('a backdrop without an alpha is see-through, one with an alpha is not', async () => {
    const slides = await slidesOf('j-omega/Libraries/Songs/In Christ Alone.pro');
    // White words, outlined in black, over the slide's video.
    expect(slides[0]!.objects.map((o) => o.type)).toEqual(['text']);
    const backs = (await slidesOf('grace-bible/Easter22_template.pro')).flatMap((s) =>
      s.objects.filter((o) => o.type === 'shape' && o.origin?.role === 'bg'),
    );
    expect(backs[0]).toMatchObject({ type: 'shape', fill: { r: 182, g: 200, b: 212, a: 1 } });
  });

  it('hollow text is as opaque as ProPresenter draws it', async () => {
    const psalm = await textsOf('grace-bible/Psalm 66 (You Are Great).pro', 6);
    expect(psalm.map((t) => t.opacity)).toEqual([1, 1, 1, 1]);
  });

  it('lines of a tenth of their height keep their paragraph spacing', async () => {
    const [t] = await textsOf(
      "tochyjoe/DCHQ Songs v2 work/out/batch-17/I've Climbed the Mountains (Oluwatosin).pro",
      3,
    );
    // Measured: 38.3 px from one line to the next.
    expect(pitch(t!) + (t!.paras?.[0]?.spaceAfterPx ?? 0)).toBeCloseTo(38.4, 1);
  });

  it('colours in Generic RGB are converted as ProPresenter converts them', async () => {
    const t = (await textsOf('grace-bible/Easter22_template.pro', 7)).find((x) => x.text === 'Verse body')!;
    expect(t.style.color).toEqual({ r: 39, g: 58, b: 64, a: 1 });
  });

  it('shapes cast their shadows up and to the right, and arrows keep their proportions', async () => {
    const slides = await slidesOf('manual/shapes-showcase.pro');
    const shape = (n: number) => slides[n - 1]!.objects.find((o) => o.type === 'shape');
    expect(shape(1)).toMatchObject({ shadow: { dx: 4, dy: -4, blur: 8 } });
    expect(JSON.stringify(shape(8))).toContain('M 0 250 L 750 250 L 750 0 L 1000 500');
  });

  it('says what it did not carry, and lists the fonts', () => {
    const r = read('manual/chord-chart-amazing-grace.pro');
    expect(r.log.map((l) => l.message).join('\n')).toMatch(/skipped chords above the words/);
    expect(r.fonts[0]).toMatchObject({ family: 'Century Gothic', presentations: 1 });
  });

  it('the decks that name BebasNeueBook in their RTF ask for Bebas Neue 700', () => {
    for (const [name, elements] of [
      ['Montage (with slides)', 8],
      ['_EXAMPLE Sermon', 2],
      ['Montage (Grace Together)', 2],
    ] as const) {
      const r = read(`grace-bible/${name}.pro`);
      const bebas = r.fonts.filter((f) => /bebas/i.test(f.family));
      expect(bebas, name).toEqual([
        { family: 'Bebas Neue', names: ['BebasNeueBook'], elements, presentations: 1 },
      ]);
      const styles = r.presentations
        .flatMap((p) => p.sections.flatMap((s) => s.slides.flatMap((sl) => sl.objects)))
        .flatMap((o) => (o.type === 'text' && /bebas/i.test(o.style.fontFamily) ? [o.style] : []));
      expect(new Set(styles.map((s) => s.fontWeight)), name).toEqual(new Set([700]));
    }
  });
});
