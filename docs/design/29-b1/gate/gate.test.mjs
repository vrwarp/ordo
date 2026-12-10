// The gate driver's Q134 void list (gate-plan.json voids.reasons), checked on the messages each reason exists for and
// on near misses that must stay red. Run: node --test docs/design/29-b1/gate/gate.test.mjs (from the worktree).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  attemptOf,
  baselineVoid,
  docsLintPreflight,
  envLine,
  judgePlaywright,
  listCmdOf,
  logBaseOf,
  mutDistStale,
  mutationBuilds,
  mutRunEnv,
  reopenRefusal,
  runEnv,
  status,
  switchLine,
  switchOn,
  taggedIn,
  vmNodeRefusal,
  voidReason,
  wideTitles,
} from './gate.mjs';

test('browser-crash, compositor and hub-start match their messages', () => {
  assert.equal(
    voidReason(['Error: page.goto: Target page, context or browser has been closed']),
    'browser-crash',
  );
  assert.equal(voidReason(['Error: WebGPU device lost 3 times in a minute']), 'compositor');
  assert.equal(voidReason(['Error: hub did not start on 4100 in 30 s']), 'hub-start');
});

test('an ordinary assertion failure is not void', () => {
  assert.equal(voidReason(['Error: expect(received).toBe(expected)\n\nExpected: 2\nReceived: 1']), null);
  assert.equal(voidReason([]), null);
});

// O35 (Q162): WebGPU in this container (its own Chromium build, no GPU) gives these two messages on main 4c712d2 and
// at head alike; they are void here and CI's runners decide them. Messages as the Playwright JSON report and the
// compositor golden write them (the report keeps its colour codes).
const ESC = '\u001b';
const pwTwoD = `Error: ${ESC}[2mexpect(${ESC}[22m${ESC}[31mreceived${ESC}[39m${ESC}[2m).${ESC}[22mtoBe${ESC}[2m(${ESC}[22m${ESC}[32mexpected${ESC}[39m${ESC}[2m) // Object.is equality${ESC}[22m\n\nExpected: ${ESC}[32m"webgpu"${ESC}[39m\nReceived: ${ESC}[31m"2d"${ESC}[39m\n\nCall Log:\n- Timeout 15000ms exceeded while waiting on the predicate`;
const golden =
  'golden:compositor: WebGPU unavailable: WebGPU acquired but its frame differs from Canvas 2D on 100.0% of the background';

test('O35: the compositor that fell back to 2d where webgpu was asked, and the golden that does not draw, are void', () => {
  assert.equal(voidReason([pwTwoD]), 'compositor');
  assert.equal(voidReason([golden]), 'compositor');
});

test('O35 near misses stay red', () => {
  assert.equal(voidReason([pwTwoD.replace('"2d"', '"none"')]), null);
  assert.equal(
    voidReason([
      pwTwoD
        .replace('"webgpu"', '"2d"')
        .replace('Received: ' + ESC + '[31m"2d"', 'Received: ' + ESC + '[31m"webgpu"'),
    ]),
    null,
  );
  assert.equal(
    voidReason(['WebGPU acquired but its frame differs from Canvas 2D on 0.5% of the case']),
    null,
  );
});

test('judgePlaywright: a run whose only failure is the 2d fallback is void, not fail', () => {
  const report = {
    suites: [
      {
        title: 'pptx-text.spec.ts',
        file: 'pptx-text.spec.ts',
        specs: [
          {
            title: 'picture-filled text',
            file: 'pptx-text.spec.ts',
            tests: [{ status: 'unexpected', results: [{ errors: [{ message: pwTwoD }] }] }],
          },
        ],
      },
    ],
  };
  const o = judgePlaywright({}, report, 1);
  assert.equal(o.outcome, 'void');
  assert.deepEqual(o.voids, [
    { file: 'pptx-text.spec.ts', title: 'pptx-text.spec.ts > picture-filled text', why: 'compositor' },
  ]);
});

// O35, tier 2: a mutation whose clean-tree baseline failed only for a listed reason (the runner's saved report) is
// re-run once; any other baseline failure, or a report with no failed test, stays an error.
const pwReport = (...msgs) => ({
  suites: [
    {
      title: 'pptx-text.spec.ts',
      file: 'pptx-text.spec.ts',
      specs: msgs.map((m, i) => ({
        title: `t${i}`,
        file: 'pptx-text.spec.ts',
        tests: [{ status: m ? 'unexpected' : 'expected', results: [{ errors: m ? [{ message: m }] : [] }] }],
      })),
    },
  ],
});
const baseRow = {
  id: 'hubops-record',
  verdict: 2,
  detail: 'mutation hubops-record: baseline is not green (already red on the clean tree) for: pnpm ...',
};

test('baselineVoid: only a baseline error whose every failed test is a listed reason', () => {
  assert.equal(baselineVoid(baseRow, pwReport(null, pwTwoD)), 'compositor');
  assert.equal(baselineVoid(baseRow, pwReport(pwTwoD, 'Error: expected 2, received 1')), null);
  assert.equal(baselineVoid(baseRow, pwReport(null)), null);
  assert.equal(baselineVoid(baseRow, undefined), null);
  assert.equal(baselineVoid({ ...baseRow, detail: 'red for another reason: ...' }, pwReport(pwTwoD)), null);
  assert.equal(baselineVoid({ ...baseRow, verdict: 1 }, pwReport(pwTwoD)), null);
});

test('status: a voided mutation baseline is a void of tier 2, not a failure', () => {
  const k = 'k';
  const rs = [
    { codeKey: k, type: 'mutation', tier: 2, id: 'a', verdict: 'void' },
    {
      codeKey: k,
      type: 'run-end',
      tier: 2,
      item: 'c',
      outcome: 'void',
      voids: [{ id: 'a', why: 'compositor' }],
    },
    { codeKey: k, type: 'mutation', tier: 2, id: 'a', verdict: 'red' },
    { codeKey: k, type: 'run-end', tier: 2, item: 'c-void1', outcome: 'pass' },
  ];
  const t2 = status(rs, k).tiers[2];
  assert.equal(t2.failures, 0);
  assert.equal(t2.voids, 1);
});

// O39 scoped by O41: the gate runs this container's Chromium with CHROMIUM_KEEP_GL_SWITCHES=1 (its wrapper then keeps
// the suite's --use-angle=swiftshader, as CI's browser does) for tiers 1-3 only (correctness and goldens). The timing
// tiers 0, 4 and 5 and tier 6 run without it, as in epoch 2. The O35 void patterns stay as a backstop.
test('O39/O41: the plan sets CHROMIUM_KEEP_GL_SWITCHES=1 for tiers 1, 2 and 3 only', () => {
  const plan = JSON.parse(readFileSync(new URL('./gate-plan.json', import.meta.url), 'utf8'));
  assert.deepEqual(plan.env, { CHROMIUM_KEEP_GL_SWITCHES: '1' });
  assert.deepEqual(plan.envTiers, [1, 2, 3]);
});

test('O41: runs of tiers 1-3 get the switch over the caller environment', () => {
  for (const tier of [1, 2, 3]) {
    const e = runEnv(
      { PATH: '/bin', CHROMIUM_KEEP_GL_SWITCHES: '0' },
      { PLAYWRIGHT_JSON_OUTPUT_FILE: 'r.json' },
      tier,
    );
    assert.equal(e.CHROMIUM_KEEP_GL_SWITCHES, '1', `tier ${tier}`);
    assert.equal(e.PATH, '/bin');
    assert.equal(e.PLAYWRIGHT_JSON_OUTPUT_FILE, 'r.json');
    assert.equal(runEnv({}, {}, tier).CHROMIUM_KEEP_GL_SWITCHES, '1', `tier ${tier}`);
  }
});

test('O41: runs of tiers 0, 4, 5 and 6 run without the switch, even when the caller has it set', () => {
  for (const tier of [0, 4, 5, 6]) {
    assert.equal('CHROMIUM_KEEP_GL_SWITCHES' in runEnv({ PATH: '/bin' }, {}, tier), false, `tier ${tier}`);
    const e = runEnv({ PATH: '/bin', CHROMIUM_KEEP_GL_SWITCHES: '1' }, { X: 'y' }, tier);
    assert.equal('CHROMIUM_KEEP_GL_SWITCHES' in e, false, `tier ${tier}`);
    assert.equal(e.PATH, '/bin');
    assert.equal(e.X, 'y');
  }
});

test('O41: a run with no tier is refused, so no run picks the switch up by default', () => {
  assert.throws(() => runEnv({}), /tier/);
  assert.throws(() => runEnv({}, {}, 'unit'), /tier/);
});

test('O41: every exec call in the driver names its tier', () => {
  const src = readFileSync(new URL('./gate.mjs', import.meta.url), 'utf8');
  const calls = [...src.matchAll(/await exec\(([^;]*?)\);/gs)].map((m) => m[1]);
  assert.ok(calls.length >= 3, `found ${calls.length} exec calls`);
  for (const c of calls) assert.match(c, /\btier\b/, c);
  const plain = /async function runPlain\(tier[\s\S]*?exec\(([^;]*?)\);/.exec(src)?.[1] ?? '';
  assert.match(plain, /\btier\b/, 'runPlain passes its tier to exec');
});

test('O41: the start line names the tiers with the switch and those without, and the O35 backstop', () => {
  const l = envLine();
  assert.match(
    l,
    /^GATE: tiers 1, 2, 3 run with CHROMIUM_KEEP_GL_SWITCHES=1 \(O39, O41\); tiers 0, 4, 5, 6(, \d+)* without/,
  );
  assert.match(l, /void patterns kept as a backstop \(O35\): browser-crash, compositor, hub-start/);
  // the backstop itself is unchanged
  assert.equal(voidReason([golden]), 'compositor');
});

// O40: the print-only tier 6 follows O32 and O34. The 3840 timing arms (J, K, L; N's lateness) are report-only and
// run in tier 6 as evidence; arm N's 3840 memory gate blocks at 950 MB, so arm N at 3840 runs in a blocking tier.
const PLAN_JSON = JSON.parse(readFileSync(new URL('./gate-plan.json', import.meta.url), 'utf8'));
const grepOf = (cmd) => {
  const m = /-g '([^']+)'/.exec(cmd);
  assert.ok(m, `no -g in ${cmd}`);
  return new RegExp(m[1]);
};
const TITLES = {
  J: 'arm J 3840: random-order GOs: none lost, never stale, live jobs first',
  K: 'arm K 3840: revisits and jumps: none lost, a first visit never serves a revisit',
  L: 'arm L 3840: rapid GOs: none lost, the residue against ?picture=off bounded',
  N: 'arm N 3840: 222 GOs: no ring wrapped, none lost, memory bounded',
};
const runsOf = (tiers, title) =>
  tiers.flatMap((t) =>
    (t.items ?? [])
      .filter((i) => i.cmd && /-g '/.test(i.cmd) && grepOf(i.cmd).test(title))
      .map((i) => ({ tier: t.n, ...i, hub: /prerender-lo\.spec/.test(i.cmd) ? 'lo' : 'nolo' })),
  );

test('O40: tier 6 is print-only and runs J, K and L at 3840 on both hubs; no blocking tier runs them', () => {
  const t6 = PLAN_JSON.tiers.find((t) => t.n === 6);
  assert.equal(t6.evidence, true);
  assert.ok(!PLAN_JSON.blockingTiers.includes(6));
  assert.ok(t6.items.length > 0);
  for (const i of t6.items) assert.equal(i.rule, 'print', i.id);
  const blocking = PLAN_JSON.tiers.filter((t) => PLAN_JSON.blockingTiers.includes(t.n));
  for (const arm of ['J', 'K', 'L']) {
    assert.deepEqual(runsOf(blocking, TITLES[arm]), [], `arm ${arm} 3840 in a blocking tier`);
    const r = runsOf([t6], TITLES[arm]);
    assert.deepEqual([...new Set(r.map((x) => x.hub))].sort(), ['lo', 'nolo'], `arm ${arm} 3840 hubs`);
  }
  assert.deepEqual(runsOf([t6], TITLES.N), [], 'arm N 3840 is not print-only (O34)');
});

test("O40: arm N at 3840 (its memory gate at 950 MB, O34) runs in a blocking tier on both hubs, rule 'zero'", () => {
  const blocking = PLAN_JSON.tiers.filter((t) => PLAN_JSON.blockingTiers.includes(t.n));
  const r = runsOf(blocking, TITLES.N);
  assert.deepEqual([...new Set(r.map((x) => x.hub))].sort(), ['lo', 'nolo']);
  for (const x of r) assert.equal(x.rule, 'zero', x.id);
  // the 1080 arm N items do not reach the 3840 test, and the 3840 items do not reach the 1080 one
  const n1080 = 'arm N: 222 GOs: no ring wrapped, none lost, memory bounded';
  for (const x of r) assert.ok(!grepOf(x.cmd).test(n1080), x.id);
});

// A new attempt at the same code key (guidance 27: an over-budget exit writes no stop; a plan change other than the
// ceiling voids the attempt). O41 changed the environment of the timing tiers, so epoch 3's tier-0 projection at
// d7e75f5beacd04e4 no longer measures what the gate runs. `reopen` records the decision; every later verdict reads
// only the records after the last reopen. A stop stays sticky: an attempt with a stop is never reopened.
const at = (type, o = {}) => ({ codeKey: 'k', type, ...o });
const overAttempt = [
  at('gate-start', { plan: 'p1' }),
  at('run-end', { tier: 1, item: 'lint', outcome: 'pass', min: 2 }),
  at('tier-end', { tier: 1, status: 'pass' }),
  at('run-end', { tier: 0, item: 'H-lo', outcome: 'timing', min: 3 }),
  at('budget', { verdict: 'over', projectedMin: 955 }),
];

test('reopen: an over-budget attempt is reopened by a named decision with a changed plan', () => {
  assert.equal(reopenRefusal(overAttempt, 'p2', 'O41'), null);
});

test('reopen: refused when the attempt stopped (a stop is sticky per code key)', () => {
  const rs = [...overAttempt, at('stop', { tier: 2, item: 'x' })];
  assert.match(reopenRefusal(rs, 'p2', 'O41'), /sticky/);
  const failed = [at('gate-start', { plan: 'p1' }), at('stop', { tier: 1, item: 'unit' })];
  assert.match(reopenRefusal(failed, 'p2', 'O41'), /sticky/);
});

test('reopen: refused without an over-budget record, with the same plan, or without a decision id', () => {
  assert.match(reopenRefusal(overAttempt.slice(0, 4), 'p2', 'O41'), /over-budget/);
  assert.match(reopenRefusal(overAttempt, 'p1', 'O41'), /plan/);
  assert.match(reopenRefusal(overAttempt, 'p2', 'because'), /decision/);
  assert.match(reopenRefusal([], 'p2', 'O41'), /nothing/);
});

test('reopen: the attempt after it starts empty; status reads only that attempt and counts attempts', () => {
  const rs = [...overAttempt, at('reopen', { decision: 'O41', plan: 'p2' })];
  assert.deepEqual(attemptOf(rs), []);
  const after = [
    ...rs,
    at('gate-start', { plan: 'p2' }),
    at('run-end', { tier: 1, item: 'lint', outcome: 'pass', min: 1 }),
  ];
  assert.equal(attemptOf(after).length, 2);
  const s = status(after, 'k');
  assert.equal(s.attempt, 2);
  assert.equal(s.budget, null);
  assert.equal(s.tiers[0].status, 'not-run');
  assert.equal(s.tiers[1].status, 'running');
  assert.equal(s.spentMin, 1);
  assert.equal(s.allAttemptsMin, 6);
  // A second reopen of the new attempt needs its own over-budget record.
  assert.match(reopenRefusal(after, 'p3', 'O42'), /over-budget/);
});

test('reopen: a reopened attempt writes its logs under new names; attempt 1 keeps the bare name', () => {
  const a1 = logBaseOf('/l', 'k', 1, 0, 'H-nolo', 0, 1);
  const a2 = logBaseOf('/l', 'k', 2, 0, 'H-nolo', 0, 1);
  assert.equal(a1, '/l/k-t0-H-nolo-00-try1');
  assert.equal(a2, '/l/k-a2-t0-H-nolo-00-try1');
});

// O44: a lint slip in docs/design/29-b1/ (outside the code key) must not use a code key. `run` checks that folder with
// biome before gate-start and refuses to start, writing nothing; `reopen` accepts a stop whose only failure is the
// tier-1 lint run once the whole tree passes biome again (the code key fixes every file outside the folder, so the
// error was in it). Every other stop stays sticky.
test('O44: the docs lint preflight passes a clean check and refuses a failing one', () => {
  assert.equal(docsLintPreflight({ code: 0, out: 'Checked 40 files', err: '' }), null);
  const why = docsLintPreflight({ code: 1, out: '', err: 'notes/x.md format' });
  assert.match(why, /biome check docs\/design\/29-b1\/ fails/);
  assert.match(why, /no record written/);
  assert.match(why, /notes\/x\.md/);
});

test('O44: run refuses to start (exit 5) and writes no ledger record when docs/design/29-b1/ fails biome', () => {
  const real = new URL('../../../../', import.meta.url).pathname;
  const repo = mkdtempSync(join(tmpdir(), 'gate-o44-'));
  const git = (...a) => spawnSync('git', a, { cwd: repo, encoding: 'utf8' });
  git('init', '-q');
  copyFileSync(join(real, 'biome.json'), join(repo, 'biome.json'));
  mkdirSync(join(repo, 'docs/design/29-b1'), { recursive: true });
  writeFileSync(join(repo, 'docs/design/29-b1/slip.mjs'), 'export const a   =  1\n');
  git('add', '.');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'x');
  const state = join(repo, '.state');
  const ledger = join(state, 'ledger.jsonl');
  const r = spawnSync(process.execPath, [new URL('./gate.mjs', import.meta.url).pathname, 'run'], {
    cwd: repo,
    encoding: 'utf8',
    timeout: 60000,
    env: {
      ...process.env,
      GATE_LEDGER: ledger,
      GATE_PLAN: new URL('./gate-plan.json', import.meta.url).pathname,
      GATE_BIOME: join(real, 'node_modules/.bin/biome'),
      GATE_HEAVY_LOCK: join(state, 'heavy.lock'),
      GATE_UPTO: '1',
    },
  });
  const ledgerWritten = existsSync(ledger);
  rmSync(repo, { recursive: true, force: true });
  assert.equal(r.status, 5, `${r.stdout}\n${r.stderr}`);
  assert.match(r.stderr, /not started at [0-9a-f]{16}: biome check docs\/design\/29-b1\/ fails/);
  assert.match(r.stderr, /slip\.mjs/, 'the failing file is named');
  assert.equal(ledgerWritten, false, 'no ledger record');
});

// The epoch 4 stop at 7bd3369204ca04c0, as the ledger has it.
const lintStop = [
  at('gate-start', { plan: 'p1' }),
  at('run-start', { tier: 1, item: 'lint', idx: 0, try: 1 }),
  at('run-end', { tier: 1, item: 'lint', idx: 0, try: 1, exit: 1, min: 0.05, outcome: 'fail' }),
  at('stop', { tier: 1, item: 'lint', idx: 0, reason: 'fail', detail: { outcome: 'fail' } }),
];
const clean = () => ({ docs: true, all: true });

test('O44: reopen accepts a lint-only stop once docs/design/29-b1/ and the whole tree pass biome', () => {
  assert.equal(reopenRefusal(lintStop, 'p1', 'O44', clean), null);
  assert.equal(reopenRefusal(lintStop, 'p2', 'O44', clean), null);
  assert.match(reopenRefusal(lintStop, 'p1', 'because', clean), /decision/);
  const after = [...lintStop, at('reopen', { decision: 'O44', plan: 'p1', cause: 'docs-lint-stop' })];
  assert.deepEqual(attemptOf(after), []);
  assert.equal(status(after, 'k').attempt, 2);
});

test('O44: reopen still refuses while docs/design/29-b1/ fails biome', () => {
  assert.match(
    reopenRefusal(lintStop, 'p1', 'O44', () => ({ docs: false, all: false })),
    /not cleared/,
  );
});

test('O44: a lint stop with an error outside docs/design/29-b1/ stays sticky', () => {
  assert.match(
    reopenRefusal(lintStop, 'p1', 'O44', () => ({ docs: true, all: false })),
    /sticky/,
  );
  // the default (no lint check given) never reopens a stop
  assert.match(reopenRefusal(lintStop, 'p1', 'O44'), /not cleared|sticky/);
});

test('O44: a test failure, a lint crash or any other stop stays sticky, and biome is not consulted', () => {
  const never = () => assert.fail('lintNow called for a stop that is not lint-only');
  const unit = [
    at('gate-start', { plan: 'p1' }),
    at('run-end', { tier: 1, item: 'lint', idx: 0, exit: 0, outcome: 'pass' }),
    at('run-end', {
      tier: 1,
      item: 'unit',
      idx: 0,
      exit: 1,
      outcome: 'fail',
      failed: [{ file: 'a', title: 'b' }],
    }),
    at('stop', { tier: 1, item: 'unit', idx: 0, reason: 'fail', detail: { outcome: 'fail' } }),
  ];
  assert.match(reopenRefusal(unit, 'p2', 'O44', never), /sticky/);
  const crash = lintStop.map((r) => (r.type === 'run-end' ? { ...r, exit: 137 } : r));
  assert.match(reopenRefusal(crash, 'p1', 'O44', never), /sticky/);
  const dirtyStop = [
    at('gate-start', { plan: 'p1' }),
    at('stop', { tier: 1, item: 'lint', reason: 'dirty-tree' }),
  ];
  assert.match(reopenRefusal(dirtyStop, 'p1', 'O44', never), /sticky/);
  const t2 = [...lintStop.slice(0, 3), at('stop', { tier: 2, item: 'x', reason: 'fail' })];
  assert.match(reopenRefusal(t2, 'p1', 'O44', never), /sticky/);
});

test('epoch 7: the mutation worktree dist is rebuilt when it was built at another code key, or never by the driver', () => {
  assert.equal(mutDistStale(false, 'k1', 'k1'), true);
  assert.equal(mutDistStale(true, '', 'k1'), true);
  assert.equal(mutDistStale(true, 'k0', 'k1'), true);
  assert.equal(mutDistStale(true, 'k1\n', 'k1'), false);
});

// GateFix7 (epoch 7 stopped on i1): i1's Build line runs build:pages, which builds the Pages VM and needs a Node 24
// binary (ORDO_VM_NODE; in this container also ORDO_VM_EXTRA_CA for the TLS-inspecting proxy). The gate gave its
// mutation runs none, so the Build failed with the mutation applied and again after the revert (exit 3, lock kept).
const v24 = (p) => (p === '/n24' ? 24 : p === '/n22' ? 22 : null);
const exists = (p) => p === '/ca.pem';
const vmBuild = { id: 'i1', build: 'sh -c "pnpm -s build && pnpm -s build:pages"' };

test('GateFix7: a mutation whose Build line builds the Pages VM refuses a start without a Node 24 ORDO_VM_NODE', () => {
  assert.match(
    vmNodeRefusal([vmBuild], {}, v24, exists),
    /i1: its Build line builds the Pages VM.*ORDO_VM_NODE/,
  );
  assert.match(vmNodeRefusal([vmBuild], { ORDO_VM_NODE: '/n22' }, v24, exists), /i1:.*Node 22, not 24/);
  assert.match(vmNodeRefusal([vmBuild], { ORDO_VM_NODE: '/gone' }, v24, exists), /i1:.*\/gone does not run/);
  assert.match(
    vmNodeRefusal([vmBuild], { ORDO_VM_NODE: '/n24', ORDO_VM_EXTRA_CA: '/no.pem' }, v24, exists),
    /ORDO_VM_EXTRA_CA \/no\.pem does not exist/,
  );
  assert.equal(vmNodeRefusal([vmBuild], { ORDO_VM_NODE: '/n24' }, v24, exists), null);
  assert.equal(
    vmNodeRefusal([vmBuild], { ORDO_VM_NODE: '/n24', ORDO_VM_EXTRA_CA: '/ca.pem' }, v24, exists),
    null,
  );
});

test('GateFix7: Build lines without the VM need no Node 24 (pnpm -s build; build:pages with ORDO_VM=off)', () => {
  const plain = [
    { id: 'm11', build: 'pnpm -s build' },
    { id: 'x', build: 'sh -c "pnpm -s build && ORDO_VM=off pnpm -s build:pages"' },
    { id: 'u', build: '' },
  ];
  assert.equal(vmNodeRefusal(plain, {}, v24, exists), null);
});

test("GateFix7: the plan's mutation environment builds i1's VM here: a Node 24 binary and the proxy's CA", () => {
  const env = PLAN_JSON.mutations.env ?? {};
  const root = new URL('../../../../', import.meta.url).pathname;
  const builds = mutationBuilds(root);
  assert.ok(
    builds.some((b) => b.id === 'i1' && /build:pages/.test(b.build)),
    "i1's Build line is read from its patch",
  );
  const major = (p) => {
    const r = spawnSync(p, ['-v'], { encoding: 'utf8' });
    return r.status === 0 ? Number(/^v(\d+)/.exec(r.stdout)?.[1]) : null;
  };
  assert.equal(vmNodeRefusal(builds, env, major, existsSync), null);
  assert.ok(env.ORDO_VM_EXTRA_CA, "this container's proxy CA for the guest's package downloads");
  assert.ok(env.ORDO_VM_CACHE, 'a download cache outside the mutation worktree');
});

test('GateFix7: every mutation run (tier 2 chunks and the tier 0 sample) gets the plan mutation environment', () => {
  const src = readFileSync(new URL('./gate.mjs', import.meta.url), 'utf8');
  const calls = [...src.matchAll(/runPlain\([^;]*?cwd: (?:wt|PLAN\.mutations\.worktree)[^;]*?\);/gs)].map(
    (m) => m[0],
  );
  assert.equal(calls.length, 2, calls.join('\n'));
  for (const c of calls) assert.match(c, /env: mutEnv\(\)/, c);
  assert.deepEqual(runEnv({}, PLAN_JSON.mutations.env, 2).ORDO_VM_NODE, PLAN_JSON.mutations.env.ORDO_VM_NODE);
});

test('GateFix7: run refuses to start (exit 5, no ledger record) when the VM check fails', () => {
  const src = readFileSync(new URL('./gate.mjs', import.meta.url), 'utf8');
  const main = /async function main\(\) \{([\s\S]*?)\n\}/.exec(src)?.[1] ?? '';
  const vm = main.indexOf('vmNodeRefusal(');
  assert.ok(vm > 0, 'main checks the VM node');
  assert.ok(vm < main.indexOf("put('gate-start'"), 'before gate-start is written');
  assert.match(main.slice(vm, vm + 300), /return 5;/);
});

// O61 (Q180): in tiers 1-3, a run that opens a 3840 window (a test tagged @w3840, e2e/wide.ts; roleWindow refuses a
// 3840 window to an untagged test) runs without CHROMIUM_KEEP_GL_SWITCHES=1, as O41 does for the timing tiers; a run
// with only 1080 windows keeps it. The driver lists the run's own selection (its spec files and grep) with Playwright
// and reads the tag.
const M18E_Q2 =
  'taskset -c 0,1 pnpm -s exec playwright test e2e/prerender.spec.ts --project=chromium --retries=0 -g "arm Q2:" --reporter=list,json';
const M18E_S7C =
  'taskset -c 0,1 pnpm -s exec playwright test e2e/prerender.spec.ts --project=chromium --retries=0 -g S7c --reporter=list,json';

test('O61: a 3840 run of tiers 1-3 runs without the switch, even when the caller has it; a 1080 run keeps it', () => {
  for (const tier of [1, 2, 3]) {
    const wide = runEnv({ PATH: '/bin', CHROMIUM_KEEP_GL_SWITCHES: '1' }, { X: 'y' }, tier, true);
    assert.equal('CHROMIUM_KEEP_GL_SWITCHES' in wide, false, `tier ${tier}`);
    assert.equal(wide.PATH, '/bin');
    assert.equal(wide.X, 'y');
    assert.equal(runEnv({}, {}, tier, false).CHROMIUM_KEEP_GL_SWITCHES, '1', `tier ${tier}`);
    assert.equal(switchOn(tier, true), false);
    assert.equal(switchOn(tier, false), true);
  }
  // tiers 0, 4, 5 and 6 stay as O41 set them, whatever the run opens
  for (const tier of [0, 4, 5, 6])
    for (const w of [true, false]) {
      assert.equal('CHROMIUM_KEEP_GL_SWITCHES' in runEnv({}, {}, tier, w), false, `tier ${tier}`);
      assert.equal(switchOn(tier, w), false);
    }
});

test('O61: the list command of a Run line or a suite is its own selection, listed as JSON', () => {
  assert.equal(
    listCmdOf(M18E_Q2),
    'pnpm -s exec playwright test e2e/prerender.spec.ts --project=chromium -g "arm Q2:" --list --reporter=json',
  );
  const t3 = Object.fromEntries(PLAN_JSON.tiers.find((t) => t.n === 3).items.map((i) => [i.id, i]));
  assert.equal(
    listCmdOf(t3['e2e-chromium'].cmd),
    "ORDO_E2E_NO_PICTURE_ARMS=1 pnpm e2e --project=chromium --grep-invert '@nightly(\\s|$)|@w3840(\\s|$)' --list --reporter=json",
  );
  assert.equal(listCmdOf(t3.shell.cmd), 'pnpm e2e --project=electron-shell --list --reporter=json');
  assert.equal(listCmdOf('ORDO_CI=1 pnpm test'), null);
  assert.equal(listCmdOf('npx vitest run e2e/flipring.test.ts'), null);
});

const LISTED = JSON.stringify({
  suites: [
    {
      file: 'prerender.spec.ts',
      suites: [
        {
          title: 'B1',
          specs: [
            { title: 'S7c: x', tags: [] },
            { title: 'arm Q2: y', tags: ['w3840'] },
            { title: 'arm N 3840: z', tags: ['nightly', 'w3840'] },
          ],
        },
      ],
    },
  ],
});

test('O61: the tests a listing tags @w3840, read from the JSON after any line Playwright prints first', () => {
  assert.deepEqual(taggedIn(`playwright: WebKit is not installed\n${LISTED}`), [
    'prerender.spec.ts > arm Q2: y',
    'prerender.spec.ts > arm N 3840: z',
  ]);
  assert.deepEqual(taggedIn(JSON.stringify({ suites: [] })), []);
  assert.throws(() => taggedIn('Error: no tests found'), /listing/);
});

test("O61: a mutation's MUTATE_RUN_ENV drops the switch for its 3840 Run lines only, and only in tiers 1-3", () => {
  const runs = [{ text: M18E_S7C }, { text: M18E_Q2 }, { text: 'npx vitest run e2e/x.test.ts' }];
  const wideOf = (text) => (text === M18E_Q2 ? ['prerender.spec.ts > arm Q2: y'] : []);
  assert.deepEqual(mutRunEnv(runs, wideOf, 2), { [M18E_Q2]: { CHROMIUM_KEEP_GL_SWITCHES: null } });
  assert.deepEqual(mutRunEnv(runs, wideOf, 0), {});
  assert.deepEqual(mutRunEnv([{ text: M18E_S7C }], wideOf, 2), {});
});

test('O61: the switch line printed for each run names the run, on or off, and the 3840 tests that turned it off', () => {
  assert.equal(
    switchLine('t3 picture-arms-3840', 3, ['prerender.spec.ts > arm Q2: y', 'prerender.spec.ts > arm Q: q']),
    'GATE: t3 picture-arms-3840: CHROMIUM_KEEP_GL_SWITCHES off (O61: 2 tests open a 3840 window: prerender.spec.ts > arm Q2: y; prerender.spec.ts > arm Q: q)',
  );
  assert.equal(
    switchLine('t3 phones', 3, []),
    'GATE: t3 phones: CHROMIUM_KEEP_GL_SWITCHES=1 on (O39, O61: 1080 only)',
  );
  assert.equal(
    switchLine('t0 H-nolo', 0, []),
    'GATE: t0 H-nolo: CHROMIUM_KEEP_GL_SWITCHES off (O41: tier 0)',
  );
  // every run prints it: runPlain (tiers 1-3 and the timing runs) and the goldens' exec calls
  const src = readFileSync(new URL('./gate.mjs', import.meta.url), 'utf8');
  const plain = /async function runPlain\([\s\S]*?\n}\n/.exec(src)?.[0] ?? '';
  assert.match(plain, /console\.log\(switchLine\(/);
  assert.match(plain, /put\('run-start', \{\n(?: {4}.*\n)*? {4}gl: /);
});

test('O61: tier 3 splits each Chromium suite into its 1080 part (switch on) and its 3840 part (switch off)', () => {
  const t3 = Object.fromEntries(PLAN_JSON.tiers.find((t) => t.n === 3).items.map((i) => [i.id, i]));
  for (const id of ['e2e-chromium', 'picture-arms']) {
    const narrow = t3[id];
    const wide = t3[`${id}-3840`];
    assert.ok(wide, `${id}-3840`);
    assert.match(narrow.cmd, /--grep-invert '@nightly\(\\s\|\$\)\|@w3840\(\\s\|\$\)'/, id);
    assert.match(wide.cmd, /--grep '@w3840\(\\s\|\$\)' --grep-invert '@nightly\(\\s\|\$\)'/, `${id}-3840`);
    // the same suite otherwise: the same command once the two selections are taken out
    const rest = (c) => c.replace(/ --grep(-invert)? '[^']*'/g, '');
    assert.equal(rest(wide.cmd), rest(narrow.cmd), id);
    assert.equal(wide.kind, 'playwright');
    assert.equal(wide.everyListed, narrow.everyListed);
    if (narrow.list) assert.equal(rest(wide.list), rest(narrow.list));
  }
});

// The real listing (Playwright at this head): m18e's two Run lines, one 3840 and one 1080. Slow (two listings).
test("O61: m18e's arm Q2 line lists a 3840 test and its S7c line does not (Playwright's own selection)", () => {
  const ROOT_DIR = new URL('../../../../', import.meta.url).pathname;
  const q2 = wideTitles(M18E_Q2, ROOT_DIR);
  assert.equal(q2.length, 1);
  assert.match(q2[0], /arm Q2: an edited slide across a 1920 and a 3840 window/);
  assert.deepEqual(wideTitles(M18E_S7C, ROOT_DIR), []);
});
