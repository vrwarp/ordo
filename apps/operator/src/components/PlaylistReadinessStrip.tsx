import type { Media, Playlist, Presentation } from '@ordo/domain';
import type { ReactNode } from 'react';
import type { MissingDeck } from '../lib/leftOut.ts';
import { computePlaylistReadiness } from '../lib/playlists.ts';

/**
 * Unified pre-service readiness summary shown on both Playlists and Live (Preview), with an optional
 * `offlineSlot` for `OfflineControl` so both screens share one readiness surface while keeping this
 * component compact-safe (no live controller imports).
 */
export function PlaylistReadinessStrip({
  playlist,
  presentations,
  media,
  unsavedItems,
  missing,
  compact,
  offlineSlot,
}: {
  playlist: Playlist;
  presentations: readonly Presentation[];
  media: readonly Media[];
  unsavedItems: Record<string, unknown>;
  /** On a hub with accounts: why Booth does not have a deck (state/playlistCheck.ts). */
  missing?: (deck: string) => MissingDeck | undefined;
  compact?: boolean;
  offlineSlot?: ReactNode;
}) {
  const issues = computePlaylistReadiness(playlist, presentations, media, unsavedItems, missing);
  const hasError = issues.some((i) => i.level === 'error');
  const status = issues.length === 0 ? 'ok' : hasError ? 'error' : 'warn';

  if (status === 'ok' && !offlineSlot) {
    return (
      <div
        className="muted"
        style={{
          padding: compact ? '4px 10px' : '4px 2px',
          fontSize: 11.5,
          borderBottom: compact ? '1px solid var(--line)' : undefined,
        }}
        data-readiness={status}
      >
        {playlist.items.length} {playlist.items.length === 1 ? 'item' : 'items'}
      </div>
    );
  }

  return (
    <div
      className="col"
      style={{
        gap: 6,
        padding: compact ? '6px 10px' : '8px 10px',
        fontSize: 11.5,
        borderBottom: compact ? '1px solid var(--line)' : undefined,
        border:
          compact || status === 'ok'
            ? undefined
            : `1px solid ${status === 'error' ? 'var(--red, #ef4444)' : 'var(--amber, #f59e0b)'}`,
        borderRadius: compact || status === 'ok' ? undefined : 6,
        background:
          status === 'error'
            ? 'rgba(239, 68, 68, 0.08)'
            : status === 'warn'
              ? 'rgba(245, 158, 11, 0.08)'
              : 'transparent',
      }}
      data-readiness={status}
    >
      <div className="row wrap" style={{ gap: 6, alignItems: 'center' }}>
        {status !== 'ok' && <span className={`dot ${status === 'error' ? 'red' : 'amber'}`} />}
        {status === 'ok' ? (
          <span className="muted">
            {playlist.items.length} {playlist.items.length === 1 ? 'item' : 'items'}
          </span>
        ) : (
          <span className="grow">{issues.map((i) => i.text).join(' · ')}</span>
        )}
      </div>
      {offlineSlot}
    </div>
  );
}
