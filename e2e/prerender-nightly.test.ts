import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { TAG_3840 } from './wide.ts';

/**
 * The tags of the B1 picture arms (Q124.a, guidance 76 T5): every test of e2e/prerender-lo.spec.ts is @nightly (an
 * untagged one would run in the PR job; the LibreOffice-hub arms belong to nightly.yml at retries 0), and the arms the
 * plan names are where they belong. Read from Playwright's own list (the arms are registered by a function in
 * e2e/prerender-arms.ts, so the spec files' text does not show them).
 */
const ROOT = fileURLToPath(new URL('..', import.meta.url));

type Listed = { file: string; title: string; tags: string[] };

function listed(file: string): Listed[] {
  const out = execFileSync(
    'npx',
    ['playwright', 'test', '--list', '--reporter=json', '--project=chromium', file],
    {
      cwd: ROOT,
      encoding: 'utf8',
      env: { ...process.env, ORDO_E2E_NO_PICTURE_ARMS: '', PLAYWRIGHT_JSON_OUTPUT_FILE: '' },
    },
  );
  const rows: Listed[] = [];
  const walk = (s: { specs?: { title: string; tags?: string[] }[]; suites?: unknown[] }) => {
    for (const x of s.specs ?? []) rows.push({ file, title: x.title, tags: x.tags ?? [] });
    for (const c of s.suites ?? []) walk(c as typeof s);
  };
  for (const s of (JSON.parse(out.slice(out.indexOf('{'))) as { suites: unknown[] }).suites) walk(s as never);
  return rows;
}

const nightly = (r: Listed) => r.tags.includes('nightly');

describe('B1 picture arm tags', () => {
  // Listed in beforeAll, not at collection: a test file whose collection throws reports no test at all.
  let lo: Listed[] = [];
  let noLo: Listed[] = [];
  beforeAll(() => {
    lo = listed('e2e/prerender-lo.spec.ts');
    noLo = listed('e2e/prerender.spec.ts');
  }, 120_000);

  it('the LibreOffice file has tests and every one is @nightly (no other tag spelling)', () => {
    expect(lo.length).toBeGreaterThan(0);
    expect(lo.filter((r) => !nightly(r)).map((r) => r.title)).toEqual([]);
    // O61: the one other tag is TAG_3840, on exactly the arms e2e/wide-tags.test.ts names
    expect(lo.flatMap((r) => r.tags).filter((t) => t !== 'nightly' && t !== TAG_3840.slice(1))).toEqual([]);
  });

  it('on the hub without LibreOffice the long arms are @nightly and the PR arms are not (Q124.a)', () => {
    const tag = (prefix: string) => noLo.filter((r) => r.title.startsWith(prefix)).map(nightly);
    for (const a of ['arm E:', 'arm E4k:', 'arm J:', 'arm K:', 'arm L:', 'arm M:', 'arm N:'])
      expect(tag(a), a).toEqual([true]);
    for (const a of [
      'arm I:',
      'arm Q:',
      'arm Q2:',
      'P1 error',
      'P1 late',
      'P1 missing',
      'stall S2',
      'S7a',
      'S7b',
      'S7c',
      'S7e',
      'S7f',
      'Q125 jump:',
    ])
      expect(tag(a), a).toEqual([false]);
  });

  it('every arm the plan names runs on the LibreOffice hub, arm H last', () => {
    for (const a of [
      'arm E:',
      'arm E4k:',
      'arm I:',
      'arm J:',
      'arm K:',
      'arm L:',
      'arm N:',
      'arm Q:',
      'arm Q2:',
      'P1 ',
      'stall S',
      'Q125 jump:',
    ])
      expect(
        lo.some((r) => r.title.startsWith(a)),
        a,
      ).toBe(true);
    expect(lo.at(-1)!.title).toMatch(/^arm H:/);
  });
});
