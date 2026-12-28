/** Which room this computer is set to (design/39 §4), apart from the rest so that the page knows it before anything is asked. */
import { setApiRoom } from '@ordo/client';

/** In this browser, so one for each account of the computer. */
const KEY = 'ordo.room';

/** The room somebody chose here; undefined: nobody was asked yet, and it is the first. */
export function chosenRoom(): string | undefined {
  try {
    return localStorage.getItem(KEY) ?? undefined;
  } catch {
    return undefined;
  }
}
/** Every request of this page is for that room from now on. A running core has a room of its own: load the page again. */
export function rememberRoom(id: string | undefined): void {
  try {
    if (id === undefined) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, id);
  } catch {
    /* no storage: the first room */
  }
}
export const startRoom = (): void => setApiRoom(chosenRoom());
