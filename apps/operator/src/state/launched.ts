const LAUNCHED_KEY = 'ordo.outputsLaunched';

/** Remember (per browser session) that this operator has output windows open, so a reload re-acquires them. */
export function markLaunched(on: boolean): void {
  try {
    if (on) sessionStorage.setItem(LAUNCHED_KEY, '1');
    else sessionStorage.removeItem(LAUNCHED_KEY);
  } catch {
    /* storage unavailable */
  }
}

export function launchedEarlier(): boolean {
  try {
    return sessionStorage.getItem(LAUNCHED_KEY) === '1';
  } catch {
    return false;
  }
}

/** Windows on this screen stand for the venue's (Settings → Screens; for trying things out). */
export const SIMULATED_KEY = 'ordo.simulatedWindows';
export function readSimulated(): boolean {
  try {
    return localStorage.getItem(SIMULATED_KEY) === '1';
  } catch {
    return false;
  }
}
