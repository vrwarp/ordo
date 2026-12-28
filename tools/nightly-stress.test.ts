import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * C2 track M (spec-M §7): nightly.yml's 4K stress entry. Pins what it runs (arm N 3840 with moving slides, WordArt
 * live sets and shared picture files, arms J and K 3840 moving, on two CPUs) and that it is a gate since C2's deepen
 * round 1 (Deepen G1: no `continue-on-error` anywhere in the workflow, so its failure fails the run as the plain
 * entries' do), while the plain entries keep their decks and their blocking verdicts.
 * Read as text: the repository carries no YAML parser, and the lines are the contract.
 */
/** GitHub's expression opener, spelled apart so no string here reads as a template placeholder. */
const EXPR = '$' + '{{';
const yml = readFileSync(fileURLToPath(new URL('../.github/workflows/nightly.yml', import.meta.url)), 'utf8');

/** The matrix `include` entries, each as its key: value lines. */
function entries(): Record<string, string>[] {
  const at = yml.indexOf('        include:\n');
  expect(at).toBeGreaterThan(0);
  const out: Record<string, string>[] = [];
  for (const line of yml.slice(at).split('\n').slice(1)) {
    if (/^ {0,8}\S/.test(line) && !line.trim().startsWith('#')) break;
    const m = /^ {10}(?:(- )| {2})([a-z-]+): (.*)$/.exec(line);
    if (!m) continue;
    if (m[1]) out.push({});
    out.at(-1)![m[2]!] = m[3]!.replace(/^"(.*)"$/, '$1');
  }
  return out;
}

describe('nightly 4K stress entry (C2 track M)', () => {
  it('runs arms N, J and K at 3840 with ARMS_MOVING, ARMS_WORDART and ARMS_SHARED on two CPUs, as a gate', () => {
    const all = entries();
    expect(all.map((e) => e.hub)).toEqual(['lo', 'no-lo', 'no-lo-4k-stress', 'retreat']);
    const stress = all.find((e) => e.hub === 'no-lo-4k-stress')!;
    expect(stress).toEqual({
      hub: 'no-lo-4k-stress',
      spec: 'e2e/prerender.spec.ts',
      cpus: '0,1',
      grep: 'arm N 3840: |arm J 3840: |arm K 3840: ',
      stress: '1',
    });
    // The grep takes exactly the three 3840 arms (Playwright matches it against the titles as a regex).
    const re = new RegExp(stress.grep!);
    for (const t of [
      'arm N 3840: 222 GOs: no ring wrapped, none lost, memory bounded',
      'arm J 3840: random-order GOs: none lost, never stale, live jobs first',
      'arm K 3840: revisits and jumps: none lost, a first visit never serves a revisit',
    ])
      expect(re.test(t), t).toBe(true);
    for (const t of ['arm N: 222 GOs', 'arm N 1080: 222 GOs', 'arm J: random-order GOs', 'arm E4k: x'])
      expect(re.test(t), t).toBe(false);
    // A gate (G1): nothing in the workflow lets a job fail without failing the run. The plain entries keep no grep and
    // no stress (their @nightly set, blocking).
    expect(yml).not.toMatch(/continue-on-error/);
    for (const e of all.filter((x) => x.hub !== 'no-lo-4k-stress')) {
      expect(e.grep, e.hub).toBeUndefined();
      expect(e.stress, e.hub).toBeUndefined();
    }
    // The arms' switches come from the entry (empty, so off, elsewhere), and both the list and the run use its grep.
    for (const v of ['ARMS_MOVING', 'ARMS_WORDART', 'ARMS_SHARED'])
      expect(yml).toContain(`${v}: ${EXPR} matrix.stress }}`);
    expect(yml.split(`--grep '${EXPR} matrix.grep || '@nightly(\\s|$)' }}'`).length - 1).toBe(2);
  });
});
