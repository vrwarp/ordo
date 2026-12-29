import { demoWithoutHub } from '@ordo/client';
import { formatClock } from '@ordo/domain';
import { useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { confirmDialog } from '../../components/Confirm.tsx';
import { openContextMenu } from '../../components/ContextMenu.tsx';
import { Icon } from '../../components/Icons.tsx';
import { useHubNow, useOnline } from '../../hooks.ts';
import { cacheSummary, screensText, topBarNotes } from '../../lib/health.ts';
import { hubStatus } from '../../lib/hubStatus.ts';
import { keyOf, withKey } from '../../lib/keyLabel.ts';
import { controller, dispatch } from '../../services/controller.ts';
import { useLaunch } from '../../services/outputs.ts';
import { fallbackLink, reconnectScreens } from '../../services/reacquire.ts';
import { currentRedState, runRedAction } from '../../services/redState.ts';
import { endServiceText, tellLeftOut, whoseService } from '../../lib/whoseService.ts';
import { isForgotten, thisRoom, thisRoomId, useThisRoom } from '../../state/room.ts';
import { useLibrary } from '../../state/library.ts';
import { useLive } from '../../state/live.ts';
import { toast } from '../../state/toasts.ts';
import { setUi } from '../../state/ui.ts';
import { navigate } from '../../useRoute.ts';

async function endService() {
  const running = () => useLive.getState().state.resolved?.playlist;
  const playlist = running();
  const started = useLive.getState().authority === 'hub' ? await whoseService() : undefined;
  const { title, text } = endServiceText(
    playlist?.name,
    started,
    useLibrary.getState().data.settings.general,
    thisRoom()?.name,
  );
  if (!(await confirmDialog(title, text, 'End service', true))) return;
  // While the question was open somebody ended it and went live with another: that one was not meant.
  if (running() && running()?.id !== playlist?.id) {
    toast(`Not ended: “${running()?.name}” is live now.`, 'warn');
    return;
  }
  controller()?.endService();
  if (started?.id) void tellLeftOut(started.id);
}

/**
 * The live page's bar: what needs attention, the clock, End service and Launch. On a desktop (`inline`) it sits in
 * the top nav (#nav-live-slot); the warnings are on its left, so one that comes or goes moves no button. The
 * screens' lamps are the nav's own (views/OutputLamps.tsx).
 */
export function TopBar({ inline = false }: { inline?: boolean }) {
  const now = useHubNow(1000);
  const general = useLibrary((s) => s.data.settings.general);
  const keymap = useLibrary((s) => s.data.settings.keymap);
  const outputs = useLibrary((s) => s.data.settings.outputs);
  const live = useLive();
  const launch = useLaunch();
  const online = useOnline();
  const [slot, setSlot] = useState<HTMLElement | null>(() =>
    inline && typeof document !== 'undefined' ? document.getElementById('nav-live-slot') : null,
  );
  useLayoutEffect(() => {
    setSlot(inline ? document.getElementById('nav-live-slot') : null);
  }, [inline]);

  const room = useThisRoom()?.name;
  const forgotten = isForgotten(room ? live.rooms.find((l) => l.room === thisRoomId()) : undefined, now);
  const inRoom = room ? ` in ${room}` : '';
  const launchName = room ? `Launch the screens of ${room}` : 'Launch screens';

  const s = live.state;
  const isLive = s.mode === 'live';
  const status = hubStatus(live);
  const { fallback } = status;
  // The GitHub Pages demo has no hub by design: say so instead of "Connecting…".
  const noHub = demoWithoutHub();
  const hubDot = noHub ? (live.held ? 'amber' : 'green') : status.dot;
  const hubText = noHub ? (live.held ? 'Demo · Live' : 'Demo mode') : status.text;
  const cache = cacheSummary(Object.values(live.health), live.ownCache.total ? live.ownCache : undefined);
  const tone =
    (fallback && !(live.alone && live.hubConnected)) || (isLive && !live.hubConnected) ? 'amber' : '';
  // Windows this tab can reach, out of those known to exist: without a handle the fallback bus cannot reach a
  // window. While this PC runs the service no hub reports them, so the ones launched from this browser session
  // count (`fallbackLink`).
  const { held, known } = fallbackLink(outputs, launch.open, live);
  const unreachable = isLive ? Math.max(0, known - held) : 0;
  // Performance alarms on the screens, in plain words; the diagnostics view has the figures, and the fonts
  // (nothing a volunteer can do during the service: notes for the tech, not here).
  const enabled = outputs.filter((o) => o.enabled);
  const notes = topBarNotes(enabled, live.health, live.state);
  const toCheck = enabled.filter((o) => topBarNotes([o], live.health, live.state).length).length;
  const red = currentRedState(live);
  // Peak main-thread stall of the last minute as the core worker saw it (250 ms watchdog tick; design/25).
  const stall = live.core?.mainThreadStallMaxMs ?? 0;

  const launchKey = keyOf(keymap, 'launchOutputs');
  const relaunchKey = keyOf(keymap, 'relaunchOutputs');
  const relaunchTitle = withKey('Close every screen and open it again', relaunchKey);
  const endTitle = isLive ? `Clear every screen and end the service${inRoom}` : `No service is live${inRoom}`;
  const clock = <span className="clock">{formatClock(now, general.timeZone, general.clock24h)}</span>;

  const tags = (
    <>
      {forgotten && (
        <button
          type="button"
          className="tag amber"
          data-forgotten
          onClick={() => void endService()}
          title="Did somebody forget to end it?"
        >
          Live for more than 12 hours: end it?
        </button>
      )}
      {notes.length > 0 && (
        <button
          type="button"
          className="tag amber"
          data-output-notes={notes.length}
          onClick={() => setUi({ showDiagnostics: true })}
          title={`${notes.join('\n')}\n\nClick for the details.`}
        >
          Check {screensText(toCheck)}
        </button>
      )}
      {live.pending > 0 && !fallback && <span className="tag amber">Sending…</span>}
      {live.recovering && (
        <span
          className="tag amber"
          data-recovering
          title="ordo is restarting a part of itself. Keys and Stream Deck presses are kept and sent when it is back (about a second)."
        >
          Recovering…
        </span>
      )}
      {red && (
        <button
          type="button"
          className="tag red"
          data-red-state={red.kind ?? 'core'}
          onClick={() => runRedAction(red)}
          title={red.detail ? `Last: ${red.detail}` : red.info.label}
        >
          {red.info.label} — {red.info.actionLabel}
        </button>
      )}
      {stall >= 1000 && (
        <span
          className="tag amber"
          title={`This page froze for up to ${(stall / 1000).toFixed(1)} s in the last minute. The screens weren’t affected.`}
        >
          This page is slow: use the Stream Deck
        </span>
      )}
      {unreachable > 0 && (
        <>
          <button
            type="button"
            className="tag amber"
            data-fallback-link
            onClick={() => void reconnectScreens()}
            title="This tab lost its link to these screens, so it couldn’t drive them if the hub went offline. Click to reconnect; if that doesn’t work, press Relaunch."
          >
            {screensText(unreachable)} not reachable: reconnect
          </button>
          {inline && (
            <button
              type="button"
              className="tag"
              disabled={launch.busy}
              data-launch
              aria-label="Relaunch screens"
              onClick={() => dispatch({ id: 'relaunchOutputs' })}
              title={relaunchTitle}
            >
              Relaunch
            </button>
          )}
        </>
      )}
    </>
  );

  if (inline && slot) {
    return createPortal(
      <div className={`topbar topbar-inline ${tone}`}>
        <div className="topbar-tags">
          <span className={tone ? 'tag amber' : 'sr-only'} title={hubText} data-hub-status>
            {hubText}
          </span>
          {tags}
        </div>

        <div className="live-clock-bezel" data-live-status={isLive ? 'live' : 'idle'}>
          {clock}
          <span className="bezel-sep" aria-hidden="true" />
          <span className={`bezel-tally ${isLive ? 'live' : 'idle'}`}>
            <span className={`dot sm ${isLive ? (s.rehearsal ? 'amber' : 'red') : 'grey'}`} />
            {room && <b data-live-room>{room}: </b>}
            {isLive ? (s.rehearsal ? 'REHEARSAL' : 'ON AIR') : 'Not live'}
          </span>
        </div>

        <span className="nav-divider" aria-hidden="true" />

        <button
          type="button"
          className="nav-mode-btn nav-end-btn"
          disabled={!isLive}
          onClick={() => void endService()}
          title={endTitle}
        >
          <span className="nav-mode-ico">
            <Icon name="power" size={16} />
          </span>
          <span className="nav-mode-lbl">End service</span>
        </button>

        <button
          type="button"
          className="nav-mode-btn"
          disabled={launch.busy}
          data-launch
          onClick={() => dispatch({ id: 'launchOutputs' })}
          onContextMenu={(e) => {
            openContextMenu(
              e,
              [
                {
                  label: 'Launch',
                  shortcut: launchKey,
                  onSelect: () => dispatch({ id: 'launchOutputs' }),
                },
                {
                  label: 'Relaunch',
                  shortcut: relaunchKey,
                  onSelect: () => dispatch({ id: 'relaunchOutputs' }),
                },
                { kind: 'separator' },
                { label: 'Screen settings…', onSelect: () => navigate('#/settings/outputs') },
              ],
              { ariaLabel: 'Launch screens' },
            );
          }}
          title={`${withKey(`Open the screens${room ? ` of ${room}` : ''} that are not open yet`, launchKey)}. Right-click to relaunch.`}
          aria-label={launchName}
        >
          <span className="nav-mode-ico">
            <Icon name="external" size={16} />
          </span>
          <span className="nav-mode-lbl nav-launch-lbl">{room ? `Launch ${room}` : 'Launch'}</span>
        </button>
      </div>,
      slot,
    );
  }

  return (
    <div className={`topbar ${tone}`}>
      <div className="row" style={{ gap: 7, alignItems: 'center', minWidth: 0 }}>
        <span
          className={`live-status-pill ${isLive ? 'live' : 'idle'}`}
          data-live-status={isLive ? 'live' : 'idle'}
        >
          <span className={`dot sm ${isLive ? (s.rehearsal ? 'amber' : 'red') : 'grey'}`} />
          {room && <b data-live-room>{room}: </b>}
          {isLive ? (s.rehearsal ? 'REHEARSAL' : 'ON AIR') : 'Not live'}
        </span>
        {s.resolved?.playlist.name && (
          <b className="ellipsis" style={{ maxWidth: 200, fontSize: 12 }}>
            {s.resolved.playlist.name}
          </b>
        )}
      </div>
      <span className="topbar-cell-sep" aria-hidden="true" />
      <span className="stat" title={hubText} data-hub-status>
        <span className={`dot ${hubDot}`} /> {hubText}
      </span>
      <span className="stat" title="Internet connection of this device">
        <span className={`dot ${online ? 'green' : 'amber'}`} /> {online ? 'Internet' : 'No internet'}
      </span>
      {isLive && (
        <span className="stat" title={`${cache.ready} of ${cache.total} files ready`}>
          <span className={`dot ${cache.frac >= 1 ? 'green' : 'amber'}`} /> Media ready{' '}
          {Math.floor(cache.frac * 100)}%
        </span>
      )}
      {tags}
      <span className="spacer" />
      {clock}
      <span className="topbar-cell-sep" aria-hidden="true" />
      <div className="topbar-actions-group">
        <button
          type="button"
          className="small"
          disabled={launch.busy}
          data-launch
          onClick={() => dispatch({ id: 'launchOutputs' })}
          title={withKey(`Open the screens${room ? ` of ${room}` : ''} that are not open yet`, launchKey)}
          aria-label={launchName}
        >
          <Icon name="external" size={12} />
          Launch
        </button>
        <button
          type="button"
          className="small"
          disabled={launch.busy}
          data-launch
          onClick={() => dispatch({ id: 'relaunchOutputs' })}
          title={relaunchTitle}
          aria-label="Relaunch screens"
        >
          <Icon name="restart" size={12} />
          Relaunch
        </button>
      </div>
      <span className="topbar-cell-sep" aria-hidden="true" />
      <div className="topbar-danger-zone">
        <button
          type="button"
          className="danger small"
          disabled={!isLive}
          title={endTitle}
          onClick={() => void endService()}
        >
          <Icon name="power" size={12} />
          End service
        </button>
      </div>
    </div>
  );
}
