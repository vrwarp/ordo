import type { SlideObject, TextObject } from '@ordo/domain';
import { useMemo, useSyncExternalStore } from 'react';
import { scoped } from '../core/storeKeys.ts';
import { WORDS } from '../state/copies.ts';
import { pageScope } from '../state/session.ts';
import type { SpellAnswer, SpellAsk } from './worker.ts';

/*
 * Spelling of slide words. The text is drawn on a canvas, so the browser's own spell check never sees it. Words are
 * looked up once and remembered; until the dictionaries have answered, nothing is marked.
 */

const OFF = 'ordo.spelling.off';

const known = new Map<string, boolean>();
/** Words on their way to the dictionaries. */
const asked = new Map<string, Promise<void>>();
let on = true;
try {
  on = !localStorage.getItem(OFF);
} catch {
  /* private mode */
}

let mine = new Set<string>();
/** Where `mine` was read from. */
let keptAt: string | undefined;
/** The words called right by whoever is here: each person's own in Decks, as today's in Booth and with a PIN. */
function myWords(): Set<string> {
  const at = scoped(WORDS, pageScope());
  if (at === keptAt) return mine;
  keptAt = at;
  mine = new Set();
  try {
    for (const w of JSON.parse(localStorage.getItem(at) ?? '[]') as unknown[])
      if (typeof w === 'string') mine.add(w);
  } catch {
    /* private mode */
  }
  return mine;
}

let version = 0;
const listeners = new Set<() => void>();
const tell = () => {
  version++;
  for (const fn of listeners) fn();
};
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

let worker: Worker | undefined;
let last = 0;
const waiting = new Map<number, (a: SpellAnswer) => void>();
function ask(q: Omit<SpellAsk, 'id'>): Promise<SpellAnswer> {
  if (!worker) {
    worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'spelling' });
    worker.addEventListener('message', (e: MessageEvent<SpellAnswer>) => {
      waiting.get(e.data.id)?.(e.data);
      waiting.delete(e.data.id);
    });
  }
  const id = ++last;
  return new Promise((done) => {
    waiting.set(id, done);
    worker!.postMessage({ id, ...q } satisfies SpellAsk);
  });
}

export type Word = { start: number; end: number; word: string };

const LINK = /\S*(?:\/\/|@|\p{L}\.\p{L}{2,}\/|www\.|\.(?:com|org|net|church|edu|tv|io)\b)\S*/giu;
const WORD = /[\p{L}\p{N}][\p{L}\p{M}\p{N}'’]*/gu;

/** The English words of `text` worth looking up: no addresses, initials, numbers or other alphabets. */
export function wordsOf(text: string): Word[] {
  const plain = text.replace(LINK, (s) => ' '.repeat(s.length));
  const out: Word[] = [];
  for (const m of plain.matchAll(WORD)) {
    const raw = m[0].replace(/['’]+$/, '');
    if (raw.length < 2 || /\p{N}/u.test(raw)) continue;
    if (!/^[\p{Script=Latin}\p{M}'’]+$/u.test(raw)) continue;
    // Capitals are initials or a style ("GOD IS GOOD"), which the dictionaries read badly.
    if (raw === raw.toUpperCase() && raw.length < 5) continue;
    out.push({ start: m.index, end: m.index + raw.length, word: raw.replaceAll('’', "'") });
  }
  return out;
}

const english = (lang: string | undefined) => !lang || /^en\b/i.test(lang);

/** The words of a text box to look up: those marked as another language are left out. */
export function boxWords(o: TextObject): Word[] {
  const foreign = (o.runs ?? []).filter((r) => r.lang !== undefined && !english(r.lang));
  if (!english(o.style.lang) && !o.runs?.some((r) => r.lang && english(r.lang))) return [];
  return wordsOf(o.text).filter((w) => !foreign.some((r) => r.start < w.end && w.start < r.end));
}

const right = (w: string) => {
  const own = myWords();
  return own.has(w) || own.has(w.toLowerCase()) || known.get(w) !== false;
};

async function look(words: readonly string[]): Promise<void> {
  const all = [...new Set(words)].filter((w) => !known.has(w));
  const fresh = all.filter((w) => !asked.has(w));
  if (fresh.length) {
    const answer = ask({ words: fresh }).then((a) => {
      for (const w of fresh) asked.delete(w);
      if (a.failed) return;
      const bad = new Set(a.bad);
      for (const w of fresh) known.set(w, !bad.has(w));
      tell();
    });
    for (const w of fresh) asked.set(w, answer);
  }
  await Promise.all(all.map((w) => asked.get(w)));
}

/** The misspelled words of a text box, as far as they are looked up. */
export const mistakesOf = (o: TextObject): Word[] => boxWords(o).filter((w) => !right(w.word));

/** The misspelled words of each text box, looked up as they change. */
export function useSpelling(objects: readonly SlideObject[], enabled: boolean): Map<string, Word[]> {
  const v = useSyncExternalStore(
    subscribe,
    () => version,
    () => version,
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: `v` changes when words were looked up
  return useMemo(() => {
    const out = new Map<string, Word[]>();
    if (!enabled || !on) return out;
    const texts = objects.filter((o): o is TextObject => o.type === 'text' && !!o.text && !o.warp);
    void look(texts.flatMap((o) => boxWords(o).map((w) => w.word)));
    for (const o of texts) {
      const bad = mistakesOf(o);
      if (bad.length) out.set(o.id, bad);
    }
    return out;
  }, [objects, enabled, v]);
}

/** Every word of `texts` looked up; false when the dictionaries could not be read. */
export async function checkAll(texts: readonly TextObject[]): Promise<boolean> {
  const words = texts.flatMap((o) => boxWords(o).map((w) => w.word));
  await look(words);
  return words.every((w) => known.has(w));
}

export async function suggestionsFor(word: string): Promise<string[]> {
  return (await ask({ suggest: word })).suggestions ?? [];
}

/** A word right for good on this computer. */
export function keepWord(word: string): void {
  const own = myWords().add(word);
  try {
    localStorage.setItem(scoped(WORDS, pageScope()), JSON.stringify([...own]));
  } catch {
    /* private mode: right until the page is closed */
  }
  tell();
}

export const spellingOn = (): boolean => on;
export function setSpelling(next: boolean): void {
  on = next;
  try {
    if (on) localStorage.removeItem(OFF);
    else localStorage.setItem(OFF, '1');
  } catch {
    /* private mode */
  }
  tell();
}
