import type { Job } from '@ordo/protocol';
import { readNativeResult } from '../lib/pptxImport.ts';
import { jobResultPresentationId } from '../services/jobs.ts';

export type ImportedDeck = {
  jobId: string;
  deckId: string;
  title: string;
  slides: number;
  approximated: number;
};

/** What a drop of files came to: one summary for all of them (design/31 W12). Reads job results defensively. */
export function importReport(
  started: readonly { id: string; title: string }[],
  jobs: Readonly<Record<string, Job>>,
): { done: ImportedDeck[]; failed: string[]; fonts: { family: string; decks: number }[] } {
  const done: ImportedDeck[] = [];
  const failed: string[] = [];
  const fonts = new Map<string, number>();
  for (const s of started) {
    const j = jobs[s.id];
    if (!j) continue;
    if (j.state === 'failed') failed.push(s.title);
    if (j.state !== 'done') continue;
    const r = readNativeResult(j.result);
    const deckId = r?.presentationId ?? jobResultPresentationId(j);
    if (!deckId) continue;
    done.push({
      jobId: s.id,
      deckId,
      title: s.title.replace(/\.(pptx|ppsx|potx|pptm|pdf)$/i, ''),
      slides: r?.slides ?? 0,
      approximated: r ? r.hybrid + r.picture + r.compact + (r.missing ?? 0) : 0,
    });
    for (const f of new Set(r?.missingFonts ?? [])) fonts.set(f, (fonts.get(f) ?? 0) + 1);
  }
  return {
    done,
    failed,
    fonts: [...fonts].map(([family, decks]) => ({ family, decks })).sort((a, b) => b.decks - a.decks),
  };
}
