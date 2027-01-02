/** Whether this computer makes thumbnails in the background (services/thumbFill.ts): a slow one may be spared. */
const KEY = 'ordo.op.thumbFill';

export function fillOn(): boolean {
  try {
    return localStorage.getItem(KEY) !== 'off';
  } catch {
    return true;
  }
}

export function setFillOn(on: boolean): void {
  try {
    if (on) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, 'off');
  } catch {
    /* it cannot be written down: on, as ever */
  }
}
