/**
 * Track S's surfaces (design-editor-tools §3.2, §3.5, §4.5, §4.8, §4.9), server-rendered with `createElement`
 * and with the switch injected both ways: the shape gallery (rows with visible headings, about 60 tiles, All
 * 187 shapes, the caption strip), the Line and Progress galleries in the registry (only with S on),
 * the shape bar's one Change shape (no legacy select or name pill), the Object panel's Shape section (name,
 * Change shape, named Adjust sliders only), Arrange's flips for shapes and pictures, Crop to shape in place of
 * the two-mask choice, the context menu's writes, a callout pair as one undo step with its words selected, the
 * live lock read at write time, the hover preview never touching the draft, and long-press naming without
 * inserting. With S off the 0.14.0 markup is pinned by test/ObjectPanel.test.ts, test/objectBars.test.ts and
 * insertSurfaceOff.test.ts; the off assertions here are the S-specific ones. Red first.
 */
import {
  firstText,
  DEFAULT_THEME,
  Presentation,
  type ShapeObject,
  Slide as SlideSchema,
  type SlideObject,
} from '@ordo/domain';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { insertOnSlide } from '../src/views/editor/actions.ts';
import { CropControlView } from '../src/views/editor/CropControl.tsx';
import { buildCanvasContextMenu } from '../src/views/editor/editorContextMenu.ts';
import { openPresentation, selectObject, undo, useEditor } from '../src/views/editor/editorStore.ts';
import { EditorToolsContext, toolsOf } from '../src/views/editor/editorTools.ts';
import { FloatingContextBar } from '../src/views/editor/FloatingContextBar.tsx';
import { galleryFor } from '../src/views/editor/InsertGalleries.tsx';
import { insertEntries } from '../src/views/editor/insertKinds.ts';
import { setLiveLocked, setPreviewOverride } from '../src/views/editor/lockedWrite.ts';
import { ObjectPanel } from '../src/views/editor/ObjectPanel.tsx';
import { writeObject } from '../src/views/editor/objectWrite.ts';
import { withPreset } from '../src/views/editor/ops/shapes.ts';
import { CURATED, SHAPE_ROWS } from '../src/views/editor/shapeCatalog.ts';
import {
  amountOf,
  calloutWords,
  currentTile,
  longPress,
  ProgressGallery,
  ShapeGallery,
  shapeInsert,
} from '../src/views/editor/ShapeTools.tsx';
import { preloadEditorParts } from '../src/views/editor/editorParts.tsx';
import { ALL_OPTIONS_OFF } from '../src/views/editor/editorOptions.ts';

// Track S's surfaces alone: W's and E's switches injected off (their entries are pinned in their own files).
// The 0.15.0 Insert paths (0.18 ET7's PROGRESS_CHART_ONLY_ON off; its on path: insertProgress018.test.ts).
const S_ON = toolsOf({
  insert: true,
  wordart: false,
  shapes: true,
  effects: false,
  charts: false,
  progressChartOnly: false,
  // ed1: the 0.15.0 panel (the build ships OPTIONS_PANEL_ON on).
  options: ALL_OPTIONS_OFF,
});
const S_OFF = toolsOf({
  insert: true,
  wordart: false,
  shapes: false,
  effects: false,
  charts: false,
  progressChartOnly: false,
  options: ALL_OPTIONS_OFF,
});
const white = { r: 255, g: 255, b: 255, a: 1 };
const blue = { r: 40, g: 90, b: 200, a: 1 };
const box = { x: 100, y: 100, w: 800, h: 400, rotation: 0 };
const OBJECTS: SlideObject[] = [
  { id: 'rect', type: 'shape', box, shape: 'rect', fill: white, opacity: 1, radius: 0 } as SlideObject,
  {
    id: 'star',
    type: 'shape',
    box,
    shape: 'rect',
    fill: blue,
    geom: { preset: 'star5' },
    opacity: 1,
    radius: 0,
  } as SlideObject,
  {
    id: 'gear',
    type: 'shape',
    box,
    shape: 'rect',
    fill: blue,
    geom: { preset: 'gear6' },
    opacity: 1,
    radius: 0,
  } as SlideObject,
  {
    id: 'text',
    type: 'text',
    box,
    text: 'Amazing grace',
    style: { fontFamily: 'Inter', fontSizePx: 72, color: white },
    opacity: 1,
  } as SlideObject,
  { id: 'photo', type: 'image', box, mediaId: 'm1', fit: 'cover', opacity: 1, radius: 0 } as SlideObject,
];
const deck = Presentation.parse({
  id: 'sdeck',
  title: 'Deck',
  kind: 'slides',
  sections: [
    { id: 'sec', label: 'Main', short: 'M', slides: [SlideSchema.parse({ id: 's1', objects: OBJECTS })] },
  ],
  arrangements: [{ id: 'arr', name: 'Default', sectionIds: ['sec'] }],
});

function seed(p: Partial<ReturnType<typeof useEditor.getState>>) {
  Object.assign(useEditor.getInitialState(), p);
  useEditor.setState(p);
}
const html = (el: ReactElement) => renderToStaticMarkup(el);
const withTools = (tools: typeof S_ON, el: ReactElement) =>
  createElement(EditorToolsContext.Provider, { value: tools }, el);
const obj = (id: string) =>
  useEditor.getState().draft!.sections[0]!.slides[0]!.objects.find((o) => o.id === id) as SlideObject;
function open(objectId?: string) {
  openPresentation(deck);
  seed({ slideId: 's1' });
  if (objectId) selectObject(objectId);
  // Server rendering reads the store's initial state: seed it with what the editor now holds.
  const st = useEditor.getState();
  seed({
    id: st.id,
    draft: st.draft,
    base: st.base,
    slideId: 's1',
    objectId: st.objectId,
    objectIds: st.objectIds,
  });
}
afterEach(() => {
  setLiveLocked(false);
  seed({
    id: undefined,
    draft: undefined,
    base: undefined,
    slideId: undefined,
    objectId: undefined,
    objectIds: [],
    liveLocked: false,
    previewOverride: undefined,
  });
});

// The editor-tools galleries, sections and bar actions load on first use (editorParts.tsx, deepen 2 BND); a server
// render shows a part once its module has loaded, as the editor does a moment after the first render.
beforeAll(() => preloadEditorParts());

describe('the shape gallery', () => {
  it('insert: rows with visible headings, about 60 tiles named, All 187 shapes, a caption strip', () => {
    const m = html(createElement(ShapeGallery, { mode: 'insert', onPick: () => {} }));
    // The lines have their own entry beside Shape: not drawn twice.
    expect(m).not.toContain('Lines and arrows');
    for (const h of ['Basic', 'Arrows', 'Callouts (with text)', 'Stars and banners', 'Symbols'])
      expect(m).toContain(`<div class="shp-row-label">${h}</div>`);
    const lines = SHAPE_ROWS.find((r) => r.id === 'lines')!.tiles;
    expect((m.match(/data-shape-tile="/g) ?? []).length).toBe(CURATED.length - lines.length);
    expect(m).toContain('aria-label="5-point star"');
    expect(m).toContain('aria-label="All 187 shapes"');
    expect(m).toContain('data-shape-caption');
    expect(m).toContain('aria-label="Search shapes"');
    // Insert tiles are not toggles; Change shape tiles show the current one pressed.
    expect(m).not.toContain('aria-pressed');
    const c = html(createElement(ShapeGallery, { mode: 'change', current: 'star5', onPick: () => {} }));
    expect(c).toMatch(/data-shape-tile="star5" aria-label="5-point star" aria-pressed="true"/);
    expect(c).toContain('Lines and arrows');
  });
  it('Line: the lines and arrows alone: no second name, search or foot (a tooltip names each)', () => {
    const m = html(createElement(ShapeGallery, { mode: 'insert', lines: true, onPick: () => {} }));
    const lines = SHAPE_ROWS.find((r) => r.id === 'lines')!.tiles;
    expect([...m.matchAll(/data-shape-tile="(\w+)"/g)].map((x) => x[1])).toEqual([...lines]);
    for (const t of ['shp-row-label', 'Search shapes', 'shp-foot']) expect(m).not.toContain(t);
    expect(m).toContain('title="Double arrow"');
  });
  it('crop to shape: None first, closed shapes only (no lines, connectors or arrows that are lines)', () => {
    const m = html(createElement(ShapeGallery, { mode: 'mask', onPick: () => {} }));
    expect(m.indexOf('data-shape-tile="none"')).toBeLessThan(m.indexOf('data-shape-tile="roundRect"'));
    expect(m).not.toContain('data-shape-tile="line"');
    expect(m).not.toContain('data-shape-tile="bentConnector3"');
    expect(m).not.toContain('Lines and arrows');
    expect(m).toContain('data-shape-tile="heart"');
  });
  it('a long press names a tile without inserting; a tap (or a mouse click) inserts', () => {
    const lp = longPress(450);
    lp.down(1000);
    lp.up(1449);
    expect(lp.tap(1449)).toBe(true);
    lp.down(2000);
    lp.up(2450);
    expect(lp.tap(2450)).toBe(false);
    expect(lp.tap(2460)).toBe(true); // a mouse click: no pointerdown recorded
    lp.down(3000);
    lp.cancel();
    expect(lp.tap(8000)).toBe(true);
    // No lift was seen: the click's own time. A lift seen: its time, whenever the click is made.
    lp.down(9000);
    expect(lp.tap(9600)).toBe(false);
    lp.down(10_000);
    lp.up(10_004);
    expect(lp.tap(10_900)).toBe(true);
  });
});

describe('registry galleries (InsertGalleries.tsx)', () => {
  const props = (tools: typeof S_ON) => ({ theme: DEFAULT_THEME, tools, onInsert: () => {} });
  it('Line and Progress ship and have galleries only with S on; Shape is the preset gallery', () => {
    expect(insertEntries(S_ON).map((k) => k.id)).toEqual([
      'text',
      'image',
      'video',
      'shape',
      'line',
      'table',
      'progress',
      'countdown',
      'qr',
      'sound',
    ]);
    expect(insertEntries(S_OFF).map((k) => k.id)).toEqual([
      'text',
      'image',
      'video',
      'shape',
      'table',
      'countdown',
      'qr',
      'sound',
    ]);
    expect(galleryFor('line', props(S_OFF))).toBeUndefined();
    expect(galleryFor('progress', props(S_OFF))).toBeUndefined();
    expect(html(galleryFor('shape', props(S_OFF)) as ReactElement)).not.toContain('shp-gallery');
    expect(html(galleryFor('shape', props(S_ON)) as ReactElement)).toContain('data-gallery="shape"');
    expect(html(galleryFor('line', props(S_ON)) as ReactElement)).toContain('data-gallery="line"');
    expect(html(galleryFor('progress', props(S_ON)) as ReactElement)).toContain('data-gallery="progress"');
  });
  it('a tile inserts a callout with its words (typed into), a line in the line colour, a shape in the fill', () => {
    const colours = { fill: blue, line: white, ink: white };
    const callout = shapeInsert(DEFAULT_THEME, 'wedgeRectCallout', colours);
    expect(callout.edit).toBe(true);
    expect(callout.objects.map((o) => o.type)).toEqual(['shape', 'text']);
    const arrow = shapeInsert(DEFAULT_THEME, 'arrow', colours);
    expect((arrow.objects[0] as ShapeObject).stroke?.color).toEqual(white);
    const star = shapeInsert(DEFAULT_THEME, 'star5', colours);
    expect((star.objects[0] as ShapeObject).fill).toEqual(blue);
    expect(star.edit).toBe(false);
  });
  it('progress: Goal, Raised and a prefix; amounts bounded', () => {
    const m = html(createElement(ProgressGallery, { theme: DEFAULT_THEME, onInsert: () => {} }));
    expect(m).toContain('Goal');
    expect(m).toContain('Raised');
    expect(m).toContain('Insert progress bar');
    expect(amountOf('100,000')).toBe(100_000);
    expect(amountOf('-1')).toBeUndefined();
    expect(amountOf('1e99')).toBeUndefined();
    expect(amountOf('abc')).toBeUndefined();
  });
  it('a callout pair goes in with one change(): one undo removes both, the words are selected', () => {
    open();
    const { objects } = shapeInsert(DEFAULT_THEME, 'wedgeRectCallout', undefined);
    expect(insertOnSlide('s1', objects)).toBeDefined();
    const after = useEditor.getState().draft!.sections[0]!.slides[0]!.objects;
    expect(after.length).toBe(OBJECTS.length + 2);
    expect(useEditor.getState().objectId).toBe(objects[1]!.id);
    expect(calloutWords(after, objects[0] as ShapeObject)?.id).toBe(objects[1]!.id);
    undo();
    expect(useEditor.getState().draft!.sections[0]!.slides[0]!.objects.length).toBe(OBJECTS.length);
  });
});

describe('stage and strap text (§4.5): callout words and the progress label', () => {
  it('on a song slide without lyricObjectId the lyric box is pinned before the words go in', () => {
    const song = Presentation.parse({
      id: 'song',
      title: 'Song',
      kind: 'song',
      sections: [
        {
          id: 'v1',
          label: 'Verse 1',
          short: 'V1',
          slides: [SlideSchema.parse({ id: 's1', objects: [OBJECTS[3]] })],
        },
      ],
      arrangements: [{ id: 'arr', name: 'Default', sectionIds: ['v1'] }],
    });
    openPresentation(song);
    seed({ slideId: 's1' });
    const { objects } = shapeInsert(DEFAULT_THEME, 'cloudCallout', undefined);
    const done = insertOnSlide('s1', objects);
    const sl = useEditor.getState().draft!.sections[0]!.slides[0]!;
    expect(sl.lyricObjectId).toBe('text');
    expect(firstText(sl)).toBe('Amazing grace');
    expect(done?.stageChanged).toBe(false);
  });
  it('on a slide with no text the new words become the stage text, and the insert says so', () => {
    open();
    const bare = Presentation.parse({
      ...deck,
      sections: [{ ...deck.sections[0]!, slides: [SlideSchema.parse({ id: 's1', objects: [OBJECTS[0]] })] }],
    });
    openPresentation(bare);
    seed({ slideId: 's1' });
    const bar = shapeInsert(DEFAULT_THEME, 'wedgeRectCallout', undefined);
    expect(insertOnSlide('s1', bar.objects)?.stageChanged).toBe(true);
  });
});

describe('the shape bar (FloatingContextBar)', () => {
  const bar = (tools: typeof S_ON, id: string) => {
    open(id);
    return html(
      withTools(tools, createElement(FloatingContextBar, { readOnly: false, onToggleDrawer: () => {} })),
    );
  };
  it('S on: one Change shape for every plain shape, no legacy select, no name pill', () => {
    for (const id of ['rect', 'star']) {
      const m = bar(S_ON, id);
      expect(m).toContain('data-shape-action="change-shape"');
      expect(m).not.toContain('aria-label="Shape geometry"');
      expect(m).not.toContain('<span class="ed-fbar-name">5-point star</span>');
    }
  });
  it('S off: the 0.14.0 select and name pill', () => {
    expect(bar(S_OFF, 'rect')).toContain('aria-label="Shape geometry"');
    expect(bar(S_OFF, 'star')).toContain('<span class="ed-fbar-name">5-point star</span>');
    expect(bar(S_OFF, 'star')).not.toContain('change-shape');
  });
  it('pictures get Crop to shape as a bar slot with S on only', () => {
    expect(bar(S_ON, 'photo')).toContain('data-shape-action="crop-to-shape"');
    expect(bar(S_OFF, 'photo')).not.toContain('crop-to-shape');
  });
});

describe('the Object panel', () => {
  const panel = (tools: typeof S_ON, id: string, readOnly = false) => {
    open(id);
    return html(withTools(tools, createElement(ObjectPanel, { o: obj(id), readOnly })));
  };
  it('S on: shape name, Change shape, and a named slider per handled adjust (star5: Point depth only)', () => {
    const m = panel(S_ON, 'star');
    expect(m).toContain('<b class="grow">5-point star</b>');
    expect(m).toContain('data-shape-action="change-shape"');
    expect(m).toContain('data-adj-slider="adj"');
    expect(m).toContain('aria-label="Point depth"');
    expect(m).not.toContain('data-adj-slider="hf"');
    expect(m).not.toContain('read-only');
  });
  it('presets without labels (All shapes) show no sliders; S off keeps the read-only geometry', () => {
    expect(panel(S_ON, 'gear')).not.toContain('data-adj-slider');
    expect(panel(S_OFF, 'star')).toContain('Geometry (from PowerPoint, read-only)');
    expect(panel(S_OFF, 'star')).not.toContain('change-shape');
  });
  it('Arrange: flips for shapes and pictures with S on, not for text; disabled live', () => {
    expect(panel(S_ON, 'star')).toContain('data-arrange-flip');
    expect(panel(S_ON, 'photo')).toContain('data-arrange-flip');
    expect(panel(S_ON, 'text')).not.toContain('data-arrange-flip');
    expect(panel(S_OFF, 'star')).not.toContain('data-arrange-flip');
    expect(panel(S_ON, 'star', true)).toMatch(/aria-pressed="false" disabled="">Flip horizontal/);
    // A locked object keeps its box only: no flips.
    open('star');
    const locked = { ...(obj('star') as ShapeObject), locked: true };
    expect(html(withTools(S_ON, createElement(ObjectPanel, { o: locked, readOnly: false })))).not.toContain(
      'data-arrange-flip',
    );
  });
  it('pictures: Crop to shape replaces the two-mask choice; flips move to Arrange', () => {
    const on = panel(S_ON, 'photo');
    expect(on).toContain('data-shape-action="crop-to-shape"');
    expect(on).not.toContain('role="radiogroup" aria-label="Crop to shape"');
    const off = panel(S_OFF, 'photo');
    expect(off).toContain('role="radiogroup" aria-label="Crop to shape"');
    expect(off).not.toContain('crop-to-shape');
    const view = (p: object) =>
      html(
        createElement(CropControlView, {
          o: obj('photo') as never,
          readOnly: false,
          cropping: false,
          onCrop() {},
          onMask() {},
          onFlip() {},
          onCropMode() {},
          ...p,
        }),
      );
    expect(view({})).toContain('aria-label="Flip"');
    expect(view({ flipsElsewhere: true })).not.toContain('aria-label="Flip"');
  });
});

describe('writes: lock at call time, preview, context menu', () => {
  it('writeObject is refused once the lock engages (draft and history unchanged)', () => {
    open('star');
    const before = useEditor.getState().draft;
    setLiveLocked(true);
    writeObject('s1', 'star', (x) => (x.type === 'shape' ? withPreset(x, 'heart') : x), 'k');
    expect(useEditor.getState().draft).toBe(before);
    setLiveLocked(false);
    writeObject('s1', 'star', (x) => (x.type === 'shape' ? withPreset(x, 'heart') : x));
    expect((obj('star') as ShapeObject).geom?.preset).toBe('heart');
    undo();
    expect((obj('star') as ShapeObject).geom?.preset).toBe('star5');
  });
  it('a Change shape hover preview never touches the draft, history or dirty flag', () => {
    open('star');
    const s0 = useEditor.getState();
    setPreviewOverride(
      { slideId: 's1', id: 'star', object: withPreset(obj('star') as ShapeObject, 'heart') },
      true,
    );
    const s1 = useEditor.getState();
    expect(s1.previewOverride?.object).toMatchObject({ geom: { preset: 'heart' } });
    expect(s1.draft).toBe(s0.draft);
    setPreviewOverride(undefined, true);
    expect(useEditor.getState().previewOverride).toBeUndefined();
  });
  it('context menu: S on offers Change shape and Flip on preset shapes through the same writes', () => {
    open('star');
    const st = useEditor.getState();
    const menu = (shapes: boolean) =>
      buildCanvasContextMenu({
        shapes,
        p: st.draft!,
        slide: st.draft!.sections[0]!.slides[0]!,
        theme: DEFAULT_THEME,
        readOnly: false,
        objectIds: ['star'],
        primaryId: 'star',
        mediaLookup: () => undefined,
        onPaste() {},
        onEditText() {},
        onOpenInspector() {},
        onOpenBackgroundPicker() {},
        onOpenImagePicker() {},
        onOpenVideoPicker() {},
        onReplacePicture() {},
        onReplaceVideo() {},
        onAddObject() {},
      });
    const labels = (shapes: boolean) => menu(shapes).map((e) => ('label' in e ? e.label : '-'));
    expect(labels(false)).not.toContain('Flip');
    expect(labels(false)).not.toContain('Change shape');
    expect(labels(true)).toContain('Flip');
    const change = menu(true).find((e) => 'label' in e && e.label === 'Change shape') as {
      items: { label: string; onSelect(): void }[];
    };
    change.items.find((i) => i.label === 'Oval')!.onSelect();
    expect(obj('star')).toMatchObject({ shape: 'ellipse' });
    expect((obj('star') as ShapeObject).geom).toBeUndefined();
    const flip = menu(true).find((e) => 'label' in e && e.label === 'Flip') as {
      items: { label: string; onSelect(): void }[];
    };
    flip.items[0]!.onSelect();
    expect((obj('star') as ShapeObject).flipH).toBe(true);
  });
  it('currentTile: preset, legacy kind, Arrow for a legacy line with a head', () => {
    open();
    expect(currentTile(obj('star') as ShapeObject)).toBe('star5');
    expect(
      currentTile({
        ...(obj('rect') as ShapeObject),
        shape: 'line',
        ends: { tail: { type: 'triangle', w: 'med', len: 'med' } },
      }),
    ).toBe('arrow');
  });
});
