import { type Box, TEXT_OVERFLOW_LABEL, type TextObject, textOverflowLabel } from '@ordo/domain';
import { textWidthEm } from './text-width.ts';

/*
 * Which imported texts ProPresenter cuts at their box. ordo shows them whole ('Show all text'), so the import only
 * says where to look. It is an estimate: the importer has no fonts, so where the lines break is a guess.
 */

const px = (v: number) => Math.round(v * 100) / 100 || 0;

/** Ink of a line above and below its baseline, in ems: capitals, and letters like g and p. */
const CAPS = 0.72;
const DESCENDERS = 0.21;
/** A sliver of a letter outside is not worth a note (ems), nor is what the font metrics are not known to. */
const SLACK = 0.06;
/** How much wider than its box a line must come out before it is taken to wrap: the widths are estimates. */
const WRAP_SLACK = 1.04;
/** Characters looked at; a longer text overflows any box long before. */
const MAX_TEXT = 5000;

/**
 * What stays on one line, with the spaces after it, which hang over the edge: a word, or one ideograph, kana or
 * Hangul syllable with the punctuation that may not begin a line.
 */
const EAST_ASIAN = String.raw`\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef\u{20000}-\u{3ffff}`;
const NOT_FIRST = String.raw`、。，．・：；？！）］｝〕〉》」』】ー…,.;:?!)\]}`;
const PIECES = new RegExp(
  `[${EAST_ASIAN}][${NOT_FIRST}]*\\s*|[^\\s${EAST_ASIAN}]+[${NOT_FIRST}]*\\s*|\\s+`,
  'gu',
);

type Line = { size: number; before: number; descends: boolean };

/**
 * The lines `o` is likely laid out in: its paragraphs, wrapped by words at the width between the insets. A word wider
 * than that is broken anywhere, as is Thai, which has no spaces.
 */
function linesOf(o: TextObject): Line[] {
  const s = o.style;
  const width = Math.max(1, o.box.w - s.insets!.l - s.insets!.r) * WRAP_SLACK;
  const out: Line[] = [];
  const runs = o.runs ?? [];
  let r = 0;
  let at = 0;
  let after = 0;
  o.text
    .slice(0, MAX_TEXT)
    .split('\n')
    .forEach((para, i) => {
      const p = o.paras?.[i];
      const room = width - Math.max(0, p?.indentPx ?? 0);
      let line: Line = { size: 0, before: i ? after + (p?.spaceBeforePx ?? 0) : 0, descends: false };
      let x = 0;
      const place = (word: string, whole: boolean) => {
        while (r < runs.length && runs[r]!.end <= at) r++;
        const run = runs[r] && runs[r]!.start <= at ? runs[r] : undefined;
        const size = s.fontSizePx * (run?.sizeScale ?? 1);
        const shown = s.transform === 'uppercase' || run?.caps === 'all' ? word.toUpperCase() : word;
        const wide = (t: string) =>
          textWidthEm(t, run?.fontFamily ?? s.fontFamily, run?.fontWeight ?? s.fontWeight) * size +
          t.length * (run?.letterSpacing ?? s.letterSpacing);
        const ink = shown.trimEnd();
        const broken = whole && wide(ink) > room;
        if (x > 0 && ink && (broken || x + wide(ink) > room)) {
          out.push(line);
          line = { size: 0, before: 0, descends: false };
          x = 0;
        }
        if (broken) {
          for (const c of word.match(/\S\p{M}*\s*/gu) ?? [word]) place(c, false);
          return;
        }
        x += wide(shown);
        line.size = Math.max(line.size, size);
        if (/[gjpqy,;()[\]{}Q]/.test(ink)) line.descends = true;
        at += word.length;
      };
      for (const word of para.match(PIECES) ?? []) place(word, true);
      line.size ||= s.fontSizePx;
      out.push(line);
      after = p?.spaceAfterPx ?? 0;
      at++;
    });
  return out;
}

/**
 * Whether ProPresenter probably cuts the text of `o` (as imported) at `box`, its element's own. `grows`: the element
 * is as tall as its text (ADJUST_CONTAINER_HEIGHT). It counts one line of `natural` px and the pitch of the others,
 * so tightly set lines stick out of it at the top.
 */
export function probablyCut(o: TextObject, box: Box, grows: boolean, natural: number): boolean {
  const s = o.style;
  // Text that shrinks fits, and a scrolling line is imported cut.
  if (s.autofit === 'shrink' || s.overflow === 'clip' || o.opacity === 0) return false;
  const lines = linesOf(o);
  const pitch = (l: Line) => l.size * s.lineHeight;
  const ins = s.insets!;
  const height = lines.reduce((h, l) => h + l.before + pitch(l), 0);
  // As the renderer places the lines (text/lines.ts): the em box of each, 0.8 above the baseline, in its middle.
  const free = o.box.h - ins.t - ins.b - height;
  let y = o.box.y + ins.t + (s.valign === 'middle' ? free / 2 : s.valign === 'bottom' ? free : 0);
  let top = Number.POSITIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  lines.forEach((l) => {
    y += l.before;
    const baseline = y + pitch(l) / 2 + 0.3 * l.size;
    top = Math.min(top, baseline - (CAPS - SLACK) * l.size);
    bottom = Math.max(bottom, baseline + ((l.descends ? DESCENDERS : 0) - SLACK) * l.size);
    y += pitch(l);
  });
  if (!grows) return top < box.y || bottom > box.y + box.h;
  const view = height - pitch(lines[0]!) + natural;
  const middle = box.y + box.h / 2;
  return top < middle - view / 2 || bottom > middle + view / 2;
}

/**
 * Trim the bar behind a single line to what ProPresenter shows of it, as `probablyCut` places both: the view, one line
 * tall, of an element that `grows`, else the element's box. Lines of lyrics are never cut, so a bar behind several keeps
 * the height the file gives it, and so does one whose words stick out as well.
 */
export function trimBar(o: TextObject, box: Box, grows: boolean, natural: number): void {
  const s = o.style;
  const mask = s.lineMask;
  // Shrunk text has its size, and a scrolling line its cut, only when it is drawn.
  if (!mask || s.autofit === 'shrink' || s.overflow === 'clip') return;
  const lines = linesOf(o);
  if (lines.length !== 1 || probablyCut(o, box, grows, natural)) return;
  const size = lines[0]!.size;
  const pitch = size * s.lineHeight;
  const ins = s.insets!;
  const free = o.box.h - ins.t - ins.b - pitch;
  const y = o.box.y + ins.t + (s.valign === 'middle' ? free / 2 : s.valign === 'bottom' ? free : 0);
  // As the renderer draws it (text/paint.ts): 1.2 of the size tall, from 0.9 above the baseline, plus the offsets.
  const h = 1.2 * size + (mask.heightOffsetPx ?? 0);
  const v = mask.vOffsetPx ?? 0;
  const middle = y + pitch / 2 + v;
  const half = grows ? natural / 2 : box.h / 2;
  const center = box.y + box.h / 2;
  const top = Math.max(middle - h / 2, center - half);
  const bottom = Math.min(middle + h / 2, center + half);
  if (bottom <= top || bottom - top >= h - 0.01) return;
  mask.heightOffsetPx = px(bottom - top - 1.2 * size);
  mask.vOffsetPx = px(v + (top + bottom) / 2 - middle);
}

/** Slide numbers named in the note; the rest are counted. */
const MAX_SLIDES = 20;

/** The note for the slides (counted from 1) with text ProPresenter probably cuts. */
export function cutNote(slides: readonly number[]): string {
  const named = slides.slice(0, MAX_SLIDES);
  const more = slides.length - named.length;
  const last = more ? `${more} more` : named.pop();
  const list = named.length ? `${named.join(', ')} and ${last}` : String(last);
  return (
    `Text on slide${slides.length > 1 ? 's' : ''} ${list} is probably too big for its box (an estimate). ` +
    `ProPresenter would clip it at the box; it is imported whole. To clip it here too, select the text box in the editor ` +
    `and set "${TEXT_OVERFLOW_LABEL}" to "${textOverflowLabel('clip')}".`
  );
}
