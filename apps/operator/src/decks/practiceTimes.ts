import type { Presentation } from '@ordo/domain';

/** The time of a practice (prd/11 J10), slide by slide. Pure: every function is given the time it is now. */
export type PracticeRun = {
  deckId: string;
  /** How long there is for the talk, when the speaker said so. */
  target?: number;
  /** What each slide has had, without what runs now. */
  ms: Record<string, number>;
  /** The slide that is up. */
  slideId?: string;
  /** Since when its time runs. None: the clock stands. */
  since?: number;
  paused?: boolean;
};

/** A slide that was up for less was only passed on the way to another one. */
export const SHOWN_MS = 1000;

export const newRun = (deckId: string, target?: number): PracticeRun => ({
  deckId,
  ms: {},
  ...(target ? { target } : {}),
});

/** What runs is written down, and the clock goes on from now. */
function settle(r: PracticeRun, now: number): PracticeRun {
  if (r.since === undefined || !r.slideId) return r;
  const had = r.ms[r.slideId] ?? 0;
  return {
    ...r,
    ms: { ...r.ms, [r.slideId]: had + Math.max(0, now - r.since) },
    since: now,
  };
}

/** Another slide is up. The clock starts with the first one. */
export function toSlide(r: PracticeRun, slideId: string, now: number): PracticeRun {
  return { ...settle(r, now), slideId, ...(r.paused ? {} : { since: now }) };
}

export function pause(r: PracticeRun, now: number): PracticeRun {
  const { since: _s, ...rest } = settle(r, now);
  return { ...rest, paused: true };
}

export function resume(r: PracticeRun, now: number): PracticeRun {
  if (!r.paused) return r;
  const { paused: _p, ...rest } = r;
  return rest.slideId ? { ...rest, since: now } : rest;
}

export const slideTime = (r: PracticeRun, id: string | undefined, now: number): number =>
  id ? (settle(r, now).ms[id] ?? 0) : 0;

export const totalTime = (r: PracticeRun, now: number): number =>
  Object.values(settle(r, now).ms).reduce((a, b) => a + b, 0);

export type SlideRow = { id: string; n: number; ms: number };
export type PracticeSummary = {
  total: number;
  /** The slides that were shown, as the deck has them, with the numbers the editor gives them. */
  rows: SlideRow[];
  /** How many of the slides a show has were not shown. */
  missed: number;
};

export function summary(ms: Record<string, number>, deck: Presentation): PracticeSummary {
  const slides = deck.sections.flatMap((s) => s.slides);
  const shown = (id: string) => (ms[id] ?? 0) >= SHOWN_MS;
  return {
    total: Object.values(ms).reduce((a, b) => a + b, 0),
    rows: slides.flatMap((s, i) => (shown(s.id) ? [{ id: s.id, n: i + 1, ms: ms[s.id]! }] : [])),
    missed: slides.filter((s) => !s.hidden && !shown(s.id)).length,
  };
}

/** The deck as it is practiced: every slide waits for the speaker, who may want longer than last time. */
export const untimed = (deck: Presentation): Presentation => mapSlides(deck, ({ durationMs: _d, ...s }) => s);

/** The deck with each slide that was shown moving on after the time it had, in whole seconds. */
export const timed = (deck: Presentation, ms: Record<string, number>): Presentation['sections'] =>
  mapSlides(deck, (s) => {
    const had = ms[s.id] ?? 0;
    return had < SHOWN_MS ? s : { ...s, durationMs: Math.min(3600, Math.round(had / 1000)) * 1000 };
  }).sections;

type Slides = Presentation['sections'][number]['slides'];
const mapSlides = (deck: Presentation, fn: (s: Slides[number]) => Slides[number]): Presentation => ({
  ...deck,
  sections: deck.sections.map((x) => ({ ...x, slides: x.slides.map(fn) })),
});

/** "25" or "7:30" as time; undefined when it is empty or no time. */
export function readTarget(text: string): number | undefined {
  const m = /^\s*(\d{1,3})(?::([0-5]\d))?\s*$/.exec(text);
  const s = m ? Number(m[1]) * 60 + Number(m[2] ?? 0) : 0;
  return s ? s * 1000 : undefined;
}
export function writeTarget(ms: number | undefined): string {
  if (!ms) return '';
  const s = Math.round(ms / 1000);
  return s % 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : String(s / 60);
}

/** What this device remembers of a deck's practices, for one person: times only. */
export type Remembered = { target?: number; last?: { ms: number; at: number } };
type Kept = Remembered & { key: string };
const DECKS = 50;

const time = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined;
function kept(text: string | null): Kept[] {
  let all: unknown;
  try {
    all = JSON.parse(text ?? '[]');
  } catch {
    return [];
  }
  if (!Array.isArray(all)) return [];
  return all.flatMap(
    (
      v: {
        key?: unknown;
        target?: unknown;
        last?: { ms?: unknown; at?: unknown };
      } | null,
    ) => {
      if (typeof v?.key !== 'string') return [];
      const target = time(v.target);
      const ms = time(v.last?.ms);
      const at = time(v.last?.at);
      return [
        {
          key: v.key,
          ...(target ? { target } : {}),
          ...(ms && at ? { last: { ms, at } } : {}),
        },
      ];
    },
  );
}
export const recall = (text: string | null, key: string): Remembered =>
  kept(text).find((k) => k.key === key) ?? {};
/** The stored text with this deck's newest first; the oldest fall out. */
export const remember = (text: string | null, key: string, what: Remembered): string =>
  JSON.stringify([{ ...what, key }, ...kept(text).filter((k) => k.key !== key)].slice(0, DECKS));
