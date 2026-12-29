/**
 * The keys of the core worker's store on this computer (`ordo-operator`), apart from the engine so that signing out
 * can clear them without loading it (state/copies.ts).
 */

/** Persisted core state (live state, authority, unconfirmed commands, processed action ids). */
export const CORE_KEY = 'core';
export const LEGACY_LIVE_KEY = 'live';
export const OFFLINE_KEY = 'ordo.offline';
/** "Get ready to run without the hub": that it was asked for, and which sessions were ready (`ready.ts`). */
export const READY_KEY = 'ordo.ready';
/** A show (design/31): its deck, stored once, and its state without the deck, stored at every change. */
export const SHOW_DECK_KEY = 'show-deck';
export const SHOW_STATE_KEY = 'show-state';
export const LIB_KEY = 'library';
/** The decks of "Keep on this computer" (design/43), with the files each had. */
export const KEPT_DECKS_KEY = 'kept-decks';
/** What the hub has not got yet (`waiting.ts`): nobody's in particular, and never cleared by signing out. */
export const WAITING_KEY = 'waiting';
/** The scope of the saved copy of the running service (`saveCopy`, packages/client). */
export const COPY_SCOPE = 'operate';

/** What one person may see: their library copy, the decks they keep here, and their show. One for each person in Decks (`scoped`). */
export const PERSONAL_KEYS: readonly string[] = [LIB_KEY, KEPT_DECKS_KEY, SHOW_DECK_KEY, SHOW_STATE_KEY];

/** A personal key: one for each person in Decks, today's own for Booth and the PINs (no scope). */
export const scoped = (key: string, scope: string | undefined): string => (scope ? `${key}:${scope}` : key);

/** What a room has of its own on this computer (design/39 §4): the first room's keys are those from before there were rooms. */
export const inRoom = (key: string, room: string | undefined): string => (room ? `${key}@${room}` : key);
