import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
// @ts-expect-error: a plain .mjs tool without types
import { parseHeader, readReport } from './mutate.mjs';

/**
 * The committed B1 mutations (tools/mutations/<id>.patch, run by tools/mutate.mjs; design/23 "B1's mutation table") stay
 * usable: each one says what it breaks and which test goes red, and still applies to the code as it stands. A
 * change that makes a mutation stale updates its patch in the same commit.
 */

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DIR = join(ROOT, 'tools', 'mutations');
const patches = readdirSync(DIR)
  .filter((f) => f.endsWith('.patch'))
  .sort();

describe('B1 mutations', () => {
  it('there is at least one, each with an id, a description naming the red test, and a diff', () => {
    expect(patches.length).toBeGreaterThan(0);
    for (const f of patches) {
      const text = readFileSync(join(DIR, f), 'utf8');
      const id = f.replace(/\.patch$/, '');
      expect(id, f).toMatch(/^[\w.-]+$/);
      expect(text.split('\n')[0], f).toMatch(new RegExp(`^${id}: .*Red: `));
      expect(text, f).toContain('\ndiff --git ');
    }
  });

  it('every header is well formed: Run lines name their own id, Expect lines follow a Run and compile, one Build at most', () => {
    for (const f of patches) {
      const text = readFileSync(join(DIR, f), 'utf8');
      const id = f.replace(/\.patch$/, '');
      const head = text.slice(0, text.indexOf('\ndiff --git ')).split('\n');
      let runs = 0;
      let builds = 0;
      for (const l of head.slice(1)) {
        if (l.startsWith('Run: ')) {
          expect(l, f).toMatch(new RegExp(`^Run: pnpm mutate ${id} -- \\S`));
          runs++;
        } else if (l.startsWith('Expect: ')) {
          expect(runs, `${f}: an Expect before any Run`).toBeGreaterThan(0);
          expect(() => new RegExp(l.slice(8)), f).not.toThrow();
        } else if (l.startsWith('Build: ')) builds++;
      }
      expect(runs, `${f}: a Run line`).toBeGreaterThan(0);
      expect(builds, f).toBeLessThanOrEqual(1);
    }
  });

  // `pnpm mutate --all` (the release gate's tier 2) refuses a Run with no Expect line, and the runner spawns a Run
  // without a shell: a shell operator or prose outside the quotes becomes argv words, not a second command (GateFix1:
  // hubops-record stopped the gate on both).
  it('every Run has an Expect line and is one command (no shell operator outside its quotes)', () => {
    for (const f of patches) {
      const text = readFileSync(join(DIR, f), 'utf8');
      const head = text.slice(0, text.indexOf('\ndiff --git ')).split('\n').slice(1);
      head.forEach((l, i) => {
        if (!l.startsWith('Run: ')) return;
        expect(head[i + 1] ?? '', `${f}: the Run "${l}" has no Expect line`).toMatch(/^Expect: /);
        const bare = l.replace(/"[^"]*"|'[^']*'/g, '');
        expect(bare, `${f}: a shell operator outside the quotes of "${l}"`).not.toMatch(/[;&|()<>]/);
      });
    }
  });

  // GateFix6: gate epoch 6 stopped on fx3, whose `-g "arm J|arm K|arm L"` also ran the 3840 arms its Expect lines do
  // not name. Those are report-only (O32), so they cannot make a mutation red; under SwiftShader (O39, O41) they took
  // most of the runner's 1800 s limit. A Run of the prerender arms selects no 3840 arm it does not name.
  it('a Run of the prerender arms selects no 3840 arm its Expect lines do not name', () => {
    const l = spawnSync(
      'pnpm',
      [
        '-s',
        'exec',
        'playwright',
        'test',
        'e2e/prerender.spec.ts',
        'e2e/prerender-lo.spec.ts',
        '--project=chromium',
        '--list',
        '--reporter=json',
      ],
      { cwd: ROOT, encoding: 'utf8' },
    );
    expect(l.status, l.stderr).toBe(0);
    const names: string[] = readReport(JSON.parse(l.stdout.slice(l.stdout.indexOf('{')))).names;
    const big = names.filter((n) => / 3840[: ]/.test(n));
    for (const spec of ['prerender.spec.ts', 'prerender-lo.spec.ts'])
      expect(
        big.filter((n) => n.startsWith(`${spec} > `)).length,
        `the 3840 arms of ${spec} are listed`,
      ).toBeGreaterThan(0);
    const extra: string[] = [];
    for (const f of patches) {
      const id = f.replace(/\.patch$/, '');
      for (const r of parseHeader(readFileSync(join(DIR, f), 'utf8'), id).runs as {
        argv: string[];
        expect: RegExp[];
      }[]) {
        if (!r.argv.includes('playwright')) continue;
        const specs = r.argv.filter((a) => /^e2e\/prerender(-lo)?\.spec\.ts$/.test(a)).map((a) => a.slice(4));
        const g = r.argv.indexOf('-g');
        const grep = g >= 0 ? new RegExp(r.argv[g + 1] ?? '') : /./;
        for (const n of big)
          if (
            specs.some((sp) => n.startsWith(`${sp} > `)) &&
            grep.test(n) &&
            !r.expect.some((e) => e.test(n))
          )
            extra.push(`${id}: ${n}`);
      }
    }
    expect(extra).toEqual([]);
  });

  it('no mutation is applied (the runner lock is absent)', () => {
    expect(existsSync(join(DIR, '.applied'))).toBe(false);
  });

  it.each(patches)('%s applies to the code as it stands', (f) => {
    const r = spawnSync('git', ['apply', '--check', join(DIR, f)], { cwd: ROOT, encoding: 'utf8' });
    expect(r.stderr, f).toBe('');
    expect(r.status, f).toBe(0);
  });
});
