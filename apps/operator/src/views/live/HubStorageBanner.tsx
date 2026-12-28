import { useLive } from '../../state/live.ts';

/** The banner's words: owner-facing, so they are in one place and under test. */
export const HUB_UNSAVED_TITLE = 'The hub cannot save the service: its disk is full.';
export const HUB_UNSAVED_BODY =
  'The service keeps running and every key still works. Do not restart the hub now: it would come back at an ' +
  'older slide. Free space on the hub (delete old media, empty the trash, or remove backups); this message goes away once it can save again.';

/** Whether the banner shows: the hub says it cannot save, and it is there to say so (a hub that is gone says nothing). */
export function hubUnsavedShown(s: { hubUnsaved?: number; hubConnected: boolean }): boolean {
  return s.hubUnsaved !== undefined && s.hubConnected;
}

/** The banner itself. */
export function HubStorageNotice() {
  return (
    <div className="banner red" role="alert" data-hub-unsaved style={{ margin: '6px 12px' }}>
      <b>{HUB_UNSAVED_TITLE}</b> {HUB_UNSAVED_BODY}
    </div>
  );
}

/**
 * Red, and not dismissable: the hub applied the last keys in memory but could not write them to its disk (ADR
 * 0019, prd/08 "Disk full on the NAS"). It stays for as long as the hub says so with its health, and goes with
 * the first write that succeeds.
 */
export function HubStorageBanner() {
  const shown = useLive(hubUnsavedShown);
  return shown ? <HubStorageNotice /> : null;
}
