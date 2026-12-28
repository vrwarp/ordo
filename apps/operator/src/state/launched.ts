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
