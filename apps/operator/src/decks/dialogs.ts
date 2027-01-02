import { create } from 'zustand';
import type { Place } from './deckList.ts';
import type { ForWhom } from './templates.ts';
import type { Shared } from './shareRules.ts';
import { keepStarted } from './untouched.ts';

/** What a template's file becomes. */
export type OpenAs = { as: 'deck' } | { as: 'template'; who?: ForWhom };

/** Decks' own dialogs, opened from anywhere: they are loaded when the first one is asked for (Dialogs.tsx). */
export type Ask =
  | { do: 'share'; what: Shared; id: string }
  /** `to`: the place chosen when it opens. */
  | { do: 'move'; what: Shared; id: string; to?: Place }
  | { do: 'folder'; inside?: string; place?: Place }
  | { do: 'new-team' }
  | { do: 'team'; id: string }
  | { do: 'booth' }
  | { do: 'keep'; id: string }
  /** Saves a deck, or a template, as a new template. */
  | { do: 'template'; id: string }
  /** Which of the church's fonts go into the file of template `id`. */
  | { do: 'file-fonts'; id: string; fonts: string[] }
  /** A file with a template is opened: what it is to be here. Undefined: nothing. */
  | { do: 'open-template'; title: string; done: (as: OpenAs | undefined) => void }
  /** The slides of a template, and the way to start a deck from it: in `folder`, or as `team`'s. */
  | { do: 'look'; id: string; folder?: string; team?: string }
  | { do: 'repeat'; id: string; slideId?: string };

export const useAsk = create<{ ask?: Ask }>(() => ({}));
export const ask = (a: Ask | undefined): void => {
  // Whoever shares, moves or keeps a new deck means to have it, though nothing in it is changed yet.
  if (a && 'id' in a && a.do !== 'look') keepStarted(a.id);
  useAsk.setState({ ask: a });
};
export const shareDeck = (id: string): void => ask({ do: 'share', what: 'deck', id });
