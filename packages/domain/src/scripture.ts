/**
 * 0.16.0 SO-6 (milestone 3.9 stub): the scripture provider interface. A provider lists translations and fetches a
 * passage; `parseReference` reads "John 3:16-18"; `slidesFromPassage` makes slides carrying `Slide.scripture`. The
 * registry is EMPTY (no provider ships); no hub route, no UI, no network.
 */
import { newId } from './ids.ts';
import type { ScriptureRef, Slide } from './schemas.ts';

/** Gates exporting the (empty) provider registry to the operator. Off = 0.15.0 (nothing reads it). */
export const SCRIPTURE_PROVIDERS_ON = false;

export type Translation = { id: string; name: string; language?: string };

export interface ScriptureProvider {
  id: string;
  name: string;
  translations(): Promise<Translation[]>;
  passage(ref: ScriptureRef, signal: AbortSignal): Promise<{ text: string; copyright?: string }>;
}

/** The registered providers: none (the interface is the milestone's deliverable). */
export function scriptureProviders(): readonly ScriptureProvider[] {
  return [];
}

/** The canonical book names `parseReference` accepts (case-insensitive, with a few common short forms). */
export const SCRIPTURE_BOOKS: readonly string[] = [
  'Genesis',
  'Exodus',
  'Leviticus',
  'Numbers',
  'Deuteronomy',
  'Joshua',
  'Judges',
  'Ruth',
  '1 Samuel',
  '2 Samuel',
  '1 Kings',
  '2 Kings',
  '1 Chronicles',
  '2 Chronicles',
  'Ezra',
  'Nehemiah',
  'Esther',
  'Job',
  'Psalms',
  'Proverbs',
  'Ecclesiastes',
  'Song of Songs',
  'Isaiah',
  'Jeremiah',
  'Lamentations',
  'Ezekiel',
  'Daniel',
  'Hosea',
  'Joel',
  'Amos',
  'Obadiah',
  'Jonah',
  'Micah',
  'Nahum',
  'Habakkuk',
  'Zephaniah',
  'Haggai',
  'Zechariah',
  'Malachi',
  'Matthew',
  'Mark',
  'Luke',
  'John',
  'Acts',
  'Romans',
  '1 Corinthians',
  '2 Corinthians',
  'Galatians',
  'Ephesians',
  'Philippians',
  'Colossians',
  '1 Thessalonians',
  '2 Thessalonians',
  '1 Timothy',
  '2 Timothy',
  'Titus',
  'Philemon',
  'Hebrews',
  'James',
  '1 Peter',
  '2 Peter',
  '1 John',
  '2 John',
  '3 John',
  'Jude',
  'Revelation',
];
const ALIASES: Record<string, string> = {
  psalm: 'Psalms',
  'song of solomon': 'Song of Songs',
  revelations: 'Revelation',
};

export type ReferenceError = 'too-long' | 'syntax' | 'unknown-book' | 'range';

/** "Book C", "Book C:V" or "Book C:V-W" as a `ScriptureRef` (a whole chapter: verseFrom 0), or a typed error. */
export function parseReference(
  input: string,
  books: readonly string[],
  translation: string,
): { ok: true; ref: ScriptureRef } | { ok: false; error: ReferenceError } {
  if (input.length > 200) return { ok: false, error: 'too-long' };
  const m = /^\s*((?:[1-3]\s*)?[A-Za-z][A-Za-z ]*?)\s+(\d{1,3})(?::(\d{1,3})(?:\s*-\s*(\d{1,3}))?)?\s*$/.exec(
    input,
  );
  if (!m) return { ok: false, error: 'syntax' };
  const name = m[1]!.replace(/\s+/g, ' ').trim().toLowerCase();
  const book = books.find((b) => b.toLowerCase() === name) ?? ALIASES[name];
  if (!book) return { ok: false, error: 'unknown-book' };
  const chapter = Number(m[2]);
  const verseFrom = m[3] ? Number(m[3]) : 0;
  const verseTo = m[4] ? Number(m[4]) : undefined;
  if (verseTo !== undefined && verseTo < verseFrom) return { ok: false, error: 'range' };
  return {
    ok: true,
    ref: {
      translation: translation.slice(0, 200),
      book,
      chapter,
      verseFrom,
      ...(verseTo !== undefined ? { verseTo } : {}),
    },
  };
}

/** A passage as slides of `linesPerSlide` lines each, every slide carrying its part as `Slide.scripture`. */
export function slidesFromPassage(
  ref: ScriptureRef,
  text: string,
  opts: { linesPerSlide: number; provider: string; fetchedAt: string },
): Slide[] {
  const lines = text.split('\n');
  const per = Math.max(1, Math.floor(opts.linesPerSlide));
  const out: Slide[] = [];
  for (let i = 0; i < lines.length; i += per) {
    out.push({
      id: newId(),
      objects: [],
      scripture: {
        ref,
        text: lines.slice(i, i + per).join('\n'),
        fetchedAt: opts.fetchedAt,
        provider: opts.provider,
      },
    });
  }
  return out;
}
