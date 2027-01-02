import type { ChartData, Rgba, ShapeObject, SlideObject } from '@ordo/domain';
import { type ClipboardEvent, memo, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { confirmDialog } from '../../components/Confirm.tsx';
import { ColorPill } from '../../components/ColorPicker.tsx';
import { Icon } from '../../components/Icons.tsx';
import { change, openChartGrid } from './editorStore.ts';
import { useEditorOptions } from './editorTools.ts';
import { createGridBatch } from './gridBatch.ts';
import type { GalleryProps } from './InsertGalleries.tsx';
import { GRID_KEYS, gridMove } from './InsertPopover.tsx';
import { lockedWrite } from './lockedWrite.ts';
import type { ObjectSectionContext } from './objectSections.ts';
import { updateObject } from './ops.ts';
import {
  addCategory,
  addSeries,
  CHART_GRID,
  CHART_KIND_LABELS,
  CHART_KINDS,
  type ChartColours,
  type ChartGrid,
  type ChartKind,
  chartElements,
  chartKindOf,
  gridLimits,
  gridOf,
  newChart,
  numberOf,
  parsePaste,
  pasteGrid,
  progressDrops,
  withElements,
  withGrid,
  withKind,
  withoutCategory,
  withoutSeries,
  hasPrefix,
  hasProgressLook,
  withPrefix,
  progressPrefixOf,
  withProgressLook,
  PROGRESS_SHADOW,
} from './ops/chart.ts';
import { chartMade, namesTooSmall } from './ops/chartFit.ts';
import { colourRows, withRowColor } from './ops/chartColours.ts';
// What its charts take with them when the deck or a slide changes.
import './ops/chartTheme.ts';
import { PROGRESS_LOOK_ON } from '@ordo/domain/progressLook.ts';

/*
 * Track K (design-editor-tools §3.6, spec-K D6): the chart gallery behind the Chart insert entry (Column, Bar, Line,
 * Pie, Progress: a tile inserts a chart with sample data and opens its data grid), the Object panel's Chart
 * section (type tiles that keep the data, the elements' checkboxes, the title, Edit data) and the data grid (a dock at
 * the bottom of the editor on a laptop, a full sheet on a phone-sized or coarse screen: type or paste from a
 * spreadsheet, add or remove rows and series, within `CHART_GRID`). Every write is one step of the editor's history,
 * read against the live lock at the moment it runs (`lockedWrite`), merged per cell while typing.
 */

const DEFAULT_COLOURS: ChartColours = {
  fill: { r: 40, g: 90, b: 200, a: 1 },
  ink: { r: 255, g: 255, b: 255, a: 1 },
};

/** A small picture of each kind for its tile. */
function KindIcon({ kind }: { kind: ChartKind }) {
  const c = 'currentColor';
  return (
    <svg width="32" height="28" viewBox="0 0 32 28" aria-hidden="true">
      {kind === 'column' && (
        <>
          <rect x="4" y="14" width="6" height="12" fill={c} />
          <rect x="13" y="6" width="6" height="20" fill={c} />
          <rect x="22" y="10" width="6" height="16" fill={c} />
        </>
      )}
      {kind === 'bar' && (
        <>
          <rect x="3" y="3" width="16" height="6" fill={c} />
          <rect x="3" y="11" width="26" height="6" fill={c} />
          <rect x="3" y="19" width="20" height="6" fill={c} />
        </>
      )}
      {kind === 'line' && <polyline points="3,22 11,12 19,16 29,5" fill="none" stroke={c} strokeWidth="3" />}
      {kind === 'pie' && (
        <>
          <circle cx="16" cy="14" r="11" fill="none" stroke={c} strokeWidth="2" />
          <path d="M16 14 L16 3 A11 11 0 0 1 26.5 17 Z" fill={c} />
        </>
      )}
      {kind === 'progress' && (
        <>
          <rect x="2" y="10" width="28" height="9" rx="4" fill="none" stroke={c} strokeWidth="2" />
          <rect x="2" y="10" width="12" height="9" rx="4" fill={c} />
        </>
      )}
    </svg>
  );
}

/** A number typed in a field: finite, 0 to 1e12, else undefined. */
function amountOf(s: string): number | undefined {
  const v = Number(String(s).replace(/[,\s]/g, '').slice(0, 20));
  return Number.isFinite(v) && v >= 0 && v <= 1e12 ? v : undefined;
}

/**
 * 0.18 ET7: the progress chart's form (the shape bar's fields and defaults, ShapeTools ProgressGallery): Title, Goal, Raised
 * and the characters before the numbers, then Insert.
 */
export function ProgressForm({
  onInsert,
}: {
  onInsert(f: { title: string; goal: number; raised: number; prefix: string }): void;
}) {
  const [title, setTitle] = useState('');
  const [goal, setGoal] = useState('100000');
  const [raised, setRaised] = useState('40000');
  const [prefix, setPrefix] = useState('$');
  const g = amountOf(goal);
  const r = amountOf(raised);
  const why =
    g === undefined || g <= 0 ? 'Enter a goal above 0.' : r === undefined ? 'Enter the amount raised.' : '';
  return (
    <form
      className="ins-gallery prog-gallery"
      data-gallery="progress-chart"
      onSubmit={(e) => {
        e.preventDefault();
        if (!why && g !== undefined && r !== undefined) onInsert({ title, goal: g, raised: r, prefix });
      }}
    >
      <label className="prog-field">
        <span>Title</span>
        <input
          value={title}
          maxLength={200}
          placeholder="Optional"
          onChange={(e) => setTitle(e.target.value)}
        />
      </label>
      <label className="prog-field">
        <span>Goal</span>
        <input inputMode="decimal" value={goal} maxLength={20} onChange={(e) => setGoal(e.target.value)} />
      </label>
      <label className="prog-field">
        <span>Raised</span>
        <input
          inputMode="decimal"
          value={raised}
          maxLength={20}
          onChange={(e) => setRaised(e.target.value)}
        />
      </label>
      <label className="prog-field">
        <span>Before numbers</span>
        <input value={prefix} maxLength={8} onChange={(e) => setPrefix(e.target.value)} />
      </label>
      <span className="muted small" role="status">
        {why || 'A progress chart. Change Goal and Raised later with Edit data.'}
      </span>
      <button type="submit" className="small primary" disabled={!!why}>
        Insert progress chart
      </button>
    </form>
  );
}

/** The Chart insert gallery: one tile a kind; a tap or Enter inserts (closes after one insert, P3). */
export function ChartGallery({ theme, colours, onInsert, tools }: GalleryProps) {
  const [at, setAt] = useState(0);
  const tiles = useRef<(HTMLButtonElement | null)[]>([]);
  const done = useRef(false);
  // 0.18 ET7 (`PROGRESS_CHART_ONLY_ON`): the Progress tile asks Goal / Raised / Prefix first.
  const [asking, setAsking] = useState(false);
  if (asking)
    return (
      <ProgressForm
        onInsert={(f) => {
          if (done.current) return;
          done.current = true;
          const c = colours ? { fill: colours.fill, ink: colours.ink } : DEFAULT_COLOURS;
          onInsert([
            newChart('progress', c, theme.textBoxDefaults.fontFamily || theme.text.fontFamily, {
              ...f,
              // Over a picture or video, a shadow (only where this build draws a chart's shadow).
              ...(PROGRESS_LOOK_ON && colours?.shadow ? { shadow: colours.shadow } : {}),
            }),
          ]);
        }}
      />
    );
  const insert = (kind: ChartKind) => {
    if (kind === 'progress' && tools?.progressChartOnly) {
      setAsking(true);
      return;
    }
    if (done.current) return;
    done.current = true;
    const c = colours ? { fill: colours.fill, ink: colours.ink } : DEFAULT_COLOURS;
    onInsert([newChart(kind, c, theme.textBoxDefaults.fontFamily || theme.text.fontFamily)]);
  };
  return (
    <div className="ins-gallery" data-gallery="chart">
      <div
        className="ins-shape-grid chart-kinds"
        role="grid"
        aria-label="Charts"
        onKeyDown={(e) => {
          if (!GRID_KEYS.has(e.key)) return;
          e.preventDefault();
          const next = gridMove(at, e.key, CHART_KINDS.length, CHART_KINDS.length);
          setAt(next);
          tiles.current[next]?.focus();
        }}
      >
        <div role="row" className="ins-shape-row">
          {CHART_KINDS.map((kind, i) => (
            <button
              key={kind}
              ref={(el) => {
                tiles.current[i] = el;
              }}
              type="button"
              role="gridcell"
              tabIndex={i === at ? 0 : -1}
              className="ins-shape-tile"
              data-chart={kind}
              aria-label={CHART_KIND_LABELS[kind]}
              onFocus={() => setAt(i)}
              onClick={() => insert(kind)}
            >
              <KindIcon kind={kind} />
              <span>{CHART_KIND_LABELS[kind]}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

const chartOf = (o: SlideObject): ChartData | undefined => (o.type === 'shape' ? o.chart : undefined);
const withChart =
  (fn: (d: ChartData) => ChartData) =>
  (x: SlideObject): SlideObject =>
    x.type === 'shape' && x.chart ? { ...x, chart: fn(x.chart) } : x;

/** The colours a type switch gives a chart it did not have enough of: its own first fill and text colour. */
function coloursOf(d: ChartData): ChartColours {
  return {
    fill: d.fills[d.groups[0]?.series[0]?.fill ?? 0]?.color ?? DEFAULT_COLOURS.fill,
    ink: d.texts[0]?.color ?? DEFAULT_COLOURS.ink,
  };
}

/** The Object panel's Chart section (in place of the shape fields, for a chart shape, with `CHART_ON`). */
export function ChartSection(c: ObjectSectionContext) {
  const d = chartOf(c.o);
  if (!d) return null;
  const id = c.o.id;
  const kind = chartKindOf(d);
  const el = chartElements(d);
  const set = (fn: (d: ChartData) => ChartData, key?: string) => c.set(withChart(fn), key);
  const pickKind = async (k: ChartKind) => {
    if (k === kind) return;
    if (
      k === 'progress' &&
      progressDrops(d) &&
      !(await confirmDialog(
        'Change to Progress',
        'A progress chart shows two numbers: the first two in the first row. All other data in this chart will be removed.',
        'Change to Progress',
      ))
    )
      return;
    set((x) => withProgressLook(withKind(x, k, coloursOf(x))));
  };
  return (
    <fieldset
      className="chart-section"
      disabled={c.readOnly}
      style={{ border: 0, margin: 0, padding: '8px 0 12px' }}
    >
      <button
        type="button"
        className="small primary"
        data-chart-action="data"
        onClick={() => openChartGrid(id)}
      >
        Edit data
      </button>
      <div className="chart-type-row" role="group" aria-label="Chart type">
        {CHART_KINDS.map((k) => (
          <button
            key={k}
            type="button"
            className={`chart-type${kind === k ? ' on' : ''}`}
            aria-pressed={kind === k}
            data-chart-type={k}
            title={CHART_KIND_LABELS[k]}
            onClick={() => void pickKind(k)}
          >
            <KindIcon kind={k} />
            <span>{CHART_KIND_LABELS[k]}</span>
          </button>
        ))}
      </div>
      <div className="chart-elements" role="group" aria-label="Chart elements">
        {(
          [
            ['title', 'Title'],
            ['legend', 'Legend'],
            ['labels', 'Data labels'],
          ] as const
        ).map(([k, label]) => (
          <label key={k} className="chart-check">
            <input
              type="checkbox"
              checked={el[k]}
              data-chart-element={k}
              onChange={(e) => set((x) => withElements(x, { [k]: e.target.checked }))}
            />
            <span>{label}</span>
          </label>
        ))}
      </div>
      {d.title && (
        <label className="chart-title-field">
          <span className="small muted">Title</span>
          <input
            value={d.title.text}
            maxLength={200}
            onChange={(e) => {
              const text = e.target.value;
              set(
                (x) =>
                  x.title ? { ...x, title: { ...x.title, text, runs: undefined, paras: undefined } } : x,
                `chart:${id}:title`,
              );
            }}
          />
        </label>
      )}
      {chartMade(c.o) && namesTooSmall(d) && (
        <p className="muted small chart-names" role="status" data-chart-names>
          Too many names to read from far away. {kind === 'bar' ? 'Try fewer rows.' : 'Try a bar chart.'}
        </p>
      )}
      <ChartColors c={c} d={d} />
      {hasPrefix(d) && <ProgressLookFields c={c} d={d} />}
    </fieldset>
  );
}

/** A colour for each series, or for each slice of a pie, with the way back to the one the chart gives it. */
function ChartColors({ c, d }: { c: ObjectSectionContext; d: ChartData }) {
  const rows = colourRows(d);
  const set = (i: number, color: Rgba | undefined) =>
    c.set(
      withChart((x) => withRowColor(x, i, color)),
      color && `chart:${c.o.id}:color:${i}`,
    );
  return (
    <div className="chart-colors" role="group" aria-label="Chart colors" data-chart-colors="">
      <span className="small muted">Colors</span>
      <ul>
        {rows.map((r, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: a series or slice is its place
          <li key={i}>
            <ColorPill
              value={r.color}
              alpha={false}
              swatchOnly
              disabled={c.readOnly}
              ariaLabel={`Color of ${r.name}`}
              onChange={(color) => set(i, color)}
            />
            <span className="ellipsis grow" title={r.name}>
              {r.name}
            </span>
            {r.chosen && (
              <button
                type="button"
                className="small ghost"
                aria-label={`Automatic color for ${r.name}`}
                title="Go back to the color the chart gives it"
                onClick={() => set(i, undefined)}
              >
                Automatic
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * 0.18 ET6: a progress chart's Prefix (written into its label format) and, while `PROGRESS_LOOK_ON`, its Shadow (the
 * chart shape's own `shadow`, never stored by a build that would not draw it). Goal and Raised are the data grid's.
 */
function ProgressLookFields({ c, d }: { c: ObjectSectionContext; d: ChartData }) {
  const id = c.o.id;
  const shadowed = c.o.type === 'shape' && !!c.o.shadow;
  return (
    <div className="col" style={{ gap: 6 }} data-progress-look="">
      <label className="chart-title-field">
        <span className="small muted">Before numbers</span>
        <input
          value={progressPrefixOf(d)}
          maxLength={8}
          aria-label="Before numbers"
          onChange={(e) => {
            const prefix = e.target.value;
            c.set(
              withChart((x) => withPrefix(x, prefix)),
              `chart:${id}:prefix`,
            );
          }}
        />
      </label>
      {PROGRESS_LOOK_ON && hasProgressLook(d) && (
        <label className="chart-check">
          <input
            type="checkbox"
            checked={shadowed}
            data-chart-element="shadow"
            onChange={(e) =>
              c.set((o) => {
                if (o.type !== 'shape') return o;
                if (!e.target.checked) {
                  const { shadow: _gone, ...rest } = o;
                  return rest as typeof o;
                }
                return { ...o, shadow: PROGRESS_SHADOW };
              })
            }
          />
          <span>Shadow</span>
        </label>
      )}
    </div>
  );
}

type Cell = { row: number; col: number };

/** What a grid cell calls back (one stable object a grid, reading the grid as it is now). */
interface CellHandlers {
  focus(r: number, c: number): void;
  blur(r: number, c: number): void;
  edit(r: number, c: number, value: string): void;
}

/**
 * One field of the data grid. Memoised with stable handlers (§4.10, d2-UX): typing in a cell re-renders that cell,
 * not the grid's other fields (24 x 8 and their headers re-rendered on every keystroke before).
 */
const GridInput = memo(function GridInput(props: {
  r: number;
  c: number;
  value: string;
  label: string;
  numeric: boolean;
  maxLength: number;
  disabled: boolean;
  h: CellHandlers;
}) {
  const { r, c, h } = props;
  return (
    <input
      value={props.value}
      aria-label={props.label}
      data-cell={`${r}:${c}`}
      inputMode={props.numeric ? 'decimal' : undefined}
      maxLength={props.maxLength}
      disabled={props.disabled}
      className={props.numeric ? 'num' : undefined}
      onFocus={() => h.focus(r, c)}
      onBlur={() => h.blur(r, c)}
      onChange={(e) => h.edit(r, c, e.target.value)}
    />
  );
});

/**
 * The data grid of chart `o`: first column the categories, header row the series. Type or paste (a spreadsheet's copy:
 * tab- or comma-separated) at any cell; "Add row", "Add series" and the remove buttons grow and shrink it, within `CHART_GRID`.
 */
export function ChartDataGrid({
  slideId,
  o,
  readOnly,
  onClose,
  docked,
}: {
  slideId: string;
  o: ShapeObject;
  readOnly: boolean;
  onClose(): void;
  /** 0.18 ET5 (`CHART_DOCK_ON`): drawn inside the editor's dock (chartGrid.tsx), not floating. */
  docked?: boolean;
}) {
  const d = o.chart!;
  const grid = gridOf(d);
  const [text, setText] = useState<Record<string, string>>({});
  const [note, setNote] = useState('');
  const focused = useRef<Cell>({ row: 1, col: 1 });
  const write = (fn: (d: ChartData) => ChartData, key?: string) =>
    lockedWrite(() => change((p) => updateObject(p, slideId, o.id, withChart(fn)), key));
  const setGrid = (g: ChartGrid, key?: string) => write((x) => withGrid(x, g), key);
  const cellKey = (r: number, c: number) => `${r}:${c}`;
  const shown = (r: number, c: number, v: string) => text[cellKey(r, c)] ?? v;
  // ed1 EP-2 (GRID_BATCH_ON, read from EDIT_LAYER_ON before close-016 ed2-rebuild): typing writes the store once a
  // frame (gridBatch.ts); off, once a keystroke (0.15.0).
  const batched = useEditorOptions().gridBatch;
  const setGridNow = useRef(setGrid);
  setGridNow.current = setGrid;
  const batch = useMemo(() => createGridBatch((g, key) => setGridNow.current(g, key)), []);
  useEffect(() => () => batch.dispose(), [batch]);
  const edit = (r: number, c: number, value: string) => {
    setText((t) => ({ ...t, [cellKey(r, c)]: value }));
    const from = batched ? batch.base(grid) : grid;
    const g: ChartGrid = {
      categories: [...from.categories],
      series: from.series.map((s) => ({ ...s, values: [...s.values] })),
    };
    if (r === 0) g.series[c - 1]!.name = value;
    else if (c === 0) g.categories[r - 1] = value;
    else g.series[c - 1]!.values[r - 1] = numberOf(value);
    if (batched) batch.push(g, `chart:${o.id}:cell:${r}:${c}`);
    else setGrid(g, `chart:${o.id}:cell:${r}:${c}`);
  };
  const blur = (r: number, c: number) =>
    setText((t) => {
      if (batched) batch.flush();
      const { [cellKey(r, c)]: _gone, ...rest } = t;
      return rest;
    });
  const onPaste = (e: ClipboardEvent<HTMLDivElement>) => {
    const raw = e.clipboardData.getData('text/plain');
    if (readOnly || (!raw.includes('\t') && !raw.includes('\n'))) return;
    e.preventDefault();
    const r = pasteGrid(grid, focused.current, parsePaste(raw));
    setText({});
    setGrid(r.grid);
    const fit = gridLimits(grid);
    setNote(
      r.cut
        ? `Only ${fit.categories} rows and ${fit.series} series fit in a chart; the rest was left out.`
        : 'Pasted',
    );
  };
  // The cells' handlers: one object for the grid's life, calling this render's functions (the grid as it is now).
  const now = useRef({ edit, blur });
  now.current = { edit, blur };
  const handlers = useRef<CellHandlers>({
    focus: (r, c) => {
      focused.current = { row: r, col: c };
    },
    blur: (r, c) => now.current.blur(r, c),
    edit: (r, c, value) => now.current.edit(r, c, value),
  }).current;
  // Deepen 1: a progress chart in the look writes its one row label itself (the goal text of "$X of $Y"): not typed.
  const lookRow = hasProgressLook(d);
  const input = (r: number, c: number, value: string, label: string, numeric: boolean): ReactNode => (
    <GridInput
      r={r}
      c={c}
      value={shown(r, c, value)}
      label={label}
      numeric={numeric}
      maxLength={Math.max(CHART_GRID.label, value.length)}
      disabled={readOnly || (lookRow && c === 0 && r > 0)}
      h={handlers}
    />
  );
  return (
    <div
      className={docked ? 'chart-data-dock docked' : 'chart-data-dock'}
      role="dialog"
      // Non-modal (review finding ux-1): the canvas keeps undo, save, delete and its other shortcuts while the dock
      // is open (editorKeys.ts), as with Find & replace; Escape closes it (P7).
      data-nonmodal=""
      aria-modal="false"
      aria-label="Chart data"
      data-chart-data={o.id}
      onPaste={onPaste}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <div className="row chart-data-head">
        <strong>Chart data</strong>
        <span className="small muted" role="status">
          {note || 'Type or paste from a spreadsheet.'}
        </span>
        <span style={{ flex: 1 }} />
        <button
          type="button"
          className="small"
          disabled={readOnly || grid.categories.length >= CHART_GRID.categories}
          onClick={() => setGrid(addCategory(grid))}
        >
          <Icon name="plus" size={12} /> Add row
        </button>
        <button
          type="button"
          className="small"
          disabled={readOnly || grid.series.length >= CHART_GRID.series}
          onClick={() => setGrid(addSeries(grid))}
        >
          <Icon name="plus" size={12} /> Add series
        </button>
        <button type="button" className="small primary" onClick={onClose}>
          Done
        </button>
      </div>
      <div className="chart-data-scroll">
        <table className="chart-data">
          <thead>
            <tr>
              <th />
              {grid.series.map((s, j) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: a grid column is its position
                <th key={j}>
                  <div className="chart-data-cellrow">
                    {input(0, j + 1, s.name, `Series ${j + 1} name`, false)}
                    <button
                      type="button"
                      className="small ghost"
                      aria-label={`Remove series ${j + 1}`}
                      disabled={readOnly || grid.series.length <= 1}
                      onClick={() => write((x) => withoutSeries(x, j))}
                    >
                      <Icon name="close" size={12} />
                    </button>
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {grid.categories.map((cat, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: a grid row is its position
              <tr key={i}>
                <th>
                  <div className="chart-data-cellrow">
                    <button
                      type="button"
                      className="small ghost"
                      aria-label={`Remove row ${i + 1}`}
                      disabled={readOnly || grid.categories.length <= 1}
                      onClick={() => write((x) => withoutCategory(x, i))}
                    >
                      <Icon name="close" size={12} />
                    </button>
                    {input(i + 1, 0, cat, `Row ${i + 1} label`, false)}
                  </div>
                </th>
                {grid.series.map((s, j) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: a grid cell is its position
                  <td key={j}>
                    {input(
                      i + 1,
                      j + 1,
                      s.values[i] === null || s.values[i] === undefined ? '' : String(s.values[i]),
                      `${s.name || `Series ${j + 1}`}, row ${i + 1}`,
                      true,
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
