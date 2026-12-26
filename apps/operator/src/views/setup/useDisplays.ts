import { useEffect } from 'react';
import type { ScreenInfo } from '../../lib/screens.ts';
import { outputWindows, useLaunch } from '../../services/outputs.ts';

const NONE: ScreenInfo[] = [];

/**
 * The displays of this computer, for Setup and for Settings → Screens: found by "Detect displays" or by Launch,
 * and without a press once the browser has allowed it. `text` says what was found, or why nothing was.
 */
export function useDisplays(): {
  list: ScreenInfo[];
  text: string;
  allowed: boolean;
  detect: () => void;
} {
  const permission = useLaunch((s) => s.permission);
  const screens = useLaunch((s) => s.screens);
  const detect = () => void outputWindows()?.screens();

  useEffect(() => {
    let status: PermissionStatus | undefined;
    const look = () => {
      if (status?.state === 'granted') void outputWindows()?.screens();
    };
    void navigator.permissions
      ?.query({ name: 'window-management' as PermissionName })
      .then((s) => {
        status = s;
        s.onchange = look;
        look();
      })
      .catch(() => undefined); // a browser without this permission: detect() says so
    return () => {
      if (status) status.onchange = null;
    };
  }, []);

  const allowed = permission === 'granted';
  const list = allowed ? screens : NONE;
  const text = allowed
    ? `${list.length} display${list.length === 1 ? '' : 's'} found on this computer.`
    : permission === 'unsupported'
      ? 'This browser cannot list displays. Use Chrome or Edge on a computer.'
      : permission === 'denied'
        ? 'The browser did not allow ordo to see the displays. Allow it in the address bar, then press Detect displays again.'
        : 'Press Detect displays to list the displays connected to this computer.';
  return { list, text, allowed, detect };
}
