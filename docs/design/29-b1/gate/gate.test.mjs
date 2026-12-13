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
  armAction,
  armCmd,
  armJudge,
  attemptOf,
  armStats,
  budgetRefusal,
  baselineVoid,
  clopperPearson,
  codeKeyOf,
  docsLintPreflight,
  dropsSwitch,
  envLine,
  goldenCompare,
  goldenNorm,
  gpuIn,
  judgePlaywright,
  listCmdOf,
  logBaseOf,
  mutDistStale,
  mutationBuilds,
  mutRunEnv,
  mutRunLines,
  o65In,
  o65Titles,
  pwRows,
  pwStdout,
  q118Judge,
  raceJudge,
  raceRerunCmd,
  raceTest,
  raceVerdict,
  reopenRefusal,
  roundRobinOrder,
  requiresRefusal,
  runEnv,
  runIdOf,
  status,
  suiteSelection,
  switchLine,
  switchOn,
  t3Action,
  taggedIn,
  vmNodeRefusal,
  voidReason,
  waitLimitOf,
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

// O64 (Q183): units-live.spec.ts:192 is main's race (GateFix12: alone with the gate's flags, main 4c712d2 failed it 1 of
// 20, the head 0 of 20). In tier 3 it is judged under the O18 rule: when it alone fails, it is re-run once, alone, with
// the same flags, and the gate stops only if that re-run fails. Any other failure, or this one with another, stops.
const UL_FILE = 'units-live.spec.ts';
const UL_TITLE =
  'a GO to a slide not prepared, or 50 ms after its arm, flips at once and its line art fades in';
const ROOT_DIR = new URL('../../../../', import.meta.url).pathname;
const failedRow = (file, title) => ({ file, title: `${file} > ${title}`, status: 'unexpected', error: 'x' });
const failRun = (failed, voids = []) => ({
  outcome: 'fail',
  failed,
  voids,
  judged: 150,
  passed: 150 - failed.length,
});

test('O64: the plan names units-live :192 by its file and exact title, for tier 3 only', () => {
  assert.deepEqual(PLAN_JSON.raceRerun.tiers, [3]);
  assert.deepEqual(PLAN_JSON.raceRerun.tests, [{ file: UL_FILE, title: UL_TITLE }]);
  // the title is the test's own, declared at line 192 of the spec
  const lines = readFileSync(join(ROOT_DIR, 'e2e', UL_FILE), 'utf8').split('\n');
  assert.equal(lines[191], `test('${UL_TITLE}', async ({`);
});

test('O64: a tier 3 run whose only failure is units-live :192 is re-run', () => {
  assert.deepEqual(raceTest(failRun([failedRow(UL_FILE, UL_TITLE)]), 3), { file: UL_FILE, title: UL_TITLE });
});

test('O64: a different test failing, an error, a pass, a flaky retry, an inexact title or another tier: no re-run', () => {
  const ul = failedRow(UL_FILE, UL_TITLE);
  const other = failedRow(
    UL_FILE,
    'after Go live the units of the next three cues are made before they are armed',
  );
  assert.equal(raceTest(failRun([other]), 3), null, 'a different test failing alone');
  assert.equal(raceTest(failRun([failedRow('editor-format.spec.ts', 'x')]), 3), null);
  assert.equal(raceTest(failRun([other], [{ file: 'x.spec.ts', title: 'y', why: 'compositor' }]), 3), null);
  assert.equal(raceTest({ ...failRun([ul]), outcome: 'error', cause: '1 skipped' }, 3), null);
  assert.equal(raceTest({ ...failRun([]), outcome: 'pass' }, 3), null);
  // named exactly, not by pattern
  assert.equal(raceTest(failRun([failedRow(UL_FILE, `${UL_TITLE} (2)`)]), 3), null);
  assert.equal(raceTest(failRun([failedRow(UL_FILE, UL_TITLE.slice(2))]), 3), null);
  assert.equal(raceTest(failRun([failedRow('units-live2.spec.ts', UL_TITLE)]), 3), null);
  assert.equal(raceTest(failRun([{ ...ul, title: `${UL_FILE} > group > ${UL_TITLE}` }]), 3), null);
  assert.equal(raceTest(failRun([{ ...ul, status: 'flaky' }]), 3), null);
  assert.equal(raceTest(failRun([other, { ...ul, status: 'flaky' }]), 3), null);
  // tier 3 only
  for (const tier of [0, 1, 2, 4, 5])
    assert.equal(raceTest(failRun([ul, other]), tier), null, `tier ${tier}`);
});

// O70 (Q188): the re-run-once applies whenever :192 fails in a tier 3 run, whatever else failed; every other failure
// is still judged by its own rule, and the re-run's result is recorded and printed.
const UL = { file: UL_FILE, title: UL_TITLE };
const OTHER = failedRow(
  UL_FILE,
  'after Go live the units of the next three cues are made before they are armed',
);
const VOID = { file: 'x.spec.ts', title: 'x.spec.ts > y', why: 'compositor' };
const judged = (failed, voids = []) => ({ ...failRun(failed, voids), cause: `${failed.length} failed` });
const RERUN_PASS = { outcome: 'pass', exit: 0, min: 0.2, log: 'r.log' };
const RERUN_FAIL = { outcome: 'fail', status: 'unexpected', error: 'late', exit: 1, min: 0.2, log: 'r.log' };

test('O70: :192 is re-run whenever it fails in tier 3: with another failure, with a void, in any order', () => {
  const ul = failedRow(UL_FILE, UL_TITLE);
  assert.deepEqual(raceTest(failRun([ul, OTHER]), 3), UL, 'together with another test');
  assert.deepEqual(raceTest(failRun([OTHER, ul]), 3), UL);
  assert.deepEqual(raceTest(failRun([ul], [VOID]), 3), UL, 'together with a voided test');
  assert.deepEqual(raceTest(failRun([OTHER, ul], [VOID]), 3), UL);
});

test('O70: :192 and another failure, the re-run passes: the run still stops on the other failure', () => {
  const ul = failedRow(UL_FILE, UL_TITLE);
  const o = raceJudge(judged([ul, OTHER]), UL, RERUN_PASS);
  assert.equal(o.outcome, 'fail');
  assert.deepEqual(o.failed, [OTHER], 'the other failure is still judged; :192 passed its re-run');
  assert.equal(t3Action(o), 'blocking-fail');
  // both results recorded
  assert.deepEqual(o.o64.test, UL);
  assert.deepEqual(o.o64.first, ul);
  assert.equal(o.o64.rerun.outcome, 'pass');
  assert.equal(o.o64.others, 1);
  assert.match(o.cause, /1 failed/);
  assert.match(o.cause, /O64\/O70: .* re-run once alone: pass/);
});

test('O70: :192 and another failure, the re-run fails: the run stops on both', () => {
  const ul = failedRow(UL_FILE, UL_TITLE);
  const o = raceJudge(judged([ul, OTHER]), UL, RERUN_FAIL);
  assert.equal(o.outcome, 'fail');
  assert.deepEqual(o.failed, [ul, OTHER]);
  assert.equal(o.o64.rerun.outcome, 'fail');
  assert.equal(t3Action(o), 'blocking-fail');
});

test('O70: :192 and a voided test, the re-run passes: no stop from :192, the void is replaced as before', () => {
  const ul = failedRow(UL_FILE, UL_TITLE);
  const o = raceJudge(judged([ul], [VOID]), UL, RERUN_PASS);
  assert.equal(o.outcome, 'void');
  assert.deepEqual(o.failed, []);
  assert.deepEqual(o.voids, [VOID]);
  assert.equal(o.o64.rerun.outcome, 'pass');
  assert.equal(t3Action(o), 'void');
});

test('O70: :192 and a voided test, the re-run fails: the run stops', () => {
  const ul = failedRow(UL_FILE, UL_TITLE);
  const o = raceJudge(judged([ul], [VOID]), UL, RERUN_FAIL);
  assert.equal(o.outcome, 'fail');
  assert.equal(t3Action(o), 'blocking-fail');
});

test('O64 under O70: :192 alone, the re-run passes, fails or errs', () => {
  const ul = failedRow(UL_FILE, UL_TITLE);
  const pass = raceJudge(judged([ul]), UL, RERUN_PASS);
  assert.equal(pass.outcome, 'pass');
  assert.deepEqual(pass.failed, []);
  assert.deepEqual(pass.o64.first, ul);
  assert.equal(pass.o64.others, 0);
  assert.equal(t3Action(pass), 'pass');
  const fail = raceJudge(judged([ul]), UL, RERUN_FAIL);
  assert.equal(fail.outcome, 'fail');
  assert.deepEqual(fail.failed, [ul]);
  assert.equal(t3Action(fail), 'blocking-fail');
  const err = raceJudge(judged([ul]), UL, {
    outcome: 'error',
    cause: 'no JSON report',
    exit: 1,
    min: 0,
    log: 'r',
  });
  assert.equal(err.outcome, 'error');
  assert.equal(t3Action(err), 'error');
  assert.equal(t3Action({ outcome: 'error' }), 'error');
});

test("O64: the re-run is the item's own command (same flags) with the test alone, by file and exact title", () => {
  const t3 = Object.fromEntries(PLAN_JSON.tiers.find((t) => t.n === 3).items.map((i) => [i.id, i]));
  const cmd = t3['e2e-chromium'].cmd;
  const re = raceRerunCmd(cmd, { file: UL_FILE, title: UL_TITLE });
  assert.equal(
    re,
    `${cmd} e2e/units-live.spec.ts -g ' units-live\\.spec\\.ts a GO to a slide not prepared, or 50 ms after its arm, flips at once and its line art fades in$'`,
  );
  // Playwright's own listing of the re-run: that one test and nothing else
  const r = spawnSync('bash', ['-c', listCmdOf(re)], {
    cwd: ROOT_DIR,
    encoding: 'utf8',
    maxBuffer: 1 << 28,
    env: { ...process.env, PLAYWRIGHT_JSON_OUTPUT_FILE: '' },
  });
  assert.equal(r.status, 0, r.stderr);
  const rows = pwRows(JSON.parse(r.stdout.slice(r.stdout.indexOf('{'))));
  assert.deepEqual(
    rows.map((x) => [x.file, x.title]),
    [[UL_FILE, `${UL_FILE} > ${UL_TITLE}`]],
  );
});

const report = (...tests) => ({
  suites: [
    {
      title: UL_FILE,
      file: UL_FILE,
      specs: tests.map(([title, status]) => ({ title, file: UL_FILE, tests: [{ status, results: [{}] }] })),
    },
  ],
});

test("O64: the re-run's verdict: pass only when that one test ran and passed", () => {
  const t = { file: UL_FILE, title: UL_TITLE };
  assert.equal(raceVerdict(t, report([UL_TITLE, 'expected']), 0).outcome, 'pass');
  assert.equal(raceVerdict(t, report([UL_TITLE, 'unexpected']), 1).outcome, 'fail');
  assert.equal(raceVerdict(t, report([UL_TITLE, 'expected']), 1).outcome, 'error');
  assert.equal(raceVerdict(t, report(), 0).outcome, 'error');
  assert.equal(raceVerdict(t, report(['other', 'expected']), 0).outcome, 'error');
  assert.equal(raceVerdict(t, report([UL_TITLE, 'expected'], ['other', 'expected']), 0).outcome, 'error');
  assert.equal(raceVerdict(t, null, 1).outcome, 'error');
});

test("O64: tier 3 re-runs the test with the first run's environment, records both results and prints them", () => {
  const src = readFileSync(new URL('./gate.mjs', import.meta.url), 'utf8');
  const t3 = /async function tier3Item\([\s\S]*?\n}\n/.exec(src)?.[0] ?? '';
  assert.match(t3, /raceTest\(o, tier\.n\)/);
  assert.match(t3, /raceJudge\(o, race, \{/);
  assert.match(t3, /t3Action\(o\)/);
  // the first run's switch (O61 narrowed by O72: the same wide and gpu selection as the first run)
  assert.match(t3, /exec\(raceRerunCmd\(cmd, race\), rbase, \{[^}]*wide: dropsSwitch\(wide, \[\], gpu\)/);
  // the run's record carries both results: raceJudge's o64 (first failure, re-run verdict, exit, minutes, log)
  assert.match(
    t3,
    /raceJudge\(o, race, \{ \.\.\.v, exit: rr\.exit, min: rr\.min, log: `\$\{rbase\}\.log` \}\)/,
  );
  assert.match(t3, /console\.log\(`GATE: O64 [^`]*the run after the re-run: /);
  assert.match(t3, /console\.log\(\s*`GATE: O64 [^`]*first run: /);
  assert.match(t3, /console\.log\(\s*`GATE: O64 [^`]*re-run alone: /);
  // the run-end carrying both is written after the re-run, so a resume never takes a half-judged item as decided
  assert.ok(t3.indexOf('raceVerdict(') < t3.indexOf("put('run-end'"));
  assert.ok(t3.indexOf('raceJudge(') < t3.indexOf("put('run-end'"));
});

// O65 (Q184): arm I's 1080 mutation Run lines (m14e, m26) run without CHROMIUM_KEEP_GL_SWITCHES=1, through
// MUTATE_RUN_ENV as O61's 3840 Run lines do. Tier 3's suites are not changed by it.
const ARM_I =
  'prerender.spec.ts > arm I: no live job waits behind picture work (real decodes, jumps in pairs)';
const M14E =
  'taskset -c 0,1 pnpm -s exec playwright test e2e/prerender.spec.ts --project=chromium --retries=0 -g "arm I:" --reporter=list,json';

test("O65: the plan names arm I's test for the mutation Run lines without the switch", () => {
  assert.deepEqual(PLAN_JSON.mutationSwitchOff.tests, [ARM_I]);
  const listing = JSON.stringify({
    suites: [
      {
        file: 'prerender.spec.ts',
        suites: [
          {
            title: 'B1 pictures, hub without LibreOffice',
            specs: [
              {
                title: 'arm I: no live job waits behind picture work (real decodes, jumps in pairs)',
                tags: [],
              },
              { title: 'arm I2: other', tags: [] },
            ],
          },
        ],
      },
    ],
  });
  assert.deepEqual(o65In(`a line first\n${listing}`), [ARM_I]);
  assert.deepEqual(o65In(LISTED), []);
});

test("O65: a mutation's MUTATE_RUN_ENV drops the switch for an arm I Run line, in tiers 1-3 only", () => {
  const runs = [{ text: M18E_S7C }, { text: M14E }, { text: M18E_Q2 }];
  const wideOf = (text) => (text === M18E_Q2 ? ['prerender.spec.ts > arm Q2: y'] : []);
  const o65Of = (text) => (text === M14E ? [ARM_I] : []);
  assert.deepEqual(mutRunEnv(runs, wideOf, 2, o65Of), {
    [M14E]: { CHROMIUM_KEEP_GL_SWITCHES: null },
    [M18E_Q2]: { CHROMIUM_KEEP_GL_SWITCHES: null },
  });
  assert.deepEqual(mutRunEnv(runs, wideOf, 0, o65Of), {});
  assert.deepEqual(mutRunEnv([{ text: M18E_S7C }], wideOf, 2, o65Of), {});
});

test('O65: the switch line names the arm I test that turned it off', () => {
  assert.equal(
    switchLine('t2 m14e Run "x"', 2, [], [ARM_I]),
    `GATE: t2 m14e Run "x": CHROMIUM_KEEP_GL_SWITCHES off (O65: arm I's 1080 mutation Run line: ${ARM_I})`,
  );
  assert.equal(
    switchLine('t2 m18e Run "x"', 2, ['prerender.spec.ts > arm Q2: y'], []),
    'GATE: t2 m18e Run "x": CHROMIUM_KEEP_GL_SWITCHES off (O61: 1 test opens a 3840 window: prerender.spec.ts > arm Q2: y)',
  );
  assert.equal(
    switchLine('t0 I-nolo', 0, [], [ARM_I]),
    'GATE: t0 I-nolo: CHROMIUM_KEEP_GL_SWITCHES off (O41: tier 0)',
  );
});

// The real selection (Playwright at this head, the driver's own function): slow, one listing per Run line.
test("O65: the driver turns the switch off for m14e's and m26's arm I lines only; m18e's S7c line keeps it", async () => {
  const { runLines, spec } = await mutRunLines(['m14e', 'm18e', 'm26'], 2, ROOT_DIR);
  const gl = Object.fromEntries(runLines.map((x) => [`${x.id} ${x.text}`, x.gl]));
  const m26 = runLines.find((x) => x.id === 'm26');
  assert.equal(gl[`m14e ${M14E}`], 'off');
  assert.equal(m26.gl, 'off');
  assert.deepEqual(m26.o65, [ARM_I]);
  assert.deepEqual(m26.wide, []);
  assert.equal(gl[`m18e ${M18E_S7C}`], 'on');
  assert.equal(gl[`m18e ${M18E_Q2}`], 'off');
  assert.deepEqual(spec[M14E], { CHROMIUM_KEEP_GL_SWITCHES: null });
  assert.deepEqual(spec[m26.text], { CHROMIUM_KEEP_GL_SWITCHES: null });
  assert.equal(spec[M18E_S7C], undefined);
  // tier 0's m11 sample and tier 3's suites are not mutation Run lines of tier 2: O65 does not reach them
  assert.deepEqual((await mutRunLines(['m14e'], 0, ROOT_DIR)).spec, {});
});

test("O65: tier 3's suites keep O61's selection only (arm I in picture-arms keeps the switch)", () => {
  const src = readFileSync(new URL('./gate.mjs', import.meta.url), 'utf8');
  const t3 = /async function tier3Item\([\s\S]*?\n}\n/.exec(src)?.[0] ?? '';
  assert.doesNotMatch(t3, /o65/i);
  assert.deepEqual(o65Titles('ORDO_CI=1 pnpm test', ROOT_DIR), []);
});

// O72 (Q189), O73 (Q190): O61 and O65 narrowed to runs whose windows are all renderer=2d (GateFix15: without the switch
// this container's Chromium cannot present a renderer=webgpu canvas at any size). Declared in the plan's renderer2d.
const RENDERER_2D = ['prerender.spec.ts', 'prerender-lo.spec.ts'];
const MIXED = JSON.stringify({
  suites: [
    { file: 'prerender.spec.ts', specs: [{ title: 'arm Q: q', tags: ['w3840'] }] },
    { file: 'pptx-native.spec.ts', specs: [{ title: 'an imported deck', tags: ['w3840'] }] },
  ],
});

test('O72: the plan declares the spec files whose windows are all renderer=2d: the picture arms', () => {
  assert.deepEqual(PLAN_JSON.renderer2d?.files, RENDERER_2D);
});

test('O72: every output window the declared files open is renderer=2d (e2e/prerender-arms.ts, the only helper)', () => {
  const e2e = new URL('../../../../e2e/', import.meta.url);
  for (const f of RENDERER_2D) {
    const src = readFileSync(new URL(f, e2e), 'utf8');
    // a spec file opens no window itself: its arms come from prerender-arms.ts
    assert.doesNotMatch(src, /roleWindow|newPage|\.goto\(|renderer=|pptxlive/, f);
    assert.match(src, /from '\.\/prerender-arms\.ts'/, f);
  }
  const arms = readFileSync(new URL('prerender-arms.ts', e2e), 'utf8');
  assert.doesNotMatch(arms, /newPage|\.goto\(/);
  const renderers = arms.match(/renderer=\w+/g) ?? [];
  assert.ok(renderers.length >= 6, String(renderers.length));
  assert.deepEqual([...new Set(renderers)], ['renderer=2d']);
  // every window query starts with test=1 and names renderer=2d
  const queries = arms.match(/['`]test=1[^'`]*['`]/g) ?? [];
  assert.ok(queries.length >= 6, String(queries.length));
  for (const q of queries) assert.match(q, /^['`]test=1&renderer=2d&/, q);
});

test('O72: the tests of a listing outside renderer2d.files', () => {
  assert.deepEqual(gpuIn(`a line first\n${MIXED}`), ['pptx-native.spec.ts > an imported deck']);
  assert.deepEqual(gpuIn(LISTED), []);
  assert.deepEqual(gpuIn(JSON.stringify({ suites: [] })), []);
});

test('O72: a run drops the switch only when O61 or O65 asks and every test it selects is renderer=2d', () => {
  const q = ['prerender.spec.ts > arm Q: q'];
  const gpu = ['pptx-native.spec.ts > an imported deck'];
  assert.equal(dropsSwitch(q, [], []), true);
  assert.equal(dropsSwitch([], [ARM_I], []), true);
  assert.equal(dropsSwitch(q, [], gpu), false);
  assert.equal(dropsSwitch([], [ARM_I], gpu), false);
  assert.equal(dropsSwitch([], [], []), false);
  assert.equal(dropsSwitch([], [], gpu), false);
  for (const tier of [1, 2, 3]) {
    assert.equal(switchOn(tier, dropsSwitch(q, [], gpu)), true, `tier ${tier}`);
    assert.equal(switchOn(tier, dropsSwitch(q, [], [])), false, `tier ${tier}`);
  }
});

test("O72: a mutation's MUTATE_RUN_ENV keeps the switch for a 3840 or arm I Run line that selects a webgpu test", () => {
  const runs = [{ text: M18E_Q2 }, { text: M14E }, { text: 'mixed' }];
  const wideOf = (text) => (text === M18E_Q2 || text === 'mixed' ? ['prerender.spec.ts > arm Q2: y'] : []);
  const o65Of = (text) => (text === M14E ? [ARM_I] : []);
  const gpuOf = (text) => (text === 'mixed' ? ['pptx-native.spec.ts > an imported deck'] : []);
  assert.deepEqual(mutRunEnv(runs, wideOf, 2, o65Of, gpuOf), {
    [M18E_Q2]: { CHROMIUM_KEEP_GL_SWITCHES: null },
    [M14E]: { CHROMIUM_KEEP_GL_SWITCHES: null },
  });
});

test('O72: the switch line names the tests that kept the switch on', () => {
  assert.equal(
    switchLine(
      't3 e2e-chromium-3840',
      3,
      ['a.spec.ts > x', 'b.spec.ts > y'],
      [],
      ['a.spec.ts > x', 'b.spec.ts > y'],
    ),
    'GATE: t3 e2e-chromium-3840: CHROMIUM_KEEP_GL_SWITCHES=1 on (O72: 2 tests outside renderer2d.files (windows not all renderer=2d): a.spec.ts > x; b.spec.ts > y)',
  );
  assert.equal(
    switchLine('t2 x Run "y"', 2, [], [ARM_I], ['a.spec.ts > x']),
    'GATE: t2 x Run "y": CHROMIUM_KEEP_GL_SWITCHES=1 on (O72: 1 test outside renderer2d.files (windows not all renderer=2d): a.spec.ts > x)',
  );
  assert.equal(
    switchLine('t0 N-3840-nolo', 0, ['a.spec.ts > x'], [], ['a.spec.ts > x']),
    'GATE: t0 N-3840-nolo: CHROMIUM_KEEP_GL_SWITCHES off (O41: tier 0)',
  );
});

// The real selections (Playwright at this head, the driver's own functions). Slow: one listing per suite or Run line.
test('O72, O73: tier 3: e2e-chromium-3840 keeps the switch, picture-arms-3840 drops it', () => {
  const t3 = Object.fromEntries(PLAN_JSON.tiers.find((t) => t.n === 3).items.map((i) => [i.id, i]));
  const wideSuite = suiteSelection(t3['e2e-chromium-3840'].cmd, ROOT_DIR);
  assert.equal(wideSuite.wide.length, 10);
  assert.deepEqual(wideSuite.gpu, wideSuite.wide);
  assert.equal(switchOn(3, dropsSwitch(wideSuite.wide, [], wideSuite.gpu)), true);
  const arms = suiteSelection(t3['picture-arms-3840'].cmd, ROOT_DIR);
  assert.equal(arms.wide.length, 2);
  assert.deepEqual(arms.gpu, []);
  assert.equal(switchOn(3, dropsSwitch(arms.wide, [], arms.gpu)), false);
  // the 1080 suite keeps it as before
  const narrow = suiteSelection(t3['e2e-chromium'].cmd, ROOT_DIR);
  assert.deepEqual(narrow.wide, []);
  assert.equal(switchOn(3, dropsSwitch(narrow.wide, [], narrow.gpu)), true);
  // tier3Item reads the suite's selection through suiteSelection and passes its gpu tests on
  const src = readFileSync(new URL('./gate.mjs', import.meta.url), 'utf8');
  const t3src = /async function tier3Item\([\s\S]*?\n}\n/.exec(src)?.[0] ?? '';
  assert.match(t3src, /suiteSelection\(cmd\)/);
  assert.match(t3src, /runPlain\(tier\.n, item, 0, \{\n\s+cmd,\n\s+wide,\n\s+gpu,/);
  assert.match(t3src, /wide: dropsSwitch\(wide, \[\], gpu\)/);
});

test("O72: the O61 and O65 mutation Run lines (gf11c, gf11f, m17, m18e's Q2, o33, m14e, m26) still drop it", async () => {
  const ids = ['gf11c', 'gf11f', 'm17', 'm18e', 'o33', 'm14e', 'm26'];
  const { runLines, spec } = await mutRunLines(ids, 2, ROOT_DIR);
  const off = runLines.filter((x) => x.gl === 'off');
  assert.deepEqual([...new Set(off.map((x) => x.id))].sort(), [...ids].sort());
  for (const x of off) {
    assert.deepEqual(x.gpu, [], x.id);
    assert.deepEqual(spec[x.text], { CHROMIUM_KEEP_GL_SWITCHES: null }, x.id);
  }
  // m18e's S7c line selects no 3840 or arm I test: on, as before
  assert.equal(runLines.find((x) => x.text === M18E_S7C)?.gl, 'on');
});

// O75 (Q191): a stop stays sticky, except one the owner answered with a change to how the stopped run is run (epoch
// 15's e2e-chromium-3840 void-cap stop, answered by O72: that part now keeps the switch). `reopen` then names the plan
// entry and the stopped run's id; the plan must have changed since gate-start and the run's switch (`gl`), as the
// driver now selects it, must differ from the one the stopped run had. Recorded in the ledger and printed.
const e15 = [
  at('gate-start', { plan: 'p1' }),
  at('tier-end', { tier: 2, status: 'pass' }),
  at('run-start', { tier: 3, item: 'e2e-chromium', idx: 0, try: 1, gl: 'on' }),
  at('run-end', { tier: 3, item: 'e2e-chromium', idx: 0, try: 1, exit: 0, outcome: 'pass' }),
  at('run-start', { tier: 3, item: 'e2e-chromium-3840', idx: 0, try: 1, gl: 'off', wide: ['a', 'b'] }),
  at('run-end', { tier: 3, item: 'e2e-chromium-3840', idx: 0, try: 1, exit: 1, outcome: 'void', judged: 10 }),
  at('stop', { tier: 3, item: 'e2e-chromium-3840', idx: 0, reason: 'void-cap', detail: { nVoids: 5 } }),
];
const runMode = (o = {}) => ({
  entry: 'renderer2d',
  run: 't3-e2e-chromium-3840-00-try1',
  hasEntry: (e) => e === 'renderer2d',
  glNow: () => 'on',
  ...o,
});
const lintNever = () => assert.fail('lintNow called for a run-mode reopen');

test('O75: reopen accepts a stop answered with a change to how the stopped run is run', () => {
  assert.equal(reopenRefusal(e15, 'p2', 'O72', lintNever, runMode()), null);
  assert.equal(
    runIdOf({ tier: 3, item: 'e2e-chromium-3840', idx: 0, try: 1 }),
    't3-e2e-chromium-3840-00-try1',
  );
  const after = [...e15, at('reopen', { decision: 'O72', plan: 'p2', cause: 'run-mode' })];
  assert.deepEqual(attemptOf(after), []);
  assert.equal(status(after, 'k').attempt, 2);
});

test('O75: a run-mode reopen is refused unless decision, plan change, entry, run id and switch all hold', () => {
  assert.match(reopenRefusal(e15, 'p2', 'because', lintNever, runMode()), /decision/);
  assert.match(reopenRefusal(e15, 'p1', 'O72', lintNever, runMode()), /plan did not change/);
  assert.match(reopenRefusal(e15, 'p2', 'O72', lintNever, runMode({ entry: 'nope' })), /plan entry/);
  assert.match(reopenRefusal(e15, 'p2', 'O72', lintNever, runMode({ entry: '' })), /plan entry/);
  // the run id must be the stopped run (its tier, item, index and last try)
  for (const run of ['t3-e2e-chromium-00-try1', 't3-e2e-chromium-3840-00-try2', '', undefined])
    assert.match(reopenRefusal(e15, 'p2', 'O72', lintNever, runMode({ run })), /stopped run/);
  // the same switch as the stopped run: the answer did not change how it is run, so the stop stays sticky
  assert.match(reopenRefusal(e15, 'p2', 'O72', lintNever, runMode({ glNow: () => 'off' })), /sticky/);
  // a stop whose run mode the driver cannot recompute (glNow null) stays sticky
  assert.match(reopenRefusal(e15, 'p2', 'O72', lintNever, runMode({ glNow: () => null })), /sticky/);
  // glNow is asked about the stopped run itself
  const seen = [];
  reopenRefusal(
    e15,
    'p2',
    'O72',
    lintNever,
    runMode({
      glNow: (s) => {
        seen.push(s.item);
        return 'on';
      },
    }),
  );
  assert.deepEqual(seen, ['e2e-chromium-3840']);
});

test('O75: a stop with no recorded switch, a stop-free attempt or no run-mode stays as before', () => {
  const noGl = e15.map((r) => (r.type === 'run-start' ? { ...r, gl: undefined } : r));
  assert.match(reopenRefusal(noGl, 'p2', 'O72', lintNever, runMode()), /sticky/);
  const unitStop = [
    at('gate-start', { plan: 'p1' }),
    at('stop', { tier: 1, item: 'unit', idx: 0, reason: 'fail' }),
  ];
  assert.match(
    reopenRefusal(unitStop, 'p2', 'O72', lintNever, runMode({ run: 't1-unit-00-try1' })),
    /stopped run|sticky/,
  );
  // without a run-mode the epoch 15 stop is sticky, as it was
  assert.match(reopenRefusal(e15, 'p2', 'O72'), /sticky/);
  // a run-mode on an over-budget attempt is not a stop answer
  assert.match(reopenRefusal(overAttempt, 'p2', 'O41', undefined, runMode()), /no stop/);
});

test('O75: the CLI reopen --run-mode: a dry run writes nothing, the real one records and prints the answer', () => {
  const real = new URL('../../../../', import.meta.url).pathname;
  const repo = mkdtempSync(join(tmpdir(), 'gate-o75-'));
  const git = (...a) => spawnSync('git', a, { cwd: repo, encoding: 'utf8' });
  git('init', '-q');
  writeFileSync(join(repo, 'a.txt'), 'a\n');
  git('add', '.');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'x');
  const key = codeKeyOf(git('ls-tree', '-r', 'HEAD').stdout);
  const state = join(repo, '.state');
  mkdirSync(state);
  // a non-Playwright tier 3 item whose stopped run had the switch off; the plan now gives it on
  const plan = JSON.parse(readFileSync(new URL('./gate-plan.json', import.meta.url), 'utf8'));
  const planFile = join(state, 'plan.json');
  writeFileSync(planFile, JSON.stringify(plan));
  const ledger = join(state, 'ledger.jsonl');
  const k = (r) => JSON.stringify({ v: 1, codeKey: key, ...r });
  const recs = [
    { type: 'gate-start', plan: 'old' },
    { type: 'run-start', tier: 3, item: 'fidelity-pro7', idx: 0, try: 1, gl: 'off' },
    { type: 'run-end', tier: 3, item: 'fidelity-pro7', idx: 0, try: 1, exit: 1, outcome: 'fail' },
    { type: 'stop', tier: 3, item: 'fidelity-pro7', idx: 0, reason: 'blocking-fail' },
  ];
  writeFileSync(ledger, `${recs.map(k).join('\n')}\n`);
  const before = readFileSync(ledger, 'utf8');
  const cli = (...a) =>
    spawnSync(process.execPath, [new URL('./gate.mjs', import.meta.url).pathname, 'reopen', ...a], {
      cwd: repo,
      encoding: 'utf8',
      timeout: 60000,
      env: {
        ...process.env,
        GATE_LEDGER: ledger,
        GATE_PLAN: planFile,
        GATE_BIOME: join(real, 'node_modules/.bin/biome'),
      },
    });
  const args = ['O72', '--run-mode', 'renderer2d', 't3-fidelity-pro7-00-try1'];
  const wrong = cli('O72', '--run-mode', 'renderer2d', 't3-fidelity-pro7-00-try2', '--dry-run');
  const dry = cli(...args, '--dry-run');
  const afterDry = readFileSync(ledger, 'utf8');
  const go = cli(...args);
  const afterGo = readFileSync(ledger, 'utf8');
  rmSync(repo, { recursive: true, force: true });
  assert.equal(wrong.status, 2, `${wrong.stdout}\n${wrong.stderr}`);
  assert.match(wrong.stderr, /reopen refused .*stopped run/);
  assert.equal(dry.status, 0, `${dry.stdout}\n${dry.stderr}`);
  assert.match(
    dry.stdout,
    /dry run: reopen would be accepted .*O72.*renderer2d.*t3-fidelity-pro7-00-try1.*off -> on/,
  );
  assert.equal(afterDry, before, 'a dry run writes no record');
  assert.equal(go.status, 0, `${go.stdout}\n${go.stderr}`);
  assert.match(
    go.stdout,
    /new attempt at [0-9a-f]{16} after O72 \(run-mode: plan entry renderer2d, stopped run t3-fidelity-pro7-00-try1, switch off -> on\)/,
  );
  const last = JSON.parse(afterGo.trim().split('\n').at(-1));
  assert.equal(last.type, 'reopen');
  assert.equal(last.cause, 'run-mode');
  assert.equal(last.decision, 'O72');
  assert.equal(last.entry, 'renderer2d');
  assert.equal(last.run, 't3-fidelity-pro7-00-try1');
  assert.equal(last.glWas, 'off');
  assert.equal(last.glNow, 'on');
});

test('O77: goldens-local maps each worktree root (head and main) to one placeholder before comparing', () => {
  const head = '/home/user/wt/Gate';
  const main = '/home/user/wt/Gate-main';
  const out = (root, ms) =>
    [
      `> @ordo/renderer@0.1.0 golden:compositor ${root}/packages/renderer`,
      '',
      `  strip-sprite:during: MISMATCH (ref 1.000% (max 9); 2d 1.000% (max 9)) in ${ms} ms`,
      `golden:compositor: 1 failure(s); images in ${root}/test-results/compositor-golden`,
      `${root}/packages/renderer:`,
      ' ERR_PNPM_RECURSIVE_RUN_FIRST_FAIL  @ordo/renderer@0.1.0 golden:compositor: `tsx golden/compositor-run.ts`',
    ].join('\n');
  const a = goldenNorm(out(head, 12), [head, main]);
  const b = goldenNorm(out(main, 31), [head, main]);
  assert.equal(a, b, 'identical results in the two worktrees compare equal');
  assert.doesNotMatch(b, /Gate|-main/, 'the main root (which holds the head root) is mapped whole');
  assert.match(a, /^<worktree>\/packages\/renderer:$/m);
  // a real difference stays one
  const c = goldenNorm(out(main, 31).replace('strip-sprite', 'strip-full-frame'), [head, main]);
  assert.notEqual(a, c);
  // a root named in either order, or a path that only starts like a root elsewhere, is still mapped as a whole
  assert.equal(goldenNorm(`${main}/x`, [main, head]), '<worktree>/x');
});

test('O80: goldens-local counts a head-only passing case as equal; any other difference still differs', () => {
  const lines = [
    '  strip-sprite:after: ok (ref 0.000% (max 1); 2d 0.000% (max 0))',
    '  rect-fade: ok (ref 0.000% (max 1); 2d 0.000% (max 1))',
    '  probe the flip waits for the strips: ok',
    'golden:compositor: all cases ok',
  ];
  const main = lines.join('\n');
  const scaled = [
    '  scaled-opaque: ok (ref 0.000% (max 1); 2d 0.000% (max 1); 2d vs ref 0.000% (max 1))',
    '  scaled-fade: ok (ref 0.000% (max 1); 2d 0.000% (max 1); 2d vs ref 0.000% (max 1))',
  ];
  const at = (arr, i, add) => [...arr.slice(0, i), ...add, ...arr.slice(i)].join('\n');
  // new ok cases (anywhere among main's lines) compare equal, and are reported
  const eq = goldenCompare(at(lines, 2, scaled), main, 0, 0);
  assert.deepEqual(eq, { equal: true, added: scaled }, 'new ok cases are equal');
  assert.equal(goldenCompare(at(lines, 0, scaled.slice(0, 1)), main, 0, 0).equal, true);
  assert.deepEqual(
    goldenCompare(main, main, 1, 1),
    { equal: true, added: [] },
    'identical output, same exits',
  );
  // a new MISMATCH case differs
  const bad = '  scaled-fade: MISMATCH (ref 2.000% (max 40); 2d 0.000% (max 1))';
  assert.equal(goldenCompare(at(lines, 2, [scaled[0], bad]), main, 0, 0).equal, false, 'a new MISMATCH case');
  // a case main has and the head lacks differs
  assert.equal(goldenCompare(at(lines.slice(1), 1, scaled), main, 0, 0).equal, false, 'a missing case');
  // a changed case differs, though the head's line reads ok (and with no other change)
  const changed = lines.map((l) =>
    l.replace('rect-fade: ok (ref 0.000% (max 1)', 'rect-fade: ok (ref 0.000% (max 2)'),
  );
  assert.equal(goldenCompare(changed.join('\n'), main, 0, 0).equal, false, 'a changed ok case');
  const failed = lines.map((l) => l.replace('rect-fade: ok', 'rect-fade: MISMATCH'));
  assert.equal(goldenCompare(failed.join('\n'), main, 0, 0).equal, false, 'a case gone from ok to MISMATCH');
  // the same at the end of the output, where no later line is left unmatched
  const two = [lines[0], lines[1]];
  assert.equal(goldenCompare(lines[0], two.join('\n'), 0, 0).equal, false, 'a missing last case');
  assert.equal(
    goldenCompare([lines[0], changed[1]].join('\n'), two.join('\n'), 0, 0).equal,
    false,
    'a changed last case',
  );
  // a case main has, printed again by the head (not a new case), differs
  assert.equal(goldenCompare(at(lines, 2, [changed[1]]), main, 0, 0).equal, false, 'a case printed twice');
  // a head-only line that is not a case differs
  assert.equal(
    goldenCompare(at(lines, 3, ['warning: something new']), main, 0, 0).equal,
    false,
    'a new other line',
  );
  // exit codes differing differs, even with identical or new-ok-only output
  assert.equal(goldenCompare(main, main, 1, 0).equal, false, 'exit codes differ');
  assert.equal(
    goldenCompare(at(lines, 2, scaled), main, 0, 1).equal,
    false,
    'exit codes differ, new ok cases',
  );
});

test("O80: goldens-local drops the /proc/loadavg line the driver's exec writes at the top of each log", () => {
  const body = ['> @ordo/renderer@0.1.0 late-font /wt/A/packages/renderer', '', '  late-font: ok in 12 ms'];
  const head = goldenNorm(['0.26 0.21 0.09 2/172 4019', ...body].join('\n'), ['/wt/A', '/wt/B']);
  const main = goldenNorm(['0.48 0.26 0.10 1/176 4150', ...body].join('\n'), ['/wt/A', '/wt/B']);
  assert.equal(head, '  late-font: ok in #');
  assert.deepEqual(goldenCompare(head, main, 0, 0), { equal: true, added: [] });
  // only that exact shape is dropped: a case line holding numbers stays
  assert.equal(goldenNorm('  0.26 0.21 0.09 2/172 4019: ok', []), '  0.26 0.21 0.09 2/172 4019: ok');
  assert.equal(goldenNorm('0.26 0.21 0.09 2/172', []), '0.26 0.21 0.09 2/172');
});

test("O78: the plan's shell part requires the Electron binary; a missing required file refuses the start", () => {
  const plan = JSON.parse(readFileSync(new URL('./gate-plan.json', import.meta.url), 'utf8'));
  const shell = plan.tiers.find((t) => t.n === 3).items.find((i) => i.id === 'shell');
  assert.deepEqual(
    shell.requires.map((r) => r.path),
    ['apps/shell/node_modules/electron/dist'],
  );
  const seen = [];
  const none = requiresRefusal(plan, '/wt/Gate', (p) => {
    seen.push(p);
    return false;
  });
  assert.match(
    none,
    /^tier 3 shell needs the Electron binary .*\/wt\/Gate\/apps\/shell\/node_modules\/electron\/dist is missing \(pnpm --filter @ordo\/shell electron:install/,
  );
  assert.deepEqual(seen, ['/wt/Gate/apps/shell/node_modules/electron/dist']);
  assert.equal(
    requiresRefusal(plan, '/wt/Gate', () => true),
    null,
  );
  assert.equal(
    requiresRefusal({ tiers: [{ n: 3, items: [{ id: 'x' }] }] }, '/r', () => false),
    null,
  );
});

test('O78: the CLI run without the Electron binary: not started, exit 5, no record written', () => {
  const real = new URL('../../../../', import.meta.url).pathname;
  const repo = mkdtempSync(join(tmpdir(), 'gate-o78-'));
  const git = (...a) => spawnSync('git', a, { cwd: repo, encoding: 'utf8' });
  git('init', '-q');
  // a repository that passes the earlier preflights (docs lint, no Pages VM Build line), without the Electron binary
  copyFileSync(join(real, 'biome.json'), join(repo, 'biome.json'));
  mkdirSync(join(repo, 'docs/design/29-b1'), { recursive: true });
  writeFileSync(join(repo, 'docs/design/29-b1/ok.mjs'), 'export const a = 1;\n');
  git('add', '.');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'x');
  const state = join(repo, '.state');
  mkdirSync(state);
  const planFile = join(state, 'plan.json');
  copyFileSync(new URL('./gate-plan.json', import.meta.url), planFile);
  const ledger = join(state, 'ledger.jsonl');
  writeFileSync(ledger, '');
  const r = spawnSync(process.execPath, [new URL('./gate.mjs', import.meta.url).pathname, 'run'], {
    cwd: repo,
    encoding: 'utf8',
    timeout: 60000,
    env: {
      ...process.env,
      GATE_LEDGER: ledger,
      GATE_PLAN: planFile,
      GATE_BIOME: join(real, 'node_modules/.bin/biome'),
      GATE_HEAVY_LOCK: join(state, 'heavy.lock'),
      GATE_LOCKED: '1',
    },
  });
  const after = readFileSync(ledger, 'utf8');
  rmSync(repo, { recursive: true, force: true });
  assert.equal(r.status, 5, `${r.stdout}\n${r.stderr}`);
  assert.match(
    r.stderr,
    /GATE: not started at [0-9a-f]{16}: tier 3 shell needs the Electron binary .*electron\/dist is missing .*\(no record written\)/,
  );
  assert.equal(after, '', 'no record written');
});

// ---------- tier 4 (no-LO 1080 arms): round-robin, rule 'zero', Q134 voids, Q137 budget ----------
const armRep = (rows) => ({
  suites: [
    {
      title: 'prerender.spec.ts',
      file: 'prerender.spec.ts',
      specs: rows.map(([title, status, msg]) => ({
        title,
        file: 'prerender.spec.ts',
        tests: [{ status, results: status === 'skipped' ? [] : [{ errors: msg ? [{ message: msg }] : [] }] }],
      })),
    },
  ],
});
const zero = { id: 'S7', n: 1, rule: 'zero', cmd: 'pnpm e2e x' };

test('tier 4: the plan runs the arms round-robin, rule zero, with no pin and without the switch (O41)', () => {
  const t4 = PLAN_JSON.tiers.find((t) => t.n === 4);
  assert.equal(t4.roundRobin, true);
  assert.equal(t4.pin, undefined);
  assert.ok(t4.items.every((i) => i.rule === 'zero'));
  assert.equal(switchOn(4, false), false);
  const order = roundRobinOrder(t4.items).map(([i, k]) => `${i.id}#${k}`);
  assert.deepEqual(order.slice(0, 9), [
    'H-nolo#0',
    'L-nolo#0',
    'I-nolo#0',
    'P1-nolo#0',
    'Q#0',
    'S7#0',
    'stall#0',
    'liveSince#0',
    'H-nolo#1',
  ]);
  assert.equal(order.length, 15 + 15 + 15 + 10 + 4);
  assert.deepEqual(order.slice(-3), ['H-nolo#14', 'L-nolo#14', 'I-nolo#14']);
});

test('tier 4: an arm run asks for a JSON report and forbids .only, keeping the plan command (retries 0)', () => {
  const t4 = PLAN_JSON.tiers.find((t) => t.n === 4);
  for (const i of t4.items) {
    assert.match(i.cmd, /--retries=0/);
    assert.ok(armCmd(i).startsWith(i.cmd));
    assert.match(armCmd(i), / --forbid-only --reporter=list,json$/);
  }
});

test('tier 4: armJudge passes only a run whose every test passed with exit 0', () => {
  const ok = armRep([
    ['S7a', 'expected'],
    ['S7b', 'expected'],
  ]);
  assert.equal(armJudge(zero, ok, 0).outcome, 'pass');
  const e = armJudge(zero, ok, 1);
  assert.equal(e.outcome, 'error');
  assert.match(e.cause, /exit 1 with no failed test/);
});

test('tier 4: a skipped arm test, or a run with no test, is an error, never a pass', () => {
  const sk = armJudge(
    zero,
    armRep([
      ['S7a', 'expected'],
      ['S7b', 'skipped'],
    ]),
    0,
  );
  assert.equal(sk.outcome, 'error');
  assert.match(sk.cause, /1 skipped/);
  assert.equal(armJudge(zero, armRep([]), 0).outcome, 'error');
});

test('tier 4: one failed arm test stops the tier (rule zero); an error stops; a pass goes on', () => {
  const f = armJudge(
    zero,
    armRep([
      ['S7a', 'expected'],
      ['S7b', 'unexpected', 'expect(late).toBe(0)'],
    ]),
    1,
  );
  assert.equal(f.outcome, 'fail');
  assert.equal(armAction(zero, f), 'blocking-fail');
  assert.equal(armAction(zero, { outcome: 'error' }), 'error');
  assert.equal(armAction(zero, { outcome: 'pass', judged: 2 }), 'pass');
  assert.equal(
    armAction({ ...zero, rule: 'report' }, { outcome: 'pass' }),
    'error',
    'another rule is refused',
  );
});

test('tier 4: a void (Q134 list) is replaced; past 2 per 30 judged the item stops on void-cap', () => {
  const crash = 'Error: page.goto: Target page, context or browser has been closed';
  const v = armJudge(
    zero,
    armRep([
      ['S7a', 'expected'],
      ['S7b', 'unexpected', crash],
    ]),
    1,
  );
  assert.equal(v.outcome, 'void');
  assert.equal(armAction(zero, v, []), 'void');
  assert.equal(armAction(zero, v, [v]), 'void', '2 voids in 4 judged: within the cap');
  assert.equal(armAction(zero, v, [v, v]), 'void-cap', '3 voids in 6 judged: over the cap of 2');
  const many = Array.from({ length: 15 }, () => ({ outcome: 'pass', judged: 2 }));
  assert.equal(armAction(zero, v, [...many, v, v, v]), 'void', '4 voids in 38 judged: the cap is 4');
  assert.equal(armAction(zero, v, [...many, v, v, v, v]), 'void-cap', '5 voids in 40 judged');
});

test('tier 4: the per-run budget check refuses a run that would pass the 720 min ceiling (Q137)', () => {
  assert.equal(budgetRefusal(700, 2.62, 720), null);
  assert.match(budgetRefusal(718, 2.62, 720), /ceiling 720 min \(Q137\)/);
  assert.equal(budgetRefusal(100, undefined, 720), null);
});

test('tier 4: the driver runs tier 4 only when asked (GATE_UPTO >= 4), after tier 3, and records its tier-end', () => {
  const src = readFileSync(new URL('./gate.mjs', import.meta.url), 'utf8');
  const main = src.slice(src.indexOf('async function main()'));
  const t3 = main.indexOf("put('tier-end', { tier: 3");
  const t4 = main.indexOf('if (UPTO >= 4');
  assert.ok(t3 > 0 && t4 > t3, 'tier 4 after tier 3');
  assert.match(main.slice(t4, t4 + 300), /tierArms\(tiers\[4\], pinned\)[\s\S]*put\('tier-end', \{ tier: 4/);
  const run = src.slice(src.indexOf('async function armRun'), src.indexOf('async function tierArms'));
  assert.match(run, /quiet: true/, 'an arm run waits for a quiet machine (guidance 27 decision 4a)');
  assert.doesNotMatch(run, /nice/, 'no nice on timing runs');
  assert.match(run, /distHash\(\) !== pinned/, 'the pinned build is checked before every run');
});

// ---------- tier 5 (LO 1080 arms at taskset 0,1): arm I under Q118's allowance with O8's wait-size limit ----------
const iRep = (status, out, msg) => ({
  suites: [
    {
      title: 'prerender-lo.spec.ts',
      file: 'prerender-lo.spec.ts',
      specs: [
        {
          title: 'arm I: no live job waits behind picture work (real decodes, jumps in pairs)',
          file: 'prerender-lo.spec.ts',
          tests: [
            {
              status,
              results: [
                {
                  errors: msg ? [{ message: msg }] : [],
                  stdout: out.split(/(?<=\n)/).map((text) => ({ text })),
                },
              ],
            },
          ],
        },
      ],
    },
  ],
});
const iLo = { id: 'I-lo', n: 30, rule: 'q118', kMax: 5, cmd: 'pnpm e2e x' };
const OK_OUT = 'arm I: causal check (Q115.a) ok: 41 live waits judged\narm I: causal check ok\n';
const q118Out = (...waits) =>
  [
    'arm I: causal check (Q115.a) FAIL: 41 live waits judged, max 20.5 ms',
    'arm I: the Q118 form on the LibreOffice hub within 156 ms: a stated outcome, not a failure (Q130.a)',
    ...waits.map(
      ([w, form = 'causal', lim = 156]) =>
        `I-Q118 form=${form} wait=${w}ms overlap=0.7ms key=sl|430a|look-main.1920x1080|0|ps0| limit=${lim}ms`,
    ),
    '',
  ].join('\n');

test('tier 5: the plan pins 0,1, runs round-robin, rule zero except arm I (q118, k <= 5), without the switch (O41)', () => {
  const t5 = PLAN_JSON.tiers.find((t) => t.n === 5);
  assert.equal(t5.roundRobin, true);
  assert.equal(t5.pin, '0,1');
  assert.equal(switchOn(5, false), false);
  assert.deepEqual(
    t5.items.filter((i) => i.rule !== 'zero').map((i) => [i.id, i.rule, i.kMax, i.n]),
    [['I-lo', 'q118', 5, 30]],
  );
  const order = roundRobinOrder(t5.items).map(([i, k]) => `${i.id}#${k}`);
  assert.deepEqual(order.slice(0, 5), ['H-lo#0', 'L-lo#0', 'I-lo#0', 'P1-lo#0', 'JK#0']);
  assert.equal(order.length, 30 + 30 + 30 + 10 + 2 + 5);
  assert.deepEqual(order.slice(-3), ['H-lo#29', 'L-lo#29', 'I-lo#29']);
  for (const i of t5.items) assert.match(armCmd(i), /--retries=0 .* --forbid-only --reporter=list,json$/);
});

test('tier 5: O8 wait-size limit is read from the code under test (e2e/armhelpers.ts)', () => {
  const src = readFileSync(new URL('../../../../e2e/armhelpers.ts', import.meta.url), 'utf8');
  assert.equal(waitLimitOf(src), 156);
  assert.ok(Number.isNaN(waitLimitOf('export const OTHER = 1;')));
});

test("tier 5: pwStdout reads each test's printed lines from the JSON report", () => {
  assert.deepEqual(
    pwStdout(iRep('expected', OK_OUT)).map((x) => x.text),
    [OK_OUT],
  );
});

test('tier 5: q118Judge counts only the Q118 form within the limit; anything else fails or errs', () => {
  assert.equal(q118Judge(iLo, iRep('expected', OK_OUT), 0, 156).outcome, 'pass');
  const q = q118Judge(iLo, iRep('expected', q118Out([20.5], [156])), 0, 156);
  assert.equal(q.outcome, 'q118');
  assert.deepEqual(
    q.offenders.map((x) => x.waitMs),
    [20.5, 156],
  );
  const big = q118Judge(iLo, iRep('expected', q118Out([156.1])), 0, 156);
  assert.equal(big.outcome, 'fail', 'a wait over the limit is outside the allowance');
  assert.equal(q118Judge(iLo, iRep('expected', q118Out([20, 'never-started'])), 0, 156).outcome, 'fail');
  assert.equal(
    q118Judge(iLo, iRep('expected', q118Out([20, 'causal', 200])), 0, 156).outcome,
    'fail',
    "a limit other than the code's",
  );
  assert.equal(
    q118Judge(iLo, iRep('expected', `${q118Out([20])}I-FAIL form=judged-short\n`), 0, 156).outcome,
    'error',
  );
  assert.equal(q118Judge(iLo, iRep('expected', 'nothing printed\n'), 0, 156).outcome, 'error');
  assert.equal(
    q118Judge(iLo, iRep('expected', q118Out().replace(/^arm I: the Q118.*\n/m, '')), 0, 156).outcome,
    'error',
  );
  assert.equal(q118Judge(iLo, iRep('expected', q118Out([20])), 1, 156).outcome, 'error', 'exit 1');
  assert.equal(q118Judge(iLo, iRep('expected', q118Out([20])), 0, Number.NaN).outcome, 'error');
  assert.equal(
    q118Judge(
      iLo,
      iRep('unexpected', 'arm I: causal check FAIL\n', 'expect(received).toContain(expected)'),
      1,
      156,
    ).outcome,
    'fail',
  );
});

test('tier 5: under q118 a failure is non-causal (stop); the 6th Q118-form run stops (k-over); q118 under zero errs', () => {
  assert.equal(armAction(iLo, { outcome: 'fail' }), 'non-causal');
  assert.equal(armAction(iLo, { outcome: 'error' }), 'error');
  assert.equal(armAction(iLo, { outcome: 'pass', judged: 1 }), 'pass');
  const qq = { outcome: 'q118', judged: 1 };
  const prev = (n) => Array.from({ length: n }, () => qq);
  assert.equal(armAction(iLo, qq, []), 'pass');
  assert.equal(armAction(iLo, qq, prev(4)), 'pass', 'k = 5 of kMax 5');
  assert.equal(armAction(iLo, qq, prev(5)), 'k-over', 'k = 6');
  assert.equal(armAction(zero, qq), 'error', 'a q118 outcome is never allowed under rule zero');
});

test('tier 5: the 95 % interval (k = 0 one-sided, else Clopper-Pearson) and the tier stats', () => {
  assert.deepEqual(clopperPearson(0, 30), [0, 0.095]);
  assert.deepEqual(clopperPearson(0, 15), [0, 0.181]);
  assert.deepEqual(clopperPearson(3, 30), [0.0211, 0.2653]);
  assert.deepEqual(clopperPearson(30, 30)[1], 1);
  const rs = [
    { type: 'run-end', tier: 5, item: 'I-lo', idx: 0, outcome: 'q118', min: 0.4 },
    { type: 'run-end', tier: 5, item: 'I-lo', idx: 1, outcome: 'void', min: 0.2 },
    { type: 'run-end', tier: 5, item: 'I-lo', idx: 1, outcome: 'pass', min: 0.4 },
  ];
  const st = armStats(rs, { n: 5, items: [iLo] })['I-lo'];
  assert.deepEqual({ n: st.n, k: st.k, voids: st.voids, min: st.min }, { n: 2, k: 1, voids: 1, min: 1 });
});

test('tier 5: the driver runs tier 5 only when asked (GATE_UPTO >= 5), after tier 4, with the limit, and records its tier-end', () => {
  const src = readFileSync(new URL('./gate.mjs', import.meta.url), 'utf8');
  const main = src.slice(src.indexOf('async function main()'));
  const t4 = main.indexOf("put('tier-end', { tier: 4");
  const t5 = main.indexOf('if (UPTO >= 5');
  assert.ok(t4 > 0 && t5 > t4, 'tier 5 after tier 4');
  assert.match(
    main.slice(t5, t5 + 900),
    /waitLimitOf\([\s\S]*tierArms\(tiers\[5\], pinned, limitMs\)[\s\S]*put\('tier-end', \{ tier: 5/,
  );
  const run = src.slice(src.indexOf('async function armRun'), src.indexOf('async function tierArms'));
  assert.match(run, /item\.rule === 'q118'\s*\? q118Judge\(/, 'arm I is judged by q118Judge');
  assert.match(run, /pin: tier\.pin/, 'the plan pin (taskset 0,1) is applied');
  assert.doesNotMatch(run, /nice/);
  const ta = src.slice(src.indexOf('async function tierArms'), src.indexOf('// ---------- tier 5'));
  assert.match(ta, /i\.rule === 'q118' && Number\.isFinite\(i\.kMax\)/);
});

// ---------- O82 (Q197): arms J and K's ?picture=off window, run by tier 5's JK item ----------
const jkRep = (out) => ({
  suites: [
    {
      title: 'prerender-lo.spec.ts',
      file: 'prerender-lo.spec.ts',
      specs: ['arm J: random-order GOs', 'arm K: revisits and jumps'].map((title, i) => ({
        title,
        file: 'prerender-lo.spec.ts',
        tests: [{ status: 'expected', results: [{ errors: [], stdout: [{ text: out[i] ?? '' }] }] }],
      })),
    },
  ],
});
const JK_ON = ['arm J: pass\n  arm J: 0/30 lost\n', 'arm K: pass\n  arm K: 0/25 lost\n'];
const JK_OFF = [
  'arm J: pass\n  arm J: 0/30 lost\n  arm J off: 0/30 lost\n',
  'arm K: pass\n  arm K off: 0/25 lost\n',
];

test('O82: arms J and K each run a ?picture=off window (the 1080 and 3840 tests share the body)', () => {
  const src = readFileSync(new URL('../../../../e2e/prerender-arms.ts', import.meta.url), 'utf8');
  for (const [arm, next] of [
    ['J', 'arm K${'],
    ['K', 'Arm Q ('],
  ]) {
    const at = src.indexOf(`\`arm ${arm}\${res === RES_4K ? ' 3840' : ''}: `);
    assert.ok(at > 0, `arm ${arm}'s test`);
    const body = src.slice(at, src.indexOf(next, at + 1));
    assert.match(
      body,
      new RegExp(`runWindow\\(context, '${arm}', script, \\{ q: \`\\$\\{q\\}&picture=off\` \\}\\)`),
      `arm ${arm} has a ?picture=off window`,
    );
    assert.match(
      body,
      /judgeScripted\(\s*`\$\{name\} off`,[^;]*?,\s*false,?\s*\);/,
      `arm ${arm} judges its off window`,
    );
    assert.match(body, /off\.count/, `arm ${arm}'s off count reaches its gate lines`);
  }
});

test("O82: tier 5 JK passes only a run that printed both arms' ?picture=off counts", () => {
  const jk = PLAN_JSON.tiers.find((t) => t.n === 5).items.find((i) => i.id === 'JK');
  assert.equal(jk.n, 2);
  assert.deepEqual(jk.printed, ['^arm J off: \\d+/\\d+ lost', '^arm K off: \\d+/\\d+ lost']);
  const ok = armJudge(jk, jkRep(JK_OFF), 0);
  assert.equal(ok.outcome, 'pass');
  assert.deepEqual(ok.printed, ['arm J off: 0/30 lost', 'arm K off: 0/25 lost']);
  const none = armJudge(jk, jkRep(JK_ON), 0);
  assert.equal(none.outcome, 'error');
  assert.match(none.cause, /not printed: \^arm J off.*\^arm K off/);
  const half = armJudge(jk, jkRep([JK_OFF[0], JK_ON[1]]), 0);
  assert.equal(half.outcome, 'error');
  assert.match(half.cause, /not printed: \^arm K off/);
  // An item without `printed` is judged as before.
  assert.equal(armJudge(zero, jkRep(JK_ON), 0).outcome, 'pass');
  const run = readFileSync(new URL('./gate.mjs', import.meta.url), 'utf8');
  const ar = run.slice(run.indexOf('async function armRun'), run.indexOf('async function tierArms'));
  assert.match(ar, /for \(const l of o\.printed \?\? \[\]\)/, 'the driver prints the matched lines');
});
