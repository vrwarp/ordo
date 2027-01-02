/**
 * Track I's surfaces with the switch on (design-editor-tools §2, §3, §5), server-rendered with `createElement`:
 * the desktop island generated from `insertKinds.ts` (gallery entries with a caret, `+ Text` and `+ Picture` kept
 * at a 1280 px editor, the rest folding into More…), the coarse `Add` opening the Insert panel (Table included),
 * the panel's tiles in registry order, the table size grid (6 x 6, arrow keys), PresetTiles, the bar slot
 * registry (a registered action lands in the text, shape and picture bars only with track I on), the palette's
 * Insert group (lock-disabled at call time) and the Object panel's section anchors. The off markup is pinned in
 * insertSurfaceOff.test.ts and the existing panel and bar tests. Red first.
 */
import { Presentation, Slide as SlideSchema, type SlideObject } from '@ordo/domain';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { commandRegistry } from '../src/commands/commandRegistry.ts';
import { openPresentation, selectObject, useEditor } from '../src/views/editor/editorStore.ts';
import { EditorToolsContext, toolsOf } from '../src/views/editor/editorTools.ts';
import { FloatingContextBar } from '../src/views/editor/FloatingContextBar.tsx';
import { gridMove, wrapMove } from '../src/views/editor/InsertPopover.tsx';
import { InsertPanel } from '../src/views/editor/InsertPanel.tsx';
import { islandFold } from '../src/views/editor/insertKinds.ts';
import { ObjectPanel } from '../src/views/editor/ObjectPanel.tsx';
import { barActionsFor, registerBarAction } from '../src/views/editor/objectBars.ts';
import { PresetTiles } from '../src/views/editor/PresetTiles.tsx';
import { TableSizeGrid } from '../src/views/editor/TableInsertPicker.tsx';
import { ALL_OPTIONS_OFF } from '../src/views/editor/editorOptions.ts';

// Track I's surfaces alone: the other tracks' switches injected off (their entries are tested in their own
// files: wordartUi.test.ts for W, shapeUi.test.ts for S).
// ed1: the 0.15.0 panel (the build ships OPTIONS_PANEL_ON on).
const ON = toolsOf({
  insert: true,
  wordart: false,
  shapes: false,
  effects: false,
  charts: false,
  options: ALL_OPTIONS_OFF,
});
const OFF = toolsOf({
  insert: false,
  wordart: false,
  shapes: false,
  effects: false,
  charts: false,
  options: ALL_OPTIONS_OFF,
});
const white = { r: 255, g: 255, b: 255, a: 1 };
const box = { x: 100, y: 100, w: 800, h: 400, rotation: 0 };
const OBJECTS: SlideObject[] = [
  { id: 'rect', type: 'shape', box, shape: 'rect', fill: white, opacity: 1, radius: 0 } as SlideObject,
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
  id: 'uideck',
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
const withTools = (tools: typeof ON, el: ReactElement) =>
  createElement(EditorToolsContext.Provider, { value: tools }, el);

const realMatchMedia = globalThis.matchMedia;
function coarse(on: boolean) {
  (globalThis as { matchMedia?: unknown }).matchMedia = on
    ? (q: string) => ({ matches: q === '(pointer: coarse)', addEventListener() {}, removeEventListener() {} })
    : realMatchMedia;
}
afterEach(() => {
  coarse(false);
  seed({
    id: undefined,
    draft: undefined,
    base: undefined,
    slideId: undefined,
    objectId: undefined,
    objectIds: [],
  });
});

async function editor(tools: typeof ON): Promise<string> {
  seed({ id: deck.id, draft: deck, base: deck, slideId: 's1', objectId: undefined, objectIds: [] });
  const { EditorView } = await import('../src/views/editor/EditorView.tsx');
  return html(createElement(EditorView, { id: deck.id, tools }));
}
const island = (m: string) => {
  const at = m.indexOf('<div class="ed-insert-island"');
  return at < 0 ? '' : m.slice(at, m.indexOf('<span class="spacer">', at));
};

describe('desktop island (track I on)', () => {
  it('is generated from the registry: actions, then galleries with a caret; Background last', async () => {
    const m = island(await editor(ON));
    const labels = [...m.matchAll(/data-insert-kind="([a-z]+)"/g)].map((x) => x[1]);
    expect(labels).toEqual(['text', 'image', 'video', 'shape', 'table', 'countdown', 'qr', 'sound']);
    expect(m).toContain('+ Text');
    expect(m).toMatch(/Shape<svg|Shape<span/);
    expect(m).not.toContain('>Shapes<');
    expect(m).toContain('Background');
    expect(m).toContain('aria-label="Insert onto slide"');
  });
  it('the off path renders 0.14.0 even with the build switch flipped (injected off)', async () => {
    const m = island(await editor(OFF));
    expect(m).toContain('>Shapes');
    expect(m).not.toContain('data-insert-kind');
  });
  it('at a 1280 px editor, + Text and + Picture stay buttons and the rest fold into More…', async () => {
    // I step 0 measured the island's free width at 1280x800 with the drawer open: see track-I.md.
    const fold = islandFold([62, 70, 70, 74, 68], 220, 76, 4);
    expect(fold).toEqual({ shown: 2, more: true });
    const { InsertIsland } = await import('../src/views/editor/InsertIsland.tsx');
    const m = html(
      createElement(InsertIsland, {
        tools: ON,
        blocked: undefined,
        initialFold: fold,
        onAction: () => {},
        onInsert: () => {},
        onBackground: () => {},
        theme: undefined as never,
      }),
    );
    expect(m).toMatch(/<button[^>]*data-insert-kind="text"[^>]*>\+ Text<\/button>/);
    expect(m).toMatch(/<button[^>]*data-insert-kind="image"[^>]*>\+ Image<\/button>/);
    expect(m).toContain('More…');
    expect(m).not.toContain('data-insert-kind="video"');
  });
});

describe('coarse Add opens the Insert panel (track I on)', () => {
  it('Add is a dialog trigger, not the flat menu', async () => {
    coarse(true);
    const m = await editor(ON);
    expect(m).toMatch(/<button[^>]*aria-haspopup="dialog"[^>]*>[^<]*Add/);
  });
  it('the panel lists every entry as a 44 px tile with a label, Table included', () => {
    const m = html(
      createElement(InsertPanel, {
        tools: ON,
        onAction: () => {},
        onInsert: () => {},
        theme: undefined as never,
      }),
    );
    const kinds = [...m.matchAll(/data-insert-tile="([a-z]+)"/g)].map((x) => x[1]);
    expect(kinds).toEqual(['text', 'image', 'video', 'shape', 'table', 'countdown', 'qr', 'sound']);
    expect(m).toContain('>Table<');
    expect(m).toContain('class="ins-tile"');
  });
  it('the panel without Text and Image (desktop More…)', () => {
    const m = html(
      createElement(InsertPanel, {
        tools: ON,
        skip: ['text', 'image'],
        onAction: () => {},
        onInsert: () => {},
        theme: undefined as never,
      }),
    );
    const kinds = [...m.matchAll(/data-insert-tile="([a-z]+)"/g)].map((x) => x[1]);
    expect(kinds).toEqual(['video', 'shape', 'table', 'countdown', 'qr', 'sound']);
  });
});

describe('keyboard grid', () => {
  it('arrows move, clamp at the edges; Home and End', () => {
    expect(gridMove(0, 'ArrowRight', 6, 36)).toBe(1);
    expect(gridMove(5, 'ArrowRight', 6, 36)).toBe(5);
    expect(gridMove(0, 'ArrowLeft', 6, 36)).toBe(0);
    expect(gridMove(0, 'ArrowDown', 6, 36)).toBe(6);
    expect(gridMove(33, 'ArrowDown', 6, 36)).toBe(33);
    expect(gridMove(8, 'ArrowUp', 6, 36)).toBe(2);
    expect(gridMove(8, 'Home', 6, 36)).toBe(0);
    expect(gridMove(8, 'End', 6, 36)).toBe(35);
    expect(gridMove(3, 'x', 6, 36)).toBe(3);
    expect(gridMove(Number.NaN, 'ArrowRight', 6, 5)).toBe(1);
    expect(gridMove(4, 'ArrowRight', 6, 5)).toBe(4);
  });
  it('tiles that wrap: Left and Right go through all, Up and Down to the nearest of the next row', () => {
    // Rows of 3, 1 and 3 (a heading's last row is short).
    const at = [
      [0, 0],
      [48, 0],
      [96, 0],
      [0, 50],
      [0, 120],
      [48, 120],
      [96, 120],
    ].map(([x, y]) => ({ x: x!, y: y! }));
    expect(wrapMove(at, 2, 'ArrowRight')).toBe(3);
    expect(wrapMove(at, 3, 'ArrowLeft')).toBe(2);
    expect(wrapMove(at, 2, 'ArrowDown')).toBe(3);
    expect(wrapMove(at, 3, 'ArrowDown')).toBe(4);
    expect(wrapMove(at, 5, 'ArrowUp')).toBe(3);
    expect(wrapMove(at, 0, 'ArrowUp')).toBe(0);
    expect(wrapMove(at, 5, 'ArrowDown')).toBe(5);
    expect(wrapMove(at, 5, 'Home')).toBe(0);
    expect(wrapMove(at, 0, 'End')).toBe(6);
    expect(wrapMove([], 0, 'ArrowDown')).toBe(0);
  });
  it('the table grid is 6 x 6 with named cells', () => {
    const m = html(createElement(TableSizeGrid, { onPick: () => {} }));
    expect((m.match(/role="gridcell"/g) ?? []).length).toBe(36);
    expect(m).toContain('aria-label="6 by 6 table"');
  });
});

describe('PresetTiles', () => {
  it('None first, the current one pressed', () => {
    const m = html(
      createElement(PresetTiles<string>, {
        label: 'Shadow',
        tiles: [
          { id: 'subtle', label: 'Subtle', value: 's' },
          { id: 'strong', label: 'Strong', value: 'x' },
        ],
        current: 's',
        onPick: () => {},
      }),
    );
    const names = [...m.matchAll(/data-tile="([a-z]+)"/g)].map((x) => x[1]);
    expect(names).toEqual(['none', 'subtle', 'strong']);
    expect(m).toMatch(/data-tile="subtle"[^>]*aria-pressed="true"/);
    expect(m).toMatch(/data-tile="none"[^>]*aria-pressed="false"/);
  });
});

const ProbeText = () => createElement('span', { 'data-probe': 'text' });
const ProbeShape = () => createElement('span', { 'data-probe': 'shape' });
const ProbePicture = () => createElement('span', { 'data-probe': 'picture' });
const PROBES = { text: ProbeText, shape: ProbeShape, picture: ProbePicture };

describe('bar slot registry', () => {
  function bar(id: string, tools: typeof ON) {
    openPresentation(deck);
    selectObject(id);
    const s = useEditor.getState();
    seed({ draft: s.draft, slideId: 's1', objectId: id, objectIds: [id] });
    return html(
      withTools(tools, createElement(FloatingContextBar, { readOnly: false, onToggleDrawer: () => {} })),
    );
  }
  it('a registered action shows in its kind of bar, in its group at its order, only with track I on', () => {
    const offs = (['text', 'shape', 'picture'] as const).map((kind, i) =>
      registerBarAction({
        id: `probe-${kind}`,
        kind,
        group: 'look',
        order: 10 + i,
        Component: PROBES[kind],
      }),
    );
    try {
      // Track E's `Effects ▾` (order 300) is registered on the shape bar too; it renders only with E's switch on.
      expect(barActionsFor('shape', 'look').map((a) => a.id)).toEqual(['probe-shape', 'effects']);
      expect(bar('text', ON)).toContain('data-probe="text"');
      expect(bar('rect', ON)).toContain('data-probe="shape"');
      expect(bar('photo', ON)).toContain('data-probe="picture"');
      expect(bar('rect', ON)).not.toContain('data-probe="text"');
      for (const id of ['text', 'rect', 'photo']) expect(bar(id, OFF)).not.toContain('data-probe');
    } finally {
      for (const off of offs) off();
    }
    // Unregistered: the probes are gone (the tracks' own actions, W's Bend, stay registered).
    for (const kind of ['text', 'shape', 'picture'] as const)
      expect(barActionsFor(kind, 'look').map((a) => a.id)).not.toContain(`probe-${kind}`);
  });
});

describe('Object panel section anchors', () => {
  it('with track I on each section is findable for the post-insert focus; off: none', () => {
    openPresentation(deck);
    seed({ draft: deck, slideId: 's1', objectId: 'rect', objectIds: ['rect'] });
    const o = OBJECTS[0]!;
    const on = html(withTools(ON, createElement(ObjectPanel, { o, readOnly: false })));
    const off = html(withTools(OFF, createElement(ObjectPanel, { o, readOnly: false })));
    expect(on).toContain('data-ed-section="shape"');
    expect(off).not.toContain('data-ed-section');
  });
});

describe("palette's Insert group", () => {
  it('lists registered commands first, with the reason a command is disabled now', async () => {
    let locked = false;
    const off = commandRegistry.register([
      {
        id: 'ins-text',
        group: 'Insert',
        title: 'Insert: Text',
        run: () => {},
        disabled: () => (locked ? 'Locked live' : false),
      },
    ]);
    try {
      const { CommandPalette } = await import('../src/components/CommandPalette.tsx');
      const render = () =>
        html(createElement(CommandPalette, { role: 'edit', profile: 'edit', onClose: () => {} }));
      const m = render();
      expect(m).toContain('>Insert<');
      expect(m.indexOf('Insert: Text')).toBeLessThan(m.indexOf('Playlists'));
      locked = true;
      expect(render()).toMatch(/aria-disabled="true"[^>]*>.*Insert: Text.*Locked live/s);
    } finally {
      off();
    }
  });
});
