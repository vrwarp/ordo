import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * The worship team's journeys (docs/prd/15), item by item: each step, and each thing that goes wrong. check.txt says
 * which requirement of prd/16 delivers it, judged by hand. Which end-to-end test holds it is read from the tests: a step
 * of e2e/worship*.spec.ts begins with the numbers it is about. prd/17 and the walkthrough are made from these, and
 * journeys.test.ts fails when an item has neither a test nor a reason in untested.txt.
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
  held?: Held;
  /** Why no test holds it. */
  why?: string;
};
/** Where a step or a failure is done in a browser, and the picture that is taken there. */
export type Held = { spec: string; says: string; picture?: string };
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
export const untested = () => lines('tools/worship/untested.txt');

/** The steps of a spec, by the numbers they begin with: `step('W24.2 W24.b', 'the stage has the slide', …)`. */
export function stepsOf(spec: string, source: string): Map<string, Held> {
  const out = new Map<string, Held>();
  const file = spec.replace('.spec.ts', '');
  const starts = [...source.matchAll(/\bstep\(\s*'([^']*)',\s*(?:'((?:[^'\\]|\\.)*)'|"([^"]*)")/g)];
  for (const [n, m] of starts.entries()) {
    const body = source.slice(m.index, starts[n + 1]?.index).split(/^}\);$/m)[0]!;
    const taken = [...body.matchAll(/\bshot\(\s*[^;]*?,\s*'(W[\w.-]+)'\s*,?\s*\)/g)].map((x) => x[1]!);
    for (const id of m[1]!.split(' ')) {
      const picture = taken.includes(id) ? id : taken[0];
      const says = (m[2] ?? m[3]!).replaceAll("\\'", "'");
      const was = out.get(id);
      if (!was || (!was.picture && picture))
        out.set(id, { spec, says, ...(picture ? { picture: `${file}/${picture}` } : {}) });
    }
  }
  return out;
}
export function held(): Map<string, Held> {
  const out = new Map<string, Held>();
  for (const f of readdirSync(`${root}e2e`).sort())
    if (/^worship.*\.spec\.ts$/.test(f))
      for (const [id, h] of stepsOf(f, text(`e2e/${f}`))) {
        const was = out.get(id);
        // Where the band's own page does it, that is the picture to show; worship.spec.ts is Booth alone, on the demo.
        if (!was || (!was.picture && h.picture) || was.spec === 'worship.spec.ts') out.set(id, h);
      }
  return out;
}

export function journeys(): Journey[] {
  const check = new Map(checked().map((c) => [c[0]!, c]));
  const tests = held();
  const why = new Map(untested().map((c) => [c[0]!, c[1]!]));
  return parseJourneys(text('docs/prd/15-worship-team.md')).map((j) => ({
    ...j,
    items: j.items.map((i) => {
      const c = check.get(i.id) ?? check.get(`${j.id}.*`);
      if (!c) throw new Error(`${i.id} "${i.text}" has no line in tools/worship/check.txt`);
      return {
        ...i,
        result: c[1] as Item['result'],
        requirements: c[2] ? c[2].split(', ') : [],
        remark: c[3] ?? '',
        held: tests.get(i.id),
        why: why.get(i.id),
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
