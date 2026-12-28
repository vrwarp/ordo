import { log } from '../services/log.ts';
import { journalLeftBehind } from './draftJournal.ts';

/** What the page knows when it decides whether "Restore unsaved drafts?" may open (`mayPromptRecovery`). */
export type RecoveryGate = {
  /** The library has loaded. */
  loaded: boolean;
  /** The regular layout (the venue PC, a tablet), not a phone's. */
  regular: boolean;
  /** A phone or a capped session. */
  restricted: boolean;
  signedOut: boolean;
  /** This device runs services (its core's role is operate): its live keys must never meet a modal dialog. */
  operate: boolean;
  liveRunning: boolean;
  /** This PC is the fallback authority. */
  fallback: boolean;
  /** The page has had a live state from the hub since it loaded. */
  liveKnown: boolean;
  hubConnected: boolean;
  /** The page has given the hub its start-up wait (the Shell's 3 s) to answer. */
  waited: boolean;
};

/**
 * Whether the draft prompt may open now. On a device that runs services it waits until the page knows the live
 * state: after a reload the library can be there before the hub's first live state, and deciding on the empty
 * state the page starts with put the dialog over a running service, where it keeps Right and Escape to itself
 * until it is answered. With the hub unreachable nothing will say more than the page restored itself, so it
 * decides on that once the start-up wait is over.
 */
export function mayPromptRecovery(g: RecoveryGate): boolean {
  if (!g.loaded || !g.regular || g.restricted || g.signedOut) return false;
  if (!g.operate) return true;
  if (g.liveRunning || g.fallback) return false;
  return g.liveKnown || (g.waited && !g.hubConnected);
}

/** Nothing to restore on this page any more: what goes into the journal from now on is this page's own work. */
let settled = false;

/** Reset recovery gate when switching between Guest Mode and Trusted Mode. */
export function resetDraftRecovery(): void {
  settled = false;
}

/**
 * Offers the drafts of an earlier session (`checkStartupDraftRecovery`). Most starts have none, so what restores them,
 * the drafts of playlists and settings included, is loaded only when there is something in the journal. If it cannot be
 * loaded, nothing is lost: the drafts stay in the journal and the next start offers them.
 */
export async function offerDraftRecovery(
  role: 'operate' | 'edit',
  stillClear: () => boolean = () => true,
): Promise<void> {
  if (settled) return;
  if (!(await journalLeftBehind()).length) {
    settled = true;
    return;
  }
  try {
    const { checkStartupDraftRecovery } = await import('./draftRecovery.ts');
    await checkStartupDraftRecovery(role, stillClear);
  } catch (e) {
    settled = true;
    log('error', `the drafts of an earlier session could not be offered: ${String(e)}`);
  }
}
