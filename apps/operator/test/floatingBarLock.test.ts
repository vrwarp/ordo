/**
 * Follow-up 0.17.0 item 2 (`OBJECT_LOCK_ON`, docs/design/followup-0.17.0.md "Floating context bar"): a Lock shows
 * only Unlock, Copy and Duplicate; Lock position only shows the content tools without the position ones (no Delete,
 * no Align, Unlock added); off, a locked object's bar is 0.16.1's. Red first.
 */
import { Presentation, type SlideObject } from '@ordo/domain';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';
import { preloadEditorParts } from '../src/views/editor/editorParts.tsx';
import { openPresentation, selectObjects, selectSlide, useEditor } from '../src/views/editor/editorStore.ts';
import { EditorToolsContext, toolsOf } from '../src/views/editor/editorTools.ts';
import { FloatingContextBar } from '../src/views/editor/FloatingContextBar.tsx';

const rect = (id: string, x: number, lock?: 'all' | 'position'): SlideObject =>
  ({
    id,
    type: 'shape',
    shape: 'rect',
    box: { x, y: 0, w: 100, h: 100, rotation: 0 },
    fill: { r: 200, g: 40, b: 40, a: 1 },
    opacity: 1,
    radius: 0,
    ...(lock ? { lock } : {}),
  }) as SlideObject;

function open(objects: SlideObject[], ids: string[]) {
  openPresentation(
    Presentation.parse({
      id: 'd',
      title: 'D',
      kind: 'slides',
      sections: [{ id: 'sec', label: 'M', short: 'M', slides: [{ id: 's1', objects }] }],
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

const bar = (objectLock: boolean) =>
  renderToStaticMarkup(
    createElement(
      EditorToolsContext.Provider,
      { value: toolsOf({ insert: true, shapes: true, effects: true, objectLock }) },
      createElement(FloatingContextBar, { readOnly: false, drawerOpen: false, onToggleDrawer: () => {} }),
    ),
  );

describe('the floating bar under a lock', () => {
  beforeAll(async () => {
    await preloadEditorParts();
  });

  it('a Lock: only Unlock, Copy and Duplicate', () => {
    open([rect('a', 0, 'all')], ['a']);
    const h = bar(true);
    expect(h).toContain('data-locked-bar');
    expect(h).toContain('data-action="unlock"');
    expect(h).toContain('aria-label="Copy object"');
    expect(h).toContain('aria-label="Duplicate object"');
    expect(h).not.toContain('aria-label="Delete object"');
    expect(h).not.toContain('More…');
    expect(h).not.toContain('aria-label="Arrange"');
    expect([...h.matchAll(/<button/g)].length).toBe(3);
  });

  it('Lock position only: the content tools and Arrange, Unlock; no Delete', () => {
    open([rect('a', 0, 'position')], ['a']);
    const h = bar(true);
    expect(h).not.toContain('data-locked-bar');
    expect(h).toContain('data-action="unlock"');
    expect(h).toMatch(/<button(?![^>]*disabled="")[^>]*aria-label="Arrange"/);
    expect(h).toContain('aria-label="Duplicate object"');
    expect(h).not.toContain('aria-label="Delete object"');
  });

  it('several Locks: the locked bar; a mixed selection: the multi bar with Delete', () => {
    open([rect('a', 0, 'all'), rect('b', 200, 'all')], ['a', 'b']);
    expect(bar(true)).toContain('data-locked-bar');
    open([rect('a', 0, 'all'), rect('b', 200)], ['a', 'b']);
    const mixed = bar(true);
    expect(mixed).not.toContain('data-locked-bar');
    expect(mixed).toContain('aria-label="Delete object"');
    expect(mixed).not.toContain('data-action="unlock"');
    // Lock position only on all of them: no Align.
    open([rect('a', 0, 'position'), rect('b', 200, 'position')], ['a', 'b']);
    expect(bar(true)).toMatch(/<button[^>]*disabled=""[^>]*>Align<svg/);
  });

  it('off: the bar as 0.16.1, whatever `lock` says', () => {
    open([rect('a', 0, 'all')], ['a']);
    const locked = bar(false);
    open([rect('a', 0)], ['a']);
    expect(locked).toBe(bar(false));
    expect(locked).toContain('aria-label="Delete object"');
    expect(locked).not.toContain('data-action="unlock"');
  });
});
