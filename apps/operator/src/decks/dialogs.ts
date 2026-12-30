import { create } from 'zustand';
import type { Place } from './deckList.ts';
import type { Shared } from './shareRules.ts';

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
  | { do: 'repeat'; id: string; slideId?: string };

export const useAsk = create<{ ask?: Ask }>(() => ({}));
export const ask = (a: Ask | undefined): void => useAsk.setState({ ask: a });
export const shareDeck = (id: string): void => ask({ do: 'share', what: 'deck', id });
