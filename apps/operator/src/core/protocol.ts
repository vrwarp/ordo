import type { BudgetRow, ClientMessageBody, RtcSignalIn } from '@ordo/client';
import type { LiveState, ResolvedPlaylist } from '@ordo/domain';
import type {
  ItemAccess,
  Job,
  OrdoApp,
  OutputHealthEntry,
  RoomLive,
  Settings,
  SettingsKey,
} from '@ordo/protocol';
import type { Action, KeyFace } from '@ordo/surfaces';
import type { AccessKind, LibraryData } from '../lib/libraryData.ts';
import type { Authority, Reconcile } from '../lib/liveCore.ts';
import type { SearchDoc } from '../lib/search.ts';
import type { KeptDecks } from './keptDecks.ts';
import type { Ready } from './ready.ts';
import type { SavedHere, WaitingItem } from './waiting.ts';

/**
 * Messages between the operator's main thread (host: React, keys, HID/MIDI, window handles) and its core
 * worker (hub socket, live state, fallback-bus authority, library, cache fill, budgets). design/25.
 *
 * The worker posts a view model in slices, and only the slices that changed. Big immutable objects (the
 * resolved playlist, library entities) are posted once and referenced by revision afterwards, so a GO
 * costs the main thread one small structured clone.
 */

export type Source = 'keyboard' | 'streamdeck' | 'midi' | 'ui';

/** Controller methods the main thread may call on the core (args are structured-cloneable). */
export type CallName =
  | 'go'
  | 'select'
  | 'goToSection'
  | 'clear'
  | 'goLive'
  /** Something new in the running service, and shown at once if asked (design/42 steps 7 and 8). */
  | 'take'
  | 'endService'
  | 'startShow'
  | 'updateShow'
  | 'endShow'
  /** What a show's TV played has come to its end (design/46). */
  | 'reportEnded'
  /** The show as it is after one Next, for the slide ahead on a TV: answers with a ui `afterNext` event. */
  | 'afterNext'
  /** "Keep on this computer" (design/43), and no longer. */
  | 'keepDeck'
  | 'letDeckGo'
  /** What a show of this deck would lack here: answers with a ui `showLacks` event. */
  | 'showLacks'
  | 'sendMessage'
  | 'dismissMessage'
  | 'lowerThird'
  | 'timerStart'
  | 'timerStop'
  | 'timerReset'
  | 'stageTimer'
  | 'media'
  | 'music'
  | 'runTrigger'
  | 'stepLights'
  | 'resolveConflict'
  /** End the hub's copy of a service that ended here, or follow it (`ended-used`). */
  | 'resolveEnded'
  /** A change the hub left out: take ours all the same, or let theirs be (`WaitingItem.left`). */
  | 'decideWaiting'
  /** Fixes an older version kept in the page's storage. */
  | 'oldFixes'
  /** What the sessions to come lack here; and get it. */
  | 'readyLook'
  | 'readyGet'
  /** Send what waits for the hub now. */
  | 'sendHome'
  | 'activateFallback'
  /** Go live from this PC with the hub unreachable (design/17 "Going live without the hub"). */
  | 'goLiveLocal'
  /** Check whether a playlist can be run from this PC: answers with a ui `offlineCheck` event. */
  | 'offlineCheck'
  /** Download a playlist's media and fonts to this PC so it can go live without the hub. */
  | 'offlineDownload'
  | 'offlineCancel'
  /** W41's button: go live from the hub's saved copy instead of waiting for the library (design/29 M8). */
  | 'goLiveSaved'
  /** ADR 0015: closed-manifest live adjustments (operate role only). */
  | 'showLooks'
  | 'skipItem'
  | 'arrangeItem'
  /** For the band (prd/16): key, tempo, note and rises of a song in the running service; and a rehearsal of it. */
  | 'bandItem'
  | 'rehearse'
  | 'rehearseAudience'
  | 'hideItemSlides'
  | 'editSlideText'
  /** A Bible passage over what is live (design/49), and another of its parts. */
  | 'showPassage'
  | 'passagePart';

/** What the Timers tab asks of the speaker's timer; the core adds the time. */
export type StageTimerCall =
  | { k: 'stageTimer.start'; lengthMs: number; warn: boolean }
  | { k: 'stageTimer.warn'; on: boolean }
  | { k: 'stageTimer.stop' | 'stageTimer.resume' | 'stageTimer.reset' | 'stageTimer.clear' };

/** A Go live being prepared on the hub (design/29 M8): W41's toast. */
export type GoLivePrepare = {
  playlistId: string;
  /** The playlist's name, as W41 quotes it. */
  title: string;
  pct: number;
  /** A service is live: the screens keep showing it until the new one is ready. */
  live: boolean;
  /** Set once the saved copy is offered (after 5 s, while live): "3 days ago". */
  savedAgo?: string;
};

export type LibKey =
  | 'presentations'
  | 'playlists'
  | 'media'
  | 'fonts'
  | 'themes'
  | 'folders'
  | 'playlistFolders';
export const LIB_KEYS: readonly LibKey[] = [
  'presentations',
  'playlists',
  'media',
  'fonts',
  'themes',
  'folders',
  'playlistFolders',
];

/** Changes to the library since the last post (entities by reference identity on the worker side). */
export type LibPatch = {
  seq?: number;
  upsert?: Partial<Record<LibKey, { id: string }[]>>;
  remove?: Partial<Record<LibKey, string[]>>;
  settings?: Settings;
  jobs?: Record<string, Job>;
  /** What changed in `LibraryData.access`, by kind and item id (null: no longer there); null: the hub has no accounts now. */
  access?: Partial<Record<AccessKind, Record<string, ItemAccess | null>>> | null;
};

/** A local library write the main thread made after a successful API call (the hub delta confirms). */
export type LibOp =
  | { k: 'upsert'; key: LibKey; entity: { id: string } }
  | { k: 'remove'; key: LibKey; id: string }
  | { k: 'settings'; key: SettingsKey; value: unknown };

export type SearchFilter = {
  kind?: 'presentation' | 'media';
  includeArchived?: boolean;
  folderId?: string | null;
  tag?: string;
  limit?: number;
};
/** A search result without its (large) normalized haystack. */
export type SearchHit = Omit<SearchDoc, 'h' | 't'>;

export type ChaosMsg =
  | { k: 'dispatchLater'; action: Action; delayMs: number }
  | { k: 'throw'; reason: string }
  | { k: 'hang'; ms: number };

/** Whose core this is (design/34 §6): the app, and where on this computer its copies are kept. */
export type CoreHome = {
  app?: OrdoApp;
  /** Added to the keys of the library copy and the show: one for each person in Decks. Empty: Booth, and PINs. */
  scope?: string;
  /** The room this computer is set to (design/39 §4); none: the first, or the church has only one. */
  room?: string;
  /** False: signed in without "Keep me signed in", so the library is never written to this computer. */
  keep?: boolean;
  /**
   * The booth computer, which opens to run a service whoever used it last: what an operator's sign-in needs to open the
   * screens stays in the copy when the next one may only prepare.
   */
  opensToRun?: boolean;
  /** True for local-only Guest Decks: uses isolated 'ordo-guest-core'/'ordo-guest-files' and skips hub WS/fetches. */
  guest?: boolean;
};

/** `file`: packed; `missing`: files it does not have. `error`: why it could not be, and nothing was changed. */
export type WeekendAnswer = { sessions?: string[]; file?: Blob; missing?: number; error?: string };

export type MainToCore =
  | ({
      t: 'init';
      role: 'operate' | 'edit';
      appVersion: string;
      generation: number;
      test: boolean;
      /** The room's screens were opened from this tab, before a reload or since. */
      launched: boolean;
    } & CoreHome)
  | { t: 'launched'; on: boolean }
  /** The person signed in chose, or not, to stay signed in on this computer (`CoreHome.keep`). */
  | { t: 'keep'; keep: boolean; opensToRun?: boolean }
  | { t: 'action'; aid: string; action: Action; source: Source }
  | { t: 'call'; aid: string; name: CallName; args: unknown[] }
  | { t: 'hub.send'; m: ClientMessageBody }
  | { t: 'hub.kick' }
  /** Somebody asks for the connection: try now, not when the next attempt is due. */
  | { t: 'hub.retry' }
  /** Decks: a save went otherwise than `hubAnswers` says. Ask the hub now. */
  | { t: 'hub.ask' }
  /** The operator signed in again after the hub refused the session: reconnect now. */
  | { t: 'hub.resume' }
  /** A fresh fallback-bus port for one window (transferred; the window holds the other end). */
  | { t: 'bus.port'; outputId: string; port: MessagePort }
  /** Legacy path: a port the main thread bridges to window.postMessage for a window without a port. */
  | { t: 'bus.relay'; outputId: string; port: MessagePort }
  | { t: 'bus.drop'; outputId: string }
  /** A paired iPad's connection (design/42 step 12): it hears what the windows hear, and says nothing but how it is. */
  | { t: 'bus.peer'; device: string; port: MessagePort }
  | { t: 'bus.peerGone'; device: string }
  /** Main-thread watchdog tick (every 250 ms). */
  | { t: 'tick'; at: number; hidden?: boolean }
  | { t: 'lib.op'; op: LibOp }
  | { t: 'lib.seed'; snapshot: import('@ordo/protocol').LibrarySnapshot }
  | { t: 'lib.reload' }
  | { t: 'search'; reqId: number; q: string; f: SearchFilter }
  /** Saved here while the hub is away; answered (`saved`) once it is written down. */
  | { t: 'save'; reqId: number; saves: SavedHere[] }
  /** The weekend in one file, for a stick; and one that another laptop saved (design/42 step 6). */
  | { t: 'weekend.pack'; reqId: number }
  | { t: 'weekend.open'; reqId: number; file: Blob }
  | { t: 'deck.key'; reqId: number; face: KeyFace; w: number; h: number }
  | { t: 'deck.strip'; reqId: number; title: string; sub: string; w: number; h: number }
  | { t: 'budget.reset'; kind: string }
  | { t: 'cache.retry' }
  | { t: 'chaos'; c: ChaosMsg };

/**
 * The live part of the view model. `state.resolved` and `state.cues` (both change only at goLive) are
 * stripped and posted separately by revision.
 */
export type LiveSlice = {
  state: LiveState;
  resolvedRev: number;
  cuesRev: number;
  authority: Authority;
  reconcile: Reconcile;
  pending: number;
  hubConnected: boolean;
  everConnected: boolean;
  /** The hub has sent a live state since this core started (the page's `stateKnown`). */
  stateKnown: boolean;
  /**
   * Another one each time the state is looked at anew: a core that started, a hub that is back. What ran before that is not
   * news, and its lights are not sent (services/surfaces.ts).
   */
  look: string;
  /** The hub refused this operator's credentials (expired session): not a hub loss; sign in again. */
  hubRefused?: 'unauthorized' | 'forbidden';
  /** Decks, while the socket is down: whether the hub answers requests all the same (`ChangesPoll`). */
  hubAnswers?: boolean;
  ownCache: { ready: number; total: number; failed: number; manifestId?: string };
  clock: { offset: number; rtt: number; fallback: boolean };
  /** This PC started the live service without the hub and holds it until End service. */
  held: boolean;
  /** The hub is gone during a service and the screens are another computer's: that one runs it. */
  waiting: boolean;
  /** Held by choice: "This computer only" (design/39 §4). */
  alone: boolean;
};

/** A playlist's files on this PC (Download for offline use). */
export type OfflineEntry = {
  state: 'downloading' | 'ready' | 'partial' | 'failed';
  ready: number;
  total: number;
  failed: number;
  bytesReady: number;
  bytesTotal: number;
  /** When the last download finished (ms). */
  at?: number;
  error?: string;
};

/** The answer to `offlineCheck`: whether the playlist resolves from the cached library, and what is missing. */
export type OfflineCheck = {
  playlistId: string;
  ok: boolean;
  /** Why it cannot go live from this PC (a missing presentation, media still processing). */
  error?: string;
  /** Media and fonts not on this PC (names), when it resolves. */
  missing: string[];
  files: number;
  hubConnected: boolean;
};

export type EndpointInfo = {
  /** Channel the bus currently uses: the one that last heard the window ('both' before it spoke). */
  active: 'port' | 'window' | 'both' | 'none';
  port: boolean;
  relay: boolean;
  /** Ms since the last message from the window on any channel (-1: never). */
  sinceRxMs: number;
  ready: boolean;
};

export type CoreStats = {
  generation: number;
  /** Ms since the main thread's last 250 ms tick, as seen by the core worker. */
  mainThreadStallMs: number;
  /** Largest stall in the last minute. */
  mainThreadStallMaxMs: number;
  endpoints: Record<string, EndpointInfo>;
  persistFailures: number;
};

export type ViewModelMsg = {
  t: 'vm';
  live?: LiveSlice;
  /** Posted only when the resolved playlist object changes. */
  resolved?: { rev: number; value: ResolvedPlaylist | undefined };
  /** Posted only when the cue list object changes. */
  cues?: { rev: number; value: LiveState['cues'] };
  health?: Record<string, OutputHealthEntry>;
  /**
   * The hub cannot save the live state since this hub time (its disk is full; ADR 0019), null once it can again.
   * Posted when it changes.
   */
  hubUnsaved?: number | null;
  /** What runs in each room (design/39 §4). Posted when it changes, on a hub with rooms only. */
  rooms?: RoomLive[];
  budgets?: BudgetRow[];
  stats?: CoreStats;
  /** What this computer has for the sessions to come (`ready.ts`). */
  ready?: Ready;
  /** The decks kept on this computer (design/43). Posted when it changes. */
  kept?: KeptDecks;
  /** What was done here and the hub has not got yet, or got lately. Posted when it changes. */
  waiting?: WaitingItem[];
  /** Playlists downloaded (or downloading) for offline use, by playlist id. */
  offline?: Record<string, OfflineEntry>;
};

export type UiEvent =
  /** A service that ended here goes on at the hub, used by somebody since; without `open` nothing is left to decide. */
  | { k: 'endedUsed'; open?: true; playlist?: string }
  | { k: 'clearAllUntil'; until?: number }
  /** A hand-back conflict to decide; without `open` the dialog is closed (nothing left to decide). */
  | { k: 'conflict'; open?: true; hubPlaylist?: string; localPlaylist?: string }
  | { k: 'goLiveError'; reason: string }
  /** W41's progress toast; without `p` it is closed and no Go live is on its way (it was sent, or given up). */
  | { k: 'goLivePrepare'; p?: GoLivePrepare }
  | { k: 'offlineCheck'; result: OfflineCheck }
  /** The answer to `showLacks`: the names of the files that are not here. */
  | { k: 'showLacks'; deckId: string; lacks: string[] }
  /** The answer to `afterNext`: what of the live state would be different, a part that would be gone as undefined. */
  | { k: 'afterNext'; ask: number; changed: Partial<LiveState> };

export type CoreToMain =
  | { t: 'ready'; generation: number }
  | ViewModelMsg
  | {
      t: 'lib';
      rev: number;
      full?: { data: LibraryData; source: 'none' | 'cache' | 'hub' };
      patch?: LibPatch;
      error?: string;
    }
  | { t: 'ack'; aid: string }
  | { t: 'log'; level: 'info' | 'warn' | 'error'; text: string }
  | { t: 'toast'; text: string; kind: 'info' | 'warn' | 'error' | 'ok'; ms?: number }
  | { t: 'ui'; e: UiEvent }
  | { t: 'hub'; e: 'welcome'; appVersion: string }
  | { t: 'hub'; e: 'bye'; reason: string }
  /** The hub refused the credentials (once per refusal, not per reconnect attempt). */
  | { t: 'hub'; e: 'auth'; reason: 'unauthorized' | 'forbidden' }
  | { t: 'rtc'; m: RtcSignalIn }
  | { t: 'search.res'; reqId: number; hits: SearchHit[] }
  | { t: 'weekend'; reqId: number; answer: WeekendAnswer }
  | { t: 'saved'; reqId: number }
  | { t: 'deck.res'; reqId: number; px: Uint8ClampedArray | null }
  /** The window's bus has been silent: offer it a fresh port. */
  | { t: 'bus.need'; outputId: string };
