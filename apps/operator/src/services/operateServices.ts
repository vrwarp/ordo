import { DEMO } from '@ordo/client';
import { installAway } from './away.ts';
import { installBibleCopy } from './bibleHere.ts';
import { installCacheCheck } from './cacheCheck.ts';
import { useLive } from '../state/live.ts';
import type { Controller } from './controller.ts';
import { setShowsOutputs } from './lock.ts';
import { installIpads } from './ipads.ts';
import { installOutputWindows, useLaunch } from './outputs.ts';
import { installProgramViews } from './programView.ts';
import { launchedEarlier } from '../state/launched.ts';
import { reacquireOnGesture } from './reacquire.ts';
import { installSurfaces } from './surfaces.ts';

/**
 * What only an operator core runs (design/15 "iPad editing", design/28 §2.1): output windows, program views,
 * the keyboard, Stream Deck and MIDI, the service-cache check and the re-acquiring of output windows
 * on gestures, installed in this order. A module of its own (src/pages.ts OPERATE) so the entry never holds the
 * output and control-surface code: the venue PC loads it before its Shell mounts and installs it in the
 * controller's effect, synchronously, so the keyboard effect after it finds the surfaces. Returns the cache
 * check's off.
 */
export function installOperate(ctl: Controller): () => void {
  installOutputWindows(ctl);
  installProgramViews(ctl);
  installSurfaces(ctl);
  const offIpads = DEMO ? undefined : installIpads(ctl);
  const offCacheCheck = installCacheCheck();
  const offAway = DEMO ? undefined : installAway((saves) => ctl.saveHere(saves));
  const offBible = DEMO ? undefined : installBibleCopy();
  reacquireOnGesture();
  // A booth computer does not lock itself while its output windows are open; after a reload of this tab, those the hub
  // still sees.
  setShowsOutputs(
    () =>
      Object.values(useLaunch.getState().open).some(Boolean) ||
      (launchedEarlier() && Object.values(useLive.getState().health).some((h) => h.connected)),
  );
  return () => {
    offCacheCheck();
    offAway?.();
    offIpads?.();
    offBible?.();
  };
}

export { surfaces } from './surfaces.ts';
