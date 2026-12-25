/**
 * ed1 EO-2a (`OPTIONS_PANEL_ON`): the Object panel as a heading, notes, the quick row (Rotation | Opacity) and four
 * foldable groups Content / Look / Arrange / Advanced, each header with a one-line summary of the non-default
 * values inside it; a group with nothing applicable is not rendered; Content opens by default, Arrange and Advanced
 * open themselves when their summary is non-empty on first selection, Look only when its summary is non-empty and
 * the object came from an imported file (EO-2b, owner 2026-12-21), and the user's open/close wins after that (per
 * object, for the session). With the switch off the panel is 0.15.0's (test/ObjectPanel.test.ts digests).
 * Red first.
 */
import { Presentation, type SlideObject } from '@ordo/domain';
import { m9Table } from '@ordo/domain/m9.test-util.ts';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { preloadEditorParts } from '../src/views/editor/editorParts.tsx';
import { useLibrary } from '../src/state/library.ts';
import { openPresentation, useEditor } from '../src/views/editor/editorStore.ts';
import { EditorToolsContext, toolsOf } from '../src/views/editor/editorTools.ts';
import { BUILTIN_SECTIONS, ObjectPanel, PANEL_SECTIONS } from '../src/views/editor/ObjectPanel.tsx';
import { effectRows } from '../src/views/editor/effects.ts';
import { GROUP_ORDER, groupedSectionsFor, groupSummary } from '../src/views/editor/objectSections.ts';
import { foldOpen, resetPanelFolds, setFoldOpen, usePanelFolds } from '../src/views/editor/panelFolds.ts';

const white = { r: 255, g: 255, b: 255, a: 1 };
const red = { r: 200, g: 40, b: 40, a: 1 };
const black = { r: 0, g: 0, b: 0, a: 0.5 };
const B = (x = 0) => ({ x, y: 0, w: 400, h: 300, rotation: 0 });

const OBJECTS: SlideObject[] = [
  {
    id: 'text',
    type: 'text',
    box: B(),
    text: 'Hi',
    style: { fontFamily: 'Inter', fontSizePx: 72, color: white } as never,
    opacity: 1,
  } as SlideObject,
  {
    id: 'photo',
    type: 'image',
    box: B(),
    mediaId: 'm1',
    fit: 'cover',
    opacity: 1,
    radius: 0,
  } as SlideObject,
  {
    id: 'shadowed',
    type: 'image',
    box: B(),
    mediaId: 'm1',
    fit: 'cover',
    opacity: 1,
    radius: 0,
    shadow: { dx: 3, dy: 3, blur: 6, color: black },
  } as SlideObject,
  {
    id: 'shadowedImported',
    type: 'image',
    box: B(),
    mediaId: 'm1',
    fit: 'cover',
    opacity: 1,
    radius: 0,
    shadow: { dx: 3, dy: 3, blur: 6, color: black },
    origin: { src: 'pptx', shapeId: 7 },
  } as SlideObject,
  {
    id: 'clip',
    type: 'image',
    box: B(),
    mediaId: 'm1',
    fit: 'contain',
    opacity: 1,
    radius: 0,
    play: { mediaId: 'v1', start: 'auto', loop: false, onEnd: 'hold' },
  } as SlideObject,
  { id: 'rect', type: 'shape', box: B(), shape: 'rect', fill: red, opacity: 1, radius: 0 } as SlideObject,
  {
    id: 'line',
    type: 'shape',
    box: { x: 0, y: 0, w: 600, h: 0, rotation: 0 },
    shape: 'line',
    stroke: { width: 2, color: white },
    opacity: 1,
    radius: 0,
  } as SlideObject,
  {
    id: 'table',
    type: 'shape',
    box: B(),
    shape: 'rect',
    opacity: 1,
    radius: 0,
    table: m9Table(),
  } as SlideObject,
  {
    id: 'locked',
    type: 'shape',
    box: B(),
    shape: 'rect',
    fill: red,
    opacity: 1,
    radius: 0,
    locked: true,
  } as SlideObject,
];

const deck = Presentation.parse({
  id: 'deck',
  title: 'Deck',
  kind: 'slides',
  sections: [{ id: 'sec', label: 'Main', short: 'M', slides: [{ id: 'sl', objects: OBJECTS }] }],
});

function seed<T extends object>(
  store: { getInitialState: () => T; setState: (p: Partial<T>) => void },
  p: Partial<T>,
) {
  Object.assign(store.getInitialState(), p);
  store.setState(p);
}

// The panel with KIND_RULES_ON off (injected since 0.16.0 ships it on): the "Off:" cases below are 0.15.0's rules.
const ON = toolsOf({
  insert: true,
  wordart: true,
  shapes: true,
  effects: true,
  options: { panel: true, sliders: true, kindRules: false },
});
const objs = () => useEditor.getState().draft!.sections[0]!.slides[0]!.objects;
const obj = (id: string) => objs().find((o) => o.id === id)!;
const panel = (o: SlideObject) =>
  renderToStaticMarkup(
    createElement(
      EditorToolsContext.Provider,
      { value: ON },
      createElement(ObjectPanel, { o, readOnly: false }),
    ),
  );
const ALL = [...BUILTIN_SECTIONS, ...PANEL_SECTIONS];

describe('the options panel frame (EO-2a)', () => {
  beforeEach(() => {
    openPresentation(deck);
    seed(useEditor, { draft: useEditor.getState().draft!, slideId: 'sl', objectId: undefined });
    seed(useLibrary, {
      data: {
        ...useLibrary.getState().data,
        media: [
          { id: 'm1', name: 'Sunrise.jpg', kind: 'image', hash: 'h1', width: 1600, height: 900 } as never,
        ],
      },
    });
    resetPanelFolds();
  });

  it('groups render in the order Content, Look, Arrange, Advanced; each section in exactly one group', () => {
    for (const o of objs()) {
      const h = panel(o);
      const groups = [...h.matchAll(/data-fold-group="([a-z]+)"/g)].map((m) => m[1]!);
      expect(groups, o.id).toEqual(GROUP_ORDER.filter((g) => groups.includes(g)));
      expect(groups.length, o.id).toBeGreaterThan(0);
      const g = groupedSectionsFor(o, ALL, ON);
      const ids = [...g.frame, ...g.quick, ...GROUP_ORDER.flatMap((k) => g[k])].map((s) => s.id);
      expect(new Set(ids).size, o.id).toBe(ids.length);
      // The quick row and the heading come before the first group.
      expect(h.indexOf('data-quick-row')).toBeLessThan(h.indexOf('data-fold-group'));
    }
  });

  it('a group with nothing applicable is not rendered (a video has no Look effects)', () => {
    const g = groupedSectionsFor(obj('clip'), ALL, ON);
    expect(g.look.map((s) => s.id)).not.toContain('picture-effects');
  });

  it('summaries list exactly the non-default values', () => {
    const look = (id: string) => groupSummary(groupedSectionsFor(obj(id), ALL, ON).look, obj(id));
    expect(look('rect')).toEqual([]);
    expect(look('shadowed')).toEqual(['Shadow']);
    const h = panel(obj('shadowed'));
    expect(h).toMatch(/data-fold-group="look"[\s\S]*?Shadow/);
  });

  it('Content opens by default; Arrange/Advanced open themselves once when their summary is non-empty, Look only for an import; the user’s choice wins', () => {
    expect(foldOpen('a', 'content', [])).toBe(true);
    expect(foldOpen('a', 'look', [])).toBe(false);
    expect(foldOpen('a', 'advanced', [])).toBe(false);
    expect(foldOpen('b', 'advanced', ['Wrap off'])).toBe(true);
    setFoldOpen('b', 'advanced', false);
    expect(foldOpen('b', 'advanced', ['Wrap off'])).toBe(false);
    // Look: effects made here keep it folded; an imported object's effects open it.
    expect(foldOpen('d', 'look', ['Shadow'])).toBe(false);
    expect(foldOpen('e', 'look', ['Shadow'], true)).toBe(true);
    setFoldOpen('e', 'look', false);
    expect(foldOpen('e', 'look', ['Shadow'], true)).toBe(false);
    // The first-selection value is remembered: a summary emptied later keeps the group as it opened.
    expect(foldOpen('c', 'look', ['Shadow'], true)).toBe(true);
    expect(foldOpen('c', 'look', [], true)).toBe(true);
    expect(usePanelFolds.getState().folds.c?.look).toBe(true);
  });

  it('the open state shows in the markup: aria-expanded on the header', () => {
    const h = panel(obj('shadowedImported'));
    expect(h).toMatch(/data-fold-group="look"[^>]*>\s*<button[^>]*aria-expanded="true"/);
    expect(h).toMatch(/data-fold-group="arrange"[^>]*>\s*<button[^>]*aria-expanded="false"/);
    // The same shadow made here: Look stays folded, its header still names it.
    const mine = panel(obj('shadowed'));
    expect(mine).toMatch(/data-fold-group="look"[^>]*>\s*<button[^>]*aria-expanded="false"/);
    expect(mine).toMatch(/data-fold-group="look"[\s\S]*?Shadow/);
  });
});

describe('per-kind rules (EO-6, KIND_RULES_ON)', () => {
  beforeAll(async () => {
    await preloadEditorParts();
  });
  const KR = toolsOf({
    insert: true,
    wordart: true,
    shapes: true,
    effects: true,
    options: { panel: true, sliders: true, kindRules: true },
  });
  const render = (o: SlideObject, tools = KR) => {
    for (const g of GROUP_ORDER) setFoldOpen(o.id, g, true);
    Object.assign(usePanelFolds.getInitialState(), usePanelFolds.getState());
    return renderToStaticMarkup(
      createElement(
        EditorToolsContext.Provider,
        { value: tools },
        createElement(ObjectPanel, { o, readOnly: false }),
      ),
    );
  };
  beforeEach(() => {
    openPresentation(deck);
    seed(useEditor, { draft: useEditor.getState().draft!, slideId: 'sl', objectId: undefined });
    resetPanelFolds();
  });

  it('a table has no Rotation input (its stored rotation is kept)', () => {
    expect(render(obj('table'))).not.toContain('aria-label="Rotation"');
    expect(render(obj('table'))).not.toMatch(/<span>Rotation<\/span>|>Rotation</);
    // Off: the table turns as 0.15.0.
    expect(render(obj('table'), ON)).toContain('Rotation');
  });

  it('a line’s Effects rows are Shadow only', () => {
    expect(effectRows('shape', { effects: true, kindRules: true }, obj('line'))).toEqual(['shadow']);
    expect(effectRows('shape', { effects: true }, obj('line'))).toEqual(['shadow', 'glow', 'softEdge']);
    const h = render(obj('line'));
    expect(h).toContain('data-fx-row="shadow"');
    expect(h).not.toContain('data-fx-row="glow"');
    expect(h).not.toContain('data-fx-row="softEdge"');
  });

  it('an imported glow on a line shows as a summary with Remove', () => {
    const line = { ...obj('line'), glow: { radius: 8, color: white } } as SlideObject;
    const h = render(line);
    expect(h).toContain('Glow (imported)');
    expect(h).toMatch(/data-fx-imported="glow"[\s\S]*Remove/);
  });

  it('a locked object: heading, note, a summary and the box; no disabled fields', () => {
    const h = render(obj('locked'));
    expect(h).toContain('data-locked-note');
    expect(h).toContain('data-locked-summary');
    expect(h).not.toMatch(/disabled=""/);
    expect([...h.matchAll(/<input/g)].length).toBe(4);
    // Off: 0.15.0's disabled fieldsets.
    expect(render(obj('locked'), ON)).toMatch(/disabled=""/);
  });
});

describe('Lock in the options panel (OBJECT_LOCK_ON, follow-up 0.17.0 item 2)', () => {
  beforeAll(async () => {
    await preloadEditorParts();
  });
  const lockTools = (objectLock: boolean) =>
    toolsOf({
      insert: true,
      wordart: true,
      shapes: true,
      effects: true,
      objectLock,
      options: { panel: true, sliders: true, kindRules: true },
    });
  const render = (o: SlideObject, objectLock = true) => {
    for (const g of GROUP_ORDER) setFoldOpen(o.id, g, true);
    Object.assign(usePanelFolds.getInitialState(), usePanelFolds.getState());
    return renderToStaticMarkup(
      createElement(
        EditorToolsContext.Provider,
        { value: lockTools(objectLock) },
        createElement(ObjectPanel, { o, readOnly: false }),
      ),
    );
  };
  const withLock = (id: string, lock: 'all' | 'position') => ({ ...obj(id), lock }) as SlideObject;
  /** Whether the input named `label` is rendered disabled. */
  const inputOff = (h: string, label: string) =>
    new RegExp(`<input[^>]*disabled=""[^>]*aria-label="${label}"`).test(h);
  const inputOn = (h: string, label: string) =>
    new RegExp(`<input(?![^>]*disabled="")[^>]*aria-label="${label}"`).test(h);
  beforeEach(() => {
    openPresentation(deck);
    seed(useEditor, { draft: useEditor.getState().draft!, slideId: 'sl', objectId: undefined });
    resetPanelFolds();
  });

  it('the quick row has the Lock toggle and its menu (Lock, Lock position only); no note', () => {
    const h = render(obj('rect'));
    expect(h).toMatch(/data-quick-row[\s\S]*data-lock-control="unlocked"/);
    expect(h).toMatch(/<button[^>]*aria-pressed="false"[^>]*data-action="lock"[^>]*>Lock<\/button>/);
    expect(h).toMatch(/<button[^>]*>Lock options<svg/);
    expect(h).not.toContain('data-user-lock-note');
    expect(inputOn(h, 'Opacity')).toBe(true);
    expect(inputOn(h, 'Rotation')).toBe(true);
  });

  it('Lock: the note "Locked. Unlock to change it." with Unlock; the toggle reads Unlock; every field read-only', () => {
    const h = render(withLock('rect', 'all'));
    expect(h).toMatch(
      /data-user-lock-note="all"[^>]*>[\s\S]*?Locked\. Unlock to change it\.[\s\S]*?>Unlock<\/button>/,
    );
    // The note sits at the top of the notes.
    expect(h.indexOf('data-user-lock-note')).toBeLessThan(h.indexOf('data-quick-row'));
    expect(h).toMatch(/data-lock-control="locked"[\s\S]*?aria-pressed="true"[^>]*data-action="unlock"/);
    expect(inputOff(h, 'Opacity')).toBe(true);
    expect(inputOff(h, 'Rotation')).toBe(true);
    expect(h).toMatch(/<fieldset[^>]*disabled=""/);
    // The Lock and Unlock buttons themselves stay enabled.
    expect(h).not.toMatch(/<button[^>]*disabled=""[^>]*data-action="unlock"/);
  });

  it('Lock position only: its note; the box, rotation and flips read-only, the content and look not', () => {
    const h = render(withLock('rect', 'position'));
    expect(h).toContain('Position locked. Content can still be changed.');
    expect(inputOff(h, 'Rotation')).toBe(true);
    expect(inputOn(h, 'Opacity')).toBe(true);
    // The only fieldset read-only is the box's (ObjectBoxView: X, Y, W, H); no content or look section is.
    const off = [...h.matchAll(/<fieldset[^>]*disabled=""[^>]*>([\s\S]*?)<\/fieldset>/g)];
    expect(off.length).toBe(1);
    expect(off[0]![1]).toMatch(/aria-label="X"|>X</);
    expect(render(obj('rect'))).not.toMatch(/<fieldset[^>]*disabled=""/);
    const t = render(withLock('text', 'position'));
    // A text box's screen placement buttons are refused, its text is not.
    expect(t).toMatch(/data-action="[^"]*screen-placement"[\s\S]*?<button[^>]*disabled=""/);
    expect(t).not.toMatch(/<textarea[^>]*disabled=""/);
  });

  it('off: no Lock control and no note, even on an object that carries a lock (0.16.1)', () => {
    for (const lock of ['all', 'position'] as const) {
      const h = render(withLock('rect', lock), false);
      expect(h).not.toContain('data-lock-control');
      expect(h).not.toContain('data-user-lock-note');
      // Nothing read-only for the lock (main's #80 disables Outline width on a shape with no outline, lock or not;
      // the equality below holds the rest to the unlocked object's panel).
      expect(h).not.toMatch(/<fieldset[^>]*disabled=""/);
      expect(inputOn(h, 'Opacity')).toBe(true);
      expect(inputOn(h, 'Rotation')).toBe(true);
      expect(h).toBe(render(obj('rect'), false));
    }
  });
});
