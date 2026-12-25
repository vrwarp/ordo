import { create } from 'zustand';
import { sortFiles } from '../lib/fileDrop.ts';
import { useVenueLive } from '../lib/venueLive.ts';
import { toast } from '../state/toasts.ts';

type Drop = { documents: File[]; decks: File[]; folderId?: string };

/** The folder Home shows: new decks and imports go there. It stays open while the person is in a deck. */
export const useFolder = create<{ id?: string }>(() => ({}));

/** Files on their way into the library, for `ImportHost`, which shows them on whatever page is open. */
export const useImporting = create<{ on: boolean; waiting: Drop[]; slot: HTMLElement | null }>(() => ({
  on: false,
  waiting: [],
  slot: null,
}));

export const SERVICE_RUNS = 'A service is running at the church, and nothing can be imported until it ends.';

/** Import files as decks, into a folder. */
export function importFiles(files: readonly File[], folderId?: string): void {
  if (useVenueLive.getState().live) {
    toast(SERVICE_RUNS, 'warn', 8000);
    return;
  }
  const { documents, decks, pictures, other } = sortFiles(files);
  const no = [...pictures, ...other];
  if (no.length)
    toast(
      `${no.map((f) => f.name).join(', ')}: only PowerPoint, PDF and deck (.ordo) files become decks.`,
      'warn',
      8000,
    );
  if (!documents.length && !decks.length) return;
  useImporting.setState((s) => ({ on: true, waiting: [...s.waiting, { documents, decks, folderId }] }));
}
