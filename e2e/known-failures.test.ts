import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { KNOWN_FAILURES, isAssertionError, knownFailure, verdictFailed } from './known-failures.ts';

const ID = 'prepare-away-gap';

function capture() {
  const lines: string[] = [];
  const notes: { type: string; description: string }[] = [];
  return {
    lines,
    notes,
    opts: { log: (l: string) => lines.push(l), annotate: (a: (typeof notes)[0]) => notes.push(a) },
  };
}

describe('knownFailure', () => {
  it('warns on a failed expect and swallows it', async () => {
    const c = capture();
    const r = await knownFailure(ID, () => expect(7.2).toBeLessThan(5), c.opts);
    expect(r.outcome).toBe('failed');
    const out = c.lines.join('\n');
    expect(out).toContain(`KNOWN FAILURE (owner-approved, handed off): ${ID}`);
    expect(out).toContain(`see ${KNOWN_FAILURES[ID].doc}`);
    expect(out).toContain('7.2');
    const gh = c.lines.find((l) => l.startsWith('::warning '));
    expect(gh).toMatch(/^::warning title=Known failure prepare-away-gap::/);
    expect(gh).not.toContain('\n');
    expect(c.notes).toEqual([{ type: 'known failure', description: expect.stringContaining(ID) }]);
  });

  it('warns on an async failed check and on verdictFailed', async () => {
    const c = capture();
    expect((await knownFailure(ID, async () => verdictFailed('hook: 2 lost GOs'), c.opts)).outcome).toBe(
      'failed',
    );
    expect(c.lines.join('\n')).toContain('hook: 2 lost GOs');
  });

  it('rethrows an error that is not a failed check', async () => {
    const c = capture();
    await expect(
      knownFailure(
        ID,
        () => {
          throw new Error('page closed');
        },
        c.opts,
      ),
    ).rejects.toThrow('page closed');
    await expect(
      knownFailure(ID, async () => Promise.reject(new TypeError('x is undefined')), c.opts),
    ).rejects.toThrow(TypeError);
    expect(c.lines).toEqual([]);
    expect(c.notes).toEqual([]);
  });

  it('notices a passed check: remove it from the registry', async () => {
    const c = capture();
    const r = await knownFailure(ID, () => expect(3).toBeLessThan(5), c.opts);
    expect(r.outcome).toBe('passed');
    expect(c.lines[0]).toContain(`KNOWN FAILURE ${ID} PASSED - remove it from the registry`);
    expect(c.lines[1]).toMatch(/^::notice title=Known failure prepare-away-gap passed::/);
    expect(c.notes[0]!.type).toBe('known failure passed');
  });

  it('refuses an id that is not registered', async () => {
    await expect(knownFailure('nope' as typeof ID, () => undefined, { log: () => {} })).rejects.toThrow(
      /not in the registry/,
    );
  });

  it('escapes a multi-line message into one GitHub annotation line', async () => {
    const c = capture();
    await knownFailure(ID, () => verdictFailed('a: 50%\nb, c'), c.opts);
    expect(c.lines.find((l) => l.startsWith('::warning '))).toContain('a: 50%25%0Ab, c');
  });

  it('classes assertion errors', () => {
    let vitestErr: unknown;
    try {
      expect(1).toBe(2);
    } catch (e) {
      vitestErr = e;
    }
    expect(isAssertionError(vitestErr)).toBe(true);
    expect(isAssertionError(Object.assign(new Error('pw'), { matcherResult: {} }))).toBe(true);
    expect(isAssertionError(new Error('crash'))).toBe(false);
    expect(isAssertionError('a string')).toBe(false);
  });

  it('every entry names its test, file, check, doc, date and decision', () => {
    for (const [id, e] of Object.entries(KNOWN_FAILURES)) {
      for (const v of Object.values(e)) expect(v, id).not.toBe('');
      expect(e.doc, id).toMatch(/^docs\/handoff-.*\.md$/);
      expect(e.added, id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it('each entry wraps exactly one check, in the file it names', () => {
    const root = join(import.meta.dirname, '..');
    for (const [id, e] of Object.entries(KNOWN_FAILURES)) {
      const src = readFileSync(join(root, e.file), 'utf8');
      expect(src.match(new RegExp(`knownFailure\\(\\s*'${id}'`, 'g'))?.length ?? 0, id).toBe(1);
    }
  });

  it("arm L: only the 1920 hooked window's lost-GO verdict is wrapped", () => {
    const src = readFileSync(join(import.meta.dirname, 'prerender-arms.ts'), 'utf8');
    expect(src.match(/knownFailure\(/g)?.length).toBe(1);
    const at = src.indexOf("knownFailure(\n                'arm-l-hook-lost-go'");
    expect(at).toBeGreaterThan(0);
    // The wrapper is preceded by the 3840 branch, which still fails the arm, and wraps only the hook verdict.
    expect(src.slice(at - 200, at)).toContain(
      'if (res === RES_4K) {\n              if (hookLost) failures.push(hookLost);',
    );
    const body = src.slice(at, src.indexOf('{ annotate:', at));
    expect(body).toMatch(/if \(hookLost\)\s+verdictFailed\(/);
    expect(body).not.toMatch(/expect\(|failures/);
  });
});
