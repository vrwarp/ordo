import { SILENT_DB } from './sound.ts';

/** Below this for `DEAD_MS` the microphone gives nothing: a room is never that quiet. */
const DEAD_DB = -90;
const DEAD_MS = 1500;
const LOW_DB = -70;
/** It falls slowly enough to be seen. */
const FALL_DB = 2;

/**
 * Shows the level in a `role="meter"` element without a render each time: the bar is its `--level` (0 to 1), and the
 * element that follows it says it in words.
 */
export function levelShower(meter: () => HTMLElement | null): (db: number) => void {
  let shown = SILENT_DB;
  let alive = performance.now();
  let said = 0;
  return (db) => {
    const now = performance.now();
    if (db > DEAD_DB) alive = now;
    shown = Math.max(db, shown - FALL_DB);
    const el = meter();
    if (!el) return;
    el.style.setProperty('--level', String(Math.min(1, Math.max(0, 1 - shown / LOW_DB))));
    if (now - said < 250) return;
    said = now;
    const words =
      now - alive > DEAD_MS ? 'The microphone gives no sound. Is it muted?' : `${Math.round(shown)} dB`;
    el.setAttribute('aria-valuenow', String(Math.round(shown)));
    el.setAttribute('aria-valuetext', words);
    const text = el.nextElementSibling;
    if (text) text.textContent = words;
  };
}
