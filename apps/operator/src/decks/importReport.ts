import type { Job } from '@ordo/protocol';
import { loFailed, type NativeImportResult, plural, readNativeResult } from '../lib/pptxImport.ts';
import { jobResultPresentationId } from '../services/jobs.ts';

export type ImportedDeck = {
  jobId: string;
  deckId: string;
  title: string;
  slides: number;
  approximated: number;
};

export const deckTitle = (file: string): string => file.replace(/\.(pptx|ppsx|potx|pptm|pdf)$/i, '');

/** What someone should look at in a deck just imported, in a few plain sentences; none when it came over whole. */
export function worthALook(
  r: NativeImportResult | undefined,
  more: {
    /** The slides could not be made editable. */
    asPictures: boolean;
    /** Slides something was approximated on, and slides with something left out. */
    differ: number;
    missing: number;
    /** The job that still draws parts of some slides. */
    drawing?: Pick<Job, 'state' | 'result'>;
  },
): string[] {
  const out: string[] = [];
  if (more.asPictures) out.push('The slides were imported as images, so their text can’t be edited.');
  if (!r) return out;
  if (r.finishLater) out.push('Some slides show only their text for now. The rest will be added later.');
  const drawing = more.drawing?.state;
  if (r.pending && drawing !== 'done' && drawing !== 'failed')
    out.push('Some images are still being rendered. You can open the deck now.');
  const undrawn = drawing === 'failed' ? r.pending : drawing === 'done' ? loFailed(more.drawing) : 0;
  const missing = Math.max(more.missing, undrawn);
  if (missing) out.push(`Something is missing on ${plural(missing, 'slide')}.`);
  const whole = r.picture + r.compact;
  if (whole)
    out.push(
      r.libreoffice === false
        ? `${plural(whole, 'slide')} kept only text.`
        : `${plural(whole, 'slide')} came in as ${whole === 1 ? 'an image' : 'images'}, so the text can’t be edited.`,
    );
  const differ = [
    ...(more.differ ? [plural(more.differ, 'slide')] : []),
    ...(r.missingFonts.length ? ['some fonts'] : []),
  ];
  if (differ.length) out.push(`${differ.join(' and ').replace(/^s/, 'S')} may look a little different.`);
  return out;
}

/** What a drop of files came to: one summary for all of them (design/31 W12). Reads job results defensively. */
export function importReport(
  started: readonly { id: string; title: string }[],
  jobs: Readonly<Record<string, Job>>,
): {
  done: ImportedDeck[];
  failed: string[];
  fonts: { family: string; decks: number }[];
  /** Jobs that are over, with a deck or without one. */
  ended: number;
} {
  const done: ImportedDeck[] = [];
  let ended = 0;
  const failed: string[] = [];
  const fonts = new Map<string, number>();
  for (const s of started) {
    const j = jobs[s.id];
    if (!j) continue;
    if (j.state === 'failed' || j.state === 'done') ended += 1;
    if (j.state === 'failed') failed.push(s.title);
    if (j.state !== 'done') continue;
    const r = readNativeResult(j.result);
    const deckId = r?.presentationId ?? jobResultPresentationId(j);
    if (!deckId) continue;
    done.push({
      jobId: s.id,
      deckId,
      title: deckTitle(s.title),
      slides: r?.slides ?? 0,
      approximated: r ? r.hybrid + r.picture + r.compact + (r.missing ?? 0) : 0,
    });
    for (const f of new Set(r?.missingFonts ?? [])) fonts.set(f, (fonts.get(f) ?? 0) + 1);
  }
  return {
    ended,
    done,
    failed,
    fonts: [...fonts].map(([family, decks]) => ({ family, decks })).sort((a, b) => b.decks - a.decks),
  };
}

/** The one deck that came in is open: its card has nothing left to offer, and would lie over its slide. */
export const openedAlone = (
  report: Pick<ReturnType<typeof importReport>, 'done' | 'ended'>,
  total: number,
  openDeck: string | undefined,
): boolean => total === 1 && report.ended === 1 && !!openDeck && report.done[0]?.deckId === openDeck;

/** What is said when an import whose box was closed is over. */
export function finishedLine(done: readonly ImportedDeck[], total: number): string {
  if (total > 1) return `Imported ${done.length} of ${total} decks.`;
  return done[0] ? `Imported “${done[0].title}”.` : 'Import complete.';
}
