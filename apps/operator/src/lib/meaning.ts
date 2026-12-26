/** What words mean, for the finder: asks workers/meaning.worker.ts, and does without where that cannot run. */
import type { MeaningReq, MeaningRes } from '../workers/meaning.worker.ts';

/** Longer nobody waits: the finder then goes by the words alone. */
const WAIT_MS = 8000;
let worker: Worker | undefined;
let asked = 0;
const waiting = new Map<number, (fits?: number[]) => void>();

function ask(what: Omit<MeaningReq, 'nr'>): Promise<number[] | undefined> {
  return new Promise((done) => {
    const nr = ++asked;
    const end = (fits?: number[]) => {
      clearTimeout(timer);
      waiting.delete(nr);
      done(fits);
    };
    const timer = setTimeout(end, WAIT_MS);
    waiting.set(nr, end);
    try {
      if (!worker) {
        worker = new Worker(new URL('../workers/meaning.worker.ts', import.meta.url), {
          type: 'module',
          name: 'ordo-meaning',
        });
        worker.addEventListener('message', (ev: MessageEvent<MeaningRes>) =>
          waiting.get(ev.data.nr)?.(ev.data.fits),
        );
        worker.addEventListener('error', () => {
          for (const none of [...waiting.values()]) none();
        });
      }
      worker.postMessage({ nr, ...what } satisfies MeaningReq);
    } catch {
      end();
    }
  });
}

const songs = new Map<string, number[]>();
const key = (verses: readonly string[]) => verses.join('\n\n');
/** How well each idea fits a song, verse by verse; at once if it was asked before. */
export const knownFits = (verses: readonly string[]): number[] | undefined => songs.get(key(verses));
export async function songFits(verses: readonly string[]): Promise<number[] | undefined> {
  const have = knownFits(verses);
  if (have || !verses.length) return have;
  const fits = await ask({ for: 'song', texts: [...verses] });
  if (fits) songs.set(key(verses), fits);
  return fits;
}
/** How near each idea is to what somebody typed, 1 the same. */
export const searchFits = (text: string): Promise<number[] | undefined> =>
  ask({ for: 'search', texts: [text] });
