import { useEffect } from 'react';
import type { MenuItem } from '../components/Menu.tsx';
import { requestPersistentStorage } from '../lib/capabilities.ts';
import { controller } from '../services/controller.ts';
import { keepShowPage, useShowPage } from '../services/showPage.ts';
import { useLive } from '../state/live.ts';
import { keepsCopy, useSession } from '../state/session.ts';
import { ask } from './dialogs.ts';

/** "Keep on this computer" (design/43): it begins at once, and the dialog says how far it is. */
export function keepDeck(id: string): void {
  if (keepsCopy(useSession.getState().me) && !useLive.getState().kept[id]) {
    // Asked, not needed: a browser that says no may throw the files away when it runs out of space.
    void requestPersistentStorage();
    controller()?.keepDeck(id);
  }
  ask({ do: 'keep', id });
}

export const keepItems = (id: string): MenuItem[] => [
  {
    label: 'Keep on this computer…',
    checked: !!useLive.getState().kept[id],
    toggle: true,
    onSelect: () => keepDeck(id),
  },
];

/** While any deck is kept, the page its slides are shown on is kept too, as new as the hub has it. */
export function useShowPageKept(on: boolean): void {
  const connected = useLive((s) => s.hubConnected);
  const page = useShowPage((s) => s.state);
  useEffect(() => {
    if (on) void keepShowPage(connected);
  }, [on, connected]);
  const again = on && connected && (page === 'missing' || page === 'short');
  useEffect(() => {
    if (!again) return;
    const t = setInterval(() => void keepShowPage(true), 20_000);
    return () => clearInterval(t);
  }, [again]);
}
