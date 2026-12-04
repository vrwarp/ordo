import { describe, expect, it } from 'vitest';
// @ts-expect-error: a plain .mjs tool without types
import { judge, noFlaky } from './arms-ran.mjs';

/** tools/arms-ran.mjs (guidance 76): the CI checks that every listed arm ran once and passed, and no retry hid one. */
const spec = (title: string, status: string, runs = 1, file = 'prerender.spec.ts') => ({
  title,
  file,
  tests: [{ status, results: Array.from({ length: runs }, () => ({})) }],
});
const report = (...specs: ReturnType<typeof spec>[]) => ({
  suites: [{ title: 'prerender.spec.ts', suites: [{ title: 'B1 pictures', specs }] }],
});
const list = (n: number) => `Listing tests:\n  ...\nTotal: ${n} test${n === 1 ? '' : 's'} in 1 file\n`;

describe('arms-ran judge', () => {
  it('passes when listed equals reported and all are expected', () => {
    expect(judge(list(2), report(spec('a', 'expected'), spec('b', 'expected')))).toEqual([]);
  });
  it('fails on one skipped arm', () => {
    expect(judge(list(2), report(spec('a', 'expected'), spec('b', 'skipped', 0)))).toEqual([
      'skipped (0 runs): prerender.spec.ts > B1 pictures > b',
    ]);
  });
  it('fails on a flaky arm (two runs)', () => {
    expect(judge(list(1), report(spec('a', 'flaky', 2)))).toEqual([
      'flaky (2 runs): prerender.spec.ts > B1 pictures > a',
    ]);
  });
  it('fails when the report has fewer tests than the list', () => {
    expect(judge(list(3), report(spec('a', 'expected')))).toEqual(['listed 3, reported 1']);
  });
  it('fails on Total: 0', () => {
    expect(judge('Total: 0 tests in 0 files', report())).toEqual(['no test was listed']);
  });
});

describe('arms-ran --no-flaky', () => {
  it('names a picture test that passed only on its retry, and nothing else', () => {
    const r = report(
      spec('a', 'flaky', 2, 'pptx-prerender-import.spec.ts'),
      spec('b', 'flaky', 2, 'editor.spec.ts'),
      spec('c', 'expected', 1, 'pptx-prerender-import.spec.ts'),
    );
    expect(noFlaky(r, 'prerender')).toEqual([
      'passed only on its retry: pptx-prerender-import.spec.ts > prerender.spec.ts > B1 pictures > a',
    ]);
  });
});
