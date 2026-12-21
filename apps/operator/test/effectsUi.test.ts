/**
 * Track E's surfaces (design-editor-tools §3.3, §4.5, §4.8), server-rendered with the switches injected (a test
 * never edits one). Off: no Effects section and no `Effects ▾`, and the shape section keeps 0.14.0's Shadow toggle.
 * On: `picture-effects` sits after Picture and `shape-effects` after Shape, with the level-1 rows in the design's order
 * (None first), one Options disclosure (softness, distance, four direction chips, colour; inner shadow; glow size;
 * reflection size and gap; soft edge size), the current tile pressed, the toggle gone (Subtle stands in), and a
 * control appears only when its draw switch is on too. Tables, charts, decorations, videos and text take none. The
 * shape and picture bars carry `Effects ▾`. Writes: a tile is one undo step; a slider drag coalesces into one step
 * under `fx:<id>:<effect>`; the lock engaging mid-drag drops what is pending and every later write; a value pushed
 * for one object is never written to another after the selection moves. Red first.
 */
import { Presentation, Slide as SlideSchema, type SlideObject } from '@ordo/domain';
import { m9Table } from '@ordo/domain/m9.test-util.ts';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createFxWriter, EffectsSection, writeFx } from '../src/views/editor/Effects.tsx';
import { fxKey, INNER_SHADOW_TILES, REFLECTION_ON, SHADOW_TILES } from '../src/views/editor/effects.ts';
import {
  change,
  openPresentation,
  selectObject,
  selectSlide,
  undo,
  useEditor,
} from '../src/views/editor/editorStore.ts';
import { EditorToolsContext, toolsOf } from '../src/views/editor/editorTools.ts';
import { FloatingContextBar } from '../src/views/editor/FloatingContextBar.tsx';
import { setLiveLocked } from '../src/views/editor/lockedWrite.ts';
import { ObjectPanel } from '../src/views/editor/ObjectPanel.tsx';
import type { ObjectSectionContext } from '../src/views/editor/objectSections.ts';
import { getSlide, updateObject } from '../src/views/editor/ops.ts';
import { preloadEditorParts } from '../src/views/editor/editorParts.tsx';
import { setFoldOpen, usePanelFolds } from '../src/views/editor/panelFolds.ts';
import { ALL_OPTIONS_OFF } from '../src/views/editor/editorOptions.ts';

// ed1: the 0.15.0 panel these pins were written for (the build ships OPTIONS_PANEL_ON on); EO-2c below injects it.
const ON = toolsOf({ insert: true, effects: true, options: ALL_OPTIONS_OFF });
const OFF = toolsOf({ insert: true, effects: false, options: ALL_OPTIONS_OFF });
const box = { x: 100, y: 100, w: 800, h: 400, rotation: 0 };
const rect = (id: string, over: object = {}): SlideObject =>
  ({
    id,
    type: 'shape',
    shape: 'rect',
    box,
    fill: { r: 40, g: 90, b: 200, a: 1 },
    opacity: 1,
    radius: 0,
    ...over,
  }) as SlideObject;
const pic = (id: string, over: object = {}): SlideObject =>
  ({ id, type: 'image', box, mediaId: 'm1', fit: 'cover', opacity: 1, radius: 0, ...over }) as SlideObject;
const text = (id: string): SlideObject =>
  ({
    id,
    type: 'text',
    box,
    text: 'Hello',
    style: { fontFamily: 'Inter', fontSizePx: 72, color: { r: 255, g: 255, b: 255, a: 1 } },
    opacity: 1,
  }) as SlideObject;

function deckOf(objects: SlideObject[]) {
  return Presentation.parse({
    id: 'fxdeck',
    title: 'Deck',
    kind: 'slides',
    sections: [{ id: 'sec', label: 'Main', short: 'M', slides: [SlideSchema.parse({ id: 's1', objects })] }],
    arrangements: [{ id: 'arr', name: 'Default', sectionIds: ['sec'] }],
  });
}
const html = (el: ReactElement) => renderToStaticMarkup(el);
const withTools = (tools: typeof ON, el: ReactElement) =>
  createElement(EditorToolsContext.Provider, { value: tools }, el);
const panel = (tools: typeof ON, o: SlideObject, readOnly = false) =>
  html(withTools(tools, createElement(ObjectPanel, { o, readOnly })));
const objOf = (id: string) => getSlide(useEditor.getState().draft!, 's1')!.objects.find((x) => x.id === id)!;
const sectionOrder = (h: string) => [...h.matchAll(/data-ed-section="([^"]+)"/g)].map((m) => m[1]);
const tilesOf = (h: string, label: string) => {
  const at = h.indexOf(`aria-label="${label}"`);
  if (at < 0) return [];
  const end = h.indexOf('</div>', at);
  return [...h.slice(at, end).matchAll(/data-tile="([^"]+)" aria-pressed="(true|false)"/g)].map(
    (m) => `${m[1]}${m[2] === 'true' ? '*' : ''}`,
  );
};

function open(objects: SlideObject[]) {
  const d = deckOf(objects);
  openPresentation(d);
  selectSlide('s1');
  if (objects[0]) selectObject(objects[0].id);
  // Server rendering reads the store's initial state: seed it with the open deck and selection.
  const s = useEditor.getState();
  Object.assign(useEditor.getInitialState(), {
    id: s.id,
    draft: s.draft,
    base: s.base,
    slideId: s.slideId,
    objectId: s.objectId,
    objectIds: s.objectIds,
  });
  return d;
}

beforeEach(() => setLiveLocked(false));
afterEach(() => {
  setLiveLocked(false);
  Object.assign(useEditor.getInitialState(), {
    id: undefined,
    draft: undefined,
    base: undefined,
    slideId: undefined,
    objectId: undefined,
    objectIds: [],
  });
});

// The editor-tools galleries, sections and bar actions load on first use (editorParts.tsx, deepen 2 BND); a server
// render shows a part once its module has loaded, as the editor does a moment after the first render.
beforeAll(() => preloadEditorParts());

describe('switch off: the 0.14.0 editor for this track', () => {
  it('no Effects section on a picture or a shape; the shape keeps its Shadow toggle', () => {
    open([rect('r'), pic('p')]);
    const s = panel(OFF, objOf('r'));
    const p = panel(OFF, objOf('p'));
    for (const h of [s, p]) {
      expect(h).not.toContain('data-fx-section');
      expect(h).not.toContain('-effects"');
    }
    expect(s).toContain('data-has-shadow="false"');
    expect(s).toContain('aria-label="Add shadow"');
  });
  it('no Effects ▾ on the shape and picture bars', () => {
    for (const o of [rect('r'), pic('p')]) {
      open([o]);
      const bar = html(
        withTools(
          OFF,
          createElement(FloatingContextBar, { readOnly: false, drawerOpen: false, onToggleDrawer: () => {} }),
        ),
      );
      expect(bar).toContain('ed-floating');
      expect(bar).not.toContain('data-bar-action="effects"');
    }
  });
  it('with track I off too, no section anchors and no section either', () => {
    open([pic('p')]);
    const h = panel(toolsOf({ insert: false, effects: false, options: ALL_OPTIONS_OFF }), objOf('p'));
    expect(h).not.toContain('data-ed-section');
    expect(h).not.toContain('Effects');
  });
});

describe('switch on: the Effects sections', () => {
  it('picture-effects comes after Picture (and before Video), shape-effects after Shape', () => {
    open([rect('r'), pic('p')]);
    const p = sectionOrder(panel(ON, objOf('p')));
    expect(p.indexOf('picture-effects')).toBe(p.indexOf('picture') + 1);
    expect(p.indexOf('video')).toBeGreaterThan(p.indexOf('picture-effects'));
    const s = sectionOrder(panel(ON, objOf('r')));
    expect(s.indexOf('shape-effects')).toBe(s.indexOf('shape') + 1);
    expect(s).not.toContain('picture-effects');
  });
  it('picture rows: Shadow (None, Subtle, Strong), Soft edges (None, Small, Medium, Large), Reflection (Off, On)', () => {
    open([pic('p')]);
    const h = panel(ON, objOf('p'));
    expect(tilesOf(h, 'Shadow')).toEqual(['none*', 'subtle', 'strong']);
    expect(tilesOf(h, 'Soft edges')).toEqual(['none*', 'small', 'medium', 'large']);
    expect(tilesOf(h, 'Reflection')).toEqual(['none*', 'on']);
    expect(h).toContain('>Off<');
    // Level 2 under one Options disclosure: shadow softness, distance, four direction chips, colour; inner shadow;
    // reflection size and gap; soft edge size. No glow on pictures (Q5); no angle field.
    const opts = h.slice(h.indexOf('fx-options'));
    for (const label of [
      'Softness',
      'Distance',
      'Shadow direction',
      'Shadow colour',
      'Inner shadow',
      'Reflection size',
      'Reflection gap',
      'Soft edge size',
    ])
      expect(opts, label).toContain(label);
    expect([...opts.matchAll(/data-dir="(\w+)"/g)].map((m) => m[1])).toEqual(['br', 'bl', 'tr', 'tl']);
    expect(tilesOf(opts, 'Inner shadow')).toEqual(['none*', 'soft', 'strong']);
    expect(h).not.toContain('Glow');
    expect(h.toLowerCase()).not.toContain('angle');
  });
  it('shape rows: Shadow, Glow, Soft edges; the 0.14.0 toggle is gone (Subtle stands in)', () => {
    open([rect('r', { shadow: SHADOW_TILES.subtle })]);
    const h = panel(ON, objOf('r'));
    const at = (l: string) => h.indexOf(`aria-label="${l}"`);
    expect(at('Shadow')).toBeLessThan(at('Glow'));
    expect(at('Glow')).toBeLessThan(at('Soft edges'));
    expect(tilesOf(h, 'Shadow')).toEqual(['none', 'subtle*', 'strong']);
    expect(tilesOf(h, 'Glow')).toEqual(['none*', 'small', 'medium', 'large']);
    expect(h).not.toContain('data-has-shadow');
    expect(h).not.toContain('Add shadow');
    expect(h).not.toContain('Reflection');
    expect(h).not.toContain('Inner shadow');
  });
  it('the current tile is pressed; a value no tile writes presses none (not even None)', () => {
    open([
      pic('p', {
        shadow: SHADOW_TILES.strong,
        softEdge: 24,
        reflection: REFLECTION_ON,
        innerShadow: INNER_SHADOW_TILES.soft,
      }),
      rect('r', {
        shadow: { ...SHADOW_TILES.subtle, blur: 30 },
        glow: { radius: 18, color: { r: 255, g: 0, b: 0, a: 1 } },
      }),
    ]);
    const p = panel(ON, objOf('p'));
    expect(tilesOf(p, 'Shadow')).toEqual(['none', 'subtle', 'strong*']);
    expect(tilesOf(p, 'Soft edges')).toEqual(['none', 'small', 'medium*', 'large']);
    expect(tilesOf(p, 'Reflection')).toEqual(['none', 'on*']);
    expect(tilesOf(p, 'Inner shadow')).toEqual(['none', 'soft*', 'strong']);
    expect(p).toMatch(/data-dir="br"[^>]*aria-pressed="true"/);
    const r = panel(ON, objOf('r'));
    expect(tilesOf(r, 'Shadow')).toEqual(['none', 'subtle', 'strong']);
    expect(tilesOf(r, 'Glow')).toEqual(['none', 'small', 'medium*', 'large']);
    expect(r).toContain('aria-label="Glow colour"');
  });
  it('bounds on load: a stored value past a slider shows at its end; the readout shows the value', () => {
    open([pic('p', { shadow: { ...SHADOW_TILES.subtle, blur: 120 } })]);
    const h = panel(ON, objOf('p'));
    expect(h).toMatch(/max="60"[^>]*aria-label="Softness" value="60"/);
    expect(h).toContain('<output>120 px</output>');
  });
  it('tables, charts, decorations, videos and text boxes get no Effects', () => {
    const table = rect('t', { table: m9Table() });
    for (const o of [pic('v', { play: { mediaId: 'v1' } }), text('x'), table]) {
      open([o]);
      const parsed = objOf(o.id);
      if (o.id === 't') expect(parsed).toHaveProperty('table');
      if (o.id === 'v') expect(parsed).toHaveProperty('play');
      expect(panel(ON, parsed), o.id).not.toContain('data-fx-section');
    }
  });
  it('the live lock or a locked object disables the section', () => {
    open([pic('p')]);
    expect(panel(ON, objOf('p'), true)).toMatch(/<fieldset class="col fx-section" disabled=""/);
  });
});

describe('shown only when drawn: the edit and draw switches together', () => {
  const ctx = (o: SlideObject): ObjectSectionContext => ({
    o,
    readOnly: false,
    liveLocked: false,
    locked: false,
    slideId: 's1',
    slide: undefined,
    draft: deckOf([o]),
    isLyric: false,
    themed: false,
    marks: new Set(),
    set: () => {},
  });
  const render = (tools: typeof ON, o: SlideObject, drawn: { pictureShadow: boolean; pictureFx: boolean }) =>
    html(withTools(tools, createElement(EffectsSection, { ...ctx(o), drawn })));
  it.each([
    [true, true, true],
    [true, true, false],
    [true, false, true],
    [true, false, false],
    [false, true, true],
    [false, false, false],
  ])('effects=%s pictureShadow=%s pictureFx=%s', (effects, pictureShadow, pictureFx) => {
    const tools = toolsOf({ insert: true, effects, options: ALL_OPTIONS_OFF });
    const p = render(tools, pic('p'), { pictureShadow, pictureFx });
    const has = (l: string) => p.includes(`aria-label="${l}"`);
    expect(has('Shadow'), 'shadow').toBe(effects && pictureShadow);
    expect(has('Soft edges'), 'soft').toBe(effects && pictureShadow);
    expect(has('Reflection'), 'reflection').toBe(effects && pictureFx);
    expect(has('Inner shadow'), 'inner').toBe(effects && pictureFx);
    if (!effects || (!pictureShadow && !pictureFx)) expect(p).toBe('');
    // Shapes need only E's switch.
    const s = render(tools, rect('r'), { pictureShadow, pictureFx });
    expect(s.includes('aria-label="Glow"')).toBe(effects);
  });
});

describe('the bar: Effects ▾ on shapes and pictures (desktop)', () => {
  it('is on the shape and the picture bar, not on the text bar', () => {
    for (const [o, want] of [
      [rect('r'), true],
      [pic('p'), true],
      [text('x'), false],
    ] as const) {
      open([o]);
      const bar = html(
        withTools(
          ON,
          createElement(FloatingContextBar, { readOnly: false, drawerOpen: false, onToggleDrawer: () => {} }),
        ),
      );
      expect(bar.includes('data-bar-action="effects"'), o.id).toBe(want);
    }
  });
  it('is disabled under the live lock', () => {
    open([rect('r')]);
    const bar = html(
      withTools(
        ON,
        createElement(FloatingContextBar, { readOnly: true, drawerOpen: false, onToggleDrawer: () => {} }),
      ),
    );
    expect(bar).toMatch(/data-bar-action="effects"[^>]*disabled=""/);
  });
});

describe('writes: one undo step per tile, one per drag, nothing under the lock', () => {
  const setOf =
    (id: string) =>
    (fn: (x: SlideObject) => SlideObject, key?: string): void =>
      change((p) => updateObject(p, 's1', id, fn), key);
  function manualFrames() {
    const queue: (() => void)[] = [];
    return {
      schedule(fn: () => void) {
        queue.push(fn);
        return () => {
          const i = queue.indexOf(fn);
          if (i >= 0) queue.splice(i, 1);
        };
      },
      step() {
        for (const fn of queue.splice(0)) fn();
      },
    };
  }

  it('a tile is one undo step; undo removes the effect', () => {
    open([pic('p')]);
    writeFx(setOf('p'), 'shadow', SHADOW_TILES.subtle);
    expect(objOf('p')).toMatchObject({ shadow: SHADOW_TILES.subtle });
    undo();
    expect('shadow' in objOf('p')).toBe(false);
  });
  it('a slider drag of many values is one write per frame and one undo step', () => {
    open([rect('r', { glow: { radius: 10, color: { r: 255, g: 255, b: 255, a: 0.8 } } })]);
    const f = manualFrames();
    const set = setOf('r');
    const w = createFxWriter(
      () => 'r',
      (v) =>
        writeFx(set, 'glow', { radius: v, color: { r: 255, g: 255, b: 255, a: 0.8 } }, fxKey('r', 'glow')),
      { schedule: f.schedule },
    );
    for (const v of [12, 20, 31]) w.push(v);
    f.step();
    for (const v of [40, 55]) w.push(v);
    f.step();
    w.flush();
    expect(objOf('r')).toMatchObject({ glow: { radius: 55 } });
    undo();
    expect(objOf('r')).toMatchObject({ glow: { radius: 10 } });
    w.dispose();
  });
  it('the lock engaging mid-drag drops the pending value and every later write (draft unchanged)', () => {
    open([pic('p', { softEdge: 12 })]);
    const f = manualFrames();
    const set = setOf('p');
    const w = createFxWriter(
      () => 'p',
      (v) => writeFx(set, 'softEdge', v, fxKey('p', 'softEdge')),
      {
        schedule: f.schedule,
      },
    );
    w.push(30);
    f.step();
    const atLock = useEditor.getState().draft;
    w.push(40);
    setLiveLocked(true);
    f.step();
    w.flush();
    w.push(60);
    f.step();
    writeFx(set, 'softEdge', 80);
    expect(useEditor.getState().draft).toBe(atLock);
    expect(objOf('p')).toMatchObject({ softEdge: 30 });
    w.dispose();
  });
  it('a value pushed for one object is not written to the next one selected', () => {
    open([rect('a'), rect('b')]);
    const f = manualFrames();
    let current = 'a';
    const w = createFxWriter(
      () => current,
      (v) => writeFx(setOf(current), 'softEdge', v),
      { schedule: f.schedule },
    );
    w.push(20);
    current = 'b';
    f.step();
    w.flush();
    expect('softEdge' in objOf('a')).toBe(false);
    expect('softEdge' in objOf('b')).toBe(false);
    w.dispose();
  });
  it('pixel-heavy sliders write at most once per 100 ms', async () => {
    open([pic('p')]);
    let writes = 0;
    const w = createFxWriter(
      () => 'p',
      () => writes++,
      { heavy: true },
    );
    w.push(1);
    w.push(2);
    await new Promise((r) => setTimeout(r, 40));
    expect(writes).toBe(0);
    await new Promise((r) => setTimeout(r, 120));
    expect(writes).toBe(1);
    w.dispose();
  });
});

describe('ed1 EO-2c (OPTIONS_PANEL_ON): effects as rows, their sliders under the row when on', () => {
  const ROWS = toolsOf({ insert: true, effects: true, options: { panel: true } });
  // Server rendering reads a store's initial state: seed the open group there too.
  const lookOpen = (id: string) => {
    setFoldOpen(id, 'look', true);
    Object.assign(usePanelFolds.getInitialState(), usePanelFolds.getState());
  };
  it('a shape with glow shows the glow sliders without any <details>', () => {
    open([rect('r', { glow: { radius: 18, color: { r: 255, g: 255, b: 255, a: 0.6 } } })]);
    lookOpen('r');
    const h = panel(ROWS, objOf('r'));
    const fx = h.slice(h.indexOf('data-fx-section'));
    expect(fx).not.toContain('<details');
    expect(fx).toContain('data-fx-options="glow"');
    expect(fx).toMatch(/data-fx-row="glow"[\s\S]*data-fx-options="glow"/);
  });
  it('a shape without glow shows exactly one glow row and no glow slider', () => {
    open([rect('r')]);
    lookOpen('r');
    const h = panel(ROWS, objOf('r'));
    expect([...h.matchAll(/data-fx-row="glow"/g)]).toHaveLength(1);
    expect(h).not.toContain('data-fx-options="glow"');
    expect(h).not.toContain('<details class="preset-options fx-options"');
  });
  it('off, the Options disclosure as 0.15.0', () => {
    open([rect('r', { glow: { radius: 18, color: { r: 255, g: 255, b: 255, a: 0.6 } } })]);
    const h = panel(ON, objOf('r'));
    expect(h).toContain('<details class="preset-options fx-options"');
    expect(h).not.toContain('data-fx-row');
  });
});
