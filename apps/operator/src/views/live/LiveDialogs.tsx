import { useState } from 'react';
import { Dialog } from '../../components/Dialog.tsx';
import { leftOutItems, leftOutLine } from '../../lib/leftOut.ts';
import { displayText, primaryScreen, type ScreenInfo, toScreenRef } from '../../lib/screens.ts';
import { controller } from '../../services/controller.ts';
import { log } from '../../services/log.ts';
import { outputWindows, useLaunch } from '../../services/outputs.ts';
import { missingDeck, usePlaylistChecks } from '../../state/playlistCheck.ts';
import { saveSettings, settings, useLibrary } from '../../state/library.ts';
import { useLive } from '../../state/live.ts';

/** "Leave on the main display": remember it for the unmatched screens, so Launch stops asking. */
async function keepOnMainDisplay(ids: string[], screens: ScreenInfo[]): Promise<void> {
  useLaunch.setState({ unmatched: [] });
  const primary = primaryScreen(screens);
  if (!primary || !ids.length) return;
  const ref = toScreenRef(primary);
  const set = new Set(ids);
  await saveSettings(
    'outputs',
    settings().outputs.map((o) => (set.has(o.id) ? { ...o, screen: ref } : o)),
  ).catch((e) => log('warn', `saving placements: ${String(e)}`));
}

/**
 * Screens whose remembered display was not found on a PC with several: pick a display for each. With one
 * display there is nothing to choose and the launch plan already saved it (review item 9).
 */
export function PlacementDialog() {
  const { unmatched, screens } = useLaunch();
  const [choice, setChoice] = useState<Record<string, number>>({});
  if (!unmatched.length || screens.length <= 1) return null;
  const leave = () =>
    void keepOnMainDisplay(
      unmatched.map((p) => p.output.id),
      screens,
    );
  return (
    <Dialog
      title="Choose the display for each screen"
      onClose={leave}
      footer={
        <button type="button" onClick={leave}>
          Leave on the main display
        </button>
      }
    >
      <p className="muted" style={{ marginTop: 0 }}>
        These screens opened on the main display because their own was not found. Choose where each one
        belongs; ordo remembers it. “Leave on the main display” remembers that instead.
      </p>
      <table className="list">
        <tbody>
          {unmatched.map((p) => (
            <tr key={p.output.id}>
              <td>
                <b>{p.output.name}</b>
              </td>
              <td>
                <select
                  aria-label={`Display for ${p.output.name}`}
                  value={choice[p.output.id] ?? -1}
                  onChange={(e) => setChoice({ ...choice, [p.output.id]: Number(e.target.value) })}
                >
                  <option value={-1}>Choose a display…</option>
                  {screens.map((s, i) => (
                    <option key={`${s.label}-${s.left}-${s.top}`} value={i}>
                      {displayText(s, screens)}
                    </option>
                  ))}
                </select>
              </td>
              <td>
                <button
                  type="button"
                  className="primary small"
                  disabled={(choice[p.output.id] ?? -1) < 0}
                  onClick={() => {
                    const s = screens[choice[p.output.id]!];
                    if (s) void outputWindows()?.place(p.output, s);
                  }}
                >
                  Place
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Dialog>
  );
}

export function ConflictDialog() {
  const conflict = useLive((s) => s.conflict);
  if (!conflict) return null;
  return (
    <Dialog
      title="The hub is back with a different service"
      footer={
        <>
          <button type="button" onClick={() => controller()?.resolveConflict('hub')}>
            Take the hub’s service
          </button>
          <button type="button" className="primary" onClick={() => controller()?.resolveConflict('local')}>
            Keep this computer’s service
          </button>
        </>
      }
    >
      <p style={{ marginTop: 0 }}>
        While the hub wasn’t reachable, this computer ran <b>{conflict.localPlaylist ?? 'the service'}</b>.
        The hub now has <b>{conflict.hubPlaylist ?? 'another playlist'}</b> live (someone went live
        elsewhere).
      </p>
      <p>Which one should the screens show?</p>
    </Dialog>
  );
}

/** A service that ended here goes on at the hub, and somebody has used it there since: theirs to decide, not ordo's. */
export function EndedUsedDialog() {
  const e = useLive((s) => s.endedUsed);
  if (!e) return null;
  const name = <b>{e.playlist ?? 'The service'}</b>;
  return (
    <Dialog
      title="This service ended here, but not at the hub"
      footer={
        <>
          <button type="button" onClick={() => controller()?.resolveEnded('follow')}>
            Follow the hub’s service
          </button>
          <button type="button" className="primary" onClick={() => controller()?.resolveEnded('end')}>
            End it at the hub too
          </button>
        </>
      }
    >
      <p style={{ marginTop: 0 }}>
        {name} ended on this computer while the hub was away. The hub still has it live, and somebody has used
        it there since.
      </p>
      <p>Your screens stay as they are until you choose.</p>
    </Dialog>
  );
}

/** What to do about the files a refused Go live names; other reasons say it themselves. */
function goLiveAdvice(reason: string): string {
  return [
    /still processing/.test(reason) ? 'Wait until the files are ready, then try again.' : '',
    /could not be prepared|is missing/.test(reason)
      ? 'Import the failed or missing files again, or take them out of the playlist.'
      : '',
  ]
    .filter(Boolean)
    .join(' ');
}

export function GoLiveErrorDialog() {
  const err = useLive((s) => s.goLiveError);
  if (!err) return null;
  const close = () => useLive.setState({ goLiveError: undefined });
  const advice = goLiveAdvice(err);
  return (
    <Dialog
      title="Could not go live"
      onClose={close}
      footer={
        <button type="button" onClick={close}>
          OK
        </button>
      }
    >
      <div className="banner red" style={{ whiteSpace: 'pre-line' }}>
        {err}
      </div>
      {advice && <p className="muted">{advice}</p>}
    </Dialog>
  );
}

/**
 * Go live with the hub unreachable (design/17 "Going live without the hub"). The playlist is checked
 * against this PC's copy of the library and its downloaded files; the operator decides.
 */
export function LocalGoLiveDialog() {
  const playlistId = useLive((s) => s.localGoLive);
  const check = useLive((s) => (s.localGoLive ? s.offlineChecks[s.localGoLive] : undefined));
  const connected = useLive((s) => s.hubConnected);
  // "This computer only" is a choice, not what is left when the hub is away.
  const alone = useLive((s) => !!s.localAlone);
  const hubConnected = connected && !alone;
  const playlist = useLibrary((s) => s.data.playlists.find((p) => p.id === playlistId));
  const presentations = useLibrary((s) => s.data.presentations);
  const accounts = useLibrary((s) => !!s.data.access);
  const why = usePlaylistChecks((s) => (playlistId ? s[playlistId] : undefined));
  if (!playlistId) return null;
  // On a hub with accounts, what Booth does not have is left out, here as on the hub (design/34 §4.4).
  const left =
    accounts && playlist
      ? leftOutItems(playlist, presentations, (deck) => missingDeck(deck, why)).filter((l) => !l.skipped)
      : [];
  const close = () => useLive.setState({ localGoLive: undefined, localAlone: undefined });
  const go = () => {
    close();
    if (hubConnected) controller()?.goLive(playlistId);
    else controller()?.goLiveLocal(playlistId, alone);
  };
  const shared = () => {
    close();
    controller()?.goLive(playlistId);
  };
  const missing = check?.missing ?? [];
  return (
    <Dialog
      title={
        hubConnected
          ? 'The hub is back'
          : alone
            ? 'Go live on this computer only?'
            : 'Go live without the hub?'
      }
      onClose={close}
      width={560}
      footer={
        <>
          <button type="button" onClick={close}>
            Cancel
          </button>
          {alone && connected && (
            <button type="button" data-shared-go-live onClick={shared}>
              Go live shared instead
            </button>
          )}
          <button
            type="button"
            className="primary"
            data-local-go-live
            disabled={!hubConnected && !check?.ok}
            onClick={go}
          >
            {hubConnected
              ? 'Go live through the hub'
              : alone
                ? 'This computer only'
                : 'Go live from this computer'}
          </button>
        </>
      }
    >
      {hubConnected ? (
        <p>The hub answered again. Go live through it as usual.</p>
      ) : (
        <>
          {alone ? (
            <p>
              This computer runs <b>{playlist?.name ?? 'this playlist'}</b> by itself until you press “End
              service”, and the internet may come and go. A spare computer cannot take over; it would start
              the playlist again.
            </p>
          ) : (
            <p>
              The hub isn’t reachable. This computer can run <b>{playlist?.name ?? 'this playlist'}</b> from
              its own copy of the library. The screens follow this computer until you press “End service”,
              even if the hub comes back in the meantime; the next service goes through the hub again.
            </p>
          )}
          {!check && <p className="muted">Checking the playlist on this computer…</p>}
          {check && !check.ok && (
            <div className="banner red" style={{ whiteSpace: 'pre-line' }}>
              {check.error}
            </div>
          )}
          {left.length > 0 && (
            <div className="banner" data-left-out style={{ marginBottom: 8 }}>
              <b>{left.length === 1 ? 'One item is left out' : `${left.length} items are left out`}</b>,
              because Booth does not have {left.length === 1 ? 'its deck' : 'their decks'}:
              <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                {left.map((l) => (
                  <li key={l.itemId}>{leftOutLine(l)}</li>
                ))}
              </ul>
            </div>
          )}
          {check?.ok && missing.length === 0 && (
            <div className="banner green" data-offline-ready>
              Every file this service uses is on this computer ({check.files}).
            </div>
          )}
          {check?.ok && missing.length > 0 && (
            <div className="banner" data-offline-missing>
              <b>
                {missing.length === 1 ? 'One file is' : `${missing.length} files are`} not on this computer
              </b>{' '}
              and will be missing from the screens: {missing.slice(0, 8).join(', ')}
              {missing.length > 8 ? `, and ${missing.length - 8} more` : ''}. Text slides show as usual. Next
              time, use “Download for offline use” on the playlist beforehand.
            </div>
          )}
        </>
      )}
    </Dialog>
  );
}
