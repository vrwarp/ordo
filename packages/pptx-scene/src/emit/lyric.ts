import type { Emitted } from './types.ts';
import type { TextObject } from '@ordo/domain';
import { visibleChars } from '../emit-ctx.ts';
import { isFooter, isTitle, masterClass } from '../inherit.ts';
import { scriptClasses } from '../fontmap.ts';

/*
 * Which text of a slide is its lyric box.
 */

/** A lyric box candidate with its visible characters counted once. */
interface Candidate {
  t: Emitted;
  chars: number;
}

/** The lyric box of a slide and, on a bilingual slide, the box of its other language. */
export function lyricOf(texts: Emitted[]): { lyric: TextObject; translation?: TextObject } | undefined {
  const own: Candidate[] = [];
  for (const t of texts) {
    if (t.e.from !== 'slide') continue;
    const chars = visibleChars(t.o.text);
    if (chars > 0) own.push({ t, chars });
  }
  const best = (list: Candidate[], score: (c: Candidate) => number) => {
    let top: Candidate | undefined;
    let topScore = Number.NEGATIVE_INFINITY;
    for (const c of list) {
      const v = score(c);
      if (v > topScore) {
        top = c;
        topScore = v;
      }
    }
    return top ? { lyric: top.t.o } : undefined;
  };
  const chars = (c: Candidate) => c.chars;
  const body = own.filter((c) => c.t.e.ph && masterClass(c.t.e.ph.type) === 'body');
  if (body.length) return bilingual(body) ?? best(body, chars);
  const other = own.filter((c) => !isTitle(c.t.e.ph) && !isFooter(c.t.e.ph));
  if (other.length) return bilingual(other) ?? best(other, (c) => c.chars * Math.max(1, c.t.area));
  return best(
    own.filter((c) => isTitle(c.t.e.ph)),
    chars,
  );
}

/** Two candidate boxes count as one per language when the smaller holds at least this share of the text. */
const BILINGUAL_SHARE = 0.5;

/**
 * What a Han, Kana or Hangul character weighs against a Latin one when comparing lengths: the same line in
 * Korean, Chinese or Japanese takes a quarter to a half of the characters it takes in English.
 */
const WIDE_SCRIPT_WEIGHT = 2.5;

const WIDE_SCRIPT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

/**
 * A bilingual slide (design/27 §4 "Church mappings"): when the two candidates with the most text (Han, Kana
 * and Hangul weighed as `WIDE_SCRIPT_WEIGHT` Latin characters) are in different languages and of
 * comparable length, the lyric box is the first of them in reading order: the left one of two side by side,
 * else the upper one.
 */
function bilingual(list: Candidate[]): { lyric: TextObject; translation: TextObject } | undefined {
  if (list.length < 2) return undefined;
  const weighed = list.map((c) => ({ c, n: textWeight(c.t.o.text) })).sort((x, y) => y.n - x.n);
  const [a, b] = weighed;
  if (!a || !b || b.n < BILINGUAL_SHARE * a.n || sameLanguage(a.c.t.o, b.c.t.o)) return undefined;
  const A = a.c.t.o.box;
  const B = b.c.t.o.box;
  const overlap = Math.min(A.y + A.h, B.y + B.h) - Math.max(A.y, B.y);
  const sideBySide = overlap > 0.5 * Math.min(A.h, B.h);
  const aFirst = sideBySide ? A.x <= B.x : A.y <= B.y;
  return aFirst ? { lyric: a.c.t.o, translation: b.c.t.o } : { lyric: b.c.t.o, translation: a.c.t.o };
}

/** The length of a text for comparing two languages: visible characters, wide scripts weighed more. */
function textWeight(s: string): number {
  let n = 0;
  for (const ch of s) if (ch.trim()) n += WIDE_SCRIPT.test(ch) ? WIDE_SCRIPT_WEIGHT : 1;
  return n;
}

/**
 * Whether two text objects are in the same language, comparing like with like: they differ when most of
 * their text is in different script classes (Latin, East Asian, complex), or when both carry a language
 * and the primary subtags differ. A box without a language is taken to match one with it in its script.
 */
function sameLanguage(a: TextObject, b: TextObject): boolean {
  if (scriptClassOf(a.text) !== scriptClassOf(b.text)) return false;
  const la = primaryLang(a);
  const lb = primaryLang(b);
  return !la || !lb || la === lb;
}

function primaryLang(o: TextObject): string {
  return o.style.lang?.split('-')[0]?.toLowerCase() ?? '';
}

/** The script class most of a text's visible characters are in (fontmap.ts `scriptClasses`). */
function scriptClassOf(text: string): 'latin' | 'ea' | 'cs' {
  const n = { latin: 0, ea: 0, cs: 0 };
  const classes = scriptClasses(text);
  for (let i = 0; i < classes.length; i++) if (text.charCodeAt(i) > 0x20) n[classes[i]!]++;
  return n.ea > n.latin && n.ea >= n.cs ? 'ea' : n.cs > n.latin ? 'cs' : 'latin';
}
