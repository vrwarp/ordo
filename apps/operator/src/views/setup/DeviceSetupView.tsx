import type { Output } from '@ordo/domain';
import { MidiDriver, StreamDeckDriver } from '@ordo/surfaces';
import { type ReactNode, useEffect, useState } from 'react';
import { confirmDialog } from '../../components/Confirm.tsx';
import { Check } from '../../components/fields.tsx';
import { SplitPane } from '../../components/SplitPane.tsx';
import { displayText, planLaunch, popupsAllowed } from '../../lib/screens.ts';
import { outputWindows, useLaunch } from '../../services/outputs.ts';
import { surfaces, useSurfaces } from '../../services/surfaces.ts';
import { useLibrary } from '../../state/library.ts';
import { useLive } from '../../state/live.ts';
import { toast } from '../../state/toasts.ts';
import { ChecklistSheet, ChecklistView } from '../checklist/ChecklistView.tsx';
import { useDisplays } from './useDisplays.ts';

/** One thing to set up: its name and state, a line about it, and its buttons at the right. */
function SetupRow({
  title,
  status,
  note,
  children,
}: {
  title: ReactNode;
  status?: ReactNode;
  note?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="setup-row">
      <div className="col grow">
        <div className="row wrap" style={{ gap: 8 }}>
          <b>{title}</b>
          {typeof status === 'string' ? <span className="muted small">{status}</span> : status}
        </div>
        {note && <div className="muted small">{note}</div>}
      </div>
      {children && <div className="row setup-row-actions">{children}</div>}
    </div>
  );
}

/** Whether the browser keeps the downloaded files when the disk fills up; undefined until it has said. */
function useKeptFiles() {
  const [kept, setKept] = useState<boolean>();
  useEffect(() => {
    void navigator.storage
      ?.persisted?.()
      .then(setKept)
      .catch(() => undefined);
  }, []);
  const keep = async () => {
    try {
      const granted = await navigator.storage.persist();
      setKept(granted);
      toast(
        granted
          ? 'The browser keeps the downloaded files.'
          : 'The browser did not agree to keep them. It may later, once ordo is used more here.',
        granted ? 'info' : 'warn',
      );
    } catch {
      toast('Couldn’t ask the browser to keep the files.', 'error');
    }
  };
  return { kept, keep };
}

/** The computer that runs the service: its screens, its Stream Deck and MIDI, its files, and the checklist. */
export function DeviceSetupView() {
  const all = useLibrary((s) => s.data.settings.outputs);
  const outputs = all.filter((o) => o.enabled);
  const launch = useLaunch();
  const surf = useSurfaces();
  const isLive = useLive((s) => s.state.mode === 'live');
  const displays = useDisplays();
  const { kept, keep } = useKeptFiles();
  const [popups, setPopups] = useState<'allowed' | 'blocked'>();

  const testPopup = () => {
    const allowed = popupsAllowed((name, features) => window.open('about:blank', name, features));
    setPopups(allowed ? 'allowed' : 'blocked');
  };

  const open = async (o: Output) => {
    if ((await outputWindows()?.mayCover([o])) === false) return;
    const target = planLaunch([o], displays.list)[0]?.screen ?? {
      label: '',
      left: 0,
      top: 0,
      width: window.screen.width,
      height: window.screen.height,
      isPrimary: true,
    };
    const index = outputs.findIndex((x) => x.id === o.id);
    const w = outputWindows()?.openOne(o, target, Math.max(0, index));
    setPopups(w ? 'allowed' : 'blocked');
  };

  /** During a service a closed window is a dark projector: ask first. */
  const close = async (what: string, then: () => void) => {
    const ok =
      !isLive ||
      (await confirmDialog(
        `Close ${what}`,
        `A service is live. Close ${what} now? Nothing shows there until you press Launch.`,
        'Close',
        true,
      ));
    if (ok) then();
  };

  const openIds = outputs.filter((o) => launch.open[o.id]);

  return (
    <>
      <SplitPane
        storageKey="setup-patchbay-split"
        panels={[
          {
            id: 'setup-outputs',
            content: (
              <div className="pl-pane">
                <div className="pl-pane-head" style={{ justifyContent: 'space-between' }}>
                  <h2 className="prop-section-title" style={{ margin: 0 }}>
                    Screens
                  </h2>
                  <div className="row" style={{ gap: 8 }}>
                    <button
                      type="button"
                      className="primary small"
                      disabled={launch.busy || !outputs.length}
                      onClick={() => void outputWindows()?.launch()}
                    >
                      Launch all
                    </button>
                    <button
                      type="button"
                      className="danger small"
                      disabled={!openIds.length}
                      title={openIds.length ? undefined : 'No screen is open'}
                      onClick={() => void close('all screens', () => outputWindows()?.closeAll())}
                    >
                      Close all
                    </button>
                  </div>
                </div>

                <div className="studio-well">
                  <div className="prop-section">
                    <span className="prop-section-title">This browser</span>
                    <SetupRow
                      title="Pop-up windows"
                      status={
                        popups === 'blocked' ? (
                          <span className="tag red">Blocked</span>
                        ) : popups ? (
                          'Allowed'
                        ) : undefined
                      }
                      note={
                        popups === 'blocked'
                          ? 'The browser lets this site open only one window at a time, or none. Always allow pop-ups for this site in the browser’s address bar, then test again.'
                          : 'Needed to open all the screens at once.'
                      }
                    >
                      <button type="button" className="small" onClick={testPopup}>
                        Test pop-ups
                      </button>
                    </SetupRow>
                    <SetupRow
                      title="Displays"
                      status={displays.allowed ? 'Allowed' : undefined}
                      note={
                        <>
                          {displays.list.length
                            ? displays.list.map((s) => displayText(s, displays.list)).join(', ')
                            : displays.text}{' '}
                          Each screen can open on its own projector or TV.
                        </>
                      }
                    >
                      <button type="button" className="small" onClick={displays.detect}>
                        Detect displays
                      </button>
                    </SetupRow>
                    <SetupRow
                      title="Small windows"
                      note="To try things on one display: each screen opens as a 960×540 window here instead of full screen on its display."
                    >
                      <Check
                        label="Open the screens in small windows"
                        value={launch.simulated}
                        onChange={launch.setSimulated}
                      />
                    </SetupRow>
                  </div>

                  <div className="prop-section">
                    <span className="prop-section-title">Windows</span>
                    {outputs.length === 0 && (
                      <div className="muted small">
                        {all.length
                          ? 'Every screen is turned off in Settings → Screens.'
                          : 'No screens yet. Add one in Settings → Screens.'}
                      </div>
                    )}
                    {outputs.map((o) => {
                      const isOpen = !!launch.open[o.id];
                      return (
                        <SetupRow
                          key={o.id}
                          title={o.name}
                          status={isOpen ? 'Open' : undefined}
                          note={`${o.kind === 'stage' ? 'Stage screen' : 'Audience screen'} · Display: ${o.screen?.label || 'Automatic'}`}
                        >
                          <button type="button" className="small setup-open" onClick={() => open(o)}>
                            {isOpen ? 'Bring to front' : 'Open'}
                          </button>
                          <button
                            type="button"
                            className="small"
                            disabled={!isOpen}
                            onClick={() => void close(o.name, () => outputWindows()?.closeOne(o.id))}
                          >
                            Close
                          </button>
                        </SetupRow>
                      );
                    })}
                  </div>
                </div>
              </div>
            ),
          },
          {
            id: 'setup-hardware',
            size: 460,
            min: 340,
            max: 640,
            content: (
              <div className="studio-sidebar">
                <div className="pl-pane-head">
                  <span className="prop-section-title" style={{ margin: 0 }}>
                    This computer
                  </span>
                </div>
                <div className="pl-pane-scroll">
                  <div className="prop-section">
                    <SetupRow
                      title="Stream Deck"
                      status={surf.deck ? 'Connected' : 'Not connected'}
                      note={
                        surf.deck
                          ? `${surf.deck.model} (${surf.deck.keys} keys)`
                          : StreamDeckDriver.supported
                            ? undefined
                            : 'This browser cannot use a Stream Deck. Use Chrome or Edge.'
                      }
                    >
                      <button
                        type="button"
                        className="small"
                        disabled={!StreamDeckDriver.supported}
                        onClick={() => void surfaces()?.connectDeck()}
                      >
                        {surf.deck ? 'Use a different Stream Deck' : 'Connect Stream Deck'}
                      </button>
                    </SetupRow>
                  </div>

                  <div className="prop-section">
                    <SetupRow
                      title="MIDI controllers and lighting"
                      status={
                        surf.midiEnabled && !surf.midiReady ? (
                          <span className="tag amber">Connecting…</span>
                        ) : surf.midiEnabled ? (
                          'Enabled'
                        ) : (
                          'Off'
                        )
                      }
                      note={
                        surf.midiError
                          ? `${surf.midiError.message} ${surf.midiError.hint}`
                          : !surf.midiEnabled
                            ? 'Turning it on asks the browser for permission.'
                            : surf.midiInputs.length > 0
                              ? `Devices: ${surf.midiInputs.map((i) => i.name).join(', ')}`
                              : surf.midiReady
                                ? 'No MIDI devices plugged in.'
                                : undefined
                      }
                    >
                      {surf.midiEnabled ? (
                        <button
                          type="button"
                          className="small"
                          onClick={() => void surfaces()?.disableMidi()}
                        >
                          Turn off MIDI
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="small primary"
                          disabled={!MidiDriver.supported}
                          onClick={() => void surfaces()?.enableMidi()}
                        >
                          Turn on MIDI
                        </button>
                      )}
                    </SetupRow>
                  </div>

                  <div className="prop-section">
                    <SetupRow
                      title="Downloaded files"
                      status={kept === undefined ? undefined : kept ? 'Kept' : 'May be cleared'}
                      note={
                        kept
                          ? 'The browser keeps the downloaded slides and videos.'
                          : 'The browser may clear downloaded slides and videos when this computer is short of space.'
                      }
                    >
                      <button
                        type="button"
                        className="small"
                        disabled={kept || !navigator.storage?.persist}
                        onClick={() => void keep()}
                      >
                        Keep them
                      </button>
                    </SetupRow>
                  </div>

                  <div className="prop-section">
                    <SetupRow
                      title="Checklist for the service"
                      note="One page to keep beside this computer: before, during and after the service."
                    >
                      <button type="button" className="small" onClick={() => window.print()}>
                        Print
                      </button>
                    </SetupRow>
                    <details>
                      <summary className="small">Read it here</summary>
                      <ChecklistView />
                    </details>
                  </div>
                </div>
              </div>
            ),
          },
        ]}
      />
      <ChecklistSheet />
    </>
  );
}
