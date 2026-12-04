import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * The committed B1 mutations (tools/mutations/<id>.patch, run by tools/mutate.mjs; rebuild plan section 6) stay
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

  it('no mutation is applied (the runner lock is absent)', () => {
    expect(existsSync(join(DIR, '.applied'))).toBe(false);
  });

  it.each(patches)('%s applies to the code as it stands', (f) => {
    const r = spawnSync('git', ['apply', '--check', join(DIR, f)], { cwd: ROOT, encoding: 'utf8' });
    expect(r.stderr, f).toBe('');
    expect(r.status, f).toBe(0);
  });
});
