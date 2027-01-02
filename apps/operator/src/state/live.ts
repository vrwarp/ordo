import type { LiveState } from '@ordo/domain';
import { initialState } from '@ordo/live-state';
import type { BudgetRow, SupervisedStats } from '@ordo/client';
import type { OutputHealthEntry, RoomLive } from '@ordo/protocol';
import type { CoreStats, GoLivePrepare, OfflineCheck, OfflineEntry } from '../core/protocol.ts';
import { create } from 'zustand';
import type { CacheIntegrity } from '../lib/health.ts';
import type { KeptDecks } from '../core/keptDecks.ts';
import type { Ready } from '../core/ready.ts';
import type { WaitingItem } from '../core/waiting.ts';
import type { Authority, Reconcile } from '../lib/liveCore.ts';

export type LiveStore = {
  state: LiveState;
  authority: Authority;
  reconcile: Reconcile;
  hubConnected: boolean;
  /**
   * The core has had a live state from the hub since this page loaded. Until then `state` is the empty one the
   * page starts with (or what the core restored), not news: nothing that must not open over a service decides on it.
   */
  stateKnown: boolean;
  /** The core's `look`; undefined: nothing of it yet. */
  look?: string;
  /** Ever connected since load (distinguishes "connecting" from "lost"). */
  everConnected: boolean;
  /** When the connection to the hub was last lost (this computer's clock); undefined: never since the page loaded. */
  hubLostAt?: number;
  /** The hub refused this operator's session (review item 5): the outputs stay on the hub; sign in. */
  hubRefused?: 'unauthorized' | 'forbidden';
  /**
   * Decks, while the socket is down: the hub answers requests all the same, as on a network that lets no WebSocket through.
   * Undefined: not known yet, or the socket is up.
   */
  hubAnswers?: boolean;
  pending: number;
  health: Record<string, OutputHealthEntry>;
  /**
   * Since when (hub ms) the hub has not been able to save the live state: its disk is full (ADR 0019). The
   * service runs on in the hub's memory; a red banner says what to do. Undefined while the hub saves.
   */
  hubUnsaved?: number;
  /** Clear-all confirm pending until this time (ms). */
  clearAllUntil?: number;
  ownCache: { ready: number; total: number; failed: number; manifestId?: string };
  conflict?: { hubPlaylist?: string; localPlaylist?: string };
  /** A service that ended here goes on at the hub, where somebody used it since: end it, or follow it. */
  endedUsed?: { playlist?: string };
  /** What was done here and the hub has not got yet, or got lately (design/42). */
  changes: WaitingItem[];
  /** What this computer has for the sessions to come; undefined: nobody asked. */
  ready?: Ready;
  /** The decks kept on this computer (design/43), by id. */
  kept: KeptDecks;
  /** The screens whose page this computer has saved, by output id: they open here without the hub. */
  screensSaved: Record<string, true>;
  /** Why the hub refused the last goLive, shown in a dialog. */
  goLiveError?: string;
  /**
   * The playlist somebody pressed Go live on, from the press until it was sent, refused or given up. Live shows it meanwhile,
   * and does not offer to go live with it a second time.
   */
  goingLive?: string;
  /** A Go live the hub is preparing beside the running service (W41's toast, design/29 M8). */
  goLivePrepare?: GoLivePrepare;
  /** This PC started the live service without the hub and holds it until End service. */
  held: boolean;
  /** It runs on this computer by choice: "This computer only" (design/39 §4). */
  alone: boolean;
  /** The hub is gone during a service and the screens are another computer's: that one runs it (design/39 §8). */
  waiting: boolean;
  /** What runs in each room, on a hub with rooms. */
  rooms: RoomLive[];
  /** Playlists downloaded for offline use, by playlist id. */
  offline: Record<string, OfflineEntry>;
  /** The last answer to an offline check, by playlist id. */
  offlineChecks: Record<string, OfflineCheck>;
  /** A Go live asked for while the hub is not connected: the playlist awaiting the operator's answer. */
  localGoLive?: string;
  /** It is to run on this computer only, whether the hub is there or not (design/39 §4). */
  localAlone?: boolean;
  /** Wall-clock offset/rtt for diagnostics. */
  clock: { offset: number; rtt: number };
  /** Result of the last cache integrity check after Launch (prd/08). */
  cacheCheck?: { at: number; message: string | null; rows: CacheIntegrity[] };
  // ---- isolation (design/25) ----
  /** The core worker is restarting or has missed heartbeats: the UI shows "recovering". */
  recovering: boolean;
  /** The supervisor spent the core's restart budget. */
  coreGaveUp: boolean;
  /** Supervisor stats of the operator's own workers (core, thumbnails). */
  workers: SupervisedStats[];
  /** Budgets counted in the core worker and on the main thread. */
  coreBudgets: BudgetRow[];
  mainBudgets: BudgetRow[];
  /** The core's own stats: main-thread stall as it sees it, bus endpoints. */
  core?: CoreStats;
  /** Actions posted to the core and not yet acknowledged. */
  unacknowledged: number;
  supervisionKey?: string;
};

const SAVED_KEY = 'ordo.op.screensSaved';
function savedScreens(): Record<string, true> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(SAVED_KEY) ?? '{}');
    return v && typeof v === 'object' ? (v as Record<string, true>) : {};
  } catch {
    return {};
  }
}
/** The windows of this computer have said that their page is saved. */
export function noteSavedScreens(ids: readonly string[]): void {
  const have = useLive.getState().screensSaved;
  if (ids.every((id) => have[id])) return;
  const screensSaved = { ...have, ...Object.fromEntries(ids.map((id) => [id, true as const])) };
  useLive.setState({ screensSaved });
  try {
    localStorage.setItem(SAVED_KEY, JSON.stringify(screensSaved));
  } catch {
    /* only for this visit, then */
  }
}

export const useLive = create<LiveStore>(() => ({
  state: initialState(),
  authority: 'hub',
  reconcile: null,
  hubConnected: false,
  stateKnown: false,
  everConnected: false,
  pending: 0,
  health: {},
  kept: {},
  ownCache: { ready: 0, total: 0, failed: 0 },
  held: false,
  alone: false,
  waiting: false,
  rooms: [],
  changes: [],
  screensSaved: savedScreens(),
  offline: {},
  offlineChecks: {},
  clock: { offset: 0, rtt: 0 },
  recovering: false,
  coreGaveUp: false,
  workers: [],
  coreBudgets: [],
  mainBudgets: [],
  unacknowledged: 0,
}));
