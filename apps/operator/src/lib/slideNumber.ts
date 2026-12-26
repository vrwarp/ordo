/**
 * A slide's number typed during a show, then Enter (design/31 W7), as in PowerPoint and Google Slides. Any other key
 * forgets the number and does what it always does.
 */
export type NumberKey = {
  /** The digits typed so far. */
  typed: string;
  /** The slide to go to, now. */
  go?: number;
  /** The key was the number's: nobody else acts on it. */
  taken: boolean;
};

const DIGITS = 4;

/** What `key` does to the number typed so far, in a show of `count` slides. */
export function numberKey(typed: string, key: string, count: number): NumberKey {
  if (/^\d$/.test(key)) {
    // No slide is numbered 0, so a number does not start with it.
    const next = typed || key !== '0' ? typed + key : '';
    return { typed: next.length > DIGITS ? typed : next, taken: true };
  }
  if (!typed) return { typed: '', taken: false };
  if (key === 'Enter') {
    const n = Number(typed);
    // A number no slide has stays, so the page goes on saying so.
    return n <= count ? { typed: '', go: n, taken: true } : { typed, taken: true };
  }
  if (key === 'Backspace') return { typed: typed.slice(0, -1), taken: true };
  return { typed: '', taken: key === 'Escape' };
}
