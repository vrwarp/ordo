import { create } from 'zustand';

/**
 * Lightweight Guest Mode state (tiny module so LoginView/SignIn/DecksApp never pull the guest backend
 * or importers into their initial bundle; the heavy guest store/backend is lazy-loaded via import()).
 */
const GUEST_SESSION_KEY = 'ordo.decks.guest';

function readGuestFlag(): boolean {
  try {
    return typeof sessionStorage !== 'undefined' && sessionStorage.getItem(GUEST_SESSION_KEY) === '1';
  } catch {
    return false;
  }
}

function writeGuestFlag(on: boolean): void {
  try {
    if (typeof sessionStorage === 'undefined') return;
    if (on) sessionStorage.setItem(GUEST_SESSION_KEY, '1');
    else sessionStorage.removeItem(GUEST_SESSION_KEY);
  } catch {
    /* storage unavailable */
  }
}

type GuestModeState = {
  active: boolean;
  enter: () => void;
  exit: () => void;
};

export const useGuestMode = create<GuestModeState>((set) => ({
  active: readGuestFlag(),
  enter: () => {
    writeGuestFlag(true);
    set({ active: true });
  },
  exit: () => {
    writeGuestFlag(false);
    set({ active: false });
  },
}));
