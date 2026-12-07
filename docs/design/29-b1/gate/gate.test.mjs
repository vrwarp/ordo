// The gate driver's Q134 void list (gate-plan.json voids.reasons), checked on the messages each reason exists for and
// on near misses that must stay red. Run: node --test docs/design/29-b1/gate/gate.test.mjs (from the worktree).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { baselineVoid, envLine, judgePlaywright, runEnv, status, voidReason } from './gate.mjs';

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

// O39: the gate runs this container's Chromium with CHROMIUM_KEEP_GL_SWITCHES=1 (its wrapper then keeps the suite's
// --use-angle=swiftshader, as CI's browser does). The O35 void patterns stay as a backstop, printed at the start.
test('O39: the plan sets CHROMIUM_KEEP_GL_SWITCHES=1 and every run gets it, over the caller environment', () => {
  const plan = JSON.parse(readFileSync(new URL('./gate-plan.json', import.meta.url), 'utf8'));
  assert.deepEqual(plan.env, { CHROMIUM_KEEP_GL_SWITCHES: '1' });
  const e = runEnv(
    { PATH: '/bin', CHROMIUM_KEEP_GL_SWITCHES: '0' },
    { PLAYWRIGHT_JSON_OUTPUT_FILE: 'r.json' },
  );
  assert.equal(e.CHROMIUM_KEEP_GL_SWITCHES, '1');
  assert.equal(e.PATH, '/bin');
  assert.equal(e.PLAYWRIGHT_JSON_OUTPUT_FILE, 'r.json');
  assert.equal(runEnv({}).CHROMIUM_KEEP_GL_SWITCHES, '1');
});

test('O39: the start line names the browser setting and the O35 void patterns kept as a backstop', () => {
  const l = envLine();
  assert.match(l, /^GATE: runs with CHROMIUM_KEEP_GL_SWITCHES=1 \(O39\)/);
  assert.match(l, /void patterns kept as a backstop \(O35\): browser-crash, compositor, hub-start/);
  // the backstop itself is unchanged
  assert.equal(voidReason([golden]), 'compositor');
});
