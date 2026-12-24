/**
 * KNOWN FAILURES: the registry of checks that print a loud warning instead of failing their test.
 *
 * The rule (owner decision, 2026-12-24, PR #76):
 * - An entry is TEMPORARY. It exists only until its handoff doc's fix lands; the fix removes the entry and the
 *   `knownFailure(...)` wrapper at its call site in the same change.
 * - An entry is OWNER-APPROVED ONLY. No agent adds one on its own judgment; `decision` quotes the owner.
 * - Each entry is tied to a handoff doc (`doc`) that says what is known and where to start.
 * - Each entry covers ONE check (`check`), never a whole test: every other assertion of the test still fails it.
 * - When a wrapped check passes, the run prints "KNOWN FAILURE <id> PASSED - remove it from the registry": remove it.
 *
 * `knownFailure(id, fn)` runs `fn` (the check, its bound, wait and timeout unchanged). An assertion error from it (a
 * Playwright or vitest `expect`, a node `AssertionError`, or `verdictFailed`) is printed as a banner and a GitHub
 * Actions `::warning` line, annotated on the test when the caller passes `annotate`, and swallowed. Any other error
 * (a crash, a closed page, a bug) is rethrown. Pure (no Playwright or vitest import): the e2e specs and the apps'
 * vitest suites both use it. Unit-tested in known-failures.test.ts.
 */

export type KnownFailure = {
  /** The test's title, as the runner prints it. */
  test: string;
  /** The spec or test file, repository-relative. */
  file: string;
  /** The one check that is wrapped; everything else in the test still fails it. */
  check: string;
  /** The handoff doc, repository-relative. */
  doc: string;
  /** The day the entry was added (UTC). */
  added: string;
  /** The owner's decision. */
  decision: string;
};

const DECISION =
  'Owner, 2026-12-24 (PR #76), told the trade-off: "do it anyway"; handed off to another agent right after the merge';

export const KNOWN_FAILURES = {
  'canvas2d-gpu-crash-black': {
    test: 'a GPU process crash under a Canvas 2D window: the pictures come back, the next GOs flip',
    file: 'e2e/chaos-output.spec.ts',
    check:
      'right after Browser.crashGpuProcess: the centre pixel sum polled > 30 within 3000 ms (the pictures come back). ' +
      "neverBlack, the compositor '2d' check and the next GOs' flips still fail the test",
    doc: 'docs/handoff-canvas2d-gpu-crash.md',
    added: '2026-12-24',
    decision: DECISION,
  },
  'arm-l-hook-lost-go': {
    test: 'arm L: rapid GOs: none lost, the residue against ?picture=off bounded @nightly (both hubs)',
    file: 'e2e/prerender-arms.ts',
    check:
      'the hooked window\'s lost-GO verdict at 1920 ("hook: N lost GOs", "arm L hook pictures: N/13 lost"). ' +
      "Windows w0-w2, the residues, the hooked window's other checks, arm L 3840 and every other arm still fail",
    doc: 'docs/handoff-arm-l-hook.md',
    added: '2026-12-24',
    decision: DECISION,
  },
  'prepare-away-gap': {
    test: 'prepares a 3840 target byte for byte as the asset thread does, without blocking the thread that awaits it',
    file: 'apps/output/src/prepare.away.browser.test.ts',
    check:
      "the awaiting thread's median longest gap < 5 ms. The byte-for-byte checks, awayOk, beats and the band check still fail the test",
    doc: 'docs/handoff-prepare-away-gap.md',
    added: '2026-12-24',
    decision: DECISION,
  },
} as const satisfies Record<string, KnownFailure>;

export type KnownFailureId = keyof typeof KNOWN_FAILURES;

/** What `knownFailure` returns: 'failed' (warned and swallowed) or 'passed' (remove the entry). */
export type KnownOutcome = { outcome: 'failed' | 'passed'; message?: string };

export type KnownFailureOptions = {
  /** Prints a line (default console.log). */
  log?: (line: string) => void;
  /** Adds a test annotation, e.g. `(a) => test.info().annotations.push(a)` in a Playwright spec. */
  annotate?: (a: { type: string; description: string }) => void;
  /** The registry to read (default KNOWN_FAILURES; the unit test). */
  registry?: Record<string, KnownFailure>;
};

/** Throws an assertion error: a verdict computed by hand (not by `expect`) that `knownFailure` treats as a check. */
export function verdictFailed(message: string): never {
  const e = new Error(message);
  e.name = 'AssertionError';
  throw e;
}

/** Whether `err` is a failed check: an `expect` of Playwright or vitest, a node or chai AssertionError. */
export function isAssertionError(err: unknown): err is Error {
  if (!(err instanceof Error)) return false;
  return 'matcherResult' in err || err.name === 'AssertionError' || err.name === 'JestAssertionError';
}

/** GitHub Actions workflow-command escaping (data, then a property such as `title`). */
function ghData(s: string): string {
  return s.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
}
function ghProperty(s: string): string {
  return ghData(s).replace(/:/g, '%3A').replace(/,/g, '%2C');
}

/** The first lines of a message, ANSI colours stripped (an expect message carries them). */
function short(message: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: strips ANSI escapes
  const plain = message.replace(/\u001b\[[0-9;]*m/g, '');
  return plain
    .split('\n')
    .filter((l) => l.trim())
    .slice(0, 6)
    .join('\n');
}

/**
 * Runs the check `fn` of the registered known failure `id`. A failed check is printed loudly and swallowed; a passed
 * one prints that the entry is to be removed; any other error is rethrown.
 */
export async function knownFailure(
  id: KnownFailureId,
  fn: () => unknown | Promise<unknown>,
  opts: KnownFailureOptions = {},
): Promise<KnownOutcome> {
  const log = opts.log ?? ((l: string) => console.log(l));
  const entry = (opts.registry ?? KNOWN_FAILURES)[id];
  if (!entry) throw new Error(`knownFailure: ${id} is not in the registry (e2e/known-failures.ts)`);
  try {
    await fn();
  } catch (err) {
    if (!isAssertionError(err)) throw err;
    const message = short(err.message);
    const bar = '!'.repeat(100);
    log(
      [
        bar,
        `!!! KNOWN FAILURE (owner-approved, handed off): ${id} - ${message.split('\n')[0]} - see ${entry.doc}`,
        `!!! test:     ${entry.test}`,
        `!!! check:    ${entry.check}`,
        `!!! decision: ${entry.decision} (added ${entry.added})`,
        '!!! this check is NOT failing the test; every other check of it still does. Do not chase it here.',
        ...message.split('\n').map((l) => `!!!   ${l}`),
        bar,
      ].join('\n'),
    );
    log(`::warning title=${ghProperty(`Known failure ${id}`)}::${ghData(`${message} (see ${entry.doc})`)}`);
    opts.annotate?.({ type: 'known failure', description: `${id}: ${message} (see ${entry.doc})` });
    return { outcome: 'failed', message };
  }
  log(`KNOWN FAILURE ${id} PASSED - remove it from the registry (e2e/known-failures.ts) and its wrapper`);
  log(
    `::notice title=${ghProperty(`Known failure ${id} passed`)}::${ghData(`remove it from e2e/known-failures.ts (see ${entry.doc})`)}`,
  );
  opts.annotate?.({ type: 'known failure passed', description: `${id}: remove it from the registry` });
  return { outcome: 'passed' };
}
