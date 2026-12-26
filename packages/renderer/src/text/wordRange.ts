/** If `offset` falls in the middle of a surrogate pair in `text`, snap it to the pair's start. */
export function snapCodePoint(text: string, offset: number): number {
  const n = text.length;
  const clamped = Math.max(0, Math.min(n, Math.trunc(offset)));
  if (clamped > 0 && clamped < n) {
    const hi = text.charCodeAt(clamped - 1);
    const lo = text.charCodeAt(clamped);
    if (hi >= 0xd800 && hi <= 0xdbff && lo >= 0xdc00 && lo <= 0xdfff) return clamped - 1;
  }
  return clamped;
}

const WORD_CHAR = /[\p{L}\p{N}\p{M}_']/u;

/**
 * Return the `[start, end)` word range around `offset` in `text` (for double-click selection).
 */
export function wordRangeAt(text: string, offset: number): { start: number; end: number } {
  const n = text.length;
  if (n === 0) return { start: 0, end: 0 };
  let at = snapCodePoint(text, offset);
  if (at >= n) at = snapCodePoint(text, n - 1);

  const isSpace = (i: number) => /\s/.test(text[i] ?? '');
  const isWord = (i: number) => WORD_CHAR.test(String.fromCodePoint(text.codePointAt(i) ?? 0));

  // If right after a word character and currently on whitespace/punctuation, prefer the word just before.
  if (!isWord(at) && at > 0 && isWord(snapCodePoint(text, at - 1))) {
    at = snapCodePoint(text, at - 1);
  }

  const kind = isWord(at) ? 'word' : isSpace(at) ? 'space' : 'punct';
  const matches = (i: number) =>
    kind === 'word'
      ? isWord(i)
      : kind === 'space'
        ? isSpace(i) && text[i] !== '\n'
        : !isWord(i) && !isSpace(i);

  let start = at;
  while (start > 0) {
    const prev = snapCodePoint(text, start - 1);
    if (text[prev] === '\n' || !matches(prev)) break;
    start = prev;
  }

  let end = at;
  while (end < n) {
    if (text[end] === '\n' || !matches(end)) break;
    const cp = text.codePointAt(end) ?? 0;
    end += cp > 0xffff ? 2 : 1;
  }

  return { start, end };
}
