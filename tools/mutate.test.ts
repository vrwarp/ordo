import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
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

  it.each(patches)('%s applies to the code as it stands', (f) => {
    const r = spawnSync('git', ['apply', '--check', join(DIR, f)], { cwd: ROOT, encoding: 'utf8' });
    expect(r.stderr, f).toBe('');
    expect(r.status, f).toBe(0);
  });
});
