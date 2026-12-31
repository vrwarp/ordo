import { describe, expect, it } from 'vitest';
import { m9Slide } from './m9.test-util.ts';
import { richSlide, richText } from './rich.test-util.ts';
import {
  Font,
  FontStandIn,
  GeneratedSpec,
  ImageObject,
  Media,
  MotionSettings,
  PlaylistItem,
  Slide,
  TextObject,
} from './schemas.ts';
import * as prevR from './schemas.prev.test-util.ts';
import * as prev from './schemas.prev05.test-util.ts';

/**
 * Schema growth is additive (design/27 Decision 9, §3.2, §14.7): the previous release's schema parses
 * slides with the new fields, stripping them, and enums inside new fields degrade instead of failing. The
 * previous release is main's 0.5.0 (`schemas.prev05.test-util.ts`), which already has M2's rich text: it keeps
 * every rich field, so a venue on 0.5.0 saves a rich slide back unchanged. M9's own fields are checked in
 * schemas.m9.test.ts.
 */

describe('schema compatibility (design/27 §14.7)', () => {
  it('the current schema keeps every new field', () => {
    const s = richSlide();
    expect(Slide.parse(s)).toEqual(s);
  });

  it('the previous release (0.5.0) parses a rich slide and keeps every rich field', () => {
    const s = richSlide();
    const r = prev.Slide.safeParse(s);
    expect(r.success).toBe(true);
    const old = r.data!;
    expect(old).toEqual(Slide.parse(s));
    expect(old.objects.map((o) => o.type)).toEqual(['shape', 'image', 'text']);
    const t = old.objects[2] as prev.TextObject;
    // The legacy values beside the rich ones are still written (an earlier build would draw them).
    const rich = richText();
    expect(t.text).toBe(rich.text);
    expect(t.style.fontFamily).toBe(rich.style.fontFamily);
    expect(t.style.fontSizePx).toBe(rich.style.fontSizePx);
    expect(old.lyricObjectId).toBe('body');
    // What an older build saves back is valid for the current schema too.
    expect(Slide.safeParse(old).success).toBe(true);
  });

  it('enums inside new fields degrade to their defaults', () => {
    const t = richText();
    const odd = {
      ...t,
      style: { ...t.style, lineModel: 'vertical', autofit: 'grow', direction: 'ttb' },
      runs: [{ start: 0, end: 2, fontStyle: 'oblique', caps: 'title' }],
      paras: [{ align: 'thaiDist' }, null],
    };
    const r = TextObject.safeParse(odd);
    expect(r.success).toBe(true);
    expect(r.data!.style).toMatchObject({ lineModel: 'ordo', autofit: 'none', direction: 'auto' });
    expect(r.data!.runs![0]).toMatchObject({ fontStyle: 'normal', caps: 'none' });
    expect(r.data!.paras).toEqual([{ align: 'left' }, null]);
  });

  it('refuses unbounded rich data at the boundary', () => {
    const t = richText();
    const run = { start: 0, end: 1 };
    expect(TextObject.safeParse({ ...t, runs: Array(2001).fill(run) }).success).toBe(false);
    expect(TextObject.safeParse({ ...t, paras: Array(5001).fill(null) }).success).toBe(false);
    expect(TextObject.safeParse({ ...t, runs: [{ start: 0, end: 30_000 }] }).success).toBe(false);
    expect(
      TextObject.safeParse({ ...t, style: { ...t.style, fallbackFonts: Array(9).fill('A') } }).success,
    ).toBe(false);
  });
});

describe('the previous release (main 0.5.0) and an M9 slide', () => {
  /** An M9 slide carrying the fields 0.5.0 added: strap text, MIDI cues, a line mask, picture effects. */
  function withReleaseFields(): Slide {
    const s = Slide.parse(m9Slide());
    s.bottomThirdText = 'Amazing grace';
    const title = s.objects.find((o) => o.id === 'title') as TextObject;
    title.style.lineMask = { style: 'lineWidth', fill: { r: 0, g: 0, b: 0, a: 0.6 } };
    const emf = s.objects.find((o) => o.id === 'emf')!;
    if (emf.type !== 'image') throw new Error('emf is a picture');
    emf.shadow = { dx: 4, dy: 6, blur: 12, color: { r: 0, g: 0, b: 0, a: 0.5 } };
    emf.softEdge = 8;
    return Slide.parse(s);
  }

  it('keeps bottomThirdText, a line mask and picture shadow and soft edge, and strips M9', () => {
    const s = withReleaseFields();
    const old = prev.Slide.parse(s) as unknown as Slide;
    expect(old.bottomThirdText).toBe('Amazing grace');
    const title = old.objects.find((o) => o.id === 'title') as TextObject;
    expect(title.style.lineMask).toEqual({ style: 'lineWidth', fill: { r: 0, g: 0, b: 0, a: 0.6 } });
    expect(title).not.toHaveProperty('warp');
    const emf = old.objects.find((o) => o.id === 'emf')!;
    expect(emf).toMatchObject({ shadow: { blur: 12 }, softEdge: 8 });
    expect(emf).not.toHaveProperty('vectorFonts');
    expect(old.objects.some((o) => 'table' in o || 'chart' in o || 'decor' in o || 'look3d' in o)).toBe(
      false,
    );
    // What 0.5.0 saves back parses here, and keeps those fields.
    expect(Slide.parse(old)).toMatchObject({ bottomThirdText: 'Amazing grace' });
  });

  it("keeps a playlist item's audioMediaId and countdownTimer", () => {
    const item = PlaylistItem.parse({
      id: 'i',
      kind: 'presentation',
      presentationId: 'p',
      audioMediaId: 'music',
      countdownTimer: { kind: 'countdownTo', timeOfDay: '10:30', label: 'Service starts' },
    });
    expect(prev.PlaylistItem.parse(item)).toEqual(item);
  });

  it('reads an item saved when keeping the background was a choice, without the choice', () => {
    const deck = { id: 'i', kind: 'presentation', presentationId: 'p' };
    expect(PlaylistItem.parse({ ...deck, keepBackground: true })).toEqual(deck);
    const loop = { id: 'l', kind: 'loop', defaultSlideMs: 5000 };
    expect(PlaylistItem.parse({ ...loop, entries: [{ ...deck, keepBackground: false }] })).toMatchObject({
      entries: [deck],
    });
  });
});

describe('ProPresenter text paint (outline.join and cast, paintSpan, overflow)', () => {
  const o = (style: Record<string, unknown>, outline: Record<string, unknown>) => {
    const t = richText();
    return { ...t, style: { ...t.style, ...style, outline: { ...LINE, ...outline } }, runs: [run(outline)] };
  };
  const LINE = { width: 2, color: { r: 0, g: 0, b: 0, a: 1 } };
  const run = (outline: Record<string, unknown>) => ({ start: 0, end: 2, outline: { ...LINE, ...outline } });
  const set = o({ paintSpan: 'text', overflow: 'clip' }, { join: 'miter', cast: true });

  it('keeps the fields on the box and its runs; absent stays absent', () => {
    expect(TextObject.parse(set)).toEqual(set);
    const plain = TextObject.parse(o({}, {}));
    expect(plain).toEqual(o({}, {}));
    for (const k of ['paintSpan', 'overflow']) expect(plain.style).not.toHaveProperty(k);
  });

  it('an unknown value takes the default instead of failing', () => {
    const odd = TextObject.parse(o({ paintSpan: 'page', overflow: 'grow' }, { join: 'bevel' }));
    expect(odd.style).toMatchObject({ paintSpan: 'box', overflow: 'visible', outline: { join: 'round' } });
    expect(odd.runs![0]!.outline).toMatchObject({ join: 'round' });
  });

  it('earlier releases strip them and keep the outline, and what they save back parses', () => {
    for (const S of [prev.TextObject, prevR.TextObject]) {
      const old = S.parse(set);
      expect(old).toEqual(o({}, {}));
      expect(TextObject.parse(old)).toEqual(old);
    }
  });
});

describe('a deck-embedded face (B3 embedded fonts: Font.scope, Font.embed)', () => {
  const row = {
    id: 'f1',
    family: 'Montserrat',
    weight: 400,
    style: 'normal',
    file: { hash: 'a'.repeat(64), bytes: 1000, mime: 'font/ttf', path: `fonts/${'a'.repeat(64)}.ttf` },
    source: 'upload',
  } as const;

  it('a row without the fields still parses, unchanged', () => {
    expect(Font.parse(row)).toEqual(row);
  });

  it('keeps scope and embed; a malformed one is dropped, not a failure', () => {
    const scoped = { ...row, scope: 'pres1', embed: { fsType: 8, subset: true } };
    expect(Font.parse(scoped)).toEqual(scoped);
    const bad = Font.parse({ ...row, scope: 42, embed: { fsType: 70_000, subset: 'yes' } });
    expect(bad).toEqual(row);
  });

  it('the previous release strips them (a hub keeps scoped rows in deck_fonts, which it never reads)', () => {
    const scoped = { ...row, scope: 'pres1', embed: { fsType: 8, subset: true } };
    const old = prevR.Font.parse(scoped);
    expect(old).not.toHaveProperty('scope');
    expect(old).not.toHaveProperty('embed');
    expect(Font.parse(old)).toEqual(row);
  });
});

describe('a font match (Font.standIn)', () => {
  const row = {
    id: 'f1',
    family: 'Avenir',
    weight: 400,
    style: 'normal',
    file: { hash: 'a'.repeat(64), bytes: 1000, mime: 'font/woff2', path: `fonts/${'a'.repeat(64)}.woff2` },
    source: 'google',
  } as const;
  const matched = { ...row, standIn: { family: 'Geom', weight: 300 } };

  it('a row without the field still parses, unchanged', () => {
    expect(Font.parse(row)).toEqual(row);
    expect(Font.parse(row)).not.toHaveProperty('standIn');
  });

  it('keeps standIn; a malformed one is absent, not a failure, and FontStandIn refuses it', () => {
    expect(Font.parse(matched)).toEqual(matched);
    for (const bad of [
      42,
      'Geom',
      {},
      { family: 'Geom' },
      { family: '', weight: 300 },
      { family: 'Geom', weight: -1 },
    ]) {
      expect(Font.parse({ ...row, standIn: bad }), JSON.stringify(bad)).toEqual(row);
      expect(FontStandIn.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('the previous release strips it (a hub keeps these rows in a table of their own, which it never reads)', () => {
    const old = prevR.Font.parse(matched);
    expect(old).not.toHaveProperty('standIn');
    expect(Font.parse(old)).toEqual(row);
  });
});

describe('a picture reflection and inner shadow (B5 Part B: ImageObject.reflection, innerShadow)', () => {
  const image = {
    id: 'i',
    type: 'image',
    box: { x: 0, y: 0, w: 160, h: 90, rotation: 0 },
    mediaId: 'm',
    fit: 'stretch',
    opacity: 1,
    radius: 0,
  } as const;
  const reflection = { dist: 4, blur: 2, stA: 0.5, stPos: 0, endA: 0, endPos: 0.35 };
  const innerShadow = { dx: 0, dy: 8, blur: 10, color: { r: 0, g: 0, b: 0, a: 0.6 } };

  it('a picture without the fields still parses, unchanged', () => {
    expect(ImageObject.parse(image)).toEqual(image);
  });

  it('keeps both; a malformed one is dropped, not a failure', () => {
    const fx = { ...image, reflection, innerShadow };
    expect(ImageObject.parse(fx)).toEqual(fx);
    const bad = ImageObject.parse({
      ...image,
      reflection: { ...reflection, stA: 2 },
      innerShadow: { dx: 0, dy: 0, blur: -1, color: innerShadow.color },
    });
    expect(bad).toEqual(image);
    expect(ImageObject.parse({ ...image, reflection: 'x', innerShadow: null })).toEqual(image);
  });

  it('the previous release strips them (its build draws the picture plain)', () => {
    const s = { id: 's', objects: [{ ...image, reflection, innerShadow }] };
    const old = prevR.Slide.parse(s);
    expect(old.objects[0]).not.toHaveProperty('reflection');
    expect(old.objects[0]).not.toHaveProperty('innerShadow');
    expect(Slide.parse(old)).toEqual({ ...Slide.parse(s), objects: [image] });
  });
});

/*
 * Track K (spec-K D1): charts add no stored field. An editor-made chart and an imported one are `ShapeObject.chart` as
 * M9 defined it, so the previous release (0.8.0's schema, which shares `chart.ts`; 0.14.0's is the current one) keeps
 * them whole and saves them back unchanged: a rollback loses no chart. 0.5.0 (before M9) strips the field and keeps
 * the legacy rect written beside it. Characterisation rows (they pass on 0.14.0 by design: no schema change).
 */
describe('a chart (track K: ShapeObject.chart, no new field)', () => {
  const editorChart = {
    id: 'k',
    type: 'shape',
    box: { x: 360, y: 190, w: 1200, h: 700, rotation: 0 },
    shape: 'rect',
    opacity: 1,
    radius: 0,
    chart: {
      unit: 2,
      categories: ['Goal'],
      groups: [
        {
          kind: 'bar',
          dir: 'bar',
          grouping: 'clustered',
          overlap: 100,
          gap: 40,
          series: [
            { name: 'Goal', values: [100_000], fill: 0 },
            { name: 'Raised', values: [40_000], fill: 1, labels: { show: ['value'], pos: 'inEnd', text: 1 } },
          ],
        },
      ],
      axes: [
        { dim: 'x', kind: 'cat', pos: 'l', hidden: true },
        { dim: 'y', kind: 'val', pos: 'b', hidden: true, min: 0, max: 100_000 },
      ],
      title: { text: 'Building fund', style: 2 },
      fills: [{ color: { r: 80, g: 80, b: 80, a: 1 } }, { color: { r: 230, g: 160, b: 0, a: 1 } }],
      lines: [],
      texts: [
        { fontFamily: 'Inter', fontSizePx: 36, color: { r: 255, g: 255, b: 255, a: 1 } },
        { fontFamily: 'Inter', fontSizePx: 72, fontWeight: 700, color: { r: 255, g: 255, b: 255, a: 1 } },
        { fontFamily: 'Inter', fontSizePx: 64, fontWeight: 700, color: { r: 255, g: 255, b: 255, a: 1 } },
      ],
      fmts: ['#,##0'],
    },
  } as const;

  it('the current schema keeps an editor chart and an imported chart whole', () => {
    expect(Slide.parse({ id: 's', objects: [editorChart] }).objects[0]).toEqual(editorChart);
    const s = Slide.parse(m9Slide());
    expect(Slide.parse(s)).toEqual(s);
    expect(s.objects.filter((o) => o.type === 'shape' && o.chart).length).toBeGreaterThan(0);
  });

  it('the previous release keeps both whole; what it saves back is unchanged here', () => {
    const s = Slide.parse({ id: 's', objects: [editorChart, ...Slide.parse(m9Slide()).objects] });
    const old = prevR.Slide.parse(s);
    expect(old.objects.filter((o) => 'chart' in o)).toEqual(s.objects.filter((o) => 'chart' in o));
    expect(Slide.parse(old).objects).toEqual(s.objects);
  });

  it('0.5.0 strips the chart and keeps the legacy rect beside it', () => {
    const old = prev.Slide.parse({ id: 's', objects: [editorChart] }) as unknown as Slide;
    expect(old.objects[0]).not.toHaveProperty('chart');
    expect(old.objects[0]).toMatchObject({ type: 'shape', shape: 'rect', box: editorChart.box });
  });
});

/*
 * A generated background's recipe (design/32, ADR 0023): `Media.generated`, additive. 0.16.1 and older strip it and
 * show the item's still, an ordinary picture.
 */
describe('Media.generated', () => {
  const generated: GeneratedSpec = {
    v: 1,
    preset: 'The Hill',
    field: 'fall',
    symbol: 'cross',
    colors: ['#0b1020', '#23345c', '#ffe9c4'],
    energy: 0.2,
    sun: 0.4,
    x: 0.25,
    seed: 7,
  };
  const still = {
    id: 'm1',
    name: 'The Hill',
    kind: 'image' as const,
    original: { hash: 'h1', bytes: 10, mime: 'image/png', path: 'files/h1' },
    state: 'ready' as const,
    isBackground: true,
    width: 1920,
    height: 1080,
  };

  it('keeps the recipe; an item without one is unchanged', () => {
    expect(Media.parse({ ...still, generated }).generated).toEqual(generated);
    expect(Media.parse(still)).not.toHaveProperty('generated');
  });

  it('drops a recipe that does not read and keeps the picture', () => {
    for (const bad of [
      'x',
      null,
      {},
      { ...generated, field: 'Not a word' },
      { ...generated, light: '../x' },
      { ...generated, energy: 1.5 },
      { ...generated, colors: ['#0b1020', '#23345c'] },
      { ...generated, seed: 0.5 },
    ]) {
      const m = Media.parse({ ...still, generated: bad });
      expect(m.generated, JSON.stringify(bad)).toBeUndefined();
      expect(m).toMatchObject(still);
      // An upload with such a recipe is refused instead.
      expect(GeneratedSpec.safeParse(bad).success).toBe(false);
    }
  });

  it('keeps an option of a later version by name, for the screen to refuse', () => {
    const later = { ...generated, v: 2, field: 'a-later-field' };
    expect(Media.parse({ ...still, generated: later }).generated).toEqual(later);
  });

  it('older releases strip it and read the picture', () => {
    for (const M of [prev.Media, prevR.Media]) {
      const old = M.parse({ ...still, generated });
      expect(old).not.toHaveProperty('generated');
      expect(Media.parse(old)).toEqual(Media.parse(still));
    }
  });

  it('keeps the new artist-control fields and refuses out-of-range values', () => {
    const rich: GeneratedSpec = {
      ...generated,
      accent: '#f59e0b',
      tone: 'light',
      swell: true,
      speed: 0.85,
      density: 0.6,
      scale: 1.4,
      lightAmt: 0.7,
      shadeAmt: 0.35,
      shapeAmt: 0.5,
      dustAmt: 0.8,
      symbolAmt: 0.4,
      finishAmt: 0.3,
      words: 'bottom',
      zoneAmt: 0.65,
    };
    expect(Media.parse({ ...still, generated: rich }).generated).toEqual(rich);
    for (const bad of [
      { ...generated, accent: 'gold' },
      { ...generated, tone: 'bright' },
      { ...generated, speed: 1.5 },
      { ...generated, density: -0.1 },
      { ...generated, scale: 3 },
      { ...generated, lightAmt: 2 },
      { ...generated, zoneAmt: -1 },
    ]) {
      expect(GeneratedSpec.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
      expect(Media.parse({ ...still, generated: bad }).generated).toBeUndefined();
    }
  });

  it('the switches are off and moving when nothing is stored', () => {
    expect(MotionSettings.parse({})).toEqual({ enabled: false, moving: true });
  });
});
