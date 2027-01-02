/** The coming Sunday (today when it is one), as a local date. */
export function comingSunday(now = new Date()): Date {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  d.setDate(d.getDate() + ((7 - d.getDay()) % 7));
  return d;
}

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * The name of a deck used again (design/31 W12): a date in the old name, however it is written ("[26.08.21]",
 * "2026-08-21"), becomes the coming date of the same weekday, in the same form; a name without one gets the date
 * of the coming Sunday after it.
 */
export function nameForNextUse(title: string, now = new Date()): string {
  const m = /(\d{4}|\d{2})([.\-/])(\d{1,2})\2(\d{1,2})/.exec(title);
  if (m) {
    const y = m[1]!.length === 2 ? 2000 + Number(m[1]) : Number(m[1]);
    const old = new Date(y, Number(m[3]) - 1, Number(m[4]));
    if (old.getMonth() === Number(m[3]) - 1) {
      const next = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      next.setDate(next.getDate() + ((old.getDay() - next.getDay() + 7) % 7));
      // Used again on its own day, or ahead of it: the week after.
      if (next.getTime() <= old.getTime()) {
        next.setTime(old.getTime());
        next.setDate(next.getDate() + 7);
      }
      const yy = m[1]!.length === 2 ? pad(next.getFullYear() % 100) : String(next.getFullYear());
      return title.replace(m[0], [yy, pad(next.getMonth() + 1), pad(next.getDate())].join(m[2]!));
    }
  }
  const s = comingSunday(now);
  const label = s.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  return `${title.replace(/ \([A-Z][a-z]{2} \d{1,2}\)$/, '')} (${label})`;
}
