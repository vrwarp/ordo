import { WEB_PROTESTANT } from './webProtestant.ts';
import type { Passage, Slide, TextObject, VerseMark } from './schemas.ts';

/*
 * The Bible passage in a text box (design/33 §8): where its verses begin, kept in place by every edit of the words,
 * and its reference, worked out from the verses that are there. Pure.
 */

/** A translation as people read it: only `web-protestant` is stored under another name (design/33 §6 "Its name"). */
export const translationLabel = (id: string): string => (id === WEB_PROTESTANT ? 'WEB-P' : id);

const words = (s: string) => s.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w));

/** Where the words of mark `i` begin (after its number) and end. */
export function verseSpan(p: Passage, i: number): { start: number; end: number } {
  const m = p.marks[i]!;
  return { start: m.at + m.digits, end: p.marks[i + 1]?.at ?? p.end };
}

/**
 * `p` after text[from, to) of `old` is replaced by `insert`. A verse stays while one whole word of it is left, or any
 * letter of it when the change left its number standing or lies all inside its words: the halves that meet there are
 * its own. Typing at the end of the passage makes it longer. Undefined when no verse is left.
 */
export function shiftPassage(
  p: Passage,
  old: string,
  from: number,
  to: number,
  insert: string,
): Passage | undefined {
  const d = insert.length - (to - from);
  const text = old.slice(0, from) + insert + old.slice(to);
  const move = (at: number) =>
    at < from || (at === from && to > from) ? at : at >= to ? at + d : from + insert.length;
  const marks: VerseMark[] = [];
  p.marks.forEach((m, i) => {
    const { start, end } = verseSpan(p, i);
    if (to > from && from < end && to > start) {
      const own = from >= start && (m.digits > 0 || to <= end);
      // The words left before and after the change; a word it cuts through is not whole.
      const cut = (a: number, b: number) =>
        !own && a > 0 && b < old.length && /\S/.test(old[a]!) && /\S/.test(old[b]!);
      const before = words(old.slice(start, Math.max(start, from)));
      if (from > start && from < end && cut(from - 1, from)) before.pop();
      const after = words(old.slice(Math.min(end, to), end));
      if (to > start && to < end && cut(to - 1, to)) after.shift();
      if (!before.length && !after.length) return;
    }
    const at = move(m.at);
    const cutNumber = to > from && from < m.at + m.digits && to > m.at;
    const digits = !cutNumber && text.startsWith(String(m.verse), at) ? m.digits : 0;
    marks.push(at === m.at && digits === m.digits ? m : { ...m, at, digits });
  });
  if (!marks.length) return undefined;
  // Words typed at the very end belong to the last verse, not to what follows it.
  const end = p.end < from ? p.end : p.end >= to ? p.end + d : from + insert.length;
  return { ...p, marks, end: Math.max(end, marks[marks.length - 1]!.at) };
}

/** The passage of `a`, a line break and `b`: one reading goes on over the join, another begins nothing. */
export function joinPassages(
  a: Pick<TextObject, 'text' | 'passage'>,
  b: Pick<TextObject, 'text' | 'passage'>,
): Passage | undefined {
  const at = a.text.length + 1;
  if (!b.passage) return a.passage;
  const next = {
    ...b.passage,
    end: b.passage.end + at,
    marks: b.passage.marks.map((m) => ({ ...m, at: m.at + at })),
  };
  if (!a.passage) return next;
  if (a.passage.translation !== b.passage.translation || a.passage.book !== b.passage.book) return a.passage;
  const last = a.passage.marks[a.passage.marks.length - 1]!;
  const first = next.marks[0]!;
  const goesOn =
    !first.digits && first.chapter === last.chapter && first.verse === last.verse && !!last.verse;
  const { made: _, ...rest } = a.passage;
  return {
    ...rest,
    end: next.end,
    marks: [...a.passage.marks, ...(goesOn ? next.marks.slice(1) : next.marks)],
  };
}

/** "John 3:16–18", "Hebrews 11:8, 17": the verses that are there. */
export function passageRef(book: string, marks: readonly Pick<VerseMark, 'chapter' | 'verse'>[]): string {
  const runs: { c: number; from: number; to: number }[] = [];
  for (const m of marks) {
    if (!m.verse) continue;
    const last = runs[runs.length - 1];
    if (last && last.c === m.chapter && (m.verse === last.to || m.verse === last.to + 1)) last.to = m.verse;
    else runs.push({ c: m.chapter, from: m.verse, to: m.verse });
  }
  const said = runs.map(
    (r, i) => `${i && runs[i - 1]!.c === r.c ? '' : `${r.c}:`}${r.from}${r.to > r.from ? `–${r.to}` : ''}`,
  );
  return [book, said.join(', ')].filter(Boolean).join(' ');
}

/** What stands beside a passage: "John 3:16–18 (ESV)". */
export function passageLabel(p: Pick<Passage, 'book' | 'marks' | 'translation'>): string {
  const t = translationLabel(p.translation);
  return [passageRef(p.book, p.marks), t && `(${t})`].filter(Boolean).join(' ');
}

/** `text` with the name the World English Bible had on slides made before 0.26. */
export const newLabels = (text: string): string => text.replace('(WEBP)', '(WEB-P)');

/** The mark of a passage's words as they were added (FNV-1a), to tell later whether someone changed them. */
export function passageMade(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}

/** The slide's box that holds a passage with verses. */
export const passageBox = (s: Pick<Slide, 'objects'>): (TextObject & { passage: Passage }) | undefined =>
  s.objects.find((o): o is TextObject & { passage: Passage } => o.type === 'text' && !!o.passage);

/**
 * The scripture of a slide as its readers say it (the lower third, the stage, the notes): the words of its passage as
 * they are now, else what was looked up. Undefined when the slide has none, or its verses were deleted.
 */
export function scriptureOf(
  s: Pick<Slide, 'objects' | 'scripture'>,
): { ref: string; text: string } | undefined {
  const sc = s.scripture;
  if (!sc) return undefined;
  if (sc.follows) {
    const o = passageBox(s);
    return (
      o && { ref: passageRef(o.passage.book, o.passage.marks), text: o.text.slice(0, o.passage.end).trim() }
    );
  }
  const r = sc.ref;
  return { ref: `${r.book} ${r.chapter}:${r.verseFrom}${r.verseTo ? `-${r.verseTo}` : ''}`, text: sc.text };
}
