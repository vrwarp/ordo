/**
 * ed1 EO-5 (`MULTI_PANEL_ON`): with 2+ objects selected the panel shows "N objects", Arrange (align to each
 * other, align to slide, distribute — enabled with 3+ units —, the selection's box), Opacity for all showing
 * "Mixed" until moved, and the selection actions registered by another track (Group, d/ed2); nothing for an
 * action seam with none registered. Off: 0.15.0's panel for the primary object. Red first.
 */
import { Presentation, type SlideObject } from '@ordo/domain';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it } from 'vitest';
import { openPresentation, selectObjects, selectSlide, useEditor } from '../src/views/editor/editorStore.ts';
import { EditorToolsContext, toolsOf } from '../src/views/editor/editorTools.ts';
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
