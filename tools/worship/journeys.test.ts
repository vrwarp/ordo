import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { checked, journeys, tested } from './journeys.ts';

const read = (p: string) => readFileSync(fileURLToPath(new URL(`../../${p}`, import.meta.url)), 'utf8');
const all = journeys();
const items = all.flatMap((j) => j.items);
const ids = new Set(items.map((i) => i.id));

it('every step and failure of prd/15 has a judgement, and every judgement an item', () => {
  expect(all).toHaveLength(36);
  for (const j of all) expect(j.items.some((i) => i.kind === 'step') || j.id === 'W12', j.id).toBe(true);
  expect(
    [...checked(), ...tested()].map((c) => c[0]!).filter((x) => !ids.has(x) && !x.endsWith('.*')),
  ).toEqual([]);
});

it('the requirements it names are in prd/16', () => {
  const doc = read('docs/prd/16-charts.md');
  const missing = items.flatMap((i) =>
    i.requirements.filter((r) => !new RegExp(`^\\| ${r} +\\|`, 'm').test(doc)).map((r) => `${i.id} ${r}`),
  );
  expect(missing).toEqual([]);
});

it('what is said to be tested is', () => {
  const worship = read('e2e/worship.spec.ts');
  for (const i of items) {
    if (!i.spec || i.spec === '-') continue;
    if (i.spec === 'worship')
      expect(worship, `${i.id} is in no test of worship.spec.ts`).toMatch(
        new RegExp(`['" ]${i.id.replace('.', '\\.')}['" ,]`),
      );
    else expect(read(`e2e/${i.spec}`), i.id).toContain(i.test!);
  }
});

it('prd/17 has every item', () => {
  const doc = read('docs/prd/17-journey-check.md');
  expect(items.filter((i) => !doc.includes(`| ${i.id} `)).map((i) => i.id)).toEqual([]);
  expect(doc, 'run: node tools/worship/write-check.ts').toContain(`${items.length} in all`);
});
