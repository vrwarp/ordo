import type { Plan } from '@ordo/domain';
import type { Folder } from '@ordo/protocol';
import { type ReactNode, useEffect, useState } from 'react';
import { openContextMenu } from './ContextMenu.tsx';
import { Icon } from './Icons.tsx';
import { isPastServiceDate, itemCountLabel, serviceDateLabel, sortPlansUpcoming } from '../lib/plans.ts';
import {
  type Filing,
  type FolderNode,
  folderPath,
  folderTrail,
  planGroups,
  planTree,
} from '../lib/planFolders.ts';

const OPEN_KEY = 'ordo.plans.openFolders';
/** The list is narrow: deeper folders are not indented further. */
const DEEPEST_INDENT = 3;
const DRAGGED = 'application/x-ordo-plan';

/** Which folders are open, remembered on this device. */
function useOpenFolders(): [ReadonlySet<string>, (ids: readonly string[], open: boolean) => void] {
  const [open, setOpen] = useState<ReadonlySet<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem(OPEN_KEY) ?? '[]') as string[]);
    } catch {
      return new Set();
    }
  });
  const set = (ids: readonly string[], on: boolean) =>
    setOpen((was) => {
      if (ids.every((id) => was.has(id) === on)) return was;
      const next = new Set(was);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      try {
        localStorage.setItem(OPEN_KEY, JSON.stringify([...next]));
      } catch {
        /* storage unavailable: it lasts this visit */
      }
      return next;
    });
  return [open, set];
}

const DUPLICATE_TITLE = 'Duplicate, dated next Sunday';

/**
 * Shared plan picker used by Plans (`variant="sidebar"`) and Live (`variant="compact"`).
 * Always sorts upcoming/today's services first and flags past service dates so volunteers don't go live on
 * last week's plan by accident.
 */
export function PlanPicker({
  variant,
  plans,
  folders = [],
  filing,
  selectedId,
  liveId,
  locked,
  busy,
  onSelect,
  onCreate,
  onPast,
  onReady,
  onDuplicate,
  onDelete,
  trailing,
}: {
  variant: 'sidebar' | 'compact';
  plans: readonly Plan[];
  /** The folders they are in: without any the list has no tree. */
  folders?: readonly Folder[];
  /** Sidebar: what can be done with folders. */
  filing?: Filing;
  selectedId?: string;
  liveId?: string;
  /** A service is live: this plan and no other. */
  locked?: boolean;
  /** A plan is being made: not another one meanwhile. */
  busy?: boolean;
  onSelect: (id: string) => void;
  /** Sidebar: with the name typed there. Compact: without one, the caller asks. */
  onCreate?: (name?: string) => void;
  /** Opens the services that were run. */
  onPast?: () => void;
  /** Opens what this computer needs to run without the hub. */
  onReady?: () => void;
  onDuplicate?: (p: Plan) => void;
  onDelete?: (p: Plan) => void;
  trailing?: React.ReactNode;
}) {
  const [name, setName] = useState('');
  const [over, setOver] = useState<string>();
  const sorted = sortPlansUpcoming(plans);
  const current = plans.find((p) => p.id === selectedId);
  const [open, setOpen] = useOpenFolders();
  const trail = folderTrail(folders, current?.folderId)
    .map((f) => f.id)
    .join(' ');
  // The open plan is never in a closed folder: when it is chosen, not each time a folder is closed.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when another one is chosen, or this one is moved
  useEffect(() => {
    if (trail) setOpen(trail.split(' '), true);
  }, [current?.id, trail]);

  if (variant === 'compact') {
    const option = (p: Plan) => (
      <option key={p.id} value={p.id}>
        {p.serviceDate ? `${serviceDateLabel(p.serviceDate)} · ` : ''}
        {p.name}
      </option>
    );
    const lockTitle = locked ? 'End the service first' : undefined;
    return (
      <div className="col" style={{ gap: 4, flex: 1, minWidth: 0 }}>
        <div className="row" style={{ gap: 6, alignItems: 'center', minWidth: 0 }}>
          <select
            className="grow pl-select"
            aria-label="Select service plan"
            value={current?.id ?? ''}
            disabled={locked}
            title={locked ? 'End the service to choose another plan' : undefined}
            onChange={(e) => onSelect(e.target.value)}
          >
            {sorted.length === 0 && <option value="">No plans</option>}
            {folders.length
              ? planGroups(plans, folders).map((g) => (
                  <optgroup key={g.label} label={g.label}>
                    {g.plans.map(option)}
                  </optgroup>
                ))
              : sorted.map(option)}
          </select>
          {trailing}
        </div>
        <div className="row pl-picker-line" style={{ gap: 6, alignItems: 'center' }}>
          {current && <span className="muted">{itemCountLabel(current.items.length)}</span>}
          {current && !locked && isPastServiceDate(current.serviceDate) && (
            <span
              className="tag amber xs"
              title="This plan’s service date is in the past"
              data-past-date-warning
            >
              Past date
            </span>
          )}
          <span className="spacer" />
          {current && onDuplicate && (
            <button
              type="button"
              className="ghost small"
              disabled={busy || locked}
              onClick={() => onDuplicate(current)}
              title={lockTitle ?? DUPLICATE_TITLE}
              data-compact-duplicate-plan
            >
              Duplicate
            </button>
          )}
          {onCreate && (
            <button
              type="button"
              className="ghost small"
              disabled={busy || locked}
              onClick={() => onCreate()}
              title={lockTitle ?? 'Create plan'}
              data-compact-new-plan
            >
              <Icon name="plus" size={11} />
              New
            </button>
          )}
        </div>
      </div>
    );
  }

  // Sidebar variant (PlansView)
  const submitCreate = () => {
    if (!onCreate || busy) return;
    onCreate(name);
    setName('');
  };

  const tree = planTree(plans, folders);
  const indent = (depth: number) =>
    depth ? { marginInlineStart: 14 * Math.min(depth, DEEPEST_INDENT) } : undefined;
  /** What is dropped here goes into this folder (undefined: the top). */
  const dropOn = (to: string | undefined) =>
    filing && {
      'data-drop': over === (to ?? '') || undefined,
      onDragOver: (e: React.DragEvent) => {
        if (!e.dataTransfer.types.includes(DRAGGED)) return;
        e.preventDefault();
        setOver(to ?? '');
      },
      onDragLeave: () => setOver(undefined),
      onDrop: (e: React.DragEvent) => {
        setOver(undefined);
        const [kind, id] = e.dataTransfer.getData(DRAGGED).split(' ');
        const plan = kind === 'plan' && plans.find((p) => p.id === id);
        const folder = kind === 'folder' && folders.find((f) => f.id === id);
        if (!plan && !folder) return;
        e.preventDefault();
        if (plan) filing.move({ plan }, to);
        else if (folder && folder.id !== to) filing.move({ folder }, to);
      },
    };
  const row = (p: Plan, depth = 0, where = '') => (
    <a
      key={p.id}
      style={indent(depth)}
      draggable={!!filing && folders.length > 0}
      onDragStart={(e) => e.dataTransfer.setData(DRAGGED, `plan ${p.id}`)}
      href={`#/plans/${p.id}`}
      className={p.id === current?.id ? 'active' : ''}
      onClick={(e) => {
        e.preventDefault();
        onSelect(p.id);
      }}
      onContextMenu={(e) => {
        openContextMenu(
          e,
          [
            ...(onDuplicate ? [{ label: 'Duplicate', disabled: busy, onSelect: () => onDuplicate(p) }] : []),
            ...(filing && folders.length
              ? [{ label: 'Move to folder…', onSelect: () => filing.ask({ plan: p }) }]
              : []),
            ...(onDelete
              ? [
                  { kind: 'separator' as const },
                  {
                    label: 'Delete…',
                    danger: true,
                    disabled: p.id === liveId,
                    onSelect: () => onDelete(p),
                  },
                ]
              : []),
          ],
          { ariaLabel: `${p.name} plan actions` },
        );
      }}
    >
      <span className="col grow" style={{ gap: 2, minWidth: 0 }}>
        <span className="row" style={{ gap: 5, alignItems: 'center' }}>
          {p.id === liveId && (
            <span className="dot sm red" role="img" aria-label="Live now" title="Live now" />
          )}
          <span className="ellipsis">{p.name}</span>
        </span>
        <span className="muted small">
          {p.serviceDate ? serviceDateLabel(p.serviceDate) : 'No date'} · {itemCountLabel(p.items.length)}
          {p.id !== liveId && !depth && isPastServiceDate(p.serviceDate) && ' · past date'}
        </span>
        {where && (
          <span className="muted small row pl-where" title={where}>
            <Icon name="folder" size={11} />
            <span className="ellipsis">{where}</span>
          </span>
        )}
      </span>
    </a>
  );
  const folderRow = (n: FolderNode): ReactNode => {
    const { folder: f } = n;
    const isOpen = open.has(f.id);
    // Those to come are above the tree: a folder of only them would look empty by mistake.
    const above = n.count - countIn(n);
    return (
      <div key={f.id} role="group" aria-label={f.name} className="pl-folder-group">
        <button
          type="button"
          className="link pl-folder"
          style={indent(n.depth)}
          aria-expanded={isOpen}
          title={folderPath(folders, f.id)}
          data-plan-folder={f.name}
          draggable={!!filing}
          onDragStart={(e) => e.dataTransfer.setData(DRAGGED, `folder ${f.id}`)}
          {...dropOn(f.id)}
          onClick={() => setOpen([f.id], !isOpen)}
          onContextMenu={(e) => {
            if (!filing) return;
            openContextMenu(
              e,
              [
                { label: 'New folder inside…', onSelect: () => filing.create(f.id) },
                { label: 'Rename…', onSelect: () => filing.rename(f) },
                { label: 'Move to folder…', onSelect: () => filing.ask({ folder: f }) },
                { kind: 'separator' },
                { label: 'Delete…', danger: true, onSelect: () => filing.remove(f) },
              ],
              { ariaLabel: `${f.name} folder actions` },
            );
          }}
        >
          <Icon name={isOpen ? 'chevronDown' : 'chevronRight'} size={12} />
          <Icon name="folder" size={13} />
          <span className="ellipsis grow">{f.name}</span>
          <span className="muted small">{n.count}</span>
        </button>
        {isOpen && n.folders.map(folderRow)}
        {isOpen && n.plans.map((p) => row(p, n.depth + 1))}
        {isOpen && !n.folders.length && !n.plans.length && (
          <div className="muted small pl-empty" style={indent(n.depth + 1)}>
            {above ? 'Its services are still to come: they are at the top.' : 'Empty'}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="side col" style={{ gap: 4 }}>
      <h4>Plans</h4>
      {onCreate && (
        <div className="row" style={{ marginBottom: 10 }}>
          <input
            className="grow"
            placeholder="New plan name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && submitCreate()}
          />
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={submitCreate}
            title="Create plan"
            aria-label="Create plan"
          >
            <Icon name="plus" size={14} />
          </button>
        </div>
      )}
      {folders.length === 0 ? (
        sorted.map((p) => row(p))
      ) : (
        <>
          {tree.upcoming.map((p) => row(p, 0, folderPath(folders, p.folderId)))}
          <h4 className="pl-folders" {...dropOn(undefined)}>
            Folders
          </h4>
          {tree.folders.map(folderRow)}
          {tree.top.map((p) => row(p))}
        </>
      )}
      {filing && (
        <button
          type="button"
          className="ghost small"
          style={{ marginTop: 8 }}
          onClick={() => filing.create()}
        >
          <Icon name="folder" size={12} /> New folder…
        </button>
      )}
      {onPast && (
        <button type="button" className="ghost small" style={{ marginTop: 8 }} onClick={onPast}>
          <Icon name="clock" size={12} /> Past services…
        </button>
      )}
      {onReady && (
        <button
          type="button"
          className="ghost small"
          style={{ marginTop: 4 }}
          data-open-ready
          onClick={onReady}
        >
          <Icon name="check" size={12} /> Run without the hub…
        </button>
      )}
    </div>
  );
}

/** The plans listed inside a folder and those in it. */
const countIn = (n: FolderNode): number => n.plans.length + n.folders.reduce((k, f) => k + countIn(f), 0);
