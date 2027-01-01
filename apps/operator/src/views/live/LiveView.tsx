import { useEffect } from 'react';
import { useCoarsePointer } from '../../components/pointer.ts';
import { DialogHost } from '../../components/DialogHost.tsx';
import { SplitPane } from '../../components/SplitPane.tsx';
import { PAGES } from '../../pages.ts';
import { dispatch } from '../../services/controller.ts';
import { useLaunch } from '../../services/outputs.ts';
import { useLibrary } from '../../state/library.ts';
import { useLive } from '../../state/live.ts';
import { toastPlace } from '../../state/toasts.ts';
import { setUi, useUi } from '../../state/ui.ts';
import { TakeOver } from '../band/TakeOver.tsx';
import { BandStrip, RehearsalBar } from './BandStrip.tsx';
import { DegradedBanner } from './DegradedBanner.tsx';
import { HubStorageBanner } from './HubStorageBanner.tsx';
import { DiagnosticsPanel } from './DiagnosticsPanel.tsx';
import { GoLivePrepareToast } from './GoLiveToast.tsx';
import { LayerBar } from './LayerBar.tsx';
import {
  ConflictDialog,
  EndedUsedDialog,
  GoLiveErrorDialog,
  LocalGoLiveDialog,
  PlacementDialog,
} from './LiveDialogs.tsx';
import { LightsStrip } from './LightsStrip.tsx';
import { MusicStrip } from './MusicStrip.tsx';
import { PlaylistPane } from './PlaylistPane.tsx';
import { ProgramView } from './ProgramView.tsx';
import { SlideGrid } from './SlideGrid.tsx';
import { StageTools } from './StageTools.tsx';
import { TopBar } from './TopBar.tsx';
import { useOperatorPlaylist } from './useOperatorPlaylist.ts';

/** Its window closed, the passage is off the screens: none is left up without a way back in sight. */
const closeBible = () => {
  if (useLive.getState().state.passage) dispatch({ id: 'biblePassage' });
  setUi({ bible: false });
};

/** The operator view (prd/02 Layout, design/30 §5.1). */
export function LiveView() {
  const coarse = useCoarsePointer();
  const op = useOperatorPlaylist();
  const { followLive, viewItemIndex, finding, bible } = useUi();
  const manualBanner = useLaunch((s) => s.manualBanner);
  const dismissManualBanner = useLaunch((s) => s.dismissManualBanner);
  const liveItem = useLive((s) => {
    const i = s.state.live ?? s.state.armed;
    return i !== undefined ? s.state.cues[i]?.itemIndex : undefined;
  });
  const screens = useLibrary((s) => s.data.settings.outputs.filter((o) => o.enabled).length);
  const viewItem = followLive && op.live && liveItem !== undefined ? liveItem : (viewItemIndex ?? 0);
  useEffect(() => {
    if (followLive && op.live && liveItem !== undefined && liveItem !== viewItemIndex)
      setUi({ viewItemIndex: liveItem });
  }, [followLive, op.live, liveItem, viewItemIndex]);
  return (
    <div className="op">
      <TopBar inline={!coarse} />
      {manualBanner && (
        <div
          className="banner row wrap"
          data-manual-display-banner
          role="status"
          style={{ gap: 8, alignItems: 'center' }}
        >
          <span className="grow">
            Drag the audience tab into its own window, move it to your external display, and tap Full Screen.
          </span>
          <button type="button" className="small" onClick={dismissManualBanner}>
            Got it
          </button>
        </div>
      )}
      <RehearsalBar />
      <HubStorageBanner />
      <DegradedBanner />
      <BandStrip />
      {!op.live && op.playlist && <TakeOver plan={op.playlist} />}
      {finding && op.live && (
        <DialogHost
          chunk={PAGES.find}
          props={{ onClose: () => setUi({ finding: false }) }}
          name="find"
          title="Find a song"
        />
      )}
      {bible && op.live && (
        <DialogHost chunk={PAGES.bible} props={{ onClose: closeBible }} name="bible" title="Bible passage" />
      )}
      <SplitPane
        storageKey="live-main"
        className="op-main-split"
        panels={[
          {
            id: 'rundown',
            size: 280,
            min: 220,
            max: 440,
            content: <PlaylistPane op={op} viewItem={viewItem} />,
          },
          {
            id: 'slides',
            content: <SlideGrid op={op} viewItem={viewItem} />,
          },
          {
            id: 'program',
            size: 360,
            min: 290,
            max: 520,
            content: (
              <div className="op-right-rail">
                <SplitPane
                  storageKey="live-right-rail"
                  direction="vertical"
                  panels={[
                    {
                      id: 'monitors',
                      // Room for a second row of small monitors.
                      size: screens > 3 ? 496 : 440,
                      min: 220,
                      max: 680,
                      content: (
                        <div className="op-monitors">
                          <ProgramView />
                          {/* The notices lie over the large monitor: nothing is pressed there. */}
                          <div className="toasts no-print" ref={toastPlace}>
                            <GoLivePrepareToast />
                          </div>
                        </div>
                      ),
                    },
                    {
                      id: 'stage-tools',
                      // On a touch screen the monitors give way: its tabs, a field and a row of 44 px buttons.
                      min: coarse ? 200 : undefined,
                      content: <StageTools />,
                    },
                  ]}
                />
              </div>
            ),
          },
        ]}
      />
      <MusicStrip op={op} />
      <LightsStrip />
      <LayerBar op={op} />
      <PlacementDialog />
      <ConflictDialog />
      <EndedUsedDialog />
      <GoLiveErrorDialog />
      <LocalGoLiveDialog />
      <DiagnosticsPanel />
    </div>
  );
}
