import { api } from '@ordo/client';
import type { Presentation } from '@ordo/domain';
import type { Job } from '@ordo/protocol';
import type { FileSlides } from '../components/appMode.ts';
import { confirmDialog } from '../components/Confirm.tsx';
import { loadHubCaps } from '../lib/hubCaps.ts';
import { documentFields, importCaps, readNativeFallback, readNativeResult } from '../lib/pptxImport.ts';
import { useVenueLive } from '../lib/venueLive.ts';
import { jobGone, jobResultPresentationId } from '../services/jobs.ts';
import { sendDocument } from '../services/sendDocument.ts';
import { useLibrary } from '../state/library.ts';
import { SERVICE_RUNS } from './importing.ts';

/** The job when it ended. A hub that does not answer for a while is asked again. */
async function ended(id: string, onProgress: (frac: number) => void): Promise<Job> {
  let misses = 0;
  for (;;) {
    try {
      const j = await api<Job>(`/jobs/${id}`);
      misses = 0;
      onProgress(j.progress ?? 0);
      if (j.state === 'done' || j.state === 'failed') return j;
    } catch (e) {
      if (jobGone(e)) throw new Error('Reading this file was interrupted. Choose it again.');
      if (++misses > 20) throw e;
    }
    await new Promise((r) => setTimeout(r, 600));
  }
}

/**
 * The slides of a file, for another deck to take some of (Decks). The hub imports the file as a deck that is archived
 * from the start, so it is never listed; `close` deletes it once its slides are taken or not wanted.
 */
export async function slidesFrom(file: File, tell: (frac: number) => void): Promise<FileSlides> {
  if (useVenueLive.getState().live) throw new Error(SERVICE_RUNS);
  const fonts = useLibrary.getState().data.fonts;
  const close = (id: string) => async () => {
    await api(`/presentations/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => undefined);
  };
  if (/\.ordo$/i.test(file.name)) {
    const { openDeckFile } = await import('./deckFile.ts');
    const { deck } = await openDeckFile(
      file,
      fonts,
      tell,
      undefined,
      (families) =>
        confirmDialog(
          'Add its fonts too?',
          `These slides use fonts not in this library: ${families.slice(0, 8).join(', ')}${families.length > 8 ? '…' : ''}. Adding them makes them available to every deck. Without them, text will use a similar font.`,
          'Add the fonts',
        ),
      true,
    );
    return { deck, close: close(deck.id) };
  }
  const caps = await importCaps(undefined, () => loadHubCaps());
  const choice = { mode: 'native', extendBackgrounds: false } as const;
  const sent = await sendDocument(file, {
    fields: [...documentFields(file.name, choice, caps), ['aside', '1']],
    extendBackgrounds: choice.extendBackgrounds,
    caps,
    fonts,
    live: false,
    onProgress: (_phase, frac) => tell(frac * 0.5),
  });
  let job = await ended(sent.id, (f) => tell(0.5 + f * 0.3));
  const instead = readNativeFallback(job.result);
  if (instead) job = await ended(instead.jobId, (f) => tell(0.5 + f * 0.3));
  if (job.state === 'failed') throw new Error(job.error || 'Couldn’t read the file.');
  const result = readNativeResult(job.result);
  const id = result?.presentationId ?? jobResultPresentationId(job);
  if (!id) throw new Error('The file doesn’t contain any slides ordo can read.');
  try {
    // LibreOffice draws what ordo cannot after the deck is in: a slide taken before that would never get it.
    if (result?.loJobId && result.pending) await ended(result.loJobId, (f) => tell(0.8 + f * 0.2));
    const deck = await api<Presentation>(`/presentations/${encodeURIComponent(id)}`);
    return { deck, close: close(id) };
  } catch (e) {
    await close(id)();
    throw e;
  }
}
