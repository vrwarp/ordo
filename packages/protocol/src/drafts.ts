import type { Presentation } from '@ordo/domain';

/**
 * Drafts of a person in a deck (design/28 §17.4, ADR 0030): what they changed on a phone and have not put in. Only
 * their own, only with an account. What a PIN changes stays on the phone it was made on.
 */

/** PUT /presentations/:id/draft. */
export type DeckDraftPut = {
  /** The version of the deck the draft was made from. */
  baseRev: number;
  /** The deck as the person has it. */
  draft: Presentation;
  /** The draft on the hub this one goes on from; 0: none. Another one there answers 409 `draft_changed`. */
  draftRev: number;
  /** The slide that was open. */
  slideId?: string;
  /** The deck at `baseRev`: only asked for (409 `draft_base`) when the hub has not kept that version. */
  base?: Presentation;
};
export type DeckDraftSaved = { draftRev: number; savedAt: string };

/** GET /presentations/:id/draft. */
export type DeckDraft = DeckDraftSaved & {
  baseRev: number;
  base: Presentation;
  draft: Presentation;
  slideId?: string;
};
export type DeckDraftRes = { draft?: DeckDraft };
/**
 * POST /presentations/:id/discard: a deck its maker left without changing it. `kept`: it is not as it was made, or somebody
 * has to do with it. `trash`: its entry there, where there is a trash.
 */
export type DiscardRes = { kept: boolean; trash?: string };

/**
 * GET /drafts: the caller's drafts, newest first. `lost`: the deck is gone, or no longer shared with them; then no title,
 * and `words` holds the lines they wrote themselves, to copy out. Nothing of the deck is in it.
 */
export type DraftRow = DeckDraftSaved & {
  presentationId: string;
  title?: string;
  /** How many slides it changes. */
  slides: number;
  lost?: true;
  words?: string[];
};

export const DRAFT_CODES = {
  /** The hub needs the version the draft was made from (`DeckDraftPut.base`). */
  base: 'draft_base',
  /** Another device of the same person saved the draft meanwhile (`draftRev` in the error). */
  changed: 'draft_changed',
  /** A session without a person: its drafts stay on its phone. */
  nobody: 'draft_nobody',
  /** Too many decks with a draft. */
  full: 'draft_full',
} as const;
