/**
 * The Object panel's sections registry (design/27 M9 render-seams; `views/editor/objectSections.ts`): the
 * panel renders its built-in sections and every registered one by order. With nothing registered it must
 * render exactly the built-in panels: each case's markup is pinned by its digest. A registered section lands at its order, only for the objects it applies to, and may stand in for
 * built-in sections it names. (Server-rendered with `createElement`: vitest runs `*.test.ts` files only.)
 */
import { createHash } from 'node:crypto';
import { Presentation, type SlideObject } from '@ordo/domain';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it } from 'vitest';
import { useLibrary } from '../src/state/library.ts';
import { openPresentation, useEditor } from '../src/views/editor/editorStore.ts';
import { EditorToolsContext, toolsOf } from '../src/views/editor/editorTools.ts';
import { BUILTIN_SECTIONS, ObjectPanel } from '../src/views/editor/ObjectPanel.tsx';
import {
  OBJECT_SECTION_ORDER,
  OBJECT_SECTIONS,
  type ObjectSection,
  objectSectionsFor,
} from '../src/views/editor/objectSections.ts';
import { ALL_OPTIONS_OFF } from '../src/views/editor/editorOptions.ts';

const white = { r: 255, g: 255, b: 255, a: 1 };
const red = { r: 200, g: 40, b: 40, a: 1 };

const OBJECTS: SlideObject[] = [
  {
    id: 'lyric',
    type: 'text',
    box: { x: 100, y: 600, w: 1720, h: 400, rotation: 0 },
    text: 'Amazing grace',
    style: { fontFamily: 'Inter', fontSizePx: 72, color: white } as never,
    opacity: 1,
  } as SlideObject,
  {
    id: 'note',
    type: 'text',
    box: { x: 100, y: 100, w: 600, h: 200, rotation: 5 },
    text: 'Verse 1',
    style: { fontFamily: 'Inter', fontSizePx: 40, color: { r: 0, g: 255, b: 0, a: 1 } } as never,
    opacity: 0.8,
    runs: [{ start: 0, end: 5, fontWeight: 700 }],
  } as SlideObject,
  {
    id: 'photo',
    type: 'image',
    box: { x: 0, y: 0, w: 960, h: 540, rotation: 0 },
    mediaId: 'm1',
    fit: 'cover',
    opacity: 1,
    radius: 12,
    crop: { l: 0.1, t: 0, r: 0, b: 0.1 },
  } as SlideObject,
  {
    id: 'masked',
    type: 'image',
    box: { x: 960, y: 0, w: 960, h: 540, rotation: 0 },
    mediaId: 'm1',
    fit: 'contain',
    opacity: 1,
    radius: 0,
    mask: { preset: 'ellipse' },
    flipH: true,
  } as SlideObject,
  {
    id: 'clip',
    type: 'image',
    box: { x: 320, y: 180, w: 1280, h: 720, rotation: 0 },
    mediaId: 'm1',
    fit: 'contain',
    opacity: 1,
    radius: 0,
    play: { mediaId: 'v1', start: 'auto', loop: false, onEnd: 'hold' },
  } as SlideObject,
  {
    id: 'rect',
    type: 'shape',
    box: { x: 100, y: 100, w: 400, h: 300, rotation: 0 },
    shape: 'rect',
    fill: red,
    stroke: { width: 3, color: white },
    opacity: 1,
    radius: 8,
  } as SlideObject,
  {
    id: 'star',
    type: 'shape',
    box: { x: 600, y: 100, w: 400, h: 300, rotation: 0 },
    shape: 'rect',
    fill: red,
    opacity: 1,
    radius: 0,
    geom: { preset: 'star5' },
    gradient: {
      kind: 'linear',
      angle: 45,
      stops: [
        { at: 0, color: red },
        { at: 1, color: white },
      ],
    },
    dash: 'dash',
    origin: { src: 'pptx', shapeId: 4, role: 'shape' },
  } as SlideObject,
  {
    id: 'line',
    type: 'shape',
    box: { x: 100, y: 800, w: 600, h: 0, rotation: 0 },
    shape: 'line',
    stroke: { width: 2, color: white },
    opacity: 1,
    radius: 0,
  } as SlideObject,
];

const deck = Presentation.parse({
  id: 'deck',
  title: 'Deck',
  kind: 'slides',
  sections: [{ id: 'sec', label: 'Main', short: 'M', slides: [{ id: 'sl', objects: OBJECTS }] }],
});

/** Server rendering reads a zustand store's initial state, so the panel test seeds it there too. */
function seed<T extends object>(
  store: { getInitialState: () => T; setState: (p: Partial<T>) => void },
  p: Partial<T>,
) {
  Object.assign(store.getInitialState(), p);
  store.setState(p);
}

const html = (el: ReactElement) => renderToStaticMarkup(el);
/**
 * The markup's digest, React's `useId` values made equal: they name a component's place in the tree (one
 * more component level changes them), not what the panel shows or does.
 */
const digest = (s: string) =>
  createHash('sha256')
    .update(s.replace(/_R_[0-9a-zA-Z]+_/g, '_R_'))
    .digest('hex')
    .slice(0, 16);

/**
 * The panel with the editor-tools switches injected (editorTools.ts): these pins are the 0.14.0 panel, so every
 * track's switch is off here (track I's section anchors, W's, S's and E's sections), whatever the build says.
 */
// ed1: every 0.16.0 option off, injected (the build ships OPTIONS_PANEL_ON on): these digests pin 0.15.0's panel.
const TOOLS_OFF = toolsOf({
  insert: false,
  wordart: false,
  shapes: false,
  effects: false,
  options: ALL_OPTIONS_OFF,
});
function panel(o: SlideObject, readOnly = false, tools = TOOLS_OFF): string {
  return html(
    createElement(EditorToolsContext.Provider, { value: tools }, createElement(ObjectPanel, { o, readOnly })),
  );
}

const NoSection = () => null;

/**
 * Each case's markup digest, so that a change made elsewhere cannot alter the panel unseen: the title row with its
 * actions, the sections' words and their order. A change meant for the panel records them again: `RECORD=1` prints them.
 */
const BEFORE: Record<string, string> = {
  clip: 'f78c29cb78a58072',
  'clip locked': '5fea410ea99761ab',
  'clip read-only': '295d5a735ae7dec7',
  line: 'c01f8ff4297b4b5b',
  'line locked': '85db2d57438d4289',
  'line read-only': 'f30f5cd14fdd10a2',
  lyric: 'dc8483e46948a23c',
  'lyric locked': 'c095b80cc6d7e9be',
  'lyric read-only': '3b17395cb3835a4c',
  masked: 'b2e2a7e98f183cbd',
  'masked locked': 'b0ff37ed991bf7b6',
  'masked read-only': 'bf3fc0ce63a503c0',
  note: '40927c8006342ba6',
  'note locked': '5aeb7e51cb4d2e15',
  'note read-only': '8d9b7e43b1276300',
  photo: '3516d23689501f7a',
  'photo locked': '05a1f7c76b3cdd6a',
  'photo read-only': '5b7bd2fee8a50345',
  rect: '71d81f46b3f3c212',
  'rect locked': 'fd80ff60eaabc472',
  'rect read-only': '80d10729531fe544',
  star: '8701dc1ee34fc9ab',
  'star locked': '80151b4a541c4916',
  'star read-only': '3437386111eccbc7',
};

describe('the Object panel sections (M9 render-seams)', () => {
  beforeEach(() => {
    openPresentation(deck);
    const draft = useEditor.getState().draft!;
    seed(useEditor, { draft, slideId: 'sl', objectId: undefined });
    seed(useLibrary, {
      data: {
        ...useLibrary.getState().data,
        media: [
          { id: 'm1', name: 'Sunrise.jpg', kind: 'image', hash: 'h1', width: 1600, height: 900 } as never,
        ],
      },
    });
  });

  it('the sections registry renders today’s panels', () => {
    const got: Record<string, string> = {};
    const objects = useEditor.getState().draft!.sections[0]!.slides[0]!.objects;
    for (const o of objects) {
      got[o.id] = digest(panel(o));
      got[`${o.id} read-only`] = digest(panel(o, true));
      got[`${o.id} locked`] = digest(panel({ ...o, locked: true } as SlideObject));
    }
    if (process.env.RECORD) console.log(JSON.stringify(got, null, 2));
    expect(got).toEqual(BEFORE);
  });

  it('with track I on, the same panels with each section wrapped in its anchor (design-editor-tools §2.5)', () => {
    const on = toolsOf({
      insert: true,
      wordart: false,
      shapes: false,
      effects: false,
      options: ALL_OPTIONS_OFF,
    });
    const unwrap = (m: string) =>
      m.replace(/<div class="ed-section-anchor" data-ed-section="[A-Za-z-]+">/g, '').replace(/<\/div>/g, '');
    for (const o of useEditor.getState().draft!.sections[0]!.slides[0]!.objects) {
      const m = panel(o, false, on);
      expect(m).toContain('data-ed-section="heading"');
      expect(digest(unwrap(m))).toBe(digest(unwrap(panel(o))));
    }
  });

  it('lists the built-in sections in today’s order, each for the objects it served', () => {
    // The M9 section registered: a table's (design/15 "Table editing"), which applies to tables only; and track
    // E's two Effects sections, shown only with EFFECTS_EDIT_ON (`when`: without the switches, never).
    expect(OBJECT_SECTIONS.map((s) => s.id)).toEqual([
      'table',
      'chart',
      'qr',
      'picture-effects',
      'shape-effects',
      'picture-look',
    ]);
    const ids = (o: SlideObject) => objectSectionsFor(o, BUILTIN_SECTIONS).map((x) => x.id);
    const [lyric, , photo, , , rect] = OBJECTS;
    expect(ids(lyric!)).toEqual([
      'heading',
      'notes',
      'text',
      'textStyle',
      'placement',
      'box',
      'opacity',
      'slideOps',
    ]);
    expect(ids(photo!)).toEqual([
      'heading',
      'notes',
      'box',
      'opacity',
      'video',
      'picture',
      'picture-look',
      'slideOps',
    ]);
    expect(ids(rect!)).toEqual(['heading', 'notes', 'box', 'opacity', 'picture-look', 'slideOps', 'shape']);
    for (const b of BUILTIN_SECTIONS) expect(b.order).toBe(OBJECT_SECTION_ORDER[b.id as 'heading']);
  });

  it('places an added section at its order, only where it applies, in place of what it replaces', () => {
    const cells: ObjectSection = {
      id: 'cells',
      order: OBJECT_SECTION_ORDER.opacity + 1,
      applies: (o) => o.type === 'shape',
      replaces: ['shape'],
      Component: NoSection,
    };
    const ids = (o: SlideObject) => objectSectionsFor(o, [...BUILTIN_SECTIONS, cells]).map((x) => x.id);
    const [, , photo, , , rect] = OBJECTS;
    expect(ids(rect!)).toEqual(['heading', 'notes', 'box', 'opacity', 'cells', 'picture-look', 'slideOps']);
    expect(ids(photo!)).not.toContain('cells');
  });
});
