import { upload } from '@ordo/client';
import { type Job, PHONE_IMPORT_BYTES } from '@ordo/protocol';
import { create } from 'zustand';
import { isPptxName, readNativeFallback } from '../../lib/pptxImport.ts';
import { jobEnd, jobResultPresentationId } from '../../services/jobs.ts';
import { errorText, toast } from '../../state/toasts.ts';
import { deckTitle } from '../importReport.ts';
import { goWhereItLands } from '../homeStore.ts';

/** Where a phone's import goes: a folder, else whose it is (`homeStore.newIn`). */
export type PhonePlace = { folderId?: string; team?: string };
export type PhoneImport = {
  key: number;
  title: string;
  phase: 'sending' | 'waiting' | 'reading' | 'done' | 'failed';
  frac: number;
  deckId?: string;
  error?: string;
};

/** The files a phone sends to be new decks. They go on when the sheet is closed, and then say so themselves. */
export const usePhoneImports = create<{ items: PhoneImport[]; open: boolean }>(() => ({
  items: [],
  open: false,
}));

let keys = 0;
const patch = (key: number, p: Partial<PhoneImport>) =>
  usePhoneImports.setState((s) => ({ items: s.items.map((x) => (x.key === key ? { ...x, ...p } : x)) }));

/** Why a phone does not send this file; undefined: it does. */
export function phoneRefuses(f: Pick<File, 'name' | 'size'>): string | undefined {
  if (/\.ordo$/i.test(f.name)) return 'Deck (.ordo) files can only be imported on a computer.';
  if (!isPptxName(f.name) && !/\.pdf$/i.test(f.name)) return 'Choose a PowerPoint or PDF file.';
  if (f.size > PHONE_IMPORT_BYTES)
    return `This file is larger than ${PHONE_IMPORT_BYTES / 1024 ** 2} MB. Import it on a computer.`;
  return undefined;
}

/** One after another. The hub reads them: a phone has neither the memory nor the time for it. */
export async function importOnPhone(files: readonly File[], to: PhonePlace): Promise<void> {
  const mine = files.map((f): PhoneImport => {
    const error = phoneRefuses(f);
    return {
      key: ++keys,
      title: deckTitle(f.name),
      phase: error ? 'failed' : 'sending',
      frac: 0,
      ...(error ? { error } : {}),
    };
  });
  usePhoneImports.setState((s) => ({ items: [...mine, ...s.items] }));
  if (mine.some((x) => !x.error)) goWhereItLands(to.folderId, to.team);
  for (const [i, f] of files.entries()) {
    const it = mine[i]!;
    if (it.error) continue;
    try {
      const deckId = await send(f, to, (p) => patch(it.key, p));
      patch(it.key, { phase: 'done', frac: 1, deckId });
      if (!usePhoneImports.getState().open) toast(`“${it.title}” was imported.`, 'ok');
    } catch (e) {
      const error = errorText(e);
      patch(it.key, { phase: 'failed', error });
      if (!usePhoneImports.getState().open)
        toast(`“${it.title}” was not imported. ${error}`, 'error', 10_000);
    }
  }
}

async function send(f: File, to: PhonePlace, tell: (p: Partial<PhoneImport>) => void): Promise<string> {
  const form = new FormData();
  if (isPptxName(f.name)) form.append('renderer', 'native');
  if (to.folderId) form.append('folderId', to.folderId);
  form.append('file', f, f.name);
  const query = !to.folderId && to.team ? `?place=${encodeURIComponent(to.team)}` : '';
  const sent = await upload<Job>(`/import/document${query}`, form, (frac) => tell({ frac: frac * 0.5 }));
  const follow = (id: string) =>
    jobEnd(id, (j) =>
      tell({ phase: j.state === 'queued' ? 'waiting' : 'reading', frac: 0.5 + (j.progress ?? 0) * 0.5 }),
    );
  let job = await follow(sent.id);
  const instead = readNativeFallback(job.result);
  if (instead) job = await follow(instead.jobId);
  if (job.state === 'failed') throw new Error(job.error || 'The file could not be read.');
  const id = jobResultPresentationId(job);
  if (!id) throw new Error('The file doesn’t contain any slides ordo can read.');
  return id;
}

/** What is over goes from the list; what still runs stays. */
export const clearPhoneImports = () =>
  usePhoneImports.setState((s) => ({
    items: s.items.filter((x) => x.phase !== 'done' && x.phase !== 'failed'),
  }));
