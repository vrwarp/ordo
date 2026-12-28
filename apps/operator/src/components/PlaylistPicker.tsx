import type { Playlist } from '@ordo/domain';
import { useState } from 'react';
import { openContextMenu } from './ContextMenu.tsx';
import { Icon } from './Icons.tsx';
import {
  isPastServiceDate,
  itemCountLabel,
  serviceDateLabel,
  sortPlaylistsUpcoming,
} from '../lib/playlists.ts';

const DUPLICATE_TITLE = 'Duplicate, dated next Sunday';

/**
 * Shared playlist picker used by Playlists (`variant="sidebar"`) and Live (`variant="compact"`).
 * Always sorts upcoming/today's services first and flags past service dates so volunteers don't go live on
 * last week's plan by accident.
 */
export function PlaylistPicker({
  variant,
  playlists,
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
  playlists: readonly Playlist[];
  selectedId?: string;
  liveId?: string;
  /** A service is live: this playlist and no other. */
  locked?: boolean;
  /** A playlist is being made: not another one meanwhile. */
  busy?: boolean;
  onSelect: (id: string) => void;
  /** Sidebar: with the name typed there. Compact: without one, the caller asks. */
  onCreate?: (name?: string) => void;
  /** Opens the services that were run. */
  onPast?: () => void;
  /** Opens what this computer needs to run without the hub. */
  onReady?: () => void;
  onDuplicate?: (p: Playlist) => void;
  onDelete?: (p: Playlist) => void;
  trailing?: React.ReactNode;
}) {
  const [name, setName] = useState('');
  const sorted = sortPlaylistsUpcoming(playlists);
  const current = playlists.find((p) => p.id === selectedId);

  if (variant === 'compact') {
    const lockTitle = locked ? 'End the service first' : undefined;
    return (
      <div className="col" style={{ gap: 4, flex: 1, minWidth: 0 }}>
        <div className="row" style={{ gap: 6, alignItems: 'center', minWidth: 0 }}>
          <select
            className="grow pl-select"
            aria-label="Select service playlist"
            value={current?.id ?? ''}
            disabled={locked}
            title={locked ? 'End the service to choose another playlist' : undefined}
            onChange={(e) => onSelect(e.target.value)}
          >
            {sorted.length === 0 && <option value="">No playlists</option>}
            {sorted.map((p) => (
              <option key={p.id} value={p.id}>
                {p.serviceDate ? `${serviceDateLabel(p.serviceDate)} · ` : ''}
                {p.name}
              </option>
            ))}
          </select>
          {trailing}
        </div>
        <div className="row pl-picker-line" style={{ gap: 6, alignItems: 'center' }}>
          {current && <span className="muted">{itemCountLabel(current.items.length)}</span>}
          {current && !locked && isPastServiceDate(current.serviceDate) && (
            <span
              className="tag amber xs"
              title="This playlist’s service date is in the past"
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
              data-compact-duplicate-playlist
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
              title={lockTitle ?? 'Create playlist'}
              data-compact-new-playlist
            >
              <Icon name="plus" size={11} />
              New
            </button>
          )}
        </div>
      </div>
    );
  }

  // Sidebar variant (PlaylistsView)
  const submitCreate = () => {
    if (!onCreate || busy) return;
    onCreate(name);
    setName('');
  };

  return (
    <div className="side col" style={{ gap: 4 }}>
      <h4>Playlists</h4>
      {onCreate && (
        <div className="row" style={{ marginBottom: 10 }}>
          <input
            className="grow"
            placeholder="New playlist name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && submitCreate()}
          />
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={submitCreate}
            title="Create playlist"
            aria-label="Create playlist"
          >
            <Icon name="plus" size={14} />
          </button>
        </div>
      )}
      {sorted.map((p) => (
        <a
          key={p.id}
          href={`#/playlists/${p.id}`}
          className={p.id === current?.id ? 'active' : ''}
          onClick={(e) => {
            e.preventDefault();
            onSelect(p.id);
          }}
          onContextMenu={(e) => {
            openContextMenu(
              e,
              [
                ...(onDuplicate
                  ? [{ label: 'Duplicate', disabled: busy, onSelect: () => onDuplicate(p) }]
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
              { ariaLabel: `${p.name} playlist actions` },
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
              {p.id !== liveId && isPastServiceDate(p.serviceDate) && ' · past date'}
            </span>
          </span>
        </a>
      ))}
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
