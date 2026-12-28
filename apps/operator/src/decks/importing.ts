import { create } from 'zustand';
import { sortFiles } from '../lib/fileDrop.ts';
import { toast } from '../state/toasts.ts';
import { goWhereItLands } from './homeStore.ts';

type Drop = { documents: File[]; decks: File[]; folderId?: string; team?: string };

/** Files on their way into the library, for `ImportHost`, which shows them on whatever page is open. */
export const useImporting = create<{ on: boolean; waiting: Drop[]; slot: HTMLElement | null }>(() => ({
  on: false,
  waiting: [],
  slot: null,
}));

/** Import files as decks, into a folder, or as a team's (`newIn`). */
export function importFiles(files: readonly File[], folderId?: string, team?: string): void {
  const { documents, decks, pictures, other } = sortFiles(files);
  const no = [...pictures, ...other];
  if (no.length)
    toast(
      `${no.map((f) => f.name).join(', ')}: only PowerPoint, Google Slides (.pptx), PDF, and deck (.ordo) files can be imported as decks.`,
      'warn',
      8000,
    );
  if (!documents.length && !decks.length) return;
  goWhereItLands(folderId, team);
  useImporting.setState((s) => ({ on: true, waiting: [...s.waiting, { documents, decks, folderId, team }] }));
}
