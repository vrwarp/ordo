import { createContext, useContext } from 'react';

/**
 * Which app shows a shared view (design/31 W3): Booth (today's operator app) by default, or Decks, whose shell
 * provides it. Shared views leave out in Decks what only a service needs, and offer Present.
 */
export type AppMode = {
  decks: boolean;
  /** Present the deck, from a slide. Absent in Booth. */
  present?: (id: string, slideId?: string) => void;
};

export const AppModeContext = createContext<AppMode>({ decks: false });
export const useAppMode = (): AppMode => useContext(AppModeContext);
