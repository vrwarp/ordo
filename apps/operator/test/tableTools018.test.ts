/**
 * 0.18 ET1 (TABLE_MENUS_ON): the table bar and right-click menu from the command model: Insert ▾ and Delete ▾,
 * Merge / Unmerge / Distribute only when they apply. (The off path is pinned in tableTools.test.ts.)
 */
import { placeCells, Presentation, type ShapeObject, type SlideObject } from '@ordo/domain';
import { m9Table } from '@ordo/domain/m9.test-util.ts';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { deleteTableLines, mergeTableCells } from '../src/views/editor/actions.ts';
import { buildCanvasContextMenu } from '../src/views/editor/editorContextMenu.ts';
import {
  openPresentation,
  selectCell,
  selectCellRange,
  selectObject,
  undo,
  useEditor,
} from '../src/views/editor/editorStore.ts';
import { EditorToolsContext, toolsOf } from '../src/views/editor/editorTools.ts';
import { FloatingContextBar } from '../src/views/editor/FloatingContextBar.tsx';

const TABLE = {
  id: 'table',
  type: 'shape',
  box: { x: 120, y: 160, w: 1320, h: 410, rotation: 0 },
  shape: 'rect',
  opacity: 1,
  radius: 0,
  table: m9Table(),
} as SlideObject;
const deck = () =>
  Presentation.parse({
    id: 'deck',
    title: 'Order of service',
    kind: 'slides',
    sections: [{ id: 'sec', label: 'Main', short: 'M', slides: [{ id: 'sl', objects: [TABLE] }] }],
  });
const ON = toolsOf({ tableMenus: true });
function seed() {
  const s = useEditor.getState();
  const p = {
    draft: s.draft,
    slideId: 'sl',
    objectId: s.objectId,
    objectIds: s.objectIds,
    cell: s.cell,
    cellRange: s.cellRange,
  };
  Object.assign(useEditor.getInitialState(), p);
  useEditor.setState(p);
}
afterEach(() => {
  Object.assign(useEditor.getInitialState(), {
    draft: undefined,
    slideId: undefined,
    objectId: undefined,
    objectIds: [],
    cell: undefined,
    cellRange: undefined,
  });
});
const bar = () =>
  renderToStaticMarkup(
    createElement(
      EditorToolsContext.Provider,
      { value: ON },
      createElement(FloatingContextBar, {
        readOnly: false,
        drawerOpen: false,
        onToggleDrawer: () => {},
      }) as ReactElement,
    ),
  );
const buttons = (h: string) => [...h.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((m) => m[1]!.trim());
const table = () => useEditor.getState().draft!.sections[0]!.slides[0]!.objects[0] as ShapeObject;
const open = () => {
  openPresentation(deck());
  useEditor.setState({ slideId: 'sl' });
  selectObject('table');
};
const menu = () => {
  const st = useEditor.getState();
  const slide = st.draft!.sections[0]!.slides[0]!;
  return buildCanvasContextMenu({
    p: st.draft!,
    slide,
    theme: {} as never,
    readOnly: false,
    objectIds: st.objectIds,
    primaryId: st.objectId,
    cell: st.cell,
    cellRange: st.cellRange,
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
    tools018: { tableMenus: true },
  });
};
const labels = (es: ReturnType<typeof menu>) => es.flatMap((e) => ('label' in e && e.label ? [e.label] : []));

describe('table bar with the command model', () => {
  it('one cell: Insert and Delete menus, no Merge, Unmerge or Distribute, no Rows & columns', () => {
    open();
    selectCell('table', 9);
    seed();
    const b = buttons(bar());
    expect(b.some((x) => x.startsWith('Insert'))).toBe(true);
    expect(b.some((x) => x.startsWith('Delete'))).toBe(true);
    for (const no of ['Merge', 'Unmerge', 'Distribute rows', 'Distribute columns'])
      expect(b).not.toContain(no);
    expect(bar()).not.toContain('Rows &amp; columns');
  });
  it('a 2x2 range: Merge and both Distribute', () => {
    open();
    selectCellRange('table', 0, { r0: 0, c0: 0, r1: 1, c1: 1 });
    seed();
    const b = buttons(bar());
    expect(b).toContain('Merge');
    expect(b).toContain('Distribute rows');
    expect(b).toContain('Distribute columns');
  });
  it('a merged cell: Unmerge', () => {
    open();
    const merged = mergeTableCells('table', { r0: 0, c0: 0, r1: 1, c1: 1 });
    expect(merged).toBeDefined();
    selectCell('table', merged);
    seed();
    expect(buttons(bar())).toContain('Unmerge');
    expect(buttons(bar())).not.toContain('Merge');
  });
});

describe('right-click on a cell with the command model', () => {
  it('Insert and Delete submenus; Merge cells only for a range', () => {
    open();
    selectCell('table', 9);
    const one = labels(menu());
    expect(one).toContain('Insert');
    expect(one).toContain('Delete');
    expect(one).not.toContain('Merge cells');
    expect(one).not.toContain('Delete row');
    selectCellRange('table', 0, { r0: 0, c0: 0, r1: 1, c1: 1 });
    expect(labels(menu())).toContain('Merge cells');
    expect(labels(menu())).toContain('Distribute rows');
    // The range grows over the merged cells it touches (Part spans 2 columns, Psalm 23 two rows): 3 x 3.
    const del = menu().find((e) => 'label' in e && e.label === 'Delete') as { items: { label: string }[] };
    expect(del.items.map((i) => i.label)).toEqual(['Delete 3 rows', 'Delete 3 columns', 'Delete table']);
  });
});

describe('deleteTableLines', () => {
  it('deletes a range of rows in one undo step, never the last', () => {
    open();
    const R = table().table!.rows.length;
    deleteTableLines('table', 'row', 0, 1);
    expect(table().table!.rows.length).toBe(R - 2);
    undo();
    expect(table().table!.rows.length).toBe(R);
    deleteTableLines('table', 'row', 0, R + 5);
    expect(table().table!.rows.length).toBeGreaterThanOrEqual(1);
  });
});

describe('the revised Table section (TABLE_PANEL_ON)', async () => {
  const { ObjectPanel } = await import('../src/views/editor/ObjectPanel.tsx');
  const { TOOLS_018_OFF } = await import('../src/views/editor/editorTools018.ts');
  const { rowCol } = await import('../src/views/editor/actions.ts');
  const panel = (tools: ReturnType<typeof toolsOf>) =>
    renderToStaticMarkup(
      createElement(
        EditorToolsContext.Provider,
        { value: tools },
        createElement(ObjectPanel, { o: table(), readOnly: false }) as ReactElement,
      ),
    );
  it('shows the row and column counts and Split cell…; the + adds a row at the end', () => {
    open();
    selectCell('table', 9);
    seed();
    const h = panel(toolsOf({ tablePanel: true, tableMenus: true }));
    expect(h).toContain('data-table-counts');
    expect(h).toContain('aria-label="Rows"');
    expect(h).toMatch(/>5<\/span>/);
    expect(h).toMatch(/>4<\/span>/);
    expect(h).toContain('Split cell…');
    // The Insert / Delete menus replace the six buttons.
    expect(h).not.toContain('>Row above</button>');
    rowCol('table', 'rowBelow', undefined);
    expect(table().table!.rows).toHaveLength(6);
  });
  it('Split cell… is offered on a merged cell too (deepen 1: it splits into any counts)', () => {
    open();
    const merged = placeCells(table().table!).anchors.findIndex((a) => !!a && (a.rows > 1 || a.cols > 1));
    expect(merged).toBeGreaterThanOrEqual(0);
    selectCell('table', merged);
    seed();
    const h = panel(toolsOf({ tablePanel: true, tableMenus: true }));
    const btn = h.match(/<button[^>]*>Split cell…<\/button>/)![0];
    expect(btn).not.toContain('disabled');
  });
  it('off: 0.15.0 section (no counts)', () => {
    open();
    selectCell('table', 9);
    seed();
    const h = panel(toolsOf(TOOLS_018_OFF));
    expect(h).not.toContain('data-table-counts');
    expect(h).toContain('>Row above</button>');
  });
});
