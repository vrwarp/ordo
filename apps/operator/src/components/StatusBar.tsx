import { useLibrary } from '../state/library.ts';
import { useLive } from '../state/live.ts';
import { useSession } from '../state/session.ts';
import { dismissToast, useToasts } from '../state/toasts.ts';
import { Icon } from './Icons.tsx';

/**
 * Persistent 26px studio status bar docked at the bottom of the desktop RegularFrame.
 * Displays hub connectivity, service cache readiness, active background jobs, and inline ok/info
 * confirmations (keeping floating HUD alerts for warnings/errors only).
 */
export function StatusBar() {
  const sessionStatus = useSession((s) => s.status);
  const authority = useLive((s) => s.authority);
  const health = useLive((s) => s.health);
  const jobs = useLibrary((s) => s.data.jobs);
  const toasts = useToasts((s) => s.list);

  const inlineNotice = [...toasts].reverse().find((t) => (t.kind === 'ok' || t.kind === 'info') && !t.sticky);
  const activeJobs = Object.values(jobs).filter((j) => j.state === 'queued' || j.state === 'running');

  const cacheEntries = Object.values(health).filter((h) => (h.cache?.total ?? 0) > 0);
  const cachePct = cacheEntries.length
    ? Math.round(
        (cacheEntries.reduce((sum, h) => sum + (h.cache?.ready ?? 0), 0) /
          Math.max(
            1,
            cacheEntries.reduce((sum, h) => sum + (h.cache?.total ?? 0), 0),
          )) *
          100,
      )
    : null;

  const isOffline = sessionStatus === 'offline' || sessionStatus === 'error';
  const connLabel = isOffline
    ? authority === 'fallback'
      ? 'Running locally (offline)'
      : 'Disconnected'
    : '';
  const showCache = cachePct !== null && cachePct < 100;

  return (
    <footer
      className="studio-statusbar no-print"
      aria-label="Status bar"
      data-sb-hub-status={isOffline ? (authority === 'fallback' ? 'fallback' : 'offline') : 'connected'}
    >
      <div className="sb-left">
        {isOffline && (
          <span className="sb-item" title={connLabel}>
            <span className={`dot sm ${authority === 'fallback' ? 'amber' : 'red'}`} />
            <span>{connLabel}</span>
          </span>
        )}

        {showCache && (
          <>
            {isOffline && <span className="sb-sep" aria-hidden="true" />}
            <span className="sb-item" title="Downloading media to output screens">
              <span>Media ready {cachePct}%</span>
            </span>
          </>
        )}

        {activeJobs.length > 0 && (
          <>
            {(isOffline || showCache) && <span className="sb-sep" aria-hidden="true" />}
            <span className="sb-item sb-job">
              <Icon name="activity" size={12} />
              <span>
                {activeJobs.length === 1
                  ? `Processing… (${Math.round((activeJobs[0]?.progress ?? 0) * 100)}%)`
                  : `${activeJobs.length} tasks in progress`}
              </span>
            </span>
          </>
        )}

        {inlineNotice && (
          <>
            <span className="sb-sep" aria-hidden="true" />
            <span className={`sb-notice sb-notice-${inlineNotice.kind}`} role="status">
              <Icon name={inlineNotice.kind === 'ok' ? 'check' : 'info'} size={12} />
              <span className="ellipsis">{inlineNotice.text}</span>
              <button
                type="button"
                className="sb-dismiss"
                aria-label="Dismiss status message"
                onClick={() => dismissToast(inlineNotice.id)}
              >
                <Icon name="close" size={11} />
              </button>
            </span>
          </>
        )}
      </div>
    </footer>
  );
}
