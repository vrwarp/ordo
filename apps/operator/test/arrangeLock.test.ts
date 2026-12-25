/**
 * Follow-up 0.17.0 item 2 (`OBJECT_LOCK_ON`, docs/design/followup-0.17.0.md "Options panel"; owner, 2026-12-25): the
 * Object panel's Lock lives in the title row's Arrange menu ("Lock", "Lock position only"; "Unlock" while locked), so
 * the panel adds no control for it (test/lookCuts.test.ts). Under a Lock the menu stays open to its Unlock item while
 * its four orders are disabled (Q4). The floating bar's Arrange menu is the orders alone. Red first.
 */
import { Presentation, type SlideObject } from '@ordo/domain';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { preloadEditorParts } from '../src/views/editor/editorParts.tsx';
import { openPresentation, selectObjects, selectSlide, useEditor } from '../src/views/editor/editorStore.ts';
import { EditorToolsContext, toolsOf } from '../src/views/editor/editorTools.ts';
import { arrangeItems } from '../src/views/editor/ObjectActions.tsx';
import { ObjectPanel } from '../src/views/editor/ObjectPanel.tsx';
import { resetPanelFolds, usePanelFolds } from '../src/views/editor/panelFolds.ts';

const rect = (id: string, lock?: 'all' | 'position'): SlideObject =>
  ({
    id,
    type: 'shape',
    shape: 'rect',
    box: { x: 0, y: 0, w: 100, h: 100, rotation: 0 },
    fill: { r: 200, g: 40, b: 40, a: 1 },
    opacity: 1,
    radius: 0,
    ...(lock ? { lock } : {}),
  }) as SlideObject;

function open(objects: SlideObject[]) {
  openPresentation(
    Presentation.parse({
      id: 'd',
      title: 'D',
      kind: 'slides',
      sections: [{ id: 'sec', label: 'M', short: 'M', slides: [{ id: 's1', objects }] }],
    }),
  );
  selectSlide('s1');
  selectObjects(['a'], 'a');
  const s = useEditor.getState();
  Object.assign(useEditor.getInitialState(), {
    id: s.id,
    draft: s.draft,
    slideId: s.slideId,
    objectId: s.objectId,
    objectIds: s.objectIds,
  });
}
const lockOf = () =>
  useEditor.getState().draft!.sections[0]!.slides[0]!.objects.find((o) => o.id === 'a')!.lock;
const ON = { objectLock: true };
const ORDERS = ['Bring to front', 'Bring forward', 'Send backward', 'Send to back'];
const labels = (items: ReturnType<typeof arrangeItems>) => items.map((i) => i.label);
const enabled = (items: ReturnType<typeof arrangeItems>) =>
  items.filter((i) => !i.disabled).map((i) => i.label);
const pick = (items: ReturnType<typeof arrangeItems>, label: string) =>
  items.find((i) => i.label === label)!.onSelect();

describe('Lock in the Arrange menu', () => {
  beforeEach(() => open([rect('a')]));

  it('the bar’s Arrange (no lock ids): the four orders alone', () => {
    expect(labels(arrangeItems(undefined))).toEqual(ORDERS);
  });

  it('unlocked: the orders, then Lock (with Alt+Shift+L) and Lock position only', () => {
    const items = arrangeItems(undefined, ['a'], ON);
    expect(labels(items)).toEqual([...ORDERS, 'Lock', 'Lock position only']);
    expect(enabled(items)).toEqual([...ORDERS, 'Lock', 'Lock position only']);
    expect(items.find((i) => i.label === 'Lock')!.shortcut).toMatch(/L$/);
  });

  it('Lock locks; under it only Unlock is enabled (Q4), and Unlock unlocks', () => {
    pick(arrangeItems(undefined, ['a'], ON), 'Lock');
    expect(lockOf()).toBe('all');
    const items = arrangeItems('all', ['a'], ON);
    expect(labels(items)).toEqual([...ORDERS, 'Unlock']);
    expect(enabled(items)).toEqual(['Unlock']);
    pick(items, 'Unlock');
    expect(lockOf()).toBeUndefined();
  });

  it('Lock position only locks the position; the orders stay enabled with Unlock', () => {
    pick(arrangeItems(undefined, ['a'], ON), 'Lock position only');
    expect(lockOf()).toBe('position');
    const items = arrangeItems('position', ['a'], ON);
    expect(enabled(items)).toEqual([...ORDERS, 'Unlock']);
    pick(items, 'Unlock');
    expect(lockOf()).toBeUndefined();
  });
});

describe('the panel’s title row', () => {
  beforeAll(async () => {
    await preloadEditorParts();
  });
  beforeEach(() => resetPanelFolds());
  const render = (o: SlideObject, objectLock = true) => {
    Object.assign(usePanelFolds.getInitialState(), usePanelFolds.getState());
    return renderToStaticMarkup(
      createElement(
        EditorToolsContext.Provider,
        {
          value: toolsOf({
            insert: true,
            shapes: true,
            effects: true,
            objectLock,
            options: { panel: true, sliders: true, kindRules: true },
          }),
        },
        createElement(ObjectPanel, { o, readOnly: false }),
      ),
    );
  };
  const arrange = (h: string) => /<button[^>]*>Arrange<svg/.exec(h)?.[0];

  it('no Lock button or Lock options menu; Arrange is enabled, under a Lock too (it holds Unlock)', () => {
    for (const lock of [undefined, 'all', 'position'] as const) {
      open([rect('a', lock)]);
      const h = render(rect('a', lock));
      expect(h, String(lock)).not.toContain('data-lock-control');
      expect(h, String(lock)).not.toContain('Lock options');
      expect(arrange(h), String(lock)).toBeDefined();
      expect(arrange(h), String(lock)).not.toContain('disabled=""');
    }
  });

  it('off: no lock is read, so Arrange is the orders, enabled, whatever `lock` says', () => {
    open([rect('a', 'all')]);
    expect(arrange(render(rect('a', 'all'), false))).not.toContain('disabled=""');
  });
});
