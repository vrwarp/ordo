/** 0.18 ET2: row and column handles (TABLE_HANDLES_ON): letters, numbers and the handle menu model. */
import { m9Table } from '@ordo/domain/m9.test-util.ts';
import { describe, expect, it } from 'vitest';
import { columnLetter, handleCommands } from '../src/views/editor/tableCommands.ts';

describe('handles', () => {
  it('column letters A..Z, AA.. like a spreadsheet', () => {
    expect([0, 1, 2, 25, 26, 27, 51, 52, 701, 702].map(columnLetter)).toEqual([
      'A',
      'B',
      'C',
      'Z',
      'AA',
      'AB',
      'AZ',
      'BA',
      'ZZ',
      'AAA',
    ]);
  });
  it('a column handle: Insert left/right, Delete column; no Distribute for one', () => {
    const e = handleCommands(m9Table(), 'col', 0, 0);
    expect(e.map((x) => (x.kind === 'delete' ? x.entry.label : x.label))).toEqual([
      'Insert left',
      'Insert right',
      'Delete column',
    ]);
  });
  it('two columns: Distribute columns, Delete 2 columns', () => {
    const e = handleCommands(m9Table(), 'col', 0, 1);
    expect(e.map((x) => (x.kind === 'delete' ? x.entry.label : x.label))).toContain('Distribute columns');
    // Whole columns A..B cross merged cells reaching D (Benediction spans B..D): the range grows to every
    // column, which may not all go.
    expect(e.find((x) => x.kind === 'delete')).toMatchObject({
      entry: { label: 'Delete 4 columns', lines: [0, 3], enabled: false },
    });
  });
  it('a row handle: Insert above/below, Delete row', () => {
    const e = handleCommands(m9Table(), 'row', 4, 4);
    expect(e.map((x) => (x.kind === 'delete' ? x.entry.label : x.label))).toEqual([
      'Insert above',
      'Insert below',
      'Delete row',
    ]);
  });
});

describe('the overlay with handles', async () => {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { TableCanvasOverlay, handleMenuEntries } = await import(
    '../src/views/editor/TableCanvasOverlay.tsx'
  );
  const { placeCells } = await import('@ordo/domain');
  const grid = () => {
    const t = m9Table();
    return { ...t, cells: t.cells.map((c) => ({ text: c.text })) };
  };
  const o = {
    id: 'tb',
    type: 'shape',
    box: { x: 0, y: 0, w: 1320, h: 410, rotation: 0 },
    shape: 'rect',
    opacity: 1,
    radius: 0,
    table: grid(),
  } as never;
  const layout = {
    colX: [0, 180, 600, 1020, 1320],
    rowY: [0, 70, 160, 250, 340, 410],
    width: 1320,
    height: 410,
  } as never;
  const html = (handles: boolean, coarse = false) =>
    renderToStaticMarkup(createElement(TableCanvasOverlay, { o, layout, scale: 0.5, handles, coarse }));
  it('letters the columns and numbers the rows; off, the grip dots', () => {
    const on = html(true);
    for (const l of ['Column A', 'Column B', 'Column C', 'Column D', 'Row 1', 'Row 5'])
      expect(on).toContain(l);
    expect(on).not.toContain('⠿');
    const off = html(false);
    expect(off).toContain('⠿');
    expect(off).not.toContain('Column A');
  });
  it('under a finger: the coarse (44 px) handles and edge buttons', () => {
    const h = html(true, true);
    expect(h).toContain('tbl-handle coarse');
    expect(h).toContain('tbl-append-row coarse');
  });
  it('the handle menu: Insert left/right, Delete column', () => {
    expect(placeCells((o as { table: never }).table).C).toBe(4);
    const labels = handleMenuEntries(o, 'col', 3, 3).map((e) => ('label' in e ? e.label : ''));
    expect(labels).toEqual(['Insert left', 'Insert right', 'Delete column']);
  });
});
