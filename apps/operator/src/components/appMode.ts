import { createContext, useContext } from 'react';
import type { Presentation } from '@ordo/domain';
import type { MenuItem } from './Menu.tsx';

/**
 * Which app shows a shared view (design/31 W3): Booth (today's operator app) by default, or Decks, whose shell
 * provides it. Shared views leave out in Decks what only a service needs, and offer Present.
 */
export type AppMode = {
  decks: boolean;
  /** Present the deck, from a slide. Absent in Booth. */
  present?: (id: string, slideId?: string) => void;
  /** The ways to hand the deck out: print, PowerPoint, a deck file. Absent in Booth. */
  downloads?: (id: string) => MenuItem[];
  /** What the File menu does with decks: a new one, a copy, an import. Absent in Booth. */
  file?: (p: Presentation) => MenuItem[];
  /** Links to this deck for people without a PIN. Absent in Booth. */
  share?: (id: string) => void;
};

export const AppModeContext = createContext<AppMode>({ decks: false });
export const useAppMode = (): AppMode => useContext(AppModeContext);
