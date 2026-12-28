import { demoWithoutHub } from '@ordo/client';
import { Fragment, type ReactNode } from 'react';
import { useOnline } from '../hooks.ts';
import { cacheSummary } from '../lib/health.ts';
import { hubStatus } from '../lib/hubStatus.ts';
import { jobsText } from '../lib/jobText.ts';
import { useLibrary } from '../state/library.ts';
import { useLive } from '../state/live.ts';
import { useSession } from '../state/session.ts';
import { dismissToast, useToasts } from '../state/toasts.ts';
import { HomeItem } from './HomeItem.tsx';
import { ReadyItem } from './ReadyItem.tsx';
import { Icon } from './Icons.tsx';

/**
 * The desktop's status bar at the foot of every page: a lost hub (the live view's words), no internet, the screens'
 * files still arriving, the hub's running jobs, and ok/info confirmations (warnings and errors float: Toasts.tsx).
 */
export function StatusBar(props: { onLive?: boolean }) {
  const sessionStatus = useSession((s) => s.status);
  const live = useLive();
  const jobs = useLibrary((s) => s.data.jobs);
  const toasts = useToasts((s) => s.list);
  const online = useOnline();

  const inlineNotice = [...toasts].reverse().find((t) => (t.kind === 'ok' || t.kind === 'info') && !t.sticky);
  const jobLine = jobsText(Object.values(jobs));
  const cache = cacheSummary(Object.values(live.health), live.ownCache.total ? live.ownCache : undefined);

  // Before the first connection the page is still starting, unless the sign-in already found no hub.
  const signInOffline = sessionStatus === 'offline' || sessionStatus === 'error';
  const status = hubStatus(live);
  const lost =
    !demoWithoutHub() && (status.fallback || (!live.hubConnected && (live.everConnected || signInOffline)));
  const connLabel = live.everConnected || status.fallback ? status.text : 'Hub not reachable';
  // The live view's top bar already says it during a service (TopBar.tsx `tone`).
  const showLost = lost && !(props.onLive && (status.fallback || live.state.mode === 'live'));

  const items: { id: string; node: ReactNode }[] = [];
  if (showLost)
    items.push({
      id: 'hub',
      node: (
        <span className="sb-item" title={connLabel}>
          <span className={`dot sm ${status.fallback ? 'amber' : 'red'}`} />
          <span>{connLabel}</span>
        </span>
      ),
    });
  if (!online)
    items.push({
      id: 'internet',
      node: (
        <span
          className="sb-item"
          title="This computer has no network connection. A live service will continue running."
        >
          <span className="dot sm amber" />
          <span>Offline</span>
        </span>
      ),
    });
  if (cache.total > 0 && cache.frac < 1)
    items.push({
      id: 'media',
      node: (
        <span className="sb-item" title={`${cache.ready} of ${cache.total} files ready`}>
          Media ready {Math.floor(cache.frac * 100)}%
        </span>
      ),
    });
  if (jobLine)
    items.push({
      id: 'jobs',
      node: (
        <span className="sb-item sb-job">
          <Icon name="activity" size={12} />
          <span>{jobLine}</span>
        </span>
      ),
    });
  if (inlineNotice)
    items.push({
      id: 'notice',
      node: (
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
      ),
    });

  return (
    <footer
      className="studio-statusbar no-print"
      aria-label="Status bar"
      data-sb-hub-status={lost ? (status.fallback ? 'fallback' : 'offline') : 'connected'}
    >
      <div className="sb-left">
        {items.map((it, i) => (
          <Fragment key={it.id}>
            {i > 0 && <span className="sb-sep" aria-hidden="true" />}
            {it.node}
          </Fragment>
        ))}
      </div>
      <ReadyItem />
      <HomeItem />
    </footer>
  );
}
