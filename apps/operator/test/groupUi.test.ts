/** 0.18 ES2: the Group command on the floating bar, the right-click menu and the group note (GROUP_CMD_ON). */
import type { SlideObject } from '@ordo/domain';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { buildCanvasContextMenu } from '../src/views/editor/editorContextMenu.ts';
import { useEditor } from '../src/views/editor/editorStore.ts';
import { EditorToolsContext, toolsOf } from '../src/views/editor/editorTools.ts';
import { TOOLS_018_OFF } from '../src/views/editor/editorTools018.ts';
import { FloatingContextBar } from '../src/views/editor/FloatingContextBar.tsx';
import { GroupNoteView } from '../src/views/editor/GroupPanel.tsx';
import { getSlide } from '../src/views/editor/ops.ts';
import { B, openForRender, rect, resetRender, textBox } from './ed2Fixtures.test-util.ts';

const ON = toolsOf({ groupCmd: true });
const OFF = toolsOf(TOOLS_018_OFF);
const objs = (): SlideObject[] => [
  textBox('a', B(0, 0, 100, 100)),
  textBox('b', B(200, 0, 100, 100)),
  rect('g1', B(0, 300, 100, 100), { origin: { src: 'ordo', group: 1 } }),
  textBox('g2', B(200, 300, 100, 100), { origin: { src: 'ordo', group: 1 } }),
];
const bar = (tools: typeof ON, readOnly = false) =>
  renderToStaticMarkup(
    createElement(
      EditorToolsContext.Provider,
      { value: tools },
      createElement(FloatingContextBar, {
        readOnly,
        drawerOpen: false,
        onToggleDrawer: () => {},
      }) as ReactElement,
    ),
  );
const text = (h: string) => h.replace(/<[^>]+>/g, '').replace(/&#x27;/g, "'");
const buttons = (h: string) => [...h.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((m) => m[1]);
const menuLabels = (groupCmd: boolean) => {
  const st = useEditor.getState();
  const slide = getSlide(st.draft!, 's1')!;
  return buildCanvasContextMenu({
    p: st.draft!,
    slide,
    theme: {} as never,
    readOnly: false,
    objectIds: st.objectIds,
    primaryId: st.objectId,
    mediaLookup: () => undefined,
    onPaste: () => {},
    onEditText: () => {},
    onOpenInspector: () => {},
    onOpenBackgroundPicker: () => {},
    onOpenImagePicker: () => {},
    onOpenVideoPicker: () => {},
    onReplacePicture: () => {},
    onReplaceVideo: () => {},
    onAddObject: () => {},
    tools018: { groupCmd },
  }).flatMap((e) => ('label' in e && e.label ? [e.label] : []));
};

afterEach(resetRender);

describe('the Group command', () => {
  it('two singles: Group on the bar and in the menu; off, neither', async () => {
    await openForRender(objs(), ['a', 'b'], 'b');
    expect(buttons(bar(ON))).toContain('Group');
    expect(buttons(bar(ON))).not.toContain('Ungroup');
    expect(buttons(bar(OFF))).not.toContain('Group');
    expect(menuLabels(true)).toContain('Group');
    expect(menuLabels(false)).not.toContain('Group');
  });
  it('a whole group: Ungroup, no Group', async () => {
    await openForRender(objs(), ['g1', 'g2'], 'g2');
    expect(buttons(bar(ON))).toContain('Ungroup');
    expect(buttons(bar(ON))).not.toContain('Group');
    expect(menuLabels(true)).not.toContain('Group');
  });
  it('a member alone: Take out of group; off, Ungroup', async () => {
    await openForRender(objs(), ['g2'], 'g2');
    expect(buttons(bar(ON))).toContain('Take out of group');
    expect(buttons(bar(OFF))).toContain('Ungroup');
    expect(menuLabels(true)).toContain('Select the group (2)');
    expect(menuLabels(false)).toContain('Select entire group (2)');
  });
  it('a group of one (an imported table): no Take out of group on the bar; off, 0.15.0 Ungroup', async () => {
    // The table cell's bar wrapped to a second row over the table's first row with the extra button
    // (pptx-tables "the plan edits cell by cell": its double-click landed on the bar).
    const table = rect('t', B(0, 300, 100, 100), {
      origin: { src: 'pptx', shapeId: 11, role: 'table', group: 9 },
    });
    await openForRender([...objs(), table], ['t'], 't');
    expect(buttons(bar(ON))).not.toContain('Take out of group');
    expect(buttons(bar(ON))).not.toContain('Ungroup');
    expect(buttons(bar(ON))).not.toContain('Group');
    expect(buttons(bar(OFF))).toContain('Ungroup');
  });
  it('read-only: no Group', async () => {
    await openForRender(objs(), ['a', 'b'], 'b');
    expect(buttons(bar(ON, true))).not.toContain('Group');
  });
});

describe('the group note wording', () => {
  const noop = () => {};
  const note = (selected: SlideObject[], group: SlideObject[], groupCmd: boolean) =>
    text(
      renderToStaticMarkup(
        createElement(GroupNoteView, {
          primary: selected.at(-1) ?? group[0]!,
          selected,
          group,
          readOnly: false,
          onSelectOne: noop,
          onSelectGroup: noop,
          onUngroup: noop,
          groupCmd,
        }),
      ),
    );
  const [, , g1, g2] = objs();
  const pp = (o: SlideObject): SlideObject => ({ ...o, origin: { src: 'pptx', group: 4 } });
  it('Group of N, from PowerPoint only when every member is', () => {
    expect(note([g1!, g2!], [g1!, g2!], true)).toContain('Group of 2:');
    expect(note([g1!, g2!], [g1!, g2!], true)).not.toContain('PowerPoint');
    expect(note([pp(g1!), pp(g2!)], [pp(g1!), pp(g2!)], true)).toContain('Group of 2 (from PowerPoint)');
  });
  it('a temporary multi-selection keeps N objects selected', () => {
    const [a, b] = objs();
    expect(note([a!, b!], [b!], true)).toContain('2 objects selected:');
  });
  it('a member alone: Inside a group of N', () => {
    expect(note([g2!], [g1!, g2!], true)).toContain('Inside a group of 2');
    expect(note([g2!], [g1!, g2!], false)).toContain('Selected alone: one of a group of 2 objects');
  });
});
