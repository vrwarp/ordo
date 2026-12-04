# 76 - TICKET: exact YAML for ci.yml and nightly.yml, and the @nightly guard

Advisor, read-only, at origin/claude/gallant-cray-w126y8 (2026-12-04 00:50Z-00:58Z). Builds on 16 (findings 2, 6, 7,
8, 9), 3 D (5, 6, 7, 8) and 15 (4, 7). Not run: no actionlint and no Playwright here; every snippet below is
unverified YAML and must be checked with the commands in "Verify" before it is trusted.

## Order and dependencies

1. T1 playwright.config.ts switch (needed by T2, T3). 2. T5 vitest guard, in the SAME commit as
   e2e/prerender-lo.spec.ts (it fails while the file is missing, on purpose). 3. T2 + T3 ci.yml. 4. T4 nightly.yml.
2. Re-derive shard counts and minutes, then fix the comments (T6). T2-T4 only go green once both spec files exist
   (16 finding 1).

## T1. playwright.config.ts:49 - keep the picture arms out of the shards

A CLI has no "ignore file" flag, and `--grep-invert` on a file name is fragile (pptx-prerender-import.spec.ts must
stay in the shards). Use one env switch:
```ts
// The picture arms run in their own CI job at retries 0 (ci.yml "picture-arms"), never in a retried shard.
const NO_ARMS = process.env.ORDO_E2E_NO_PICTURE_ARMS ? [/e2e\/prerender(-lo)?\.spec\.ts$/] : [];
...
{ name: 'chromium', testIgnore: [/e2e\/(ipad|phone|electron)\//, ...NO_ARMS] },
```
Also add at top level (3 A13): `forbidOnly: !!process.env.CI,`.
Check that TABLET_SPECS / PHONE_SPECS cannot match prerender*.spec.ts (16 says they cannot).

## T2. ci.yml:113-122 - the shard step

Replace the comment and the step:
```yaml
# The picture arms (e2e/prerender.spec.ts, e2e/prerender-lo.spec.ts) are not in these shards: the job
# picture-arms below runs them at retries 0 (under ORDO_CI a failing test is retried once here, which
# would hide a 1-in-10 failure; owner decision Q124.a). The JSON report is kept on every run; the step
# after this one fails the job when a test in any other prerender file passed only on its retry.
# Shard counts without the arms (re-derived <date>): <n1> and <n2>; test minutes on a runner: <m1>, <m2>.
- name: End-to-end tests (Chromium venue PC, WebKit iPad)
  run: pnpm e2e --shard=${{ matrix.shard }}/2 --project=chromium --project=webkit-ipad --project=webkit-ipad-portrait --grep-invert '@nightly(\s|$)' --reporter=list,html,json
  env:
    ORDO_CI: "1"
    ORDO_E2E_NO_PICTURE_ARMS: "1"
    PLAYWRIGHT_JSON_OUTPUT_FILE: e2e-report-${{ matrix.shard }}.json
    PLAYWRIGHT_HTML_OPEN: never
```
Then insert 16's step "No picture test passed only on its retry" (16 lines 82-94, unchanged) between the test step
and the first upload, with `if: always()`. It now guards pptx-prerender-import.spec.ts and any later prerender file.
Also fix the stale comment at ci.yml:66-76 ("169 tests ... 91 and 78") with the T6 figures, and ci.yml:16-19
"Six jobs" -> "Seven jobs ... the picture arms at retries 0 (picture-arms, 60 minutes)".

## T3. ci.yml - new job after e2e (before e2e-phones, line 139)

```yaml
# The picture arms that run on every pull request (design/29 B1; the hub-without-LibreOffice arms and the short
# ones). Retries 0: ORDO_CI is unset on purpose and --retries=0 says so too, so a failure cannot hide behind a
# retry. The @nightly arms run in nightly.yml.
picture-arms:
  name: End-to-end, picture arms (retries 0)
  runs-on: ubuntu-24.04
  timeout-minutes: 60
  steps:
    - uses: actions/checkout@v5
    - uses: pnpm/action-setup@v5
    - uses: actions/setup-node@v5
      with:
        node-version: 22
        cache: pnpm
    - name: System tools for the media pipeline and bundled fonts
      run: |
        sudo sed -i -E 's|https?://[^/]+\.archive\.ubuntu\.com/ubuntu|http://archive.ubuntu.com/ubuntu|g' /etc/apt/sources.list.d/ubuntu.sources
        sudo apt-get update && sudo apt-get install -y --no-install-recommends ffmpeg poppler-utils libreoffice-impress fonts-crosextra-carlito fonts-crosextra-caladea fonts-liberation2 fonts-noto-core fonts-inter
    - run: pnpm install --frozen-lockfile
    - run: pnpm build
    - name: Install Playwright Chromium
      run: pnpm exec playwright install --with-deps chromium
    - name: The arms this job judges
      shell: bash
      run: |
        nproc
        pnpm e2e --list --project=chromium --grep-invert '@nightly(\s|$)' e2e/prerender.spec.ts e2e/prerender-lo.spec.ts | tee arms-list.txt
        grep -Eq '^Total: [1-9][0-9]* tests? in' arms-list.txt
    - name: Picture arms (retries 0)
      run: pnpm e2e --project=chromium --grep-invert '@nightly(\s|$)' --retries=0 --forbid-only --reporter=list,json,html e2e/prerender.spec.ts e2e/prerender-lo.spec.ts
      env:
        PLAYWRIGHT_JSON_OUTPUT_FILE: test-results/picture-arms.json
        PLAYWRIGHT_HTML_OPEN: never
    - name: Every listed arm ran and passed
      shell: bash
      run: node tools/arms-ran.mjs arms-list.txt test-results/picture-arms.json
    - uses: actions/upload-artifact@v6
      if: always()
      with:
        name: picture-arms
        path: |
          playwright-report
          test-results
        retention-days: 14
```
Before merging: `git grep -n ORDO_CI -- e2e playwright.config.ts tools apps packages` and confirm that leaving
ORDO_CI unset changes nothing but retries and the reporter (ports use CI=true, 16 "checked fine"). If a spec reads
ORDO_CI for a deadline, set `ORDO_CI: "1"` here and keep `--retries=0` (the CLI wins over the config).
No taskset here: the runner has its own CPU count; `nproc` is printed for the record (3 D9).

## tools/arms-ran.mjs (new, shared by T3 and T4; replaces 16's inline node -e)

```js
// Usage: node tools/arms-ran.mjs <list.txt> <report.json>. Fails unless every listed test ran once and passed.
import { readFileSync } from 'node:fs';
export function judge(listText, report) {
  const listed = Number(/^Total: (\d+) tests?/m.exec(listText)?.[1] ?? 0);
  const rows = [];
  const walk = (s) => {
    for (const x of s.specs ?? [])
      for (const t of x.tests ?? [])
        rows.push({ title: `${x.file} > ${x.title}`, status: t.status, runs: (t.results ?? []).length });
    for (const c of s.suites ?? []) walk(c);
  };
  for (const s of report.suites ?? []) walk(s);
  const bad = rows.filter((r) => r.status !== 'expected' || r.runs !== 1);
  const errors = [];
  if (listed === 0) errors.push('no test was listed');
  if (rows.length !== listed) errors.push(`listed ${listed}, reported ${rows.length}`);
  for (const b of bad) errors.push(`${b.status} (${b.runs} runs): ${b.title}`);
  return errors;
}
if (process.argv[1] === new URL(import.meta.url).pathname) {
  const errors = judge(
    readFileSync(process.argv[2], 'utf8'),
    JSON.parse(readFileSync(process.argv[3], 'utf8')),
  );
  if (errors.length) {
    console.error(errors.join('\n'));
    process.exit(1);
  }
  console.log('every listed arm ran once and passed');
}
```
A skipped test has status `skipped` -> fails (16 finding 2: an all-skipped run was green). An arm that must skip on
purpose does not exist in these files; a report-only arm passes and prints (reportonly.ts), so it stays `expected`.
Test: tools/arms-ran.test.ts (vitest include `tools/**/*.test.ts` covers it):
- "passes when listed equals reported and all are expected"; "fails on one skipped"; "fails on flaky / 2 runs";
  "fails when the report has fewer tests than the list"; "fails on Total: 0".
- Red-first mutations: change `!== 'expected'` to `=== 'unexpected'` -> the skipped case goes red; drop the
  count comparison -> the fewer-tests case goes red.
  Verify once against a real report that `specs[].tests[].status` and `results` have these names.

## T4. nightly.yml

- After line 38 (before `concurrency`), as docker-pr.yml and shell-build.yml do:
```yaml
permissions:
  contents: read
```

- Lines 20-37, add paths (16 finding 8, 3 D8): `"playwright.config.ts"`, `"e2e/helpers.ts"`, `"e2e/hubproc.ts"`,
  `"e2e/ports.ts"`, `"tools/arms-ran.mjs"`, `"pnpm-lock.yaml"`, and the hub's picture store and routes (take the
  exact file names from guidance 4 and 9; I did not list them). Keep `"e2e/prerender*.spec.ts"`: it does NOT match
  pptx-prerender-import.spec.ts (the glob is anchored at e2e/prerender), which is right.
- Lines 76-90, replace both steps and add the check:
```yaml
# The run must judge something: no @nightly test in the spec (a renamed tag or file) fails here, not green.
# The pattern ends the tag: "@nightly-lo" or a longer word does not count (grep is matched on the whole
# title path, tags included).
- name: The @nightly arms of ${{ matrix.spec }}
  shell: bash
  run: |
    nproc
    pnpm e2e --list --project=chromium --grep '@nightly(\s|$)' ${{ matrix.spec }} | tee nightly-list.txt
    grep -Eq '^Total: [1-9][0-9]* tests? in' nightly-list.txt
# ORDO_CI is unset on purpose: the config's retries (1 under ORDO_CI) never apply here; --retries=0 says so
# too. --forbid-only: a test.only left in the file would run one arm and report green.
- name: Arms (retries 0)
  shell: bash
  run: |
    if [ -n "${{ matrix.cpus }}" ]; then PIN="taskset -c ${{ matrix.cpus }}"; else PIN=""; fi
    $PIN pnpm e2e --project=chromium --grep '@nightly(\s|$)' --retries=0 --forbid-only --reporter=list,json,html ${{ matrix.spec }}
  env:
    PLAYWRIGHT_JSON_OUTPUT_FILE: test-results/nightly-${{ matrix.hub }}.json
    PLAYWRIGHT_HTML_OPEN: never
# A skipped arm (no LibreOffice, no WebGPU) is not a passed arm: listed, ran once and passed, all three.
- name: Every listed arm ran and passed
  shell: bash
  run: node tools/arms-ran.mjs nightly-list.txt test-results/nightly-${{ matrix.hub }}.json
```

- Header comment lines 8-14: say what 16 finding 4 found: by hand works only once the file is on the default
  branch; before the merge the evidence is the pull_request run on the final head (owner answer Q122).
- Line 60 (`no-lo`, cpus ""): 15 finding 4 - the runner HAS LibreOffice (line 71 installs it). The no-LO hub must
  be made by the spec (the hub env that turns LibreOffice off, see 15), not by the runner. Add the comment:
  `# LibreOffice is installed on this runner too: the spec starts its hub without it (see e2e/prerender.spec.ts).`
- If prerender.spec.ts has no @nightly test, delete the no-lo row (16 finding 1); do not weaken the list step.
- Tag form the arms must use (3 D5): `test('arm E ...', { tag: '@nightly' }, async ...)`. Check with `--list`
  that the tag is printed after the title so `(\s|$)` matches; if `--list` prints tags elsewhere, the pattern
  still matches because Playwright greps the title path plus tags joined by spaces.

## T5. e2e/prerender-nightly.test.ts (new, vitest; pattern of e2e/ports.test.ts)

```ts
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/** Every test of the LibreOffice arms file is @nightly: an untagged one would run in a retried CI job (Q124.a). */
export function testCalls(src: string): { head: string; kind: string }[] {
  const out: { head: string; kind: string }[] = [];
  const re = /(?<![.\w])test(\.(only|skip|fixme|fail|slow))?\(\s*(['"`])/g;
  for (let m = re.exec(src); m; m = re.exec(src)) {
    const end = src.indexOf('=>', m.index); // the head: title and options, up to the body's arrow
    out.push({ head: src.slice(m.index, end < 0 ? m.index + 400 : end), kind: m[2] ?? '' });
  }
  return out;
}
const file = fileURLToPath(new URL('./prerender-lo.spec.ts', import.meta.url));
describe('e2e/prerender-lo.spec.ts', () => {
  const calls = testCalls(readFileSync(file, 'utf8'));
  it('has tests', () => expect(calls.length).toBeGreaterThan(0));
  it('tags every test @nightly', () =>
    expect(
      calls.filter((c) => !/tag:\s*(\[[^\]]*)?['"]@nightly['"]/.test(c.head)).map((c) => c.head),
    ).toEqual([]));
  it('has no only, skip or fixme', () =>
    expect(calls.filter((c) => ['only', 'skip', 'fixme'].includes(c.kind)).map((c) => c.head)).toEqual([]));
  it('the parser sees an untagged test', () =>
    expect(
      testCalls("test('a', async () => {}); test('b', { tag: '@nightly' }, async () => {});").length,
    ).toBe(2));
});
```
Limits to state in the file: it reads source text, so a test made in a loop counts once (fine: its head carries
the tag) and a title built from a variable (`test(name, ...)`) is not seen -> add a second assertion that the file
has no `test(` followed by a non-quote (`/(?<![.\w])test\(\s*[^'"`\s]/`must not match).
Red-first: (a) add`test('x', async () => {})`to the spec -> "tags every test" red; (b) change one tag to`'@nightly-lo'`-> red; (c)`test.only(`-> red; (d) weaken the regexp to`/@nightly/`-> mutation (b) stays
green, which shows why the quote after the tag matters.
Second guard for the other half (3 D5 "no test in neither or both"), same file: prerender.spec.ts may mix; assert
only that the count of @nightly heads plus non-@nightly heads equals all heads and no`test.describe(`head in
either file carries`@nightly` (a tagged describe would pull its PR variants out of ci.yml).

## T6. Verify (orchestrator, in a worktree with Playwright)

```
ORDO_E2E_NO_PICTURE_ARMS=1 pnpm e2e --list --shard=1/2 --project=chromium --project=webkit-ipad --project=webkit-ipad-portrait --grep-invert '@nightly(\s|$)' | tail -1
(same with 2/2)   -> expect 93 and 93 again (the arms are out), no line containing "prerender.spec" or "prerender-lo.spec"
pnpm e2e --list --project=chromium --grep-invert '@nightly(\s|$)' e2e/prerender.spec.ts e2e/prerender-lo.spec.ts
pnpm e2e --list --project=chromium --grep '@nightly(\s|$)' e2e/prerender.spec.ts e2e/prerender-lo.spec.ts
   -> the two totals sum to the total of the same command without grep (no test in neither or both)
pnpm e2e --list --project=chromium | grep -c prerender   (without the env: the arms are still found locally)
```
Lint the YAML (`npx --yes actionlint` if the network allows, else `node -e` with the yaml package: both files parse
and `jobs` has the expected keys). Record the first PR run's minutes of picture-arms and both nightly rows in the
comments (ci.yml picture-arms timeout 60, nightly 120: 16 says over 60 min on the pinned row -> split by arm).

## Scenarios -> outcomes

- P1 fails once on a PR -> picture-arms red (was: green after a retry in shard 2).
- An arm does `test.skip(!haveLibreOffice)` in the nightly -> "Every listed arm ran" red (was green).
- Someone adds an untagged test to prerender-lo.spec.ts -> `pnpm test` red in the check job.
- `test.only` left in an arm file -> --forbid-only fails picture-arms and both nightly rows.
- A test tagged `@nightly-lo` -> not in the nightly, and in the PR job at retries 0; T5 catches it in the LO file.
- Slow mirror (34 min set-up) -> shards no longer carry the arms, so 33 + 34 < 90 holds as before B1.

## Checked after writing (00:52Z)

`git grep ORDO_CI` on the branch: in the e2e path it is read only at playwright.config.ts:39-40 (retries, reporter),
e2e/ports.ts:368 and tools/find-chromium.ts:37 (both also accept `CI`, which GitHub sets) and
e2e/electron/shell.spec.ts:37 (another project). So leaving ORDO_CI unset in picture-arms and the nightly changes
only retries and the reporter, and the CLI sets both. playwright.config.ts has no `forbidOnly` today (T1 adds it).
