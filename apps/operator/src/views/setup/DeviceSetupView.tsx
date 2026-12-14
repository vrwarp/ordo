import { useEffect, useState } from 'react';
import type { Output } from '@ordo/domain';
import { Icon } from '../../components/Icons.tsx';
import { SplitPane } from '../../components/SplitPane.tsx';
import { buildChecklist } from '../../lib/checklist.ts';
import { planLaunch, type ScreenInfo } from '../../lib/screens.ts';
import { outputWindows, useLaunch } from '../../services/outputs.ts';
import { surfaces, useSurfaces } from '../../services/surfaces.ts';
import { useLibrary } from '../../state/library.ts';
import { useLive } from '../../state/live.ts';
import { toast } from '../../state/toasts.ts';

type PopupState = 'unknown' | 'allowed' | 'blocked';
type ScreenPermState = 'unknown' | 'granted' | 'prompt' | 'denied' | 'unsupported';

export function DeviceSetupView() {
  const settings = useLibrary((s) => s.data.settings);
  const outputs = settings.outputs.filter((o) => o.enabled);
  const launch = useLaunch();
  const liveHealth = useLive((s) => s.health);
  const surf = useSurfaces();

  // Pop-up check state
  const [popupState, setPopupState] = useState<PopupState>('unknown');
  // Screen permission state
  const [screenPerm, setScreenPerm] = useState<ScreenPermState>('unknown');
  const [detectedScreens, setDetectedScreens] = useState<ScreenInfo[]>([]);
  // Audio state
  const [audioUnlocked, setAudioUnlocked] = useState(false);
  // Storage persistence state
  const [isPersisted, setIsPersisted] = useState<boolean | null>(null);

  useEffect(() => {
    // Check permission queries if available (silently without prompting)
    if ('permissions' in navigator && navigator.permissions?.query) {
      try {
        navigator.permissions
          .query({ name: 'window-management' as PermissionName })
          .then((res) => {
            setScreenPerm(res.state as ScreenPermState);
            res.onchange = () => {
              setScreenPerm(res.state as ScreenPermState);
              if (res.state === 'granted') {
                void outputWindows()
                  ?.screens()
                  .then((sc) => {
                    if (sc.length) setDetectedScreens(sc);
                  });
              }
            };
            // Only query screens automatically if permission is ALREADY granted
            if (res.state === 'granted') {
              void outputWindows()
                ?.screens()
                .then((sc) => {
                  if (sc.length) setDetectedScreens(sc);
                });
            }
          })
          .catch(() => {
            setScreenPerm('unsupported');
          });
      } catch {
        setScreenPerm('unsupported');
      }
    } else {
      setScreenPerm('unsupported');
    }

    // Check storage persistence
    if (navigator.storage?.persisted) {
      navigator.storage
        .persisted()
        .then(setIsPersisted)
        .catch(() => undefined);
    }
  }, []);

  const testPopup = () => {
    try {
      const w = window.open('about:blank', 'ordo-popup-test', 'width=300,height=200');
      if (!w || w.closed || typeof w.closed === 'undefined') {
        setPopupState('blocked');
      } else {
        w.close();
        setPopupState('allowed');
        toast('Pop-ups are allowed!', 'info');
      }
    } catch {
      setPopupState('blocked');
    }
  };

  const requestScreenDetails = async () => {
    const w = window as unknown as {
      getScreenDetails?: () => Promise<{ screens: ScreenInfo[] }>;
    };
    if (typeof w.getScreenDetails === 'function') {
      try {
        const details = await w.getScreenDetails();
        setScreenPerm('granted');
        if (details.screens?.length) {
          setDetectedScreens(details.screens);
          toast(`Detected ${details.screens.length} display screen(s)`, 'info');
        }
      } catch (e: unknown) {
        const err = e as { name?: string };
        if (err?.name === 'NotAllowedError') {
          setScreenPerm('denied');
          toast('Multi-screen permission was denied', 'error');
        } else {
          toast('Could not query screens', 'warn');
        }
      }
    } else {
      toast('Window Management API not supported in this browser', 'warn');
    }
  };

  const openIndividual = (o: Output) => {
    const ow = outputWindows();
    if (!ow) return;
    const screens = detectedScreens.length > 0 ? detectedScreens : launch.screens;
    const plan = planLaunch([o], screens);
    const targetScreen = plan[0]?.screen ?? {
      label: 'Primary',
      left: 0,
      top: 0,
      width: window.screen.width,
      height: window.screen.height,
      isPrimary: true,
    };
    const index = outputs.findIndex((x) => x.id === o.id);
    const res = ow.openOne(o, targetScreen, Math.max(0, index));
    if (!res) {
      setPopupState('blocked');
    } else {
      setPopupState('allowed');
      toast(`Opened window for ${o.name}`, 'info');
    }
  };

  const unlockAudio = () => {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        const ctx = new AudioCtx();
        void ctx.resume().then(() => {
          setAudioUnlocked(true);
          toast('Audio unlocked successfully', 'info');
        });
      }
    } catch {
      toast('Failed to initialize audio context', 'error');
    }
  };

  const requestStoragePersist = async () => {
    if (navigator.storage?.persist) {
      try {
        const granted = await navigator.storage.persist();
        setIsPersisted(granted);
        toast(
          granted ? 'Storage persistence granted' : 'Storage persistence denied',
          granted ? 'info' : 'warn',
        );
      } catch {
        toast('Failed to request persistence', 'error');
      }
    }
  };

  const checklistSections = buildChecklist(settings, `${location.origin}${location.pathname}`);

  return (
    <SplitPane
      storageKey="setup-patchbay-split"
      panels={[
        {
          id: 'setup-outputs',
          content: (
            <div className="pl-pane">
              <div className="pl-pane-head" style={{ justifyContent: 'space-between' }}>
                <h2 className="prop-section-title" style={{ margin: 0 }}>
                  Outputs &amp; Screen Access
                </h2>
                <div className="row" style={{ gap: 8 }}>
                  <button
                    type="button"
                    className="primary small"
                    disabled={launch.busy}
                    onClick={() => void outputWindows()?.launch()}
                  >
                    Launch All Windows
                  </button>
                  <button
                    type="button"
                    className="ghost small"
                    onClick={() => void outputWindows()?.closeAll()}
                  >
                    Close All
                  </button>
                </div>
              </div>

              <div className="studio-well">
                <div className="prop-section">
                  <span className="prop-section-title">Browser Window Permissions</span>

                  {/* Pop-up permission check */}
                  <div
                    className="row"
                    style={{
                      background: popupState === 'blocked' ? 'rgba(239, 68, 68, 0.1)' : 'transparent',
                      borderBottom: '1px solid var(--line)',
                      padding: '14px 2px',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 12,
                    }}
                  >
                    <div>
                      <div className="row" style={{ gap: 8, alignItems: 'center' }}>
                        <b>Pop-up Windows</b>
                        {popupState === 'allowed' && <span className="muted small">Allowed</span>}
                        {popupState === 'blocked' && <span className="tag red">Blocked</span>}
                      </div>
                      {popupState === 'blocked' ? (
                        <div style={{ marginTop: 6, fontSize: 12.5, color: '#fca5a5' }}>
                          Pop-up windows are blocked. Allow pop-ups for this site in your browser's address
                          bar, then test again.
                        </div>
                      ) : (
                        <div className="muted small" style={{ marginTop: 3 }}>
                          Required to open multiple output windows across projectors automatically.
                        </div>
                      )}
                    </div>
                    <button type="button" className="small" onClick={testPopup}>
                      Test Pop-ups
                    </button>
                  </div>

                  {/* Simulated Windows Toggle */}
                  <div
                    className="row"
                    style={{
                      borderBottom: '1px solid var(--line)',
                      padding: '14px 2px',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 12,
                    }}
                  >
                    <div>
                      <div className="row" style={{ gap: 8, alignItems: 'center' }}>
                        <b>Windowed Preview Mode</b>
                        {launch.simulated && <span className="tag blue">Active</span>}
                      </div>
                      <div className="muted small" style={{ marginTop: 3 }}>
                        {launch.simulated
                          ? 'Opens 960×540 floating windows on this screen.'
                          : 'Outputs open full-screen on their assigned displays.'}
                      </div>
                    </div>
                    <button
                      type="button"
                      className={launch.simulated ? 'primary small' : 'small'}
                      onClick={() => {
                        const next = !launch.simulated;
                        launch.setSimulated(next);
                        toast(
                          next ? 'Windowed preview enabled.' : 'Full-screen output mode enabled.',
                          'info',
                        );
                      }}
                    >
                      {launch.simulated ? 'Use Full-Screen' : 'Use Floating Windows'}
                    </button>
                  </div>

                  {/* Multi-Screen Window Management */}
                  <div
                    className="row"
                    style={{
                      padding: '14px 2px',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 12,
                    }}
                  >
                    <div>
                      <div className="row" style={{ gap: 8, alignItems: 'center' }}>
                        <b>Multi-Screen Placement</b>
                        {screenPerm === 'granted' && <span className="muted small">Allowed</span>}
                        {screenPerm === 'denied' && <span className="tag red">Denied</span>}
                        {screenPerm === 'prompt' && <span className="tag amber">Needs permission</span>}
                        {screenPerm === 'unsupported' && <span className="muted small">Unsupported</span>}
                      </div>
                      <div className="muted small" style={{ marginTop: 3 }}>
                        {detectedScreens.length > 0
                          ? `${detectedScreens.length} display(s): ${detectedScreens.map((s, idx) => `${s.label || `Display ${idx + 1}`} (${s.width}×${s.height}${s.isPrimary ? ', Primary' : ''})`).join(', ')}`
                          : 'Places each output window on its assigned projector or TV.'}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="small"
                      disabled={screenPerm === 'unsupported'}
                      onClick={() => void requestScreenDetails()}
                    >
                      Detect Screens
                    </button>
                  </div>
                </div>

                {/* Configured Outputs Patchbay */}
                <div className="prop-section">
                  <span className="prop-section-title">Configured Outputs ({outputs.length})</span>
                  {outputs.length === 0 ? (
                    <div className="muted small">
                      No outputs configured. Add outputs in Settings → Screens.
                    </div>
                  ) : (
                    <div className="col" style={{ gap: 0 }}>
                      {outputs.map((o, idx) => {
                        const isOpen = launch.open[o.id] || outputWindows()?.isOpen(o.id);
                        return (
                          <div
                            key={o.id}
                            className="row"
                            style={{
                              borderBottom: idx < outputs.length - 1 ? '1px solid var(--line)' : undefined,
                              padding: '14px 2px',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 12,
                            }}
                          >
                            <div className="col" style={{ gap: 2 }}>
                              <div className="row" style={{ gap: 8, alignItems: 'center' }}>
                                <b style={{ fontSize: 13.5 }}>{o.name}</b>
                                <span className="muted small">
                                  {o.kind === 'stage' ? 'Stage' : `Output #${o.hostIndex}`}
                                  {isOpen ? ' · Open' : ''}
                                </span>
                              </div>
                              <div className="muted small">Screen: {o.screen?.label || 'Auto'}</div>
                            </div>
                            <div className="row" style={{ gap: 6 }}>
                              <button
                                type="button"
                                className={`small${isOpen ? '' : ' primary'}`}
                                onClick={() => openIndividual(o)}
                              >
                                {isOpen ? 'Focus / Reopen' : 'Open Window'}
                              </button>
                              {isOpen && (
                                <button
                                  type="button"
                                  className="small danger"
                                  onClick={() => outputWindows()?.closeOne(o.id)}
                                >
                                  Close
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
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
                  Controllers, Audio &amp; Readiness
                </span>
              </div>
              <div className="pl-pane-scroll col" style={{ padding: '4px 14px 14px', gap: 0 }}>
                {/* USB Stream Deck */}
                <div className="prop-section col" style={{ gap: 10, padding: '16px 0 18px' }}>
                  <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                    <b>Elgato Stream Deck (USB)</b>
                    <span className="muted small">{surf.deck ? 'Connected' : 'Not connected'}</span>
                  </div>
                  {surf.deck && (
                    <div className="muted small">
                      {surf.deck.model} ({surf.deck.keys} keys)
                    </div>
                  )}
                  <div>
                    <button type="button" className="small" onClick={() => void surfaces()?.deck.connect()}>
                      Connect USB Device
                    </button>
                  </div>
                </div>

                {/* MIDI Controllers & Lighting */}
                <div className="prop-section col" style={{ gap: 10, padding: '16px 0 18px' }}>
                  <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                    <b>MIDI Controllers &amp; Lighting</b>
                    {surf.midiEnabled ? (
                      surf.midiReady ? (
                        <span className="muted small">Enabled</span>
                      ) : (
                        <span className="tag amber">Connecting…</span>
                      )
                    ) : (
                      <span className="muted small">Off</span>
                    )}
                  </div>
                  <div className="muted small">
                    {surf.midiEnabled
                      ? surf.midiInputs.length > 0
                        ? `Active devices: ${surf.midiInputs.map((i) => i.name).join(', ')}`
                        : 'No MIDI devices plugged in.'
                      : 'Off by default so your browser does not prompt for permission until needed.'}
                  </div>
                  <div>
                    {surf.midiEnabled ? (
                      <button
                        type="button"
                        className="small danger"
                        onClick={() => void surfaces()?.disableMidi()}
                      >
                        Disable MIDI
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="small primary"
                        onClick={() => void surfaces()?.enableMidi()}
                      >
                        Enable MIDI
                      </button>
                    )}
                  </div>
                </div>

                {/* Audio Autoplay Unlock */}
                <div className="prop-section col" style={{ gap: 10, padding: '16px 0 18px' }}>
                  <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                    <b>Audio Playback</b>
                    {audioUnlocked ? (
                      <span className="muted small">Ready</span>
                    ) : (
                      <span className="tag amber">Needs unlock</span>
                    )}
                  </div>
                  {!audioUnlocked && (
                    <>
                      <div className="muted small">
                        Click once to allow sound cues and video audio to play automatically.
                      </div>
                      <div>
                        <button type="button" className="small primary" onClick={unlockAudio}>
                          Enable Audio Playback
                        </button>
                      </div>
                    </>
                  )}
                </div>

                {/* Protect Offline Media */}
                <div className="prop-section col" style={{ gap: 10, padding: '16px 0 18px' }}>
                  <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                    <b>Protect Offline Media</b>
                    <span className="muted small">{isPersisted ? 'Protected' : 'Standard'}</span>
                  </div>
                  <div className="muted small">
                    Prevents the browser from automatically clearing downloaded slides and videos.
                  </div>
                  {!isPersisted && (
                    <div>
                      <button type="button" className="small" onClick={() => void requestStoragePersist()}>
                        Keep Offline Files
                      </button>
                    </div>
                  )}
                </div>

                {/* Pre-Service Checklist */}
                <details className="prop-section col" style={{ gap: 10, padding: '12px 0' }}>
                  <summary
                    style={{
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      fontWeight: 600,
                    }}
                  >
                    <span>Pre-Service Checklist</span>
                    <button
                      type="button"
                      className="small"
                      onClick={(e) => {
                        e.preventDefault();
                        window.print();
                      }}
                    >
                      Print
                    </button>
                  </summary>
                  <div style={{ paddingTop: 8 }}>
                    <div className="checklist" style={{ fontSize: 12.5 }}>
                      {checklistSections.map((s) => {
                        const List = s.ordered ? 'ol' : 'ul';
                        return (
                          <div key={s.title} style={{ marginBottom: 10 }}>
                            <h4 style={{ margin: '6px 0 4px', color: 'var(--fg)' }}>{s.title}</h4>
                            <List style={{ margin: 0, paddingLeft: 18 }}>
                              {s.items.map((it) => (
                                <li key={it} style={{ margin: '3px 0' }}>
                                  {it}
                                </li>
                              ))}
                            </List>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </details>
              </div>
            </div>
          ),
        },
      ]}
    />
  );
}
