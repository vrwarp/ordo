import { createContext, useContext } from 'react';
import type { Presentation } from '@ordo/domain';
import type { ItemAccess } from '@ordo/protocol';
import type { MenuItem } from './Menu.tsx';

/** The slides of a file on this computer, as a deck to take them from; `close` when done with it. */
export type FileSlides = {
  deck: Presentation;
  close: () => Promise<void>;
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
  /** Remote places a phone can send slides to (TV over Google Cast, another computer by code). Absent in Booth. */
  phonePresentItems?: (id: string, slideId?: string) => MenuItem[];
  /** Open the pairing modal to present this deck on another computer. Absent in Booth and for guests. */
  pair?: (id: string, slideId?: string) => void;
  /** "Keep on this computer" (design/43), for a menu. Absent in Booth and for guests. */
  keep?: (id: string) => MenuItem[];
  /** The ways to hand the deck out: print, PowerPoint, a deck file. Absent in Booth. */
  downloads?: (id: string) => MenuItem[];
  /** What the File menu does with decks: a new one, a copy, an import (`onImport` opens its dialog). Absent in Booth. */
  file?: (p: Presentation, onImport: () => void) => MenuItem[];
  /** Imports files as new decks, beside this one where that is allowed. Absent in Booth. */
  importNew?: (files: readonly File[], beside: Presentation) => void;
  /** "Make a copy" of a deck, which opens. Absent in Booth, whose editor makes its own. */
  copy?: (p: Presentation) => Promise<void>;
  /** What a template's editor can do besides (design/50). Absent in Booth. */
  template?: {
    /** Starts a deck from it, and opens that. */
    use: (p: Presentation) => Promise<void>;
    /** Asks for a name and who has it, and saves deck or template `id` as a new template. */
    saveAs: (id: string) => void;
    /** It is open now: remembered as it is, to be put back later. True: it was just made, and opens on its layouts. */
    opened: (p: Presentation) => boolean;
    /** Who else has it, in words; empty when nobody does. */
    others: (a: ItemAccess) => string;
  };
  /** Links to this deck for people without a PIN. Absent in Booth. */
  share?: (id: string) => void;
  /** Archives or deletes a deck, whichever is chosen when asked. Absent in Booth. */
  remove?: (id: string) => void;
  /** With accounts, where Remove is two entries. */
  archive?: (id: string) => void;
  /** Reads a PowerPoint, PDF or deck file for its slides. Absent in Booth. */
  slidesFrom?: (file: File, tell: (frac: number) => void) => Promise<FileSlides>;
};

export const AppModeContext = createContext<AppMode>({ decks: false });
export const useAppMode = (): AppMode => useContext(AppModeContext);
