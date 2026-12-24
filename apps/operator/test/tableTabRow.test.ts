/** 0.18 ET3 (TABLE_TAB_ROW_ON): Tab with the last cell selected (not typing) adds a row. */
import { Presentation, type ShapeObject, TABLE_LIMITS } from '@ordo/domain';
import { m9Table } from '@ordo/domain/m9.test-util.ts';
import { beforeEach, describe, expect, it } from 'vitest';
import { tableKey } from '../src/views/editor/actions.ts';
import { openPresentation, selectCell, undo, useEditor } from '../src/views/editor/editorStore.ts';

const deck = (table = m9Table(), locked = false) =>
  Presentation.parse({
    id: 'deck',
    title: 'Order of service',
    kind: 'slides',
    sections: [
      {
        id: 'sec',
        label: 'Main',
        short: 'M',
        slides: [
          {
            id: 'sl',
            objects: [
              {
                id: 'table',
                type: 'shape',
                box: { x: 120, y: 160, w: 1320, h: 410, rotation: 0 },
                shape: 'rect',
                opacity: 1,
                radius: 0,
                table,
                ...(locked ? { locked: true } : {}),
              },
            ],
          },
        ],
      },
    ],
  });
const table = () => useEditor.getState().draft!.sections[0]!.slides[0]!.objects[0] as ShapeObject;
const tab = (shiftKey = false, readOnly = false, tabRow = true) =>
  tableKey({ key: 'Tab', shiftKey }, table(), readOnly, { tabRow });
const open = (t = m9Table(), locked = false) => {
  openPresentation(deck(t, locked));
  useEditor.setState({ slideId: 'sl' });
};

describe('Tab in the last selected cell', () => {
  beforeEach(() => open());
  it('adds a row and selects its first cell; one undo step removes it', () => {
    const rows = table().table!.rows.length;
    const last = table().table!.cells.length - 1;
    selectCell('table', last);
    expect(tab()).toBe(true);
    expect(table().table!.rows).toHaveLength(rows + 1);
    expect(useEditor.getState().cell).toBe(last + 1);
    undo();
    expect(table().table!.rows).toHaveLength(rows);
  });
  it('Shift+Tab, read-only and off keep 0.15.0 (no row, focus moves on)', () => {
    const rows = table().table!.rows.length;
    const last = table().table!.cells.length - 1;
    selectCell('table', last);
    expect(tab(false, true)).toBe(false);
    expect(tab(false, false, false)).toBe(false);
    expect(table().table!.rows).toHaveLength(rows);
    selectCell('table', 0);
    expect(tab(true)).toBe(false);
  });
  it('a locked table adds no row', () => {
    open(m9Table(), true);
    const rows = table().table!.rows.length;
    selectCell('table', table().table!.cells.length - 1);
    expect(tab()).toBe(false);
    expect(table().table!.rows).toHaveLength(rows);
  });
  it('at TABLE_LIMITS.rows: no row, Tab leaves', () => {
    const t = m9Table();
    const full = {
      ...t,
      rows: Array(TABLE_LIMITS.rows).fill(40),
      cols: [400],
      cells: Array.from({ length: TABLE_LIMITS.rows }, (_, i) => ({ text: String(i) })),
      h: [],
      v: [],
    };
    open(full as never);
    expect(table().table!.rows).toHaveLength(TABLE_LIMITS.rows);
    selectCell('table', TABLE_LIMITS.rows - 1);
    expect(tab()).toBe(false);
    expect(table().table!.rows).toHaveLength(TABLE_LIMITS.rows);
  });
});
