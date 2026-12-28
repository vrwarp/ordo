import { useEffect } from 'react';
import { controller } from '../../services/controller.ts';
import { useLibrary } from '../../state/library.ts';
import { useLive } from '../../state/live.ts';
import { missingKey } from '../../state/playlistCheck.ts';

const files = (n: number) => `${n} ${n === 1 ? 'file' : 'files'}`;
const mb = (b: number) => `${(b / 1024 ** 2).toFixed(b >= 100 * 1024 ** 2 ? 0 : 1)} MB`;

/**
 * Download for offline use (design/17 "Going live without the hub"): the operator chooses when to copy a
 * playlist's media and fonts to this PC, so the service can go live from here if the hub is down on the
 * day. Shown on the venue PC (operate role, full profile) only. The button is there while something is missing;
 * with every file on this PC there is nothing left to download, and the status alone says so.
 */
export function OfflineControl(props: { playlistId: string; rev: number }) {
  const { playlistId, rev } = props;
  const entry = useLive((s) => s.offline[playlistId]);
  const check = useLive((s) => s.offlineChecks[playlistId]);
  const hubConnected = useLive((s) => s.hubConnected);
  // On a hub with accounts: the decks Booth does not have, which this PC would leave out.
  const leftOut = useLibrary((s) =>
    s.data.access
      ? missingKey(
          s.data.playlists.find((p) => p.id === playlistId),
          s.data.presentations,
        )
      : '',
  );
  // Re-check when the playlist changes (an added song brings new files), after a download and when a deck comes or goes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: rev, the entry state and the decks trigger a fresh check
  useEffect(() => {
    controller()?.offlineCheck(playlistId);
  }, [playlistId, rev, entry?.state, leftOut]);

  const downloading = entry?.state === 'downloading';
  const ready = check?.ok === true && check.missing.length === 0;
  let status: string;
  let tone = 'muted';
  let detail: string | undefined;
  if (downloading) {
    status = `Downloading ${entry.ready} of ${files(entry.total)} · ${mb(entry.bytesReady)} of ${mb(entry.bytesTotal)}`;
  } else if (check && !check.ok) {
    status = `Can’t run from this computer: ${check.error}`;
    tone = 'red';
  } else if (ready) {
    status = check.files === 0 ? 'Ready offline' : `Ready offline · ${files(check.files)}`;
    detail =
      check.files === 0
        ? 'No media files needed for this service'
        : `${files(check.files)} cached on this computer for this service${entry?.at ? ` (downloaded ${new Date(entry.at).toLocaleString()})` : ''}`;
    tone = 'green';
  } else if (check?.ok) {
    status = `${check.missing.length} of ${files(check.files)} not on this computer`;
    tone = 'amber';
  } else status = 'Checking…';
  if (entry?.error && !downloading) status += ` (${entry.error})`;

  return (
    <div className="row wrap" data-offline-control style={{ gap: 6, alignItems: 'center', minWidth: 0 }}>
      {downloading ? (
        <button type="button" className="small" onClick={() => controller()?.offlineCancel(playlistId)}>
          Cancel download
        </button>
      ) : ready && !entry?.error ? null : (
        <button
          type="button"
          className="small"
          style={{ flexShrink: 0 }}
          data-offline-download
          disabled={!hubConnected || (check ? !check.ok : false)}
          title={hubConnected ? undefined : 'The hub is not reachable: files can only be downloaded from it'}
          onClick={() => controller()?.offlineDownload(playlistId)}
        >
          Download for offline use
        </button>
      )}
      <span
        className={`small ${tone === 'muted' ? 'muted' : ''}`}
        data-offline-status={tone}
        title={detail}
        style={{
          minWidth: 0,
          color:
            tone === 'green'
              ? 'var(--ok, #4ade80)'
              : tone === 'amber'
                ? 'var(--warn, #fbbf24)'
                : tone === 'red'
                  ? 'var(--danger, #f87171)'
                  : undefined,
        }}
      >
        {status}
      </span>
      {downloading && entry.total > 0 && (
        <progress max={entry.total} value={entry.ready} style={{ width: 96, flexShrink: 0 }} />
      )}
    </div>
  );
}
