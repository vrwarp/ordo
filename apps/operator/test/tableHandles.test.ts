/** 0.18 ET2: row and column handles (TABLE_HANDLES_ON): letters, numbers and the handle menu model. */
import { m9Table } from '@ordo/domain/m9.test-util.ts';
import { describe, expect, it } from 'vitest';
import {
  columnLetter,
  handleBand,
  handleCommands,
  gripMove,
  handleTouchDrag,
} from '../src/views/editor/tableCommands.ts';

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
  it("a right-to-left table: Insert left anchors the range's visually leftmost column (the last stored)", () => {
    const plain = { ...m9Table(), cells: Array.from({ length: 20 }, () => ({})), rtl: true };
    const e = handleCommands(plain, 'col', 1, 2);
    const left = e.find((x) => x.kind === 'insert' && x.label === 'Insert left') as { cell: number };
    const right = e.find((x) => x.kind === 'insert' && x.label === 'Insert right') as { cell: number };
    // Row 0's cells 1 and 2: stored column 2 is drawn left of column 1.
    expect([left.cell, right.cell]).toEqual([2, 1]);
    const ltr = handleCommands({ ...plain, rtl: false }, 'col', 1, 2);
    expect(ltr.filter((x) => x.kind === 'insert').map((x) => (x as { cell: number }).cell)).toEqual([1, 2]);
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
    expect(on).not.toMatch(/tbl-grip-dots[^>]*><svg/);
    const off = html(false);
    expect(off).toMatch(/tbl-grip-dots[^>]*><svg/);
    expect(off).not.toContain('Column A');
  });
  it('under a finger: the coarse (44 px) handles and edge buttons', () => {
    const h = html(true, true);
    expect(h).toContain('tbl-handle coarse');
    expect(h).toContain('tbl-append-row coarse');
  });
  it('under a finger every handle is at least 44 px along its row or column (deepen 1: a short row was not)', () => {
    const h = html(true, true);
    // Row 1 is 70 px at scale 0.5 (35 px): its handle 44 px tall, centred on the row.
    const rows = [...h.matchAll(/<button[^>]*tbl-grip-row[^>]*style="top:([\d.-]+)px;height:([\d.]+)px"/g)];
    expect(rows).toHaveLength(5);
    for (const m of rows) expect(Number(m[2])).toBeGreaterThanOrEqual(44);
    expect(Number(rows[0]![1]) + Number(rows[0]![2]) / 2).toBeCloseTo(17.5, 6);
    // Mouse: the band less 2 px each side, as before.
    const fine = [
      ...html(true).matchAll(/<button[^>]*tbl-grip-row[^>]*style="top:([\d.-]+)px;height:([\d.]+)px"/g),
    ];
    expect(fine.map((m) => [Number(m[1]), Number(m[2])])[0]).toEqual([2, 31]);
  });
  it('a right-to-left table: the letters run A, B, C, D across the screen (column 0 is drawn on the right)', () => {
    const rtl = { ...(o as object), table: { ...grid(), rtl: true } } as never;
    const rtlLayout = { ...(layout as object), colX: [1320, 1140, 720, 300, 0] } as never;
    const h = renderToStaticMarkup(
      createElement(TableCanvasOverlay, {
        o: rtl,
        layout: rtlLayout,
        scale: 0.5,
        handles: true,
        coarse: false,
      }),
    );
    const cols = [...h.matchAll(/style="left:([\d.]+)px;width:[\d.]+px"[^>]*aria-label="Column ([A-Z])"/g)]
      .map((m) => [Number(m[1]), m[2]] as const)
      .sort((x, y) => x[0] - y[0])
      .map((m) => m[1]);
    expect(cols).toEqual(['A', 'B', 'C', 'D']);
  });
  it('the handle menu: Insert left/right, Delete column', () => {
    expect(placeCells((o as { table: never }).table).C).toBe(4);
    const labels = handleMenuEntries(o, 'col', 3, 3).map((e) => ('label' in e ? e.label : ''));
    expect(labels).toEqual(['Insert left', 'Insert right', 'Delete column']);
  });
});

describe('handleBand', () => {
  it('mouse: inset 2 px each side, at least 12 px; touch: at least 44 px, centred on the band', () => {
    expect(handleBand(0, 100, false)).toEqual({ start: 2, size: 96 });
    expect(handleBand(0, 10, false)).toEqual({ start: 2, size: 12 });
    expect(handleBand(0, 100, true)).toEqual({ start: 2, size: 96 });
    expect(handleBand(10, 30, true)).toEqual({ start: -2, size: 44 });
    expect(handleBand(30, 10, true)).toEqual({ start: -2, size: 44 });
  });
});

describe('handleTouchDrag', () => {
  it('waits within the slop; past it after the 300 ms long press drags; sooner it is a swipe', () => {
    expect(handleTouchDrag(0, 0)).toBe('wait');
    expect(handleTouchDrag(1000, 10)).toBe('wait');
    expect(handleTouchDrag(299, 11)).toBe('cancel');
    expect(handleTouchDrag(300, 11)).toBe('drag');
    expect(handleTouchDrag(Number.NaN, Number.NaN)).toBe('wait');
  });
});

describe('gripMove: a finger on a grip with TABLE_HANDLES_ON off moves as in 0.15.0 (ed2-3)', () => {
  const press = (touch: boolean) => ({
    axis: 'col' as const,
    startClient: 100,
    moved: false,
    touch,
    press: { x: 100, y: 50, at: 1000 },
  });
  it('off: a finger dragged past 5 px reorders at once, as a mouse (no long press, no swipe)', () => {
    expect(gripMove(press(true), false, 1050, 104, 50)).toBe('wait');
    expect(gripMove(press(true), false, 1050, 106, 50)).toBe('reorder');
    expect(gripMove(press(true), false, 1050, 130, 50)).toBe('reorder');
    expect(gripMove({ ...press(true), swiped: true }, false, 1500, 130, 50)).toBe('reorder');
    expect(gripMove(press(false), false, 1050, 130, 50)).toBe('reorder');
  });
  it('on: a quick finger drag is a swipe; after the long press it reorders; a mouse reorders at once', () => {
    expect(gripMove(press(true), true, 1050, 130, 50)).toBe('swipe');
    expect(gripMove(press(true), true, 1050, 105, 50)).toBe('wait');
    expect(gripMove(press(true), true, 1400, 130, 50)).toBe('reorder');
    expect(gripMove({ ...press(true), swiped: true }, true, 1500, 130, 50)).toBe('wait');
    expect(gripMove(press(false), true, 1050, 130, 50)).toBe('reorder');
    expect(gripMove({ ...press(true), moved: true }, true, 1050, 100, 50)).toBe('reorder');
  });
});
