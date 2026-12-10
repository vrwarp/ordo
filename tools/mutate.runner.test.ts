import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

/**
 * tools/mutate.mjs itself (guidance 75 section 3), in a throwaway git repository (MUTATE_ROOT), never the real tree:
 * red only for the named reason, every other outcome a runner error, the tree and the lock restored, SIGINT reverts.
 */
const RUNNER = fileURLToPath(new URL('./mutate.mjs', import.meta.url));

/** A fake test command: `node fake.mjs vitest <mode> <name>`; it reads v.txt (1: the clean code) and logs it. */
const FAKE = `
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
const [mode, name] = process.argv.slice(3);
const out = process.argv.find((a) => a.startsWith('--outputFile.json='))?.split('=')[1];
const v = readFileSync('v.txt', 'utf8').trim();
appendFileSync('log.txt', v + '\\n');
appendFileSync('env.txt', name + ' ' + v + ' ' + (process.env.MUTATE_T_GL ?? '-') + '\\n');
const report = (failed, total = 1) => out && writeFileSync(out, JSON.stringify({ numTotalTests: total,
  testResults: [{ name: process.cwd() + '/t.test.ts', assertionResults: failed ? [{ status: 'failed', ancestorTitles: ['s'], title: name }] : [] }] }));
if (mode === 'kill') process.kill(process.pid, 'SIGKILL');
if (mode === 'none') { report(false, 0); process.exit(1); }
if (mode === 'pass') { report(false); process.exit(0); }
if (mode === 'skip') {
  out && writeFileSync(out, JSON.stringify({ numTotalTests: 1, testResults: [{ name: process.cwd() + '/t.test.ts',
    assertionResults: [{ status: 'skipped', ancestorTitles: ['s'], title: name }] }] }));
  process.exit(0);
}
if (mode === 'tree') {
  // Playwright's shape under pnpm (GateFix6): a worker in the command's process group that ignores SIGINT and SIGTERM,
  // a web server in a process group of its own that nothing in the command stops, and a graceful exit on SIGINT.
  const { spawn } = await import('node:child_process');
  const deaf = 'process.on("SIGINT", () => {}); process.on("SIGTERM", () => {}); setInterval(() => {}, 1000);';
  const worker = spawn(process.execPath, ['-e', deaf], { stdio: 'ignore' });
  const server = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000);'], { stdio: 'ignore', detached: true });
  writeFileSync('pids', worker.pid + ' ' + server.pid);
  process.on('SIGINT', () => { writeFileSync('graceful', '1'); process.exit(130); });
}
if (mode === 'sleep' || mode === 'tree') { writeFileSync('started', '1'); setTimeout(() => {}, 30000); }
else if (v === '1') { report(false); process.exit(0); }
else { report(true); process.exit(1); }
`;

/**
 * A command that is neither vitest nor Playwright (a golden script): `node gold.mjs <name>`; red on the mutant, it
 * writes a Playwright-shaped report to MUTATE_REPORT_FILE when the runner sets one.
 */
const GOLD = `
import { readFileSync, writeFileSync } from 'node:fs';
const name = process.argv[2];
const v = readFileSync('v.txt', 'utf8').trim();
const out = process.env.MUTATE_REPORT_FILE;
if (out) writeFileSync(out, JSON.stringify({ suites: [{ title: 'gold', specs: [{ title: name, ok: v === '1' }] }] }));
process.exit(v === '1' ? 0 : 1);
`;

/**
 * A golden script on a machine without WebGPU (ab44-ab47 in this container): every run exits 1 and reports 'the run'
 * failed (WebGPU unavailable), while its Canvas 2D case is ok on the clean code and red on the mutant. Logs each run.
 */
const NOGPU = `
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
const name = process.argv[2];
const caseOk = process.argv[3] !== 'case-red';
const v = readFileSync('v.txt', 'utf8').trim();
appendFileSync('log.txt', 'gold ' + v + '\\n');
const out = process.env.MUTATE_REPORT_FILE;
if (out) writeFileSync(out, JSON.stringify({ suites: [{ title: 'gold', specs: [
  { title: name, ok: v === '1' && caseOk }, { title: 'the run', ok: false } ] }] }));
process.exit(1);
`;

/**
 * A Playwright spec that skips itself until the site is built (e2e/pages-demo-vm.spec.ts skips without site/vm): `node
 * pw.mjs <name>` reads dist.txt (written by build.mjs, the Build line): missing, its test is skipped; '1' (the clean
 * build) it passes; '2' (the mutant's build) it fails. A second spec, 'other', always passes. Logs what it saw.
 */
const PW = `
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
const name = process.argv[2];
const built = existsSync('dist.txt') ? readFileSync('dist.txt', 'utf8').trim() : null;
appendFileSync('log.txt', 'pw ' + (built ?? 'unbuilt') + '\\n');
const status = built === null ? 'skipped' : built === '1' ? 'expected' : 'unexpected';
const out = process.env.PLAYWRIGHT_JSON_OUTPUT_FILE;
if (out) writeFileSync(out, JSON.stringify({ suites: [{ title: 'vm.spec.ts', specs: [
  { title: name, ok: status !== 'unexpected', tests: [{ status }] },
  { title: 'other', ok: true, tests: [{ status: 'expected' }] } ] }] }));
process.exit(status === 'unexpected' ? 1 : 0);
`;

const repos: string[] = [];
afterEach(() => {
  for (const r of repos.splice(0)) {
    // a 'tree' run's processes, whatever the runner left (so a red run of the case below leaks nothing)
    const pids = existsSync(join(r, 'pids'))
      ? readFileSync(join(r, 'pids'), 'utf8').split(' ').map(Number)
      : [];
    for (const p of pids)
      try {
        process.kill(p, 'SIGKILL');
      } catch {
        // gone
      }
    rmSync(r, { recursive: true, force: true });
  }
});

/** Whether a process is still running (a zombie counts as gone). */
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  const st = spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' }).stdout.trim();
  return st !== '' && !st.startsWith('Z');
};

function repo(header: string, opts: { content?: string; build?: string } = {}): string {
  const d = mkdtempSync(join(tmpdir(), 'mutate-test-'));
  repos.push(d);
  const sh = (args: string[]) => spawnSync('git', args, { cwd: d, encoding: 'utf8' });
  sh(['init', '-q']);
  sh(['config', 'user.email', 't@t']);
  sh(['config', 'user.name', 't']);
  writeFileSync(join(d, 'v.txt'), '1\n');
  writeFileSync(join(d, 'fake.mjs'), FAKE);
  writeFileSync(join(d, 'gold.mjs'), GOLD);
  writeFileSync(join(d, 'nogpu.mjs'), NOGPU);
  writeFileSync(join(d, 'pw.mjs'), PW);
  writeFileSync(
    join(d, 'build.mjs'),
    `import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
const v = readFileSync('v.txt', 'utf8'); appendFileSync('build.log', v); writeFileSync('dist.txt', v);
${opts.build ?? ''}`,
  );
  writeFileSync(
    join(d, '.gitignore'),
    'log.txt\nenv.txt\nbuild.log\ndist.txt\nstarted\npids\ngraceful\ntools/mutations/.applied\ntest-results\n',
  );
  sh(['add', '-A']);
  sh(['commit', '-qm', 'base']);
  writeFileSync(join(d, 'v.txt'), opts.content ?? '2\n');
  const diff = sh(['diff']).stdout;
  sh(['checkout', '--', 'v.txt']);
  spawnSync('mkdir', ['-p', join(d, 'tools', 'mutations')]);
  writeFileSync(join(d, 'tools', 'mutations', 'x.patch'), `${header}\n\n${diff}`);
  sh(['add', '-A']);
  sh(['commit', '-qm', 'patch']);
  return d;
}

const run = (d: string, args: string[]) =>
  spawnSync('node', [RUNNER, ...args], { cwd: d, encoding: 'utf8', env: { ...process.env, MUTATE_ROOT: d } });
const H = (lines: string) => `x: v.txt to 2. Red: t.test.ts\n${lines}`;
const V = (mode: string, name = 'bites') => `Run: pnpm mutate x -- node fake.mjs vitest ${mode} ${name}`;
const clean = (d: string) => {
  expect(readFileSync(join(d, 'v.txt'), 'utf8')).toBe('1\n');
  expect(existsSync(join(d, 'tools', 'mutations', '.applied'))).toBe(false);
  expect(spawnSync('git', ['status', '--porcelain'], { cwd: d, encoding: 'utf8' }).stdout).toBe('');
};

describe('mutate runner', () => {
  it('a command that passes with the mutation applied is green: exit 1', () => {
    const d = repo(H(`${V('pass')}\nExpect: bites`));
    expect(run(d, ['x', '--run']).status).toBe(1);
    clean(d);
  });

  it('a failing test that matches Expect is red: exit 0, the tree identical and the lock gone', () => {
    const d = repo(H(`${V('red')}\nExpect: t\\.test\\.ts > s > bites`));
    const r = run(d, ['x', '--run']);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain('1/1');
    clean(d);
  });

  it('a failure that matches no Expect is a runner error, not red', () => {
    const d = repo(H(`${V('red', 'other')}\nExpect: bites`));
    const r = run(d, ['x', '--run']);
    expect(r.status).toBe(2);
    expect(r.stderr + r.stdout).toContain('another reason');
    clean(d);
  });

  it('a command that cannot start is a runner error, not red', () => {
    const d = repo(H(V('red')));
    expect(run(d, ['x', '--no-baseline', '--', '/nonexistent-cmd']).status).toBe(2);
    clean(d);
  });

  it('a command killed by a signal is a runner error', () => {
    const d = repo(H(`${V('kill')}`));
    expect(run(d, ['x', '--no-baseline', '--run']).status).toBe(2);
    clean(d);
  });

  it('no tests collected is a runner error', () => {
    const d = repo(H(`${V('none')}`));
    expect(run(d, ['x', '--no-baseline', '--run']).status).toBe(2);
    clean(d);
  });

  it('a baseline red on the clean tree stops before the patch: v.txt never 2', () => {
    const d = repo(H(`Run: pnpm mutate x -- node fake.mjs vitest red bites\nExpect: bites`));
    // a clean tree whose test fails: the fake fails when v.txt is not 1, so break the clean code in a commit
    writeFileSync(join(d, 'fake.mjs'), FAKE.replace("else if (v === '1')", "else if (v === 'never')"));
    spawnSync('git', ['commit', '-qam', 'broken test'], { cwd: d });
    const r = run(d, ['x', '--run']);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('baseline is not green');
    expect(readFileSync(join(d, 'log.txt'), 'utf8')).toBe('1\n');
    const s = run(d, ['x', '--no-baseline', '--run']);
    expect(s.stdout).toContain('baseline skipped');
  });

  it('a stale patch is a runner error and leaves no lock', () => {
    const d = repo(H(`${V('red')}\nExpect: bites`));
    writeFileSync(join(d, 'v.txt'), '5\n');
    spawnSync('git', ['commit', '-qam', 'moved on'], { cwd: d });
    expect(run(d, ['x', '--run']).status).toBe(2);
    expect(existsSync(join(d, 'tools', 'mutations', '.applied'))).toBe(false);
  });

  it('refuses a dirty file the patch touches, and a lock that exists', () => {
    const d = repo(H(`${V('red')}\nExpect: bites`));
    writeFileSync(join(d, 'v.txt'), '1 \n');
    expect(run(d, ['x', '--run']).status).toBe(2);
    expect(readFileSync(join(d, 'v.txt'), 'utf8')).toBe('1 \n');
    spawnSync('git', ['checkout', '--', 'v.txt'], { cwd: d });
    writeFileSync(join(d, 'tools', 'mutations', '.applied'), '{}');
    expect(run(d, ['x', '--run']).status).toBe(2);
    expect(readFileSync(join(d, 'v.txt'), 'utf8')).toBe('1\n');
  });

  it('SIGINT during the run reverts and exits 130', async () => {
    const d = repo(H(`${V('sleep')}\nExpect: bites`));
    const c = spawn('node', [RUNNER, 'x', '--no-baseline', '--run'], {
      cwd: d,
      env: { ...process.env, MUTATE_ROOT: d },
    });
    const code = await new Promise<number | null>((resolve) => {
      const t = setInterval(() => {
        if (existsSync(join(d, 'started'))) {
          clearInterval(t);
          c.kill('SIGINT');
        }
      }, 50);
      c.on('close', (k) => resolve(k));
    });
    expect(code).toBe(130);
    clean(d);
  }, 20_000);

  // GateFix6: gate epoch 6 stopped on fx3, whose clean-tree baseline ran past the runner's time limit; the runner said
  // "already red on the clean tree", and left the run's processes running (Playwright's worker, its browser and web
  // server) after it gave up.
  it('a baseline that runs past its Timeout is reported as a timeout, not as red on the clean tree', () => {
    const d = repo(H(`Timeout: 1\n${V('sleep')}\nExpect: bites`));
    const r = run(d, ['--all']);
    expect(r.status).toBe(2);
    expect(r.stdout).toMatch(/^x\terror\t.*baseline is not green \(runner error \(timeout after 1 s\)\)/m);
    expect(r.stdout).not.toContain('already red');
    clean(d);
  }, 20_000);

  it('a run stopped at its Timeout gets SIGINT first, then leaves no process behind, its own process groups included', () => {
    const d = repo(H(`Timeout: 1\n${V('tree')}\nExpect: bites`));
    const r = spawnSync('node', [RUNNER, 'x', '--no-baseline', '--run'], {
      cwd: d,
      encoding: 'utf8',
      env: { ...process.env, MUTATE_ROOT: d, MUTATE_KILL_GRACE_MS: '1000' },
      // a runner that cannot stop its run hangs on it: fail here instead
      timeout: 15_000,
      killSignal: 'SIGKILL',
    });
    expect(r.status, 'the runner returned').toBe(2);
    expect(r.stdout + r.stderr).toContain('timeout after 1 s');
    const [worker, server] = readFileSync(join(d, 'pids'), 'utf8').split(' ').map(Number) as [number, number];
    const t0 = Date.now();
    while ((alive(worker) || alive(server)) && Date.now() - t0 < 3000) spawnSync('sleep', ['0.1']);
    expect({ worker: alive(worker), server: alive(server) }).toEqual({ worker: false, server: false });
    expect(existsSync(join(d, 'graceful')), 'the command got SIGINT (a graceful stop) first').toBe(true);
    clean(d);
  }, 20_000);

  it('Build runs after apply and again after revert; the run saw the mutant build', () => {
    const d = repo(
      `x: v.txt to 2. Red: t.test.ts\nRun: pnpm mutate x -- node fake.mjs vitest red bites\nExpect: bites\nBuild: node build.mjs`,
    );
    expect(run(d, ['x', '--no-baseline', '--run']).status).toBe(0);
    expect(readFileSync(join(d, 'build.log'), 'utf8')).toBe('2\n1\n');
    expect(readFileSync(join(d, 'dist.txt'), 'utf8')).toBe('1\n');
  });

  it('a Build that fails with the mutation applied is a runner error; a failed rebuild keeps the lock: exit 3', () => {
    const fails = repo(`x: v.txt to 2. Red: t.test.ts\n${V('red')}\nExpect: bites\nBuild: node build.mjs`, {
      build: "if (readFileSync('v.txt', 'utf8') === '2\\n') process.exit(1);",
    });
    expect(run(fails, ['x', '--no-baseline', '--run']).status).toBe(2);
    clean(fails);
    const rebuild = repo(`x: v.txt to 2. Red: t.test.ts\n${V('red')}\nExpect: bites\nBuild: node build.mjs`, {
      build: "if (readFileSync('v.txt', 'utf8') === '1\\n') process.exit(1);",
    });
    expect(run(rebuild, ['x', '--no-baseline', '--run']).status).toBe(3);
    expect(existsSync(join(rebuild, 'tools', 'mutations', '.applied'))).toBe(true);
  });

  it('several Run lines: all must be red', () => {
    const d = repo(H(`${V('red')}\nExpect: bites\n${V('pass')}\nExpect: bites`));
    const r = run(d, ['x', '--no-baseline', '--run']);
    expect(r.status).toBe(1);
    expect(r.stdout).toMatch(/run 2 .*stayed GREEN/);
  });

  it("O61: MUTATE_RUN_ENV gives a Run line its own environment, in its baseline and its mutant run; other Runs keep the runner's", () => {
    const d = repo(H(`${V('red', 'wide')}\nExpect: wide\n${V('red', 'narrow')}\nExpect: narrow`));
    const wide = 'node fake.mjs vitest red wide';
    const r = spawnSync('node', [RUNNER, 'x', '--run'], {
      cwd: d,
      encoding: 'utf8',
      env: {
        ...process.env,
        MUTATE_ROOT: d,
        MUTATE_T_GL: '1',
        MUTATE_RUN_ENV: JSON.stringify({ [wide]: { MUTATE_T_GL: null } }),
      },
    });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    // baseline (clean code, v 1) then mutant (v 2), each Run in order
    expect(readFileSync(join(d, 'env.txt'), 'utf8')).toBe('wide 1 -\nnarrow 1 1\nwide 2 -\nnarrow 2 1\n');
    expect(r.stdout).toMatch(/x: Run "node fake\.mjs vitest red wide": MUTATE_RUN_ENV unsets MUTATE_T_GL/);
    clean(d);
  });

  it('O61: MUTATE_RUN_ENV that is not a JSON object of Run lines is a runner error before the patch', () => {
    const d = repo(H(`${V('red')}\nExpect: bites`));
    for (const bad of ['[1]', '{', '{"node fake.mjs vitest red bites": "x"}']) {
      const r = spawnSync('node', [RUNNER, 'x', '--run'], {
        cwd: d,
        encoding: 'utf8',
        env: { ...process.env, MUTATE_ROOT: d, MUTATE_RUN_ENV: bad },
      });
      expect(r.status, bad).toBe(2);
      expect(r.stderr, bad).toMatch(/MUTATE_RUN_ENV/);
      clean(d);
    }
  });

  it('--all sweeps every patch, refuses one without Expect, prints a row each and exits with the worst', () => {
    const d = repo(H(`${V('red')}\nExpect: bites`));
    const p = readFileSync(join(d, 'tools', 'mutations', 'x.patch'), 'utf8');
    writeFileSync(
      join(d, 'tools', 'mutations', 'y.patch'),
      p
        .replace(/^x:/, 'y:')
        .replaceAll('mutate x', 'mutate y')
        .replace(/\nExpect: bites/, ''),
    );
    writeFileSync(
      join(d, 'tools', 'mutations', 'z.patch'),
      p
        .replace(/^x:/, 'z:')
        .replaceAll('mutate x', 'mutate z')
        .replace('Run: pnpm mutate z --', 'Build: node build.mjs\nRun: pnpm mutate z --'),
    );
    spawnSync('git', ['add', '-A'], { cwd: d });
    spawnSync('git', ['commit', '-qm', 'more'], { cwd: d });
    const r = run(d, ['--all', '--no-baseline']);
    expect(r.status).toBe(2);
    expect(r.stdout).toMatch(/^x\tred\t/m);
    expect(r.stdout).toMatch(/^y\terror\t.*without an Expect/m);
    expect(r.stdout).toMatch(/^z\tred\t/m);
    const u = run(d, ['--all', '--unit', '--no-baseline']);
    expect(u.stdout).not.toMatch(/^z\t/m);
    writeFileSync(join(d, 'fake.mjs'), `${FAKE}\n`);
    expect(run(d, ['--all', '--no-baseline']).status).toBe(2);
    expect(readFileSync(join(d, 'v.txt'), 'utf8')).toBe('1\n');
  });

  it('a command of its own (no vitest, no Playwright) reports through MUTATE_REPORT_FILE: its Expect lines are checked', () => {
    const d = repo(H('Run: pnpm mutate x -- node gold.mjs scaled-opaque\nExpect: gold > scaled-opaque'));
    const r = run(d, ['x', '--run', '--no-baseline']);
    expect(r.stdout).toMatch(/every Expect matched/);
    expect(r.status).toBe(0);
    const miss = repo(H('Run: pnpm mutate x -- node gold.mjs scaled-opaque\nExpect: gold > another-case'));
    expect(run(miss, ['x', '--run', '--no-baseline']).status).toBe(2);
  });

  it('--learn writes the failed tests as Expect lines', () => {
    const d = repo(H(V('red')));
    expect(run(d, ['x', '--learn', '--no-baseline']).status).toBe(0);
    expect(readFileSync(join(d, 'tools', 'mutations', 'x.patch'), 'utf8')).toContain(
      'Expect: t\\.test\\.ts > s > bites\n',
    );
  });

  // Answers10 (O35): ab44-ab47's golden run exits 1 wherever WebGPU does not draw, so its plain baseline is never green
  // here; their headers used to prescribe --no-baseline, which --all has no per-patch form of. 'Baseline: expected'
  // judges the baseline by the tests the Expect lines name: each must be in the clean run's report and pass there.
  const NG = (extra = '', mode = '') =>
    H(
      `Run: pnpm mutate x -- node nogpu.mjs scaled-opaque${mode ? ` ${mode}` : ''}\nExpect: gold > scaled-opaque$${extra}`,
    );

  it('a run that exits 1 on the clean tree for a reason outside its Expect lines fails a plain baseline', () => {
    const d = repo(NG());
    const r = run(d, ['--all']);
    expect(r.status).toBe(2);
    expect(r.stdout).toMatch(/^x\terror\t.*baseline is not green/m);
    clean(d);
  });

  it("'Baseline: expected': the baseline runs and judges only the named tests; red under --all", () => {
    const d = repo(NG('\nBaseline: expected'));
    const r = run(d, ['--all']);
    expect(r.stdout, r.stderr).toMatch(/^x\tred\t/m);
    expect(r.status).toBe(0);
    // the baseline ran on the clean code (gold 1), then the mutant (gold 2)
    expect(readFileSync(join(d, 'log.txt'), 'utf8')).toBe('gold 1\ngold 2\n');
    clean(d);
  });

  it("'Baseline: expected': a named test already red on the clean tree stops before the patch", () => {
    const d = repo(NG('\nBaseline: expected', 'case-red'));
    const r = run(d, ['--all']);
    expect(r.status).toBe(2);
    expect(r.stdout).toMatch(/^x\terror\t.*baseline is not green.*scaled-opaque/m);
    expect(readFileSync(join(d, 'log.txt'), 'utf8')).toBe('gold 1\n');
    clean(d);
  });

  it("'Baseline: expected': an Expect line that names no test of the clean run stops before the patch", () => {
    const d = repo(
      H(
        'Run: pnpm mutate x -- node nogpu.mjs scaled-opaque\nExpect: gold > another-case$\nBaseline: expected',
      ),
    );
    const r = run(d, ['--all']);
    expect(r.status).toBe(2);
    expect(r.stdout).toMatch(/^x\terror\t.*baseline is not green.*another-case/m);
    expect(readFileSync(join(d, 'log.txt'), 'utf8')).toBe('gold 1\n');
  });

  it('a Baseline line other than "expected" is a runner error', () => {
    const d = repo(NG('\nBaseline: none'));
    const r = run(d, ['x', '--run']);
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/Baseline/);
    clean(d);
  });

  // Answers10 (O35): the gate's tier 2 re-runs a baseline that failed only for a listed environment reason, so it
  // must see what failed: a baseline that is not green leaves its report at test-results/mutate-baseline/<id>.json.
  it('a baseline that is not green leaves its report for the gate; a green one leaves none', () => {
    const d = repo(NG());
    const r = run(d, ['--all']);
    expect(r.status).toBe(2);
    const saved = join(d, 'test-results', 'mutate-baseline', 'x.json');
    expect(existsSync(saved)).toBe(true);
    expect(JSON.parse(readFileSync(saved, 'utf8')).suites[0].specs[1]).toEqual({
      title: 'the run',
      ok: false,
    });
    const g = repo(NG('\nBaseline: expected'));
    expect(run(g, ['--all']).status).toBe(0);
    expect(existsSync(join(g, 'test-results', 'mutate-baseline', 'x.json'))).toBe(false);
  });
  // GateFix7 (gate epoch 7, i1): e2e/pages-demo-vm.spec.ts skips without site/vm, and the gate's mutation worktree had
  // none, so i1's clean-tree baseline ran no test and was taken as green. A baseline must have run what it vouches for.
  it('a baseline in which every test was skipped is not green: it stops before the patch', () => {
    const d = repo(H(`${V('skip')}\nExpect: bites`));
    const r = run(d, ['--all']);
    expect(r.status, r.stdout).toBe(2);
    expect(r.stdout).toMatch(
      /^x\terror\t.*baseline is not green \(no test ran on the clean tree: 1 skipped\)/m,
    );
    expect(readFileSync(join(d, 'log.txt'), 'utf8')).toBe('1\n');
    clean(d);
  });

  it('a plain baseline whose Expect tests were all skipped is not green, though another test passed', () => {
    const d = repo(H('Run: pnpm mutate x -- node pw.mjs demo\nExpect: vm\\.spec\\.ts > demo$'));
    const r = run(d, ['--all']);
    expect(r.status, r.stdout).toBe(2);
    expect(r.stdout).toMatch(
      /^x\terror\t.*baseline is not green \(skipped on the clean tree: vm\.spec\.ts > demo\)/m,
    );
    expect(readFileSync(join(d, 'log.txt'), 'utf8')).toBe('pw unbuilt\n');
    clean(d);
  });

  it("'Baseline: expected': a named test that was skipped on the clean tree stops before the patch", () => {
    const d = repo(
      H('Run: pnpm mutate x -- node pw.mjs demo\nExpect: vm\\.spec\\.ts > demo$\nBaseline: expected'),
    );
    const r = run(d, ['--all']);
    expect(r.status, r.stdout).toBe(2);
    expect(r.stdout).toMatch(
      /^x\terror\t.*baseline is not green \(Baseline: expected; skipped on the clean tree: vm\.spec\.ts > demo\)/m,
    );
    expect(readFileSync(join(d, 'log.txt'), 'utf8')).toBe('pw unbuilt\n');
    clean(d);
  });

  it('with a Build line the baseline runs on the clean tree that Build line built, then the mutant is built and run', () => {
    const d = repo(
      H('Build: node build.mjs\nRun: pnpm mutate x -- node pw.mjs demo\nExpect: vm\\.spec\\.ts > demo$'),
    );
    const r = run(d, ['--all']);
    expect(r.stdout, r.stderr).toMatch(/^x\tred\t/m);
    expect(r.status).toBe(0);
    expect(readFileSync(join(d, 'build.log'), 'utf8')).toBe('1\n2\n1\n');
    expect(readFileSync(join(d, 'log.txt'), 'utf8')).toBe('pw 1\npw 2\n');
    expect(readFileSync(join(d, 'dist.txt'), 'utf8')).toBe('1\n');
    clean(d);
  });

  it('a Build line that fails on the clean tree is a runner error before the baseline: no patch, no lock', () => {
    const d = repo(
      H('Build: node build.mjs\nRun: pnpm mutate x -- node pw.mjs demo\nExpect: vm\\.spec\\.ts > demo$'),
      {
        build: 'process.exit(1);',
      },
    );
    const r = run(d, ['--all']);
    expect(r.status, r.stdout).toBe(2);
    expect(r.stdout).toMatch(/^x\terror\t.*Build failed on the clean tree \(before the baseline\)/m);
    expect(readFileSync(join(d, 'build.log'), 'utf8')).toBe('1\n');
    expect(existsSync(join(d, 'log.txt'))).toBe(false);
    clean(d);
  });
});
