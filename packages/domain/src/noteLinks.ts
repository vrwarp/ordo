import { safeLink } from './links.ts';

/*
 * Links in speaker notes. Notes are plain text with a few marks (`stageNotes.ts`), and a link is one of them:
 * `[Master calendar](https://…)`. An address written out is a link as it stands.
 */

/** A link mark: its words, and a web, mail or phone address; brackets in it come in pairs. */
export const NOTE_LINK =
  /\[([^[\]\n]{1,300})\]\(((?:https?:\/\/|mailto:|tel:)(?:[^\s()<>]|\([^\s()<>]*\)){1,2000})\)/gi;
const ADDRESS = /https?:\/\/[^\s<>]{1,2000}/gi;
const LONGEST_LABEL = 300;

/** An address as a link mark holds it: without what would end the mark, or be another. */
export const noteAddress = (link: string): string =>
  link.replace(/[()<>*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** `words` leading to `to`, as notes keep it; the words alone when they say the address already or `to` is no link. */
export function noteLink(words: string, to: string | undefined): string {
  const link = to?.startsWith('slide:') ? undefined : safeLink(to);
  const said = words.trim();
  if (!link || !said || words.includes('\n') || words.includes(link) || words.includes(to!.trim()))
    return words;
  const at = words.indexOf(said);
  const label = said.replaceAll('[', '(').replaceAll(']', ')').replaceAll('**', '');
  const address = noteAddress(link);
  if (!label || address.length > 2000) return words;
  // The start of a long passage is the link; all its words stay.
  return `${words.slice(0, at)}[${label.slice(0, LONGEST_LABEL)}](${address})${label.slice(LONGEST_LABEL)}${words.slice(at + said.length)}`;
}

/** Notes without their link marks: the words of each stay. */
export const withoutNoteLinks = (notes: string): string => notes.replace(NOTE_LINK, '$1');

/** The first `most` characters of notes, cut before a link the end would fall in. */
export function cutNotes(notes: string, most: number): string {
  if (notes.length <= most) return notes;
  for (const m of notes.matchAll(NOTE_LINK)) {
    if (m.index >= most) break;
    if (m.index + m[0].length > most) return notes.slice(0, m.index);
  }
  return notes.slice(0, most);
}

/** The end of an address in a sentence: its punctuation and the bracket around it are not its own. */
function ownEnd(address: string): string {
  let said = address;
  let open = said.split('(').length - said.split(')').length;
  for (;;) {
    const last = said.at(-1) ?? '';
    if (last === ')' && open < 0) open++;
    else if (!last || !'.,;:!?\'"”’]*'.includes(last)) return said;
    said = said.slice(0, -1);
  }
}

export type NotePart = { text: string; link?: string; highlight?: boolean };

/**
 * Notes in pieces, in order: what is a link, what is highlighted (`**words**`), and the words between. `marks`: the
 * highlight marks stay in the words.
 */
export function noteParts(notes: string, opts: { marks?: boolean } = {}): NotePart[] {
  const out: NotePart[] = [];
  let highlight = false;
  const add = (text: string, link?: string) => {
    const pieces = opts.marks ? [text] : text.split('**');
    pieces.forEach((t, i) => {
      if (i) highlight = !highlight;
      if (t) out.push({ text: t, ...(link ? { link } : {}), ...(highlight ? { highlight } : {}) });
    });
  };
  const addresses = (text: string) => {
    let last = 0;
    for (const m of text.matchAll(ADDRESS)) {
      const said = ownEnd(m[0].split('**')[0]!);
      const link = safeLink(said);
      if (!link) continue;
      add(text.slice(last, m.index));
      add(said, link);
      last = m.index + said.length;
    }
    add(text.slice(last));
  };
  let last = 0;
  for (const m of notes.matchAll(NOTE_LINK)) {
    const link = safeLink(m[2]);
    if (!link) continue;
    addresses(notes.slice(last, m.index));
    add(m[1]!, link);
    last = m.index + m[0].length;
  }
  addresses(notes.slice(last));
  return out;
}
