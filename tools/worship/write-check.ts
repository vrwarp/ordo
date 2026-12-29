// Writes docs/prd/17-journey-check.md from prd/15, prd/16, check.txt, untested.txt and the tests:  node tools/worship/write-check.ts
// Then: npx prettier --write docs/prd/17-journey-check.md
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { type Item, journeys, short } from './journeys.ts';

const path = (p: string) => fileURLToPath(new URL(`../../docs/prd/${p}`, import.meta.url));
const release = new Map<string, string>();
let at = 'Always';
for (const l of readFileSync(path('16-charts.md'), 'utf8').split('\n')) {
  const h = /^## (?:Release (.)|(Always|Before|Later))/.exec(l);
  if (h) at = h[1] ?? h[2]!;
  const r = /^\| ([A-Z]+-\d+) /.exec(l);
  if (r && !release.has(r[1]!)) release.set(r[1]!, at);
}
const all = journeys();
const items = all.flatMap((j) => j.items);
const RESULT = { c: 'Covered', n: '**Gap, closed**', x: 'Works today', l: 'Later', o: 'Nothing to build' };
const count = (r: Item['result']) => items.filter((i) => i.result === r).length;
const cell = (t: string) => t.replaceAll('|', '\\|');
const what = (i: Item, n?: number) => `${i.kind === 'fail' ? '✗ ' : ''}${cell(short(i.text, n))}`;
const releases = (i: Item) =>
  ['Before', 'A', 'B', 'C', 'D'].filter((x) => i.requirements.some((r) => release.get(r) === x)).join(', ');
const done = items.filter((i) => i.held);
const not = items.filter((i) => !i.held);

const out = `# PRD 17: The journeys against the requirements

**Status: done on 2026-12-28.** [prd/15](15-worship-team.md) has 36 journeys. This page goes through each of their steps and each thing that goes
wrong, ${items.length} in all, and asks whether a requirement of [prd/16](16-charts.md) would deliver it. It was read through by hand, against the
texts. Since then it was built. The column "Test" names the browser test that does each of them.

This page is made from \`tools/worship/check.txt\` and the tests themselves by \`tools/worship/write-check.ts\`. The walkthrough
(\`tools/worship/walkthrough\`) is made from the same, with a picture that each test takes.

## What came out

| Result | How many | What it means |
| - | - | - |
| Covered | ${count('c')} | A requirement already said it |
| **Gap, closed** | ${count('n')} | It was missing, in whole or in part. prd/16 has it now |
| Works today | ${count('x')} | ordo did it already |
| Later | ${count('l')} | Left for later on purpose |
| Nothing to build | ${count('o')} | People solve it. ordo only has to stay out of the way |

The gaps that would have hurt most:

- **Practice without a booth.** Key and order could be changed for everyone only while a service runs, and most practices have none (LEAD-3).
- **The leader could not write an intro.** A song could have sections for the band only, but no requirement let anybody make one (EDIT-5).
- **Chords changed at a retreat** would have been lost on Monday without a word (EDIT-4).
- **During a talk** the charts would have stayed on the last song (FOLL-11).
- **After a change in a hurry** nobody could see which iPads did not have it before release D (LIVE-9).
- **Two mistakes in the journeys themselves:** a page that cannot be reached cannot say so (W10), and ordo cannot find a dead link by itself (W6).

## What no browser test does

${done.length} of the ${items.length} are done in a browser: \`e2e/worship.spec.ts\` on the demo, \`e2e/worship-*.spec.ts\` on a hub with several people. ${not.length} are not:

| No. | Step, or what goes wrong | Why |
| - | - | - |
${not.map((i) => `| ${i.id} | ${what(i, 90)} | ${cell(i.why ?? '')} |`).join('\n')}

## Every step and every failure

✗ marks what goes wrong. The numbers count the steps of a journey, and the letters its table of failures. A journey told in one paragraph has the number 0.
${all
  .map(
    (j) => `
### ${j.id}. ${j.title}

| No. | Step, or what goes wrong | Requirement | Release | Result | What was missing, or a remark | Test |
| - | - | - | - | - | - | - |
${j.items
  .map(
    (i) =>
      `| ${i.id} | ${what(i)} | ${i.requirements.join(', ') || '—'} | ${releases(i) || '—'} | ${RESULT[i.result]} | ${cell(i.remark || (i.result === 'n' ? 'No requirement said it' : ''))} | ${i.held ? `\`${i.held.spec}\`` : '—'} |`,
  )
  .join('\n')}`,
  )
  .join('\n')}
`;
writeFileSync(path('17-journey-check.md'), out);
console.log(`${items.length} items: ${done.length} done in a browser`);
