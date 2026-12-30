import { waits } from './sessions.ts';
import { toast } from '../../../state/toasts.ts';
import { ApiFailure } from '@ordo/client';

/*
 * Decks' saving by itself, and what is said when a save fails (part of the editor's store, editorStore.ts).
 */

/**
 * How Decks saves (design/31 W4), set by its shell; in Booth nothing is set and saving is a button. `by`: this
 * person's name, for the history and for a second version of a slide two people changed at once.
 */
export type AutoSave = { by: () => string; onSecond?: (second: { n: number; deleted: boolean }[]) => void };

export let autoSave: AutoSave | undefined;

export function setAutoSave(a: AutoSave | undefined): void {
  autoSave = a;
  told.clear();
}

/** Why a deck did not save by itself, by deck: said once, not at each of Decks' tries. */
export const told = new Map<string, string>();

/** A save that did not work. Decks tries again by itself, so there it is told once, until a save works. */
export function sayUnsaved(id: string, words: string, kind: 'warn' | 'error', ms?: number): void {
  if (autoSave && !waits) {
    if (told.get(id) === words) return;
    told.set(id, words);
  }
  toast(words, kind, ms);
}

/** What Decks shows a lasting line about instead: the hub is away, or the sign-in ended. */
export const shownElsewhere = (e: unknown): boolean =>
  !!autoSave && !waits && (!(e instanceof ApiFailure) || e.status === 0 || e.status === 401);
