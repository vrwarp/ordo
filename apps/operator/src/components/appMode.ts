import { createContext, useContext } from 'react';
import type { Presentation } from '@ordo/domain';
import type { GoogleCopy } from '../lib/googleClip.ts';
import type { MenuItem } from './Menu.tsx';

/** The slides of a file on this computer, as a deck to take them from; `close` when done with it. */
export type FileSlides = {
  deck: Presentation;
  close: () => Promise<void>;
  /** Pictures that could not be had. */
  lost?: number;
};

/**
 * Which app shows a shared view (design/31 W3): Booth (today's operator app) by default, or Decks, whose shell
 * provides it. Shared views leave out in Decks what only a service needs, and offer Present.
 */
export type AppMode = {
  decks: boolean;
  /** Present the deck on this screen, from a slide. Absent in Booth. */
  present?: (id: string, slideId?: string) => void;
  /** Every place the deck can be presented, for a menu. Absent in Booth. */
  presentItems?: (id: string, slideId?: string) => MenuItem[];
  /** The ways to hand the deck out: print, PowerPoint, a deck file. Absent in Booth. */
  downloads?: (id: string) => MenuItem[];
  /** What the File menu does with decks: a new one, a copy, an import. Absent in Booth. */
  file?: (p: Presentation) => MenuItem[];
  /** "Make a copy" of a deck, which opens. Absent in Booth, whose editor makes its own. */
  copy?: (p: Presentation) => Promise<void>;
  /** Links to this deck for people without a PIN. Absent in Booth. */
  share?: (id: string) => void;
  /** Archives or deletes a deck, whichever is chosen when asked. Absent in Booth. */
  remove?: (id: string) => void;
  /** With accounts, where Remove is two entries. */
  archive?: (id: string) => void;
  /** Reads a PowerPoint, PDF or deck file for its slides. Absent in Booth. */
  slidesFrom?: (file: File, tell: (frac: number) => void) => Promise<FileSlides>;
  /** Reads what was copied in Google Slides. Absent in Booth. */
  googleSlides?: (copy: GoogleCopy, tell: (frac: number) => void) => Promise<FileSlides>;
};

export const AppModeContext = createContext<AppMode>({ decks: false });
export const useAppMode = (): AppMode => useContext(AppModeContext);
