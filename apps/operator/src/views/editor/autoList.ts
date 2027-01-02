import type { TextObject } from '@ordo/domain';
import {
  hangFor,
  INDENT_STEP,
  type ListChoice,
  listPatch,
  MAX_INDENT,
  MAX_LEVEL,
} from './ParagraphStrip.tsx';
import { editText, selectionParas, setParas } from './ops/text.ts';

/*
 * Lists that start as you type (Decks): "- ", "* " or "1. " at the start of a line; Enter on an empty point ends the
 * list, Backspace before its first letter takes the bullet away, Tab and Shift+Tab move a point in and out. Pure.
 */

const STARTS: readonly [RegExp, Exclude<ListChoice, 'none'>][] = [
  [/^[-*•]$/, 'char:•'],
  [/^1\.$/, 'auto:arabicPeriod'],
  [/^1\)$/, 'auto:arabicParenR'],
  [/^a\.$/, 'auto:alphaLcPeriod'],
];

const lineOf = (text: string, at: number) => {
  const start = text.lastIndexOf('\n', at - 1) + 1;
  const nl = text.indexOf('\n', at);
  return { start, end: nl < 0 ? text.length : nl };
};

const bulletAt = (o: TextObject, at: number) => !!selectionParas(o, at, at).para.bullet;

/** `o` after its text became `next` by typing a space at `caret`: a list when the line now starts with its mark. */
export function startedList(
  o: TextObject,
  next: string,
  caret: number,
): { object: TextObject; caret: number } | undefined {
  if (next.length !== o.text.length + 1 || next[caret - 1] !== ' ') return undefined;
  const { start } = lineOf(next, caret);
  const choice = STARTS.find(([mark]) => mark.test(next.slice(start, caret - 1)))?.[1];
  if (!choice) return undefined;
  const plain = editText(editText(o, next, caret), next.slice(0, start) + next.slice(caret), start);
  const sel = selectionParas(plain, start, start);
  if (sel.para.bullet) return undefined;
  const range = { start, end: start };
  return { object: setParas(plain, start, start, listPatch(plain, range, sel, choice)), caret: start };
}

const PLAIN = { bullet: undefined, indentPx: undefined, firstLinePx: undefined, level: undefined };

/** What a key does in a list: the box after it, or nothing where the key keeps its meaning. */
export function listKey(
  o: TextObject,
  key: string,
  shift: boolean,
  start: number,
  end: number,
): TextObject | undefined {
  const one = start === end;
  if (key === 'Tab') {
    const heads: number[] = [];
    for (let at = lineOf(o.text, start).start; at <= Math.max(start, end); ) {
      heads.push(at);
      const nl = o.text.indexOf('\n', at);
      if (nl < 0) break;
      at = nl + 1;
      if (!one && at >= end) break;
    }
    const points = heads.filter((at) => bulletAt(o, at));
    if (!points.length) return undefined;
    return points.reduce((x, at) => step(x, at, shift ? -1 : 1), o);
  }
  if (!one || !bulletAt(o, start)) return undefined;
  const line = lineOf(o.text, start);
  const empty = line.start === line.end;
  if ((key === 'Enter' && !shift && empty) || (key === 'Backspace' && start === line.start)) {
    const level = selectionParas(o, start, start).para.level ?? 0;
    return level > 0 ? step(o, start, -1) : setParas(o, start, start, PLAIN);
  }
  return undefined;
}

function step(o: TextObject, at: number, by: 1 | -1): TextObject {
  const { para } = selectionParas(o, at, at);
  const level = para.level ?? 0;
  const next = Math.max(0, Math.min(MAX_LEVEL, level + by));
  if (next === level) return o;
  const hang = hangFor(o, para.bullet ?? { char: '•' }, 1);
  const indent = Math.max(hang, Math.min(MAX_INDENT, (para.indentPx ?? hang) + by * INDENT_STEP));
  return setParas(o, at, at, {
    level: next || undefined,
    indentPx: indent,
    ...(para.firstLinePx === undefined ? { firstLinePx: -hang } : {}),
  });
}
