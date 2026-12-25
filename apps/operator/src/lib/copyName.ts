import type { Presentation } from '@ordo/domain';

/**
 * `title`, or with a number when a deck in this person's lists has that name already: "Hymn (my copy 2)",
 * "Hymn (Dec 27) 2". Two cards with one name and one picture cannot be told apart.
 */
export function freeName(title: string, taken: readonly Pick<Presentation, 'title'>[]): string {
  const names = new Set(taken.map((p) => p.title));
  if (!names.has(title)) return title;
  const copy = /^(.*\((?:my )?copy)(?: \d+)?\)$/.exec(title);
  for (let n = 2; ; n++) {
    const next = copy ? `${copy[1]} ${n})` : `${title} ${n}`;
    if (!names.has(next)) return next;
  }
}
