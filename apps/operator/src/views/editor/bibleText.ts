import { api } from '@ordo/client';
import { type BibleRef, type BibleVerse, translationLabel, typedRefText, WEB_PROTESTANT } from '@ordo/domain';
import { create } from 'zustand';
import { errorText } from '../../state/toasts.ts';
import type { Verses } from './ops/verses.ts';

/** The Bible texts of the hub (design/33 §6, §9): which there are, the one used last, and a passage from one. */

export type Translation = { id: string; name: string; by: 'esv' | 'apiBible' | 'ordo' };
export type BibleStatus = {
  configured: { esv: boolean; apiBible: boolean };
  translations: Translation[];
  problem?: string;
};
type Answer = {
  translation: string;
  reference: string;
  verses: BibleVerse[];
  copyright: string;
  provider: string;
};
export type Found = Verses & { copyright: string };

const LAST = 'decks.translation';

export const useBible = create<{ status?: BibleStatus; failed?: string; last: string }>(() => {
  let last = '';
  try {
    last = localStorage.getItem(LAST) ?? '';
  } catch {
    /* private mode */
  }
  return { last };
});

let asked: Promise<void> | undefined;
/** Asks the hub once which translations it has; again after a failure. */
export function loadBible(): Promise<void> {
  asked ??= api<BibleStatus>('/bible').then(
    (status) => useBible.setState({ status, failed: undefined }),
    (e) => {
      asked = undefined;
      useBible.setState({ failed: errorText(e) });
    },
  );
  return asked;
}

/** The translation used last, else the hub's first: the ESV where there is a key, else the World English Bible. */
export function chosenTranslation(s: { status?: BibleStatus; last: string }): string {
  const all = s.status?.translations ?? [];
  return (all.find((t) => t.id === s.last) ?? all[0])?.id ?? '';
}

export function rememberTranslation(id: string): void {
  useBible.setState({ last: id });
  try {
    localStorage.setItem(LAST, id);
  } catch {
    /* private mode */
  }
}

/** The names that may stand after a reference: "john 3:16 esv". */
export const typedNames = (s?: BibleStatus): string[] =>
  s?.translations.map((t) => translationLabel(t.id)) ?? [];
export const typedTranslation = (s: BibleStatus | undefined, name: string): string | undefined =>
  s?.translations.find((t) => translationLabel(t.id) === name)?.id;

/** How long typing pauses before a passage is looked up. The World English Bible is on the hub, so at once. */
export const pauseFor = (translation: string): number => (translation === WEB_PROTESTANT ? 0 : 500);

const KEPT = 40;
const kept = new Map<string, Promise<Found>>();
/** A passage, asked for once: the services count every lookup. */
export function lookUp(translation: string, parts: readonly BibleRef[] | string): Promise<Found> {
  const ref = typeof parts === 'string' ? parts : typedRefText(parts);
  const key = `${translation}|${ref}`;
  const had = kept.get(key);
  if (had) return had;
  const q = new URLSearchParams({ translation, ref });
  const got = api<Answer>(`/bible/passage?${q}`).then((a) => ({
    translation: a.translation,
    book: a.reference.replace(/\s+\d+([:–—,\s-].*)?$/, ''),
    provider: a.provider,
    verses: a.verses,
    copyright: a.copyright,
  }));
  kept.set(key, got);
  got.catch(() => kept.delete(key));
  if (kept.size > KEPT) kept.delete(kept.keys().next().value!);
  return got;
}
