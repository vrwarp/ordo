/** Bible references as people type them (design/31 W12 "Bible passage"). Pure; shared by Decks and the hub. */

/** Id (as in USFM, which API.Bible uses), name, chapters, verses, and other names; prefixes of a name work too. */
const TABLE = `GEN|Genesis|50|1533|gn
EXO|Exodus|40|1213|ex
LEV|Leviticus|27|859|lv
NUM|Numbers|36|1288|nm,nb
DEU|Deuteronomy|34|959|dt
JOS|Joshua|24|658|jsh
JDG|Judges|21|618|jdg,jdgs
RUT|Ruth|4|85|rth
1SA|1 Samuel|31|810|1sm
2SA|2 Samuel|24|695|2sm
1KI|1 Kings|22|816|1kgs,1kin
2KI|2 Kings|25|719|2kgs,2kin
1CH|1 Chronicles|29|942|1chr
2CH|2 Chronicles|36|822|2chr
EZR|Ezra|10|280|
NEH|Nehemiah|13|406|
EST|Esther|10|167|
JOB|Job|42|1070|jb
PSA|Psalm|150|2461|psalms,ps,pss,psm
PRO|Proverbs|31|915|prv
ECC|Ecclesiastes|12|222|qoh
SNG|Song of Solomon|8|117|song of songs,song,sos,sng
ISA|Isaiah|66|1292|
JER|Jeremiah|52|1364|jr
LAM|Lamentations|5|154|
EZK|Ezekiel|48|1273|ezk
DAN|Daniel|12|357|dn
HOS|Hosea|14|197|
JOL|Joel|3|73|jl
AMO|Amos|9|146|
OBA|Obadiah|1|21|
JON|Jonah|4|48|jnh
MIC|Micah|7|105|
NAM|Nahum|3|47|
HAB|Habakkuk|3|56|
ZEP|Zephaniah|3|53|
HAG|Haggai|2|38|
ZEC|Zechariah|14|211|
MAL|Malachi|4|55|
MAT|Matthew|28|1071|mt
MRK|Mark|16|678|mk,mrk
LUK|Luke|24|1151|lk
JHN|John|21|879|jn,jhn
ACT|Acts|28|1007|
ROM|Romans|16|433|rm
1CO|1 Corinthians|16|437|
2CO|2 Corinthians|13|257|
GAL|Galatians|6|149|
EPH|Ephesians|6|155|
PHP|Philippians|4|104|php,phil
COL|Colossians|4|95|
1TH|1 Thessalonians|5|89|
2TH|2 Thessalonians|3|47|
1TI|1 Timothy|6|113|1tm
2TI|2 Timothy|4|83|2tm
TIT|Titus|3|46|
PHM|Philemon|1|25|phm,phlm
HEB|Hebrews|13|303|
JAS|James|5|108|jas,jms
1PE|1 Peter|5|105|1pt
2PE|2 Peter|3|61|2pt
1JN|1 John|5|105|1jn
2JN|2 John|1|13|2jn
3JN|3 John|1|14|3jn
JUD|Jude|1|25|
REV|Revelation|22|404|revelations,rv`;

export type BibleBook = { id: string; name: string; chapters: number; verses: number };
type Named = BibleBook & { also: string[] };

export const BIBLE_BOOKS: readonly BibleBook[] = TABLE.split('\n').map((l): Named => {
  const [id, name, chapters, verses, also] = l.split('|') as [string, string, string, string, string];
  return { id, name, chapters: +chapters, verses: +verses, also: also.split(',').filter(Boolean) };
});

/** Chapters `chapter` to `endChapter` whole when `verse` is absent, else from one verse to another. */
export type BibleRef = {
  book: BibleBook;
  chapter: number;
  verse?: number;
  endChapter: number;
  endVerse?: number;
};

const squash = (s: string) => s.toLowerCase().replace(/[\s.]/g, '');

/** The book a name, a usual abbreviation or the start of a name means; undefined when none or several fit. */
export function findBook(typed: string): BibleBook | undefined {
  const q = squash(
    typed
      .replace(/^\s*(iii|third|3rd)\s+/i, '3')
      .replace(/^\s*(ii|second|2nd)\s+/i, '2')
      .replace(/^\s*(i|first|1st)\s+/i, '1'),
  );
  if (q.length < 2) return undefined;
  const books = BIBLE_BOOKS as readonly Named[];
  const exact = books.find(
    (b) => squash(b.name) === q || b.id.toLowerCase() === q || b.also.some((a) => squash(a) === q),
  );
  if (exact) return exact;
  const starts = books.filter((b) => squash(b.name).startsWith(q));
  return starts.length === 1 ? starts[0] : undefined;
}

/** "Jn 3:16-18", "Psalm 23", "1 cor 13.4–7", "Gen 1:1-2:3", "Jude 3". Undefined when it is not one passage. */
export function parseBibleRef(text: string): BibleRef | undefined {
  const m =
    /^\s*((?:[1-3]|i{1,3}|first|second|third|1st|2nd|3rd)?\s*[a-z][a-z.\s]*?)\s*(\d+)(?:\s*[:.v]\s*(\d+))?(?:\s*[-–—]\s*(\d+)(?:\s*[:.]\s*(\d+))?)?\s*$/i.exec(
      text,
    );
  if (!m) return undefined;
  const book = findBook(m[1]!);
  if (!book) return undefined;
  const [a, b, c, d] = [m[2], m[3], m[4], m[5]].map((x) => (x === undefined ? undefined : Number(x)));
  let ref: BibleRef;
  if (b === undefined && book.chapters === 1 && d === undefined && !(a === 1 && c === undefined))
    ref = { book, chapter: 1, verse: a!, endChapter: 1, endVerse: c ?? a! };
  else if (b === undefined) {
    if (d !== undefined) return undefined;
    ref = { book, chapter: a!, endChapter: c ?? a! };
  } else if (d !== undefined) ref = { book, chapter: a!, verse: b, endChapter: c!, endVerse: d };
  else ref = { book, chapter: a!, verse: b, endChapter: a!, endVerse: c ?? b };
  if (ref.chapter < 1 || ref.endChapter > book.chapters || ref.endChapter < ref.chapter) return undefined;
  if (ref.verse !== undefined) {
    if (ref.verse < 1 || ref.verse > 176 || ref.endVerse! < 1 || ref.endVerse! > 176) return undefined;
    if (ref.endChapter === ref.chapter && ref.endVerse! < ref.verse) return undefined;
  }
  return ref;
}

/** "John 3:16–18", "Psalm 23", "Genesis 1:1–2:3". */
export function bibleRefText(r: BibleRef): string {
  const n = r.book.name;
  if (r.verse === undefined) return `${n} ${r.chapter}${r.endChapter > r.chapter ? `–${r.endChapter}` : ''}`;
  if (r.endChapter > r.chapter) return `${n} ${r.chapter}:${r.verse}–${r.endChapter}:${r.endVerse}`;
  return `${n} ${r.chapter}:${r.verse}${r.endVerse! > r.verse ? `–${r.endVerse}` : ''}`;
}

export type BibleVerse = { chapter: number; verse: number; text: string };

/**
 * The verses of a service's plain text, each begun by "[16]" (or "[4:16]"). The words are left as they came: only
 * the white space is tidied, a line of poetry keeping its break. A number that does not go up starts a new chapter.
 */
export function readVerses(text: string, chapter: number, firstVerse = 1): BibleVerse[] {
  const out: BibleVerse[] = [];
  let ch = chapter;
  const parts = text.split(/\[(?:(\d+):)?(\d+)(?:[-–]\d+)?\]/);
  const add = (verse: number, raw: string) => {
    const words = raw
      .split(/\n\s*\n/)
      .map((para) =>
        para
          .split('\n')
          .map((l) => l.replace(/[^\S\n]+/g, ' ').trim())
          .filter(Boolean)
          .join('\n'),
      )
      .filter(Boolean)
      .reduce((a, p) => (a ? a + (/\n/.test(a) || /\n/.test(p) ? '\n' : ' ') + p : p), '');
    if (words) out.push({ chapter: ch, verse, text: words });
  };
  add(firstVerse, parts[0]!);
  for (let i = 1; i < parts.length; i += 3) {
    const v = Number(parts[i + 1]);
    const last = out[out.length - 1];
    if (parts[i]) ch = Number(parts[i]);
    else if (last && last.chapter === ch && v <= last.verse) ch++;
    add(v, parts[i + 2] ?? '');
  }
  return out;
}
