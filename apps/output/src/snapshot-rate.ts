import type { ToRender } from '@ordo/renderer/messages.ts';

/** Snapshot periods: idle (the hold image) and while the program view is watched. */
export const SNAP_IDLE_MS = 500;
export const SNAP_PROGRAM_MS = 150;

/**
 * The render worker's frame copies the main thread asks for (host.ts `updateSnapshotRate`). GateFix11: without a
 * program view the copies feed only the hold, which already holds an unchanged frame, so only a frame that shows
 * something new is copied (`changedOnly`); the program view's 10 fps track (program.ts) gets a copy on every period.
 */
export function snapshotRequest(
  programActive: boolean,
  size: { width: number; height: number },
): Extract<ToRender, { t: 'snapshot' }> {
  const everyMs = programActive ? SNAP_PROGRAM_MS : SNAP_IDLE_MS;
  return { t: 'snapshot', everyMs, width: size.width, height: size.height, changedOnly: !programActive };
}
