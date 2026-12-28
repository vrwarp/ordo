import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * The worship team's journeys (docs/prd/15), item by item: each step, and each thing that goes wrong. What a person
 * judged about them stands beside this file: check.txt (which requirement of prd/16 delivers it) and tests.txt (which
 * end-to-end test holds it today). prd/17, e2e/worship.spec.ts and the walkthrough are made from these, and
 * journeys.test.ts fails when an item has no line, or a line no item.
 */
export type Item = {
  /** `W24.2` a step, `W24.b` a failure, `W26.0` a journey told in one paragraph. */
  id: string;
  kind: 'step' | 'fail';
  text: string;
  /** For a failure: what is seen, and the way back. */
  shows: string;
  back: string;
  result: 'c' | 'n' | 'x' | 'l' | 'o';
  requirements: string[];
  remark: string;
  /** The spec that holds it, '-' when pieces are there and no browser test, undefined when nothing is. */
  spec?: string;
  test?: string;
  /** What of it is not there yet; undefined when it is all there. */
  missing?: string;
};
export type Journey = { id: string; title: string; items: Item[] };

const root = fileURLToPath(new URL('../..', import.meta.url));
const text = (path: string) => readFileSync(`${root}${path}`, 'utf8');
const lines = (path: string) =>
  text(path)
    .split('\n')
    .filter((l) => l && !l.startsWith('#'))
    .map((l) => l.split('|'));

type Raw = Pick<Item, 'id' | 'kind' | 'text' | 'shows' | 'back'>;

/** The steps and failures of prd/15, in its order. */
export function parseJourneys(md: string): { id: string; title: string; items: Raw[] }[] {
  const out: { id: string; title: string; items: Raw[] }[] = [];
  let j: (typeof out)[number] | undefined;
  let open: Raw | undefined;
  let letter = 0;
  for (const l of md.split('\n')) {
    const head = /^### (W\d+)\. (.*)/.exec(l);
    if (head) {
      j = { id: head[1]!, title: head[2]!, items: [] };
      out.push(j);
      open = undefined;
      letter = 0;
      continue;
    }
    if (/^##? /.test(l)) j = undefined;
    if (!j) continue;
    const step = (n: string, t: string) => {
      open = { id: `${j!.id}.${n}`, kind: 'step', text: t.trim(), shows: '', back: '' };
      j!.items.push(open);
    };
    if (l.startsWith('**')) {
      open = undefined;
      const told = /^\*\*The journey\.\*\*(.*)/.exec(l);
      if (told?.[1]?.trim()) step('0', told[1]);
      continue;
    }
    const numbered = /^(\d+)\. (.*)/.exec(l);
    if (numbered) {
      step(numbered[1]!, numbered[2]!);
      continue;
    }
    if (l.startsWith('|')) {
      open = undefined;
      const c = l
        .replace(/^\||\|$/g, '')
        .split(' | ')
        .map((x) => x.replace(/^[ |]+|[ |]+$/g, ''));
      if (/^(Idea|Check|What is gone|What goes.*|[- ]*)$/.test(c[0]!)) continue;
      j.items.push({
        id: `${j.id}.${String.fromCharCode(97 + letter++)}`,
        kind: 'fail',
        text: c[0]!,
        shows: c[1] ?? '',
        back: c[2] ?? '',
      });
      continue;
    }
    if (!l.trim()) open = undefined;
    else if (open) open.text += ` ${l.trim()}`;
  }
  return out;
}

export const checked = () => lines('tools/worship/check.txt');
export const tested = () => lines('tools/worship/tests.txt');

export function journeys(): Journey[] {
  const check = new Map(checked().map((c) => [c[0]!, c]));
  const tests = new Map(tested().map((c) => [c[0]!, c]));
  return parseJourneys(text('docs/prd/15-worship-team.md')).map((j) => ({
    ...j,
    items: j.items.map((i) => {
      const c = check.get(i.id) ?? check.get(`${j.id}.*`);
      if (!c) throw new Error(`${i.id} "${i.text}" has no line in tools/worship/check.txt`);
      const t = tests.get(i.id);
      const [spec, ...test] = (t?.[1] ?? '').split(': ');
      return {
        ...i,
        result: c[1] as Item['result'],
        requirements: c[2] ? c[2].split(', ') : [],
        remark: c[3] ?? '',
        spec: spec || undefined,
        test: test.join(': ') || undefined,
        missing: t && t[2] !== 'all' ? t[2] : undefined,
      };
    }),
  }));
}

/** Words without Markdown. */
export const plain = (t: string) =>
  t
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\*\*|`/g, '')
    .replace(/(^|\s)_([^_]+)_/g, '$1$2');
export const short = (t: string, n = 150) => {
  const p = plain(t);
  return p.length > n ? `${p.slice(0, n).replace(/[\s,;:]*\S*$/, '')} …` : p;
};
/** Whether it is there: all of it, a part, or nothing. */
export const state = (i: Item) => (!i.spec ? 'no' : i.missing ? 'partly' : 'yes');
