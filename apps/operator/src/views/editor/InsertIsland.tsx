import type { SlideObject, Theme } from '@ordo/domain';
import { Fragment, useLayoutEffect, useRef, useState } from 'react';
import { Icon, type IconName } from '../../components/Icons.tsx';
import type { EditorTools } from './editorTools.ts';
import { InsertPanel } from './InsertPanel.tsx';
import { type InsertColours, lastLine, type LineTile } from './shapeInsert.ts';
import { stopDraw, toolKind, useDraw } from './drawTool.ts';
import { InsertPopover } from './InsertPopover.tsx';
import { FILE_FORM_INSERT_REASON, type InsertKindId, insertEntries, islandFold } from './insertKinds.ts';

/*
 * The desktop insert island with track I on (design-editor-tools §2.2): the registry's entries in order, action
 * entries as one-click buttons (`+ Text`, `+ Picture`, `+ Video`), gallery entries with a caret opening their
 * gallery on the shared InsertPopover, then Background. When the toolbar is too narrow the entries fold into
 * `More…` from the right, one at a time (priority+); `+ Text` and `+ Picture` never fold. The fold is worked out from
 * measured widths (the toolbar's free width is exposed as `data-island-free` for the e2e's step-0 measurement).
 */

/** The width of a gallery's popover (px) where 300 is not it: what its tiles take in one row, or in rows of six. */
const GALLERY_W: Partial<Record<InsertKindId, number>> = { shape: 318, line: 258, table: 216, chart: 426 };

/** The Line button's picture and name: the kind of line it draws. */
const LINE_FACE: Record<LineTile, { name: string; d: string }> = {
  line: { name: 'Line', d: 'M4 16 16 4' },
  arrow: { name: 'Arrow', d: 'M4 16 16 4M10.5 4H16v5.5' },
  doubleArrow: { name: 'Double arrow', d: 'M4 16 16 4M10.5 4H16v5.5M4 10.5V16h5.5' },
  bentConnector3: { name: 'Elbow connector', d: 'M3.5 5H10v10h6.5' },
  curvedConnector3: { name: 'Curved connector', d: 'M3.5 5C13 5 7 15 16.5 15' },
};

const GAP = 4;
const MORE_GUESS = 76;

/**
 * The visible one-line reason the insert entries are off on a slide kept as a file (§2.5; a tooltip never shows on
 * touch). Nothing for the lock (its banner says it) or for no slide.
 */
export function InsertReason({ why }: { why: string | undefined }) {
  if (why !== FILE_FORM_INSERT_REASON) return null;
  return (
    <span className="ed-insert-reason small muted" role="note" data-insert-reason="">
      {why}
    </span>
  );
}

export interface InsertIslandProps {
  readonly tools: EditorTools;
  readonly theme: Theme;
  /** Why every entry is disabled now (lock, no slide, a slide kept as a file), or undefined. */
  readonly blocked: string | undefined;
  /** The fold before the first measurement (tests; server rendering shows every entry). */
  readonly initialFold?: { shown: number; more: boolean };
  /** Background stays usable on a slide kept as a file (it is not a shape); off under the lock or with no slide. */
  readonly backgroundDisabled?: boolean;
  /** `draw`: pressed with a pointer, so a text box is drawn rather than put in. */
  onAction(id: InsertKindId, draw?: boolean): void;
  /** Track S: new shape colours on this slide, read when a gallery opens. */
  readonly colours?: () => InsertColours | undefined;
  onInsert(objects: SlideObject[], kind: InsertKindId, opts?: { edit?: boolean; draw?: boolean }): void;
  /** Not given: no Background button (Decks has it elsewhere). */
  onBackground?(): void;
  /**
   * Drawn as icons, their labels as names (Decks' toolbar), after the selector: a tool in hand is the pressed one,
   * and Line draws the line used last, its arrow opening the others.
   */
  readonly icons?: boolean;
  /** Only these entries; the rest are in Decks' Insert menu. */
  readonly only?: readonly InsertKindId[];
}

/** The toolbar's pictures where the panel's tile has a plainer one. */
const TOOL_ICON: Partial<Record<InsertKindId, IconName>> = { text: 'textBox' };

export function InsertIsland({
  tools,
  theme,
  blocked,
  initialFold,
  backgroundDisabled,
  onAction,
  colours,
  onInsert,
  onBackground,
  icons,
  only,
}: InsertIslandProps) {
  const entries = insertEntries(tools).filter((k) => !only || only.includes(k.id));
  if (only) entries.sort((a, b) => only.indexOf(a.id) - only.indexOf(b.id));
  const armed = useDraw((s) => toolKind(s.tool));
  // Read each render: picking a line closes its gallery, which renders this again.
  const lineTile = lastLine();
  const [fold, setFold] = useState(initialFold ?? { shown: entries.length, more: false });
  const [open, setOpen] = useState<InsertKindId | 'more' | undefined>();
  const [free, setFree] = useState<number | undefined>();
  const root = useRef<HTMLDivElement>(null);
  const anchors = useRef(new Map<string, HTMLElement>());
  const widths = useRef(new Map<string, number>());
  const anchorRef = useRef<HTMLElement | null>(null);
  const disabled = !!blocked;

  // Measure: each entry's width while shown, and the toolbar's width left for the island. Again when the toolbar or
  // any of its items changes size, an item comes or goes, or the entries shown change; not on every render of the
  // editor (each keystroke or slider step measured the toolbar, a forced layout per frame; §4.10, d2-UX).
  // biome-ignore lint/correctness/useExhaustiveDependencies: the entries follow `tools`; the shown ones the fold
  useLayoutEffect(() => {
    const el = root.current;
    const bar = el?.parentElement;
    if (!el || !bar || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      for (const [id, b] of anchors.current) if (b.isConnected) widths.current.set(id, b.offsetWidth);
      let used = 0;
      let n = 0;
      for (const c of Array.from(bar.children)) {
        if (c === el || c.classList.contains('spacer')) continue;
        used += (c as HTMLElement).offsetWidth;
        n++;
      }
      const cs = getComputedStyle(bar);
      const pad = Number.parseFloat(cs.paddingLeft) + Number.parseFloat(cs.paddingRight);
      const gap = Number.parseFloat(cs.columnGap) || 0;
      const room = bar.clientWidth - pad - used - gap * (n + 2);
      setFree(Math.round(room));
      const bg = widths.current.get('background') ?? 0;
      const more = widths.current.get('more') ?? MORE_GUESS;
      const ws = entries.map(
        (k) =>
          (widths.current.get(k.id) ?? 0) +
          (widths.current.get(`${k.id}-menu`) ?? 0) +
          (widths.current.get(`${k.id}-sep`) ?? 0),
      );
      const select = widths.current.get('select') ?? 0;
      const next = islandFold(ws, room - bg - select - GAP, more, GAP);
      setFold((f) => (f.shown === next.shown && f.more === next.more ? f : next));
    };
    measure();
    const ro = new ResizeObserver(measure);
    const observe = () => {
      ro.disconnect();
      ro.observe(bar);
      for (const c of Array.from(bar.children)) ro.observe(c);
      for (const b of anchors.current.values()) if (b.isConnected) ro.observe(b);
    };
    observe();
    const mo =
      typeof MutationObserver === 'undefined'
        ? undefined
        : new MutationObserver(() => {
            observe();
            measure();
          });
    mo?.observe(bar, { childList: true });
    return () => {
      ro.disconnect();
      mo?.disconnect();
    };
  }, [tools, fold.shown, fold.more, disabled]);

  const shown = entries.slice(0, fold.shown);
  const folded = fold.more;
  const setAnchor = (id: string) => (b: HTMLElement | null) => {
    if (b) anchors.current.set(id, b);
    else anchors.current.delete(id);
  };
  const close = () => setOpen(undefined);
  const openFrom = (id: InsertKindId | 'more') => {
    anchorRef.current = anchors.current.get(`${id}-menu`) ?? anchors.current.get(id) ?? null;
    stopDraw();
    setOpen((v) => (v === id ? undefined : id));
  };
  /** The line used last, drawn (`draw`) or put in. */
  const drawLine = (draw: boolean) => {
    close();
    const id = lastLine();
    void import('./editorToolsModule.ts').then(({ shapeInsert }) =>
      onInsert(shapeInsert(theme, id, colours?.()).objects, 'line', { draw }),
    );
  };
  const panel = (skip: InsertKindId[] | undefined, initial: InsertKindId | undefined) => (
    <InsertPanel
      tools={tools}
      theme={theme}
      skip={skip}
      initial={initial}
      named={!!initial}
      colours={open ? colours?.() : undefined}
      onAction={(id) => {
        close();
        onAction(id);
      }}
      onInsert={(objs, kind, opts) => {
        close();
        onInsert(objs, kind, opts);
      }}
    />
  );

  return (
    <div
      ref={root}
      className="ed-insert-island"
      role="group"
      aria-label="Insert onto slide"
      data-island-free={free}
      title={blocked}
    >
      {icons && (
        <button
          ref={setAnchor('select')}
          type="button"
          className={`small ghost${armed ? '' : ' on'}`}
          data-insert-select=""
          aria-pressed={!armed}
          aria-label="Select"
          title="Select (Esc)"
          onClick={stopDraw}
        >
          <Icon name="pointer" size={18} />
        </button>
      )}
      {shown.map((k) =>
        k.act === 'action' ? (
          <Fragment key={k.id}>
            {/* A picture is chosen, not drawn: apart from the tools. */}
            {icons && k.id === 'image' && <span className="gs-sep" ref={setAnchor('image-sep')} />}
            <button
              ref={setAnchor(k.id)}
              type="button"
              className={`small ghost${armed === k.id ? ' on' : ''}`}
              aria-pressed={k.id === 'text' ? armed === 'text' : undefined}
              data-insert-kind={k.id}
              disabled={disabled}
              onClick={(e) => onAction(k.id, e.detail > 0)}
              aria-label={icons ? k.label : undefined}
              title={blocked ?? k.title}
            >
              {icons ? <Icon name={TOOL_ICON[k.id] ?? k.icon} size={18} /> : k.label}
            </button>
          </Fragment>
        ) : icons && k.id === 'line' ? (
          <Fragment key={k.id}>
            <button
              ref={setAnchor('line')}
              type="button"
              className={`small ghost${armed === 'line' ? ' on' : ''}`}
              data-insert-kind="line"
              disabled={disabled}
              aria-pressed={armed === 'line'}
              aria-label={k.label}
              title={blocked ?? `Draw: ${LINE_FACE[lineTile].name}`}
              data-line-tile={lineTile}
              onClick={(e) => drawLine(e.detail > 0)}
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 20 20"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d={LINE_FACE[lineTile].d} />
              </svg>
            </button>
            <button
              ref={setAnchor('line-menu')}
              type="button"
              className={`small ghost ed-insert-caret${open === 'line' ? ' on' : ''}`}
              disabled={disabled}
              aria-haspopup="dialog"
              aria-expanded={open === 'line'}
              aria-label="Line types"
              title={blocked ?? 'Choose a line or an arrow'}
              onClick={() => openFrom('line')}
            >
              <Icon name="chevronDown" size={12} />
            </button>
          </Fragment>
        ) : (
          <button
            key={k.id}
            ref={setAnchor(k.id)}
            type="button"
            className={`small ghost${open === k.id || armed === k.id ? ' on' : ''}`}
            data-insert-kind={k.id}
            disabled={disabled}
            aria-haspopup="dialog"
            aria-expanded={open === k.id}
            onClick={() => openFrom(k.id)}
            aria-label={icons ? k.label : undefined}
            title={blocked ?? k.title}
          >
            {icons ? <Icon name={TOOL_ICON[k.id] ?? k.icon} size={18} /> : k.label}
            <Icon name="chevronDown" size={12} />
          </button>
        ),
      )}
      {folded && (
        <button
          ref={setAnchor('more')}
          type="button"
          className={`small ghost${open === 'more' ? ' on' : ''}`}
          data-insert-more=""
          disabled={disabled}
          aria-haspopup="dialog"
          aria-expanded={open === 'more'}
          onClick={() => openFrom('more')}
          title={blocked ?? 'More things to insert'}
        >
          More…
        </button>
      )}
      <InsertReason why={blocked} />
      {onBackground && (
        <button
          ref={setAnchor('background')}
          type="button"
          className="small ghost"
          disabled={backgroundDisabled ?? !!blocked}
          onClick={onBackground}
          title="Choose slide background media"
        >
          Background
        </button>
      )}
      <InsertPopover
        anchor={anchorRef}
        open={!!open && !disabled}
        onClose={close}
        label={open === 'more' ? 'Insert' : (entries.find((k) => k.id === open)?.tile ?? 'Insert')}
        width={open === 'more' ? 432 : ((open && GALLERY_W[open]) ?? 300)}
      >
        {open === 'more'
          ? panel(
              // What the island shows beside it is not offered twice.
              shown.map((k) => k.id),
              undefined,
            )
          : open
            ? panel(undefined, open)
            : null}
      </InsertPopover>
    </div>
  );
}
