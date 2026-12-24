/**
 * Integration of ed1 EO-5 (`MULTI_PANEL_ON`) and ed2 ES2 (`GROUP_CMD_ON`): the multi-selection panel offers the
 * Group command through its action seam (groupSelectionAction.tsx, registered with the editor), as the floating bar
 * does for the same selection; off (either switch) or read-only, nothing; one click is one undo step.
 */
import { Presentation, type SlideObject } from '@ordo/domain';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { groupSelection } from '../src/views/editor/actions.ts';
import { openPresentation, selectObjects, selectSlide, useEditor } from '../src/views/editor/editorStore.ts';
import { EditorToolsContext, toolsOf } from '../src/views/editor/editorTools.ts';
import { unregisterGroupSelectionAction } from '../src/views/editor/groupSelectionAction.tsx';
import { ObjectPanel } from '../src/views/editor/ObjectPanel.tsx';
import { selectionActionsList } from '../src/views/editor/objectSections.ts';

const rect = (id: string, x: number): SlideObject =>
  ({
    id,
    type: 'shape',
    shape: 'rect',
    box: { x, y: 0, w: 100, h: 100, rotation: 0 },
    opacity: 1,
    radius: 0,
  }) as SlideObject;

function open(ids: string[]) {
  openPresentation(
    Presentation.parse({
      id: 'd',
      title: 'D',
      kind: 'slides',
      sections: [
        {
          id: 'sec',
          label: 'M',
          short: 'M',
          slides: [{ id: 's1', objects: [rect('a', 0), rect('b', 300)] }],
        },
      ],
    }),
  );
  selectSlide('s1');
  selectObjects(ids, ids[0]);
  sync();
}
/** The server render reads the store's initial state: copy the live one there (as multiPanel.test.ts does). */
function sync() {
  const s = useEditor.getState();
  Object.assign(useEditor.getInitialState(), {
    id: s.id,
    draft: s.draft,
    slideId: s.slideId,
    objectId: s.objectId,
    objectIds: s.objectIds,
  });
}
const obj = (id: string) =>
  useEditor.getState().draft!.sections[0]!.slides[0]!.objects.find((o) => o.id === id)!;
const panel = (tools: ReturnType<typeof toolsOf>, readOnly = false) =>
  renderToStaticMarkup(
    createElement(
      EditorToolsContext.Provider,
      { value: tools },
      createElement(ObjectPanel, { o: obj('a'), readOnly }),
    ),
  );
const ON = toolsOf({ groupCmd: true, options: { multiPanel: true } });

describe('Group in the multi-selection panel (ed1 EO-5 x ed2 ES2)', () => {
  beforeEach(() => open(['a', 'b']));
  afterAll(() => unregisterGroupSelectionAction());

  it('is registered once, as "group"', () => {
    expect(selectionActionsList().filter((a) => a.id === 'group')).toHaveLength(1);
  });
  it('two ungrouped objects: Group; once grouped: Ungroup', () => {
    expect(panel(ON)).toContain('data-sel-action="group"');
    groupSelection();
    sync();
    const h = panel(ON);
    expect(h).toContain('data-sel-action="ungroup"');
    expect(h).not.toContain('data-sel-action="group"');
  });
  it('nothing without GROUP_CMD_ON, without MULTI_PANEL_ON', () => {
    expect(panel(toolsOf({ groupCmd: false, options: { multiPanel: true } }))).not.toContain(
      'data-sel-action',
    );
    expect(panel(toolsOf({ groupCmd: true, options: { multiPanel: false } }))).not.toContain(
      'data-sel-action',
    );
    // The build's (0.16.0: MULTI_PANEL_ON on) with GROUP_CMD_ON: the action shows.
    expect(panel(toolsOf({ groupCmd: true }))).toContain('data-sel-action');
  });
});
