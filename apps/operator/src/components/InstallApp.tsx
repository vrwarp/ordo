import { installApp, installWay, onInstallChange } from '@ordo/client/install.ts';
import { useSyncExternalStore } from 'react';
import { isSingleScreenBooth, useCapabilities } from '../lib/capabilities.ts';
import { thisApp } from '../state/session.ts';
import { errorText, toast } from '../state/toasts.ts';

const WHY = {
  booth: 'Booth gets an icon and a window of its own, and this device keeps its copy of the library.',
  decks: 'Decks gets an icon and a window of its own, and this device keeps the decks you take along.',
} as const;

/** Whether the app of this page, Booth or Decks, can be installed here. */
export function useCanInstall(): boolean {
  const way = useSyncExternalStore(onInstallChange, installWay, () => undefined);
  const caps = useCapabilities((s) => s.caps);
  const optIn = useCapabilities((s) => s.boothOptIn);
  // A booth in Safari has to stay there: an installed app cannot put its audience window on another screen.
  return !!way && !(thisApp() === 'booth' && isSingleScreenBooth(caps, optIn));
}

export const installThisApp = (): void =>
  void installApp(WHY[thisApp()]).catch((e) => toast(errorText(e), 'error'));

/** The button that installs the app of this page (design/51); nothing where it is installed or cannot be. */
export function InstallApp({ label, className }: { label: string; className?: string }) {
  if (!useCanInstall()) return null;
  return (
    <button type="button" className={className} data-install-app onClick={installThisApp}>
      {label}
    </button>
  );
}
