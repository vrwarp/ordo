/**
 * Track I (design-editor-tools §2, §4): the shared Insert surface's pure parts. The switches and the ops stubs;
 * one registry for the desktop island, the coarse Insert panel and the Command Palette (`insertKinds.ts`);
 * where an insert lands (`insertPlace.ts`: the centre of the visible slide, pan and zoom aware, nudged off an
 * equal object); the island's priority+ fold (`+ Text` and `+ Image` never fold); the command registry; the deck
 * colour rule (`pickDeckColour`); why an insert is refused before it is tried (lock, no slide, a slide kept as
 * a file); the stage/strap rule for text inserts (§4.5). Red first: written before the modules.
 */
import { CHART_ON } from '@ordo/domain/charts.ts';
import { firstText, Presentation, Slide as SlideSchema, type SlideObject, strapText } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { TOOLS_018_OFF, tools018Of } from '../src/views/editor/editorTools018.ts';
import { ALL_OPTIONS_OFF, optionsOf } from '../src/views/editor/editorOptions.ts';
import { commandRegistry, type RegisteredCommand } from '../src/commands/commandRegistry.ts';
import {
  EFFECTS_EDIT_ON,
  INSERT_SURFACE_ON,
  SHAPE_TOOLS_ON,
  toolsOf,
  WORDART_EDIT_ON,
} from '../src/views/editor/editorTools.ts';
import {
  INSERT_KINDS,
  insertBlocked,
  insertEntries,
  islandFold,
  paletteEntries,
  panelEntries,
} from '../src/views/editor/insertKinds.ts';
import {
  pinLyricBox,
  placeAtCentre,
  stageTextChanges,
  visibleCentre,
} from '../src/views/editor/insertPlace.ts';
import { INSERT_OPS, NOT_BUILT } from '../src/views/editor/ops/insert.ts';
import { contrastRatio, pickDeckColour } from '../src/views/editor/pickDeckColour.ts';

// The 0.15.0 switches; the 0.18 ones (editorTools018.ts) and the 0.16.0 editor options (editorOptions.ts) off, so
// these pins stay 0.15.0's.
const ALL_ON = {
  insert: true,
  wordart: true,
  shapes: true,
  effects: true,
  charts: true,
  ...TOOLS_018_OFF,
  options: ALL_OPTIONS_OFF,
};
const ALL_OFF = {
  insert: false,
  wordart: false,
  shapes: false,
  effects: false,
  charts: false,
  ...TOOLS_018_OFF,
  options: ALL_OPTIONS_OFF,
};

describe('switches (editorTools.ts)', () => {
  it('are build constants read as injected defaults', () => {
    expect(toolsOf()).toEqual({
      insert: INSERT_SURFACE_ON,
      wordart: WORDART_EDIT_ON,
      shapes: SHAPE_TOOLS_ON,
      effects: EFFECTS_EDIT_ON,
      charts: CHART_ON,
      // The 0.18 switches, pinned in editorTools018.test.ts.
      ...tools018Of(),
      // The 0.16.0 editor options (OPTIONS_PANEL_ON and THEME_RESET_ON ship on), pinned in editorOptions.test.ts.
      options: optionsOf(),
    });
    expect(toolsOf(ALL_ON)).toEqual(ALL_ON);
    expect(toolsOf(ALL_OFF)).toEqual(ALL_OFF);
    expect(toolsOf({ insert: true }).insert).toBe(true);
    expect(toolsOf({ insert: false }).insert).toBe(false);
  });
  it('W (track W), S (track S) and E (track E) are on', () => {
    expect([WORDART_EDIT_ON, SHAPE_TOOLS_ON, EFFECTS_EDIT_ON]).toEqual([true, true, true]);
  });
});

describe('ops/insert.ts stubs', () => {
  it('every W/S/E op throws "not built" until its track builds it (S: built)', () => {
    expect(Object.keys(INSERT_OPS).sort()).toEqual(
      [
        'newArrow',
        'newCalloutPair',
        'newPresetShape',
        'newProgressBar',
        'newWordArt',
        'withAdj',
        'withEffect',
        'withMask',
        'withPreset',
        'withWarp',
      ].sort(),
    );
    // Built by their tracks (W: newWordArt, withWarp, tested in wordartOps.test.ts; S: ops/shapes.ts, tested in
    // test/shapeTools.test.ts; E: withEffect, tested in effectsOps.test.ts).
    const built = [
      'newWordArt',
      'withWarp',
      'newArrow',
      'newCalloutPair',
      'newPresetShape',
      'newProgressBar',
      'withAdj',
      'withMask',
      'withPreset',
      'withEffect',
    ];
    for (const [name, fn] of Object.entries(INSERT_OPS))
      if (!built.includes(name))
        expect(() => (fn as (...a: unknown[]) => unknown)(), name).toThrow(NOT_BUILT);
  });
});

describe('one registry for every surface (insertKinds.ts)', () => {
  it('lists the design order; chart last (track K)', () => {
    expect(INSERT_KINDS.map((k) => k.id)).toEqual([
      'text',
      'image',
      'video',
      'shape',
      'line',
      'table',
      'wordart',
      'progress',
      'chart',
    ]);
  });
  it('desktop, coarse and palette list identical entries in the same order', () => {
    for (const tools of [ALL_ON, ALL_OFF, { ...ALL_OFF, insert: true }, { ...ALL_ON, shapes: false }]) {
      const ids = insertEntries(tools).map((k) => k.id);
      expect(panelEntries(tools).map((k) => k.id)).toEqual(ids);
      expect(paletteEntries(tools).map((k) => k.id)).toEqual(ids);
    }
  });
  it('shows no entry for a kind that does not ship', () => {
    expect(insertEntries({ ...ALL_OFF, insert: true }).map((k) => k.id)).toEqual([
      'text',
      'image',
      'video',
      'shape',
      'table',
    ]);
    expect(insertEntries(ALL_ON).map((k) => k.id)).toEqual(INSERT_KINDS.map((k) => k.id));
    expect(insertEntries({ ...ALL_ON, wordart: false }).map((k) => k.id)).not.toContain('wordart');
  });
  it('palette titles say Insert and end galleries with an ellipsis', () => {
    const titles = paletteEntries(ALL_ON).map((k) => k.paletteTitle);
    expect(titles).toContain('Insert: Text');
    expect(titles).toContain('Insert: Shape…');
    expect(titles).toContain('Insert: Table…');
  });
});

describe("the island's priority+ fold", () => {
  const widths = [52, 60, 60, 64, 92, 60, 76, 80];
  const more = 70;
  it('everything fits: no More', () => {
    expect(islandFold(widths, 2000, more, 4)).toEqual({ shown: 8, more: false });
  });
  it('folds from the right, one at a time', () => {
    const total = widths.reduce((a, b) => a + b, 0) + 4 * 7;
    expect(islandFold(widths, total - 1, more, 4)).toEqual({ shown: 7, more: true });
    expect(islandFold(widths, total - 80, more, 4)).toEqual({ shown: 6, more: true });
    let last = 8;
    for (let w = total; w > 0; w -= 7) {
      const f = islandFold(widths, w, more, 4);
      expect(f.shown).toBeLessThanOrEqual(last);
      last = f.shown;
    }
  });
  it('+ Text and + Image never fold, however narrow', () => {
    expect(islandFold(widths, 0, more, 4)).toEqual({ shown: 2, more: true });
    expect(islandFold(widths, 120, more, 4).shown).toBe(2);
  });
  it('bounded on hostile input', () => {
    expect(islandFold([], 100, more, 4)).toEqual({ shown: 0, more: false });
    expect(islandFold([Number.NaN, -5, 40], Number.NaN, more, 4).shown).toBeGreaterThanOrEqual(2);
  });
});

describe('placement (insertPlace.ts)', () => {
  const slideOnScreen = { left: 100, top: 50, width: 960, height: 540 };
  it('the visible centre of a fitted slide is the slide centre', () => {
    expect(visibleCentre(slideOnScreen, { left: 0, top: 0, width: 2000, height: 2000 })).toEqual({
      cx: 960,
      cy: 540,
    });
  });
  it('zoomed and scrolled: the centre of the part in view', () => {
    // At 100% the slide is 1920x1080 on screen; the pane shows its top-left 800x400.
    const big = { left: 0, top: 0, width: 1920, height: 1080 };
    expect(visibleCentre(big, { left: 0, top: 0, width: 800, height: 400 })).toEqual({ cx: 400, cy: 200 });
    // Scrolled right by 1000 px.
    const moved = { left: -1000, top: 0, width: 1920, height: 1080 };
    expect(visibleCentre(moved, { left: 0, top: 0, width: 800, height: 400 })).toEqual({ cx: 1400, cy: 200 });
  });
  it('no slide in view, or a degenerate rect: the slide centre', () => {
    expect(visibleCentre(slideOnScreen, { left: 5000, top: 0, width: 10, height: 10 })).toEqual({
      cx: 960,
      cy: 540,
    });
    expect(visibleCentre({ left: 0, top: 0, width: 0, height: 0 }, slideOnScreen)).toEqual({
      cx: 960,
      cy: 540,
    });
  });
  const rect = (id: string, x: number, y: number): SlideObject =>
    ({
      id,
      type: 'shape',
      shape: 'rect',
      box: { x, y, w: 600, h: 400, rotation: 0 },
      opacity: 1,
      radius: 0,
    }) as SlideObject;
  it('centres the default box and nudges 24 px off an equal object', () => {
    const o = rect('new', 0, 0);
    expect(placeAtCentre(o, { cx: 960, cy: 540 }, []).box).toMatchObject({ x: 660, y: 340, w: 600, h: 400 });
    const there = [rect('a', 660, 340)];
    expect(placeAtCentre(o, { cx: 960, cy: 540 }, there).box).toMatchObject({ x: 684, y: 364 });
    const two = [rect('a', 660, 340), rect('b', 684, 364)];
    expect(placeAtCentre(o, { cx: 960, cy: 540 }, two).box).toMatchObject({ x: 708, y: 388 });
    // A text box at the same spot is another kind: no nudge.
    const text = [{ ...rect('t', 660, 340), type: 'text', text: 'x' } as unknown as SlideObject];
    expect(placeAtCentre(o, { cx: 960, cy: 540 }, text).box).toMatchObject({ x: 660, y: 340 });
  });
  it('keeps the box on the slide near an edge', () => {
    const o = rect('new', 0, 0);
    const b = placeAtCentre(o, { cx: 1900, cy: 1070 }, []).box;
    expect(b.x + b.w).toBeLessThanOrEqual(1920);
    expect(b.y + b.h).toBeLessThanOrEqual(1080);
    const c = placeAtCentre(o, { cx: Number.NaN, cy: -1e9 }, []).box;
    expect(c.x).toBeGreaterThanOrEqual(0);
    expect(c.y).toBeGreaterThanOrEqual(0);
  });
});

describe('command registry', () => {
  it('register, list, unregister, subscribe', () => {
    let seen = 0;
    const off = commandRegistry.subscribe(() => seen++);
    const cmd: RegisteredCommand = {
      id: 'insert-text',
      group: 'Insert',
      title: 'Insert: Text',
      run: () => {},
      disabled: () => false,
    };
    const unregister = commandRegistry.register([cmd]);
    expect(commandRegistry.list()).toEqual([cmd]);
    expect(seen).toBe(1);
    unregister();
    expect(commandRegistry.list()).toEqual([]);
    expect(seen).toBe(2);
    off();
    commandRegistry.register([cmd])();
    expect(seen).toBe(2);
  });
  it('disabled() is read at call time: the lock engaging later disables the entry', () => {
    let locked = false;
    let ran = 0;
    const unregister = commandRegistry.register([
      {
        id: 'insert-shape',
        group: 'Insert',
        title: 'Insert: Shape…',
        run: () => ran++,
        disabled: () => (locked ? 'locked' : false),
      },
    ]);
    expect(commandRegistry.run('insert-shape')).toBe(true);
    locked = true;
    expect(commandRegistry.run('insert-shape')).toBe(false);
    expect(ran).toBe(1);
    unregister();
    expect(commandRegistry.run('insert-shape')).toBe(false);
  });
  it('a second registration of an id replaces the first; at most 64 entries kept', () => {
    const mk = (id: string, title: string): RegisteredCommand => ({
      id,
      group: 'Insert',
      title,
      run: () => {},
      disabled: () => false,
    });
    const a = commandRegistry.register([mk('x', 'one')]);
    const b = commandRegistry.register([mk('x', 'two')]);
    expect(commandRegistry.list().map((c) => c.title)).toEqual(['two']);
    b();
    a();
    const many = commandRegistry.register(Array.from({ length: 200 }, (_, i) => mk(`c${i}`, `c${i}`)));
    expect(commandRegistry.list().length).toBe(64);
    many();
    expect(commandRegistry.list()).toEqual([]);
  });
});

describe('pickDeckColour', () => {
  const dark = { kind: 'solid' as const, color: { r: 10, g: 10, b: 30, a: 1 } };
  const light = { kind: 'solid' as const, color: { r: 250, g: 250, b: 250, a: 1 } };
  const fallback = { r: 40, g: 90, b: 200, a: 1 };
  const gold = { r: 224, g: 165, b: 38, a: 1 };
  const navy = { r: 31, g: 56, b: 100, a: 1 };
  const grey = { r: 128, g: 128, b: 128, a: 1 };
  it('contrast ratio is WCAG', () => {
    expect(contrastRatio({ r: 0, g: 0, b: 0, a: 1 }, { r: 255, g: 255, b: 255, a: 1 })).toBeCloseTo(21, 5);
    expect(contrastRatio(grey, grey)).toBeCloseTo(1, 5);
  });
  it('empty swatches: the fixed fallback when it contrasts', () => {
    expect(pickDeckColour([], light, 3, fallback)).toEqual({
      color: fallback,
      shadow: false,
      from: 'fallback',
    });
  });
  it('a fixed deck: most used saturated colour that contrasts; grey skipped', () => {
    const deck = [
      { color: grey, uses: 50 },
      { color: navy, uses: 10 },
      { color: gold, uses: 9 },
    ];
    expect(pickDeckColour(deck, dark, 3, fallback).color).toEqual(gold);
    expect(pickDeckColour(deck, light, 3, fallback).color).toEqual(navy);
  });
  it('ties break by hex ascending (stable whatever the input order)', () => {
    const a = { color: { r: 230, g: 40, b: 40, a: 1 }, uses: 5 };
    const b = { color: { r: 230, g: 180, b: 40, a: 1 }, uses: 5 };
    expect(pickDeckColour([b, a], dark, 3, fallback).color).toEqual(a.color);
    expect(pickDeckColour([a, b], dark, 3, fallback).color).toEqual(a.color);
  });
  it('a gradient background counts its worst stop', () => {
    const grad = { kind: 'gradient' as const, stops: [dark.color, light.color] };
    const r = pickDeckColour([{ color: gold, uses: 1 }], grad, 3, fallback);
    expect(r.from).not.toBe('deck');
  });
  it('a picture or video background: white with a dark shadow', () => {
    expect(pickDeckColour([{ color: gold, uses: 1 }], { kind: 'media' }, 3, fallback)).toEqual({
      color: { r: 255, g: 255, b: 255, a: 1 },
      shadow: true,
      from: 'white',
    });
  });
  it('fallback fails too: white with a shadow', () => {
    expect(pickDeckColour([], dark, 3, navy).from).toBe('white');
  });
  it('bounded: hostile swatches are skipped', () => {
    const bad = [
      { color: { r: Number.NaN, g: 0, b: 0, a: 1 }, uses: 1e9 },
      { color: null as never, uses: 1 },
    ];
    expect(pickDeckColour(bad, light, 3, fallback).from).toBe('fallback');
  });
});

describe('why an insert is refused before it is tried', () => {
  const s = SlideSchema.parse({ id: 's', objects: [] });
  it('lock, no slide, a slide kept as a file; else nothing', () => {
    expect(insertBlocked({ readOnly: true, slide: s })).toMatch(/live/i);
    expect(insertBlocked({ readOnly: false, slide: undefined })).toMatch(/slide/i);
    const file = { ...s, prerender: { file: 'x' } } as never;
    // The editor's words for such a slide (fileForm.ts, owner E4): a "detailed slide", never "a file".
    expect(insertBlocked({ readOnly: false, slide: file })).toBe(
      'This detailed slide is kept whole: add a slide to place objects.',
    );
    expect(insertBlocked({ readOnly: false, slide: s })).toBeUndefined();
  });
});

describe('stage and strap text after a text insert (§4.5)', () => {
  const txt = (id: string, text: string) =>
    ({
      id,
      type: 'text',
      text,
      box: { x: 0, y: 0, w: 100, h: 100, rotation: 0 },
      style: { fontFamily: 'Inter', fontSizePx: 40, color: { r: 255, g: 255, b: 255, a: 1 } },
      opacity: 1,
    }) as SlideObject;
  const song = (objects: SlideObject[], extra: Record<string, unknown> = {}) =>
    Presentation.parse({
      id: 'p',
      title: 'Song',
      kind: 'song',
      sections: [{ id: 'sec', label: 'V1', short: 'V1', slides: [{ id: 's', objects, ...extra }] }],
    });
  it('a song slide without lyricObjectId pins the box the fallback picks today, so isLyric stays put', () => {
    const p = song([txt('lyric', 'Amazing grace')]);
    const slide = p.sections[0]!.slides[0]!;
    const pinned = pinLyricBox(p, slide);
    expect(pinned.lyricObjectId).toBe('lyric');
    const after = { ...pinned, objects: [...pinned.objects, txt('new', 'Your words')] };
    expect(firstText(after)).toBe('Amazing grace');
    expect(strapText(after)).toBe('Amazing grace');
  });
  it('a slide with a lyricObjectId, a deck slide, or a song slide without text: unchanged', () => {
    const p = song([txt('lyric', 'Amazing grace')], { lyricObjectId: 'lyric' });
    const slide = p.sections[0]!.slides[0]!;
    expect(pinLyricBox(p, slide)).toBe(slide);
    const empty = song([]);
    expect(pinLyricBox(empty, empty.sections[0]!.slides[0]!)).toBe(empty.sections[0]!.slides[0]!);
    const deck = Presentation.parse({ ...song([txt('a', 'x')]), kind: 'slides' });
    expect(pinLyricBox(deck, deck.sections[0]!.slides[0]!)).toBe(deck.sections[0]!.slides[0]!);
  });
  it('a picture-only imported slide: the stage text changes, so the note shows', () => {
    const imported = {
      id: 's',
      objects: [],
      imported: { textAligned: true, textBoxes: [{ text: 'From the picture' }] },
    } as never as ReturnType<typeof SlideSchema.parse>;
    expect(firstText(imported)).toBe('From the picture');
    const after = { ...imported, objects: [txt('w', 'Your words')] };
    expect(firstText(after)).toBe('Your words');
    expect(stageTextChanges(imported, after)).toBe(true);
    const withText = SlideSchema.parse({ id: 's', objects: [txt('a', 'Hello')] });
    expect(
      stageTextChanges(withText, { ...withText, objects: [...withText.objects, txt('b', 'More')] }),
    ).toBe(false);
    const blank = SlideSchema.parse({ id: 's', objects: [] });
    expect(stageTextChanges(blank, { ...blank, objects: [txt('b', 'Words')] })).toBe(true);
  });
});
