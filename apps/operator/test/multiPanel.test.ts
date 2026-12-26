/**
 * ed1 EO-5 (`MULTI_PANEL_ON`): with 2+ objects selected the panel shows "N objects", Arrange (align to each
 * other, align to slide, distribute — enabled with 3+ units —, the selection's box), Opacity for all showing
 * "Mixed" until moved, and the selection actions registered by another track (Group, d/ed2); nothing for an
 * action seam with none registered. Off: 0.15.0's panel for the primary object. Red first.
 */
import { Presentation, type SlideObject } from '@ordo/domain';
import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it } from 'vitest';
import { openPresentation, selectObjects, selectSlide, useEditor } from '../src/views/editor/editorStore.ts';
import { EditorToolsContext, toolsOf } from '../src/views/editor/editorTools.ts';
import { MultiSelectOne } from '../src/views/editor/MultiPanel.tsx';
import { ObjectPanel } from '../src/views/editor/ObjectPanel.tsx';
import { registerSelectionAction } from '../src/views/editor/objectSections.ts';

const rect = (id: string, x: number, opacity = 1): SlideObject =>
  ({
    id,
    type: 'shape',
    shape: 'rect',
    box: { x, y: 0, w: 100, h: 100, rotation: 0 },
    opacity,
    radius: 0,
  }) as SlideObject;
const OBJECTS = [rect('a', 0), rect('b', 300, 0.5), rect('c', 700)];

function open(ids: string[]) {
  openPresentation(
    Presentation.parse({
      id: 'd',
      title: 'D',
      kind: 'slides',
      sections: [{ id: 'sec', label: 'M', short: 'M', slides: [{ id: 's1', objects: OBJECTS }] }],
    }),
  );
  selectSlide('s1');
  selectObjects(ids, ids[0]);
  const s = useEditor.getState();
  Object.assign(useEditor.getInitialState(), {
    id: s.id,
    draft: s.draft,
    slideId: s.slideId,
    objectId: s.objectId,
    objectIds: s.objectIds,
  });
}
const ON = toolsOf({
  insert: true,
  shapes: true,
  effects: true,
  options: { multiPanel: true, sliders: true },
});
// MULTI_PANEL_ON off, injected (0.16.0 ships it on).
const OFF = toolsOf({ insert: true, shapes: true, effects: true, options: { multiPanel: false } });
const obj = (id: string) =>
  useEditor.getState().draft!.sections[0]!.slides[0]!.objects.find((o) => o.id === id)!;
const panel = (tools = ON) =>
  renderToStaticMarkup(
    createElement(
      EditorToolsContext.Provider,
      { value: tools },
      createElement(ObjectPanel, { o: obj('a'), readOnly: false }),
    ),
  );

/** A selection action a test registers (d/ed2's Group stands here). */
function GroupAction() {
  return createElement('button', { 'data-sel-action': 'group' }, 'Group');
}

describe('the multi-selection panel (EO-5)', () => {
  beforeEach(() => open(['a', 'b', 'c']));

  it('3 selected: N objects, Align to each other, Distribute enabled, Opacity Mixed', () => {
    const h = panel();
    expect(h).toContain('data-multi-panel');
    expect(h).toContain('<b>3 objects</b>');
    expect(h).toContain('aria-label="Align to each other"');
    expect(h).toMatch(/<button[^>]*aria-label="Space evenly horizontally"(?![^>]*disabled)/);
    expect(h).toContain('(mixed)');
    expect(h).toContain('data-group-box');
  });
  it('2 selected: Distribute disabled', () => {
    open(['a', 'b']);
    const h = panel();
    expect(h).toContain('2 objects');
    expect(h).toMatch(
      /<button[^>]*disabled=""[^>]*aria-label="Space evenly horizontally"|<button[^>]*aria-label="Space evenly horizontally"[^>]*disabled=""/,
    );
  });
  it('a registered selection action renders; none, nothing', () => {
    expect(panel()).not.toContain('data-sel-action');
    const off = registerSelectionAction({
      id: 'group',
      order: 10,
      Component: GroupAction,
    });
    try {
      expect(panel()).toContain('data-sel-action="group"');
    } finally {
      off();
    }
  });
  it('off: no multi panel', () => {
    const h = panel(OFF);
    expect(h).not.toContain('data-multi-panel');
    expect(h).not.toContain('Align to each other');
  });
});

/** Every element a hook-free view renders, its own function components expanded; `Select` is a leaf. */
function elements(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  const out: ReactElement<Record<string, unknown>>[] = [];
  const visit = (n: unknown): void => {
    if (Array.isArray(n)) {
      for (const c of n) visit(c);
      return;
    }
    if (!isValidElement(n)) return;
    const el = n as ReactElement<Record<string, unknown>>;
    out.push(el);
    if (typeof el.type === 'function' && el.props.label !== 'Select one')
      visit((el.type as (p: unknown) => ReactNode)(el.props));
    else visit(el.props.children);
  };
  visit(node);
  return out;
}

const count = (h: string, s: string) => h.split(s).length - 1;

describe('Select one in the multi-selection panel (MULTI_SELECT_ONE_ON, follow-up 0.17.0 item 3)', () => {
  beforeEach(() => open(['a', 'b', 'c']));
  const SEL_ON = toolsOf({
    insert: true,
    shapes: true,
    effects: true,
    options: { multiPanel: true, sliders: true, multiSelectOne: true },
  });
  const SEL_OFF = toolsOf({
    insert: true,
    shapes: true,
    effects: true,
    options: { multiPanel: true, sliders: true, multiSelectOne: false },
  });

  it('on: the Select lists the selected objects in z order with their labels, under the heading', () => {
    const h = panel(SEL_ON);
    expect(count(h, '<span>Select one</span>')).toBe(1);
    expect(h).toMatch(/<b>3 objects<\/b><label class="field"><span>Select one<\/span><select/);
    const opts = [...h.matchAll(/<option value="([^"]+)"[^>]*>([^<]*)<\/option>/g)].map((m) => [m[1], m[2]]);
    expect(opts.slice(0, 3)).toEqual([
      ['a', 'Rectangle'],
      ['b', 'Rectangle'],
      ['c', 'Rectangle'],
    ]);
  });

  it('on: choosing one selects it alone (selectObject with that id)', () => {
    const objs = ['a', 'b', 'c'].map(obj);
    const sel = elements(createElement(MultiSelectOne, { objects: objs })).find(
      (e) => e.props.label === 'Select one',
    );
    expect(sel).toBeDefined();
    expect(sel!.props.value).toBe('c');
    (sel!.props.onChange as (id: string) => void)('b');
    expect(useEditor.getState().objectIds).toEqual(['b']);
    expect(useEditor.getState().objectId).toBe('b');
  });

  it('off: no Select one in the multi-selection panel', () => {
    const h = panel(SEL_OFF);
    expect(h).toContain('data-multi-panel');
    expect(h).not.toContain('Select one');
  });

  it('with MULTI_PANEL_ON off, the group note’s Select one is still the only one (either value)', () => {
    for (const multiSelectOne of [true, false]) {
      const h = panel(
        toolsOf({
          insert: true,
          shapes: true,
          effects: true,
          options: { multiPanel: false, multiSelectOne },
        }),
      );
      expect(h).not.toContain('data-multi-panel');
      expect(h).toContain('data-group-note');
      expect(count(h, '<span>Select one</span>')).toBe(1);
    }
  });
});

describe('Lock in the multi-selection panel (OBJECT_LOCK_ON, follow-up 0.17.0 item 2)', () => {
  const LOCK_ON = toolsOf({
    insert: true,
    shapes: true,
    effects: true,
    objectLock: true,
    options: { multiPanel: true, sliders: true },
  });
  const LOCK_OFF = toolsOf({
    insert: true,
    shapes: true,
    effects: true,
    objectLock: false,
    options: { multiPanel: true, sliders: true },
  });
  const lockAll = (ids: string[], lock: 'all' | 'position') => {
    const s = useEditor.getState();
    const draft = {
      ...s.draft!,
      sections: s.draft!.sections.map((sec) => ({
        ...sec,
        slides: sec.slides.map((sl) => ({
          ...sl,
          objects: sl.objects.map((o) => (ids.includes(o.id) ? ({ ...o, lock } as SlideObject) : o)),
        })),
      })),
    };
    useEditor.setState({ draft });
    Object.assign(useEditor.getInitialState(), { draft });
  };
  beforeEach(() => open(['a', 'b', 'c']));

  it('the Lock button with its menu for every selected object; Unlock when every one is locked', () => {
    const h = panel(LOCK_ON);
    expect(h).toMatch(/data-multi-panel[\s\S]*data-lock-control="unlocked"/);
    expect(h).toMatch(/<button[^>]*>Lock options<svg/);
    // Mixed: still Lock (the unlocked members are locked).
    lockAll(['a'], 'all');
    expect(panel(LOCK_ON)).toContain('data-lock-control="unlocked"');
    lockAll(['b', 'c'], 'position');
    const all = panel(LOCK_ON);
    expect(all).toContain('data-lock-control="locked"');
    expect(all).toMatch(/aria-pressed="true"[^>]*data-action="unlock"[^>]*>Unlock</);
  });

  it('Opacity leaves a Lock out (it keeps its own)', () => {
    lockAll(['b'], 'all');
    // a and c (opacity 1) are what the field shows: no longer Mixed.
    expect(panel(LOCK_ON)).not.toContain('(mixed)');
    expect(panel(LOCK_OFF)).toContain('(mixed)');
  });

  it('off: no Lock control', () => {
    lockAll(['a', 'b', 'c'], 'all');
    expect(panel(LOCK_OFF)).not.toContain('data-lock-control');
  });
});
