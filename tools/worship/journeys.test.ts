import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { checked, held, journeys, stepsOf, untested } from './journeys.ts';

const read = (p: string) => readFileSync(fileURLToPath(new URL(`../../${p}`, import.meta.url)), 'utf8');
const all = journeys();
const items = all.flatMap((j) => j.items);
const ids = new Set(items.map((i) => i.id));

it('every step and failure of prd/15 has a judgement, and every judgement an item', () => {
  expect(all).toHaveLength(36);
  for (const j of all) expect(j.items.some((i) => i.kind === 'step') || j.id === 'W12', j.id).toBe(true);
  expect(
    [...checked(), ...untested()].map((c) => c[0]!).filter((x) => !ids.has(x) && !x.endsWith('.*')),
  ).toEqual([]);
});

it('the requirements it names are in prd/16', () => {
  const doc = read('docs/prd/16-charts.md');
  const missing = items.flatMap((i) =>
    i.requirements.filter((r) => !new RegExp(`^\\| ${r} +\\|`, 'm').test(doc)).map((r) => `${i.id} ${r}`),
  );
  expect(missing).toEqual([]);
});

it('every step and failure is done in a browser test with a picture, or says why not', () => {
  expect(items.filter((i) => !i.held === !i.why).map((i) => i.id)).toEqual([]);
  expect(items.filter((i) => i.held && !i.held.picture).map((i) => i.id)).toEqual([]);
  expect([...held().keys()].filter((id) => !ids.has(id))).toEqual([]);
});

it('reads the steps of a test, and the picture each takes', () => {
  const steps = stepsOf(
    'a.spec.ts',
    `await step('W1.1 W1.a', 'she looks', async () => {
      await shot(page, 'W1.a');
    });
    await step(
      'W1.2',
      "Leah's own",
      async () => {});`,
  );
  expect([...steps]).toEqual([
    ['W1.1', { spec: 'a.spec.ts', says: 'she looks', picture: 'a/W1.a' }],
    ['W1.a', { spec: 'a.spec.ts', says: 'she looks', picture: 'a/W1.a' }],
    ['W1.2', { spec: 'a.spec.ts', says: "Leah's own" }],
  ]);
});

it('prd/17 has every item', () => {
  const doc = read('docs/prd/17-journey-check.md');
  expect(items.filter((i) => !doc.includes(`| ${i.id} `)).map((i) => i.id)).toEqual([]);
  expect(doc, 'run: node tools/worship/write-check.ts').toContain(`${items.length} in all`);
});
