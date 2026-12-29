/**
 * The bundle report's compact section (tools/bundle-report.mjs; design/24 "Bundle budget", design/28 §7) on fake
 * dist trees: the first load's sums, the start chunks and the headroom, a violation, the 600,000 B budget and the
 * 8 % growth budget in --check, their fallbacks, and --write keeping the compact budget. The owner doubled both caps
 * on 2026-11-20 (300,000 B gzip and 4 % before; 2 % until wave r2b).
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'bundle-report.mjs');
const roots: string[] = [];

type Files = Record<string, string | Buffer>;

/** A fake repository root with apps/operator/dist and tools/bundle-baseline.json. */
function fakeRoot(files: Files, baseline: unknown, others: Record<string, Files> = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'bundle-report-'));
  roots.push(root);
  for (const [app, set] of Object.entries({ operator: files, ...others }))
    for (const [p, body] of Object.entries(set)) {
      const f = join(root, 'apps', app, 'dist', p);
      mkdirSync(dirname(f), { recursive: true });
      writeFileSync(f, body);
    }
  mkdirSync(join(root, 'tools'), { recursive: true });
  writeFileSync(join(root, 'tools/bundle-baseline.json'), JSON.stringify(baseline));
  return root;
}

const map = (...sources: string[]) => JSON.stringify({ version: 3, sources, mappings: '' });
const html =
  '<script type="module" crossorigin src="./assets/index-AAAAAAAA.js"></script><link rel="stylesheet" href="./assets/index-CCCCCCCC.css">';
const sw = (compact: string[]) => `const FILES = [];\nconst FILES_COMPACT = ${JSON.stringify(compact)};\n`;

function tree(entryBody: string | Buffer, extra: Files = {}): Files {
  return {
    'index.html': html,
    'sw.js': sw(['assets/index-AAAAAAAA.js', 'assets/PreviewsView-EEEEEEEE.js', 'index.html']),
    'assets/index-AAAAAAAA.js': entryBody,
    'assets/index-AAAAAAAA.js.map': map('../../src/main.tsx', '../../src/App.tsx'),
    'assets/shared-BBBBBBBB.js': 'export const s = 1;',
    'assets/shared-BBBBBBBB.js.map': map('../../src/lib/layout.ts'),
    'assets/index-CCCCCCCC.css': 'body{color:red}',
    'assets/core.worker-DDDDDDDD.js': 'self.onmessage = () => {};',
    'assets/core.worker-DDDDDDDD.js.map': map('../../src/workers/core.worker.ts'),
    'assets/PreviewsView-EEEEEEEE.js': 'export const p = 1;',
    'assets/PreviewsView-EEEEEEEE.js.map': map('../../src/views/editor/PreviewsView.tsx'),
    'assets/Compact-FFFFFFFF.js': 'import "./shared-BBBBBBBB.js";\nexport const c = 1;',
    'assets/Compact-FFFFFFFF.js.map': map('../../src/views/compact/index.ts'),
    'assets/EditorView-GGGGGGGG.js': 'export const e = 1;',
    'assets/EditorView-GGGGGGGG.js.map': map('../../src/views/editor/EditorView.tsx'),
    ...extra,
  };
}

const BASE = {
  budget: 0.08,
  compact: { firstLoadGzip: 600_000 },
  apps: { operator: { initial: 1_000_000, initialGzip: 1, css: 1 } },
};

/** A baseline that records one app size, with the real baseline's two caps unless a test says otherwise. */
const baselineOf = (initial: number, caps: Record<string, unknown> = {}) => ({
  ...BASE,
  ...caps,
  apps: { operator: { initial, initialGzip: 1, css: 1 } },
});

function run(root: string, ...args: string[]) {
  const out = join(root, 'out.json');
  const r = spawnSync(process.execPath, [SCRIPT, '--root', root, '--json', out, ...args], {
    encoding: 'utf8',
  });
  const json = JSON.parse(readFileSync(out, 'utf8'));
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, report: json };
}

afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
});

/*
 * The operator's first load on the build (B2 lazy, deepen 2): the build merges small chunks
 * (vite.config.ts experimentalMinChunkSize), and Rollup may merge a small page chunk into the entry. The
 * entry test checks the sources; this checks what the build put in the initial chunks.
 */
describe('bundle report: the operator first load', () => {
  it('an initial chunk whose map lists the New song dialog, the Media tab or first-run setup is a violation; --check fails', () => {
    // The Media tab in a chunk the entry does not import: a lazy chunk, no violation.
    const files = tree('console.log(1);', {
      'assets/shared-BBBBBBBB.js.map': map('../../src/views/library/MediaTab.tsx'),
    });
    expect(run(fakeRoot(files, BASE), '--check').report.operator.initialViolations).toEqual([]);
    // Merged into the entry, or into a chunk the entry imports statically: both are the first load.
    const bad = fakeRoot(
      {
        ...files,
        'assets/index-AAAAAAAA.js': 'import "./shared-BBBBBBBB.js";\nconsole.log(1);',
        'assets/index-AAAAAAAA.js.map': map(
          '../../src/main.tsx',
          '../../src/views/auth/SetupView.tsx',
          '../../src/views/library/NewSongDialog.tsx',
        ),
      },
      BASE,
    );
    const { report, status, stderr } = run(bad, '--check');
    expect(report.operator.initialViolations).toEqual([
      'index-AAAAAAAA.js: views/auth/SetupView.tsx (src/views/auth/SetupView.tsx)',
      'index-AAAAAAAA.js: views/library/NewSongDialog.tsx (src/views/library/NewSongDialog.tsx)',
      'shared-BBBBBBBB.js: views/library/MediaTab.tsx (src/views/library/MediaTab.tsx)',
    ]);
    expect(status).toBe(1);
    expect(stderr).toContain('first-load violation');
  });

  it('a lazy chunk that holds them is no violation, and a clean build prints none', () => {
    const files = tree('console.log(1);', {
      'assets/PreviewsView-EEEEEEEE.js.map': map('../../src/views/library/MediaTab.tsx'),
    });
    const { report, status, stdout } = run(fakeRoot(files, BASE), '--check');
    expect(report.operator.initialViolations).toEqual([]);
    expect(status).toBe(0);
    expect(stdout).toContain('no first-load violation');
  });
});

describe('bundle report: the compact first load', () => {
  it('sums the initial chunks, the core worker and the CSS; lists the precache', () => {
    const entry = 'import "./shared-BBBBBBBB.js";\nconsole.log(1);';
    const root = fakeRoot(tree(entry), BASE);
    // No start module here (the default is the compact chunk, the next test's case).
    const { report, status } = run(root, '--check', '--compact-start', '');
    const c = report.operator.compact;
    expect(c.firstLoad.files).toEqual([
      'core.worker-DDDDDDDD.js',
      'index-AAAAAAAA.js',
      'index-CCCCCCCC.css',
      'shared-BBBBBBBB.js',
    ]);
    const dist = join(root, 'apps/operator/dist/assets');
    const gz = (f: string) => gzipSync(readFileSync(join(dist, f))).length;
    const raw = (f: string) => readFileSync(join(dist, f)).length;
    expect(c.firstLoad.gzip).toBe(c.firstLoad.files.reduce((n: number, f: string) => n + gz(f), 0));
    expect(c.firstLoad.raw).toBe(c.firstLoad.files.reduce((n: number, f: string) => n + raw(f), 0));
    expect(c.headroomGzip).toBe(600_000 - c.firstLoad.gzip);
    expect(c.chunks).toEqual([]);
    expect(c.precache.files).toEqual([
      'assets/PreviewsView-EEEEEEEE.js',
      'assets/index-AAAAAAAA.js',
      'index.html',
    ]);
    expect(c.violations).toEqual([]);
    expect(status).toBe(0);
  });

  it('a COMPACT_START module joins the first load with its imports, and is listed with its size', () => {
    const root = fakeRoot(tree('console.log(1);'), BASE);
    const { report } = run(root, '--compact-start', 'src/views/compact/index.ts');
    const c = report.operator.compact;
    expect(c.firstLoad.files).toContain('Compact-FFFFFFFF.js');
    expect(c.firstLoad.files).toContain('shared-BBBBBBBB.js');
    expect(c.chunks).toEqual([
      { source: 'src/views/compact/index.ts', raw: expect.any(Number), gzip: expect.any(Number) },
    ]);
  });

  it('a barrel start module (index.ts that only re-exports) is found by its folder’s files', () => {
    const files = tree('console.log(1);', {
      'assets/Compact-FFFFFFFF.js.map': map('../../src/views/compact/Frame.tsx', '../../src/i18n/x.ts'),
    });
    const { report } = run(fakeRoot(files, BASE), '--compact-start', 'src/views/compact/index.ts');
    const c = report.operator.compact;
    expect(c.firstLoad.files).toContain('Compact-FFFFFFFF.js');
    expect(c.chunks).toEqual([
      { source: 'src/views/compact/index.ts', raw: expect.any(Number), gzip: expect.any(Number) },
    ]);
    expect(c.violations).toEqual([]);
  });

  it('a start module that no chunk holds is a violation (the first load would be under-counted)', () => {
    const { report, status } = run(
      fakeRoot(tree('console.log(1);'), BASE),
      '--check',
      '--compact-start',
      'src/views/gone/index.ts',
    );
    expect(report.operator.compact.violations).toEqual([
      'src/views/gone/index.ts: the compact start module is in no chunk',
    ]);
    expect(status).toBe(1);
  });

  it('a compact file whose map lists the editor is a violation, and --check fails on it', () => {
    const root = fakeRoot(tree('import "./EditorView-GGGGGGGG.js";'), BASE);
    const { report, status, stderr } = run(root, '--check');
    expect(report.operator.compact.violations).toEqual([
      'EditorView-GGGGGGGG.js: views/editor/EditorView.tsx (src/views/editor/EditorView.tsx)',
    ]);
    expect(status).toBe(1);
    expect(stderr).toContain('compact violation');
  });

  it('a precached worker other than core and thumb is a violation', () => {
    const files = tree('console.log(1);', {
      'sw.js': sw(['assets/import.worker-HHHHHHHH.js', 'index.html']),
      'assets/import.worker-HHHHHHHH.js': 'x',
    });
    const { report } = run(fakeRoot(files, BASE));
    expect(report.operator.compact.violations).toEqual([
      'import.worker-HHHHHHHH.js: the worker import.worker',
    ]);
  });

  it('a precached lazy chunk that holds the glyph outline reader (warp code) is a violation (deepen 1, H)', () => {
    const files = tree('console.log(1);', {
      'sw.js': sw(['assets/index-AAAAAAAA.js', 'assets/glyf-IIIIIIII.js', 'index.html']),
      'assets/glyf-IIIIIIII.js': 'export const g = 1;',
      'assets/glyf-IIIIIIII.js.map': map(
        '../../../../packages/renderer/src/text/sfnt/reader.ts',
        '../../../../packages/renderer/src/text/sfnt/glyf.ts',
      ),
    });
    const { report, status } = run(fakeRoot(files, BASE), '--check');
    expect(report.operator.compact.violations).toEqual([
      'glyf-IIIIIIII.js: packages/renderer/src/text/sfnt/glyf.ts (packages/renderer/src/text/sfnt/glyf.ts)',
    ]);
    expect(status).toBe(1);
  });

  it('a compact worker whose own file holds warp code is a violation; the geometry it may hold is not', () => {
    const files = tree('console.log(1);', {
      'sw.js': sw(['assets/thumb.worker-JJJJJJJJ.js', 'index.html']),
      'assets/thumb.worker-JJJJJJJJ.js': 'x',
      'assets/thumb.worker-JJJJJJJJ.js.map': map(
        '../../../../packages/renderer/src/geom/presets.gen.ts',
        '../../../../packages/renderer/src/text/warp-core.ts',
      ),
    });
    const { report } = run(fakeRoot(files, BASE));
    expect(report.operator.compact.violations).toEqual([
      'thumb.worker-JJJJJJJJ.js: the worker holds warp code packages/renderer/src/text/warp-core.ts',
    ]);
    const clean = tree('console.log(1);', {
      'sw.js': sw(['assets/thumb.worker-JJJJJJJJ.js', 'index.html']),
      'assets/thumb.worker-JJJJJJJJ.js': 'x',
      'assets/thumb.worker-JJJJJJJJ.js.map': map('../../../../packages/renderer/src/geom/presets.gen.ts'),
    });
    expect(run(fakeRoot(clean, BASE)).report.operator.compact.violations).toEqual([]);
  });

  it('--check fails over 600,000 B gzip and passes under it', () => {
    const big = fakeRoot(tree(randomBytes(610_000)), BASE);
    const over = run(big, '--check');
    expect(over.report.operator.compact.firstLoad.gzip).toBeGreaterThan(600_000);
    expect(over.status).toBe(1);
    expect(over.stderr).toContain('compact first load');
    const small = fakeRoot(tree(randomBytes(100_000)), BASE);
    expect(run(small, '--check').status).toBe(0);
  });

  it('a compact first load of about 450,000 B gzip passes the 600,000 B cap (it failed the old 300,000 B one)', () => {
    // Incompressible bytes, so the gzip size is the raw size.
    const files = tree(randomBytes(450_000));
    const ok = run(fakeRoot(files, BASE), '--check');
    const gzip = ok.report.operator.compact.firstLoad.gzip;
    expect(gzip).toBeGreaterThan(450_000);
    expect(gzip).toBeLessThan(460_000);
    expect(ok.status).toBe(0);
    expect(ok.stdout).toContain(
      `within budget: operator: compact first load ${gzip.toLocaleString('en-US')} B gzip`,
    );
    expect(ok.stdout).toContain('against 600,000 B');
    // The same build against the old cap fails, so the doubled number is what lets it through.
    const old = run(fakeRoot(files, { ...BASE, compact: { firstLoadGzip: 300_000 } }), '--check');
    expect(old.status).toBe(1);
    expect(old.stderr).toContain('over budget: operator: compact first load');
  });

  it('an app that grew 7 % over its baseline passes the 8 % budget and one that grew 9 % fails', () => {
    const at = (initial: number, grown: number) =>
      run(fakeRoot(tree('x'.repeat(grown)), baselineOf(initial)), '--check');
    const seven = at(100_000, 107_000);
    expect(seven.status).toBe(0);
    expect(seven.stdout).toContain('within budget: operator: initial');
    expect(seven.stdout).toContain('(+7.0 %, budget +8 %)');
    const nine = at(100_000, 109_000);
    expect(nine.status).toBe(1);
    expect(nine.stderr).toContain('over budget: operator: initial');
    expect(nine.stderr).toContain('(+9.0 %, budget +8 %)');
    // The limit is floor(baseline * 1.08): the byte on it passes, the next one does not.
    expect(at(100_000, 108_000).status).toBe(0);
    expect(at(100_000, 108_001).status).toBe(1);
    // The 7 % app failed the old 4 % budget, so the doubled number is what lets it through.
    const old = run(fakeRoot(tree('x'.repeat(107_000)), baselineOf(100_000, { budget: 0.04 })), '--check');
    expect(old.status).toBe(1);
    expect(old.stderr).toContain('(+7.0 %, budget +4 %)');
  });

  it('the operator’s regular total has the same 8 % budget: 7 % passes, 9 % fails', () => {
    // The entry shrinks against its 1,000,000 B baseline, so only the regular total (every script but the workers)
    // is near its limit; its baseline is set from the measured size, 7 % and then 9 % below it.
    const files = tree('x'.repeat(100_000));
    const measured = run(fakeRoot(files, baselineOf(1_000_000)), '--check');
    const raw: number = measured.report.operator.regularTotal.raw;
    const at = (regularTotal: number) =>
      run(
        fakeRoot(files, {
          ...BASE,
          apps: { operator: { initial: 1_000_000, initialGzip: 1, css: 1, regularTotal } },
        }),
        '--check',
      );
    const seven = at(Math.round(raw / 1.07));
    expect(seven.status).toBe(0);
    expect(seven.stdout).toContain('within budget: operator: regular total');
    expect(seven.stdout).toContain('(+7.0 %, budget +8 %)');
    const nine = at(Math.round(raw / 1.09));
    expect(nine.status).toBe(1);
    expect(nine.stderr).toContain('over budget: operator: regular total');
    expect(nine.stderr).toContain('(+9.0 %, budget +8 %)');
  });

  it('a fixed `regularTotalLimit` takes the place of the growth budget for the regular total, and only for it', () => {
    const files = tree('x'.repeat(100_000));
    const raw: number = run(fakeRoot(files, BASE)).report.operator.regularTotal.raw;
    const at = (regularTotalLimit: number, initial = 1_000_000) =>
      run(
        fakeRoot(files, {
          ...BASE,
          regularTotalLimit,
          // The total has doubled on its baseline: the growth budget alone would fail it.
          apps: {
            operator: { initial, initialGzip: 1, css: 1, regularTotal: Math.round(raw / 2) },
          },
        }),
        '--check',
      );
    const on = at(raw);
    expect(on.status).toBe(0);
    expect(on.stdout).toContain('within budget: operator: regular total');
    expect(on.stdout).toContain('headroom 0.0 kB');
    const over = at(raw - 1);
    expect(over.status).toBe(1);
    expect(over.stderr).toContain('over budget: operator: regular total');
    // The first paint keeps its own growth budget.
    const entry = at(raw, 50_000);
    expect(entry.status).toBe(1);
    expect(entry.stderr).toContain('over budget: operator: initial');
    expect(entry.stderr).not.toContain('regular total');
  });

  it('--write keeps a fixed `regularTotalLimit`, and adds none', () => {
    const written = (base: object) => {
      const root = fakeRoot(tree('console.log(1);'), base);
      execFileSync(process.execPath, [SCRIPT, '--root', root, '--write'], { encoding: 'utf8' });
      return JSON.parse(readFileSync(join(root, 'tools/bundle-baseline.json'), 'utf8'));
    };
    expect(written({ ...BASE, regularTotalLimit: 123_456 }).regularTotalLimit).toBe(123_456);
    expect(written(BASE)).not.toHaveProperty('regularTotalLimit');
  });

  it('a baseline that names no budget falls back to 4 %, and one that names no compact cap to 600,000 B', () => {
    const noBudget = (grown: number) =>
      run(fakeRoot(tree('x'.repeat(grown)), { apps: baselineOf(100_000).apps }), '--check');
    expect(noBudget(103_000).status).toBe(0);
    expect(noBudget(103_000).stdout).toContain('budget +4 %');
    expect(noBudget(105_000).status).toBe(1);
    // A compact section with no number: the constant of the script.
    const noCap = (bytes: number) =>
      run(fakeRoot(tree(randomBytes(bytes)), { ...BASE, compact: {} }), '--check');
    expect(noCap(450_000).status).toBe(0);
    const over = noCap(610_000);
    expect(over.status).toBe(1);
    expect(over.stderr).toContain('against 600,000 B');
  });

  it('the repository baseline holds the owner’s caps: budget 0.08, compact.firstLoadGzip 600,000 and regularTotalLimit 4,500,000', () => {
    // The owner doubled both on 2026-11-20 (from 0.04 and 300,000; the budget was 0.02 until wave r2b), so a later
    // change of either must be deliberate: it edits this test with it. The owner set the operator's regular total to
    // 4,000 kB on 2026-12-26 (the 8 % over 0.21.0's 3,069 kB were used up); 4,500 kB on 2026-12-29.
    const real = JSON.parse(readFileSync(join(dirname(SCRIPT), 'bundle-baseline.json'), 'utf8'));
    expect(real.budget).toBe(0.08);
    expect(real.compact.firstLoadGzip).toBe(600_000);
    expect(real.regularTotalLimit).toBe(4_500_000);
  });

  it('--write records the sizes and keeps the compact budget', () => {
    const root = fakeRoot(tree('console.log(1);'), { ...BASE, compact: { firstLoadGzip: 250_000 } });
    execFileSync(process.execPath, [SCRIPT, '--root', root, '--write'], { encoding: 'utf8' });
    const b = JSON.parse(readFileSync(join(root, 'tools/bundle-baseline.json'), 'utf8'));
    expect(b.compact).toEqual({ firstLoadGzip: 250_000 });
    expect(b.budget).toBe(0.08);
    expect(b.apps.operator.initial).toBe(
      readFileSync(join(root, 'apps/operator/dist/assets/index-AAAAAAAA.js')).length,
    );
  });

  it('--write on a file that names no caps records the fallbacks: budget 0.04, compact 600,000 B gzip', () => {
    const root = fakeRoot(tree('console.log(1);'), { apps: {} });
    execFileSync(process.execPath, [SCRIPT, '--root', root, '--write'], { encoding: 'utf8' });
    const b = JSON.parse(readFileSync(join(root, 'tools/bundle-baseline.json'), 'utf8'));
    expect(b.budget).toBe(0.04);
    expect(b.compact).toEqual({ firstLoadGzip: 600_000 });
  });

  it('--write records the regular total; --check fails when it grows over the budget (review of P0)', () => {
    const root = fakeRoot(tree('console.log(1);'), BASE);
    execFileSync(process.execPath, [SCRIPT, '--root', root, '--write'], { encoding: 'utf8' });
    const b = JSON.parse(readFileSync(join(root, 'tools/bundle-baseline.json'), 'utf8'));
    const { report } = run(root);
    expect(b.apps.operator.regularTotal).toBe(report.operator.regularTotal.raw);
    expect(b.apps.operator.regularTotalGzip).toBe(report.operator.regularTotal.gzip);
    expect(run(root, '--check').status).toBe(0);
    // A lazy page grows by more than the budget (8 %) of the regular total: the entry is unchanged, the check fails.
    const grown = fakeRoot(
      tree('console.log(1);', { 'assets/EditorView-GGGGGGGG.js': 'x'.repeat(5_000) }),
      b,
    );
    const r = run(grown, '--check');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('operator: regular total');
    // A baseline without one (older) is not checked on it.
    const old = fakeRoot(tree('console.log(1);', { 'assets/EditorView-GGGGGGGG.js': 'x'.repeat(5_000) }), {
      ...b,
      apps: { operator: { ...b.apps.operator, regularTotal: undefined } },
    });
    expect(run(old, '--check').status).toBe(0);
  });

  it('what only decks.html leads to is counted beside the regular total; what the booth shares stays in it', () => {
    const plain = run(fakeRoot(tree('console.log(1);'), BASE)).report.operator;
    const decks = {
      'decks.html': '<script type="module" crossorigin src="./assets/decks-HHHHHHHH.js"></script>',
      'assets/decks-HHHHHHHH.js':
        'import "./shared-BBBBBBBB.js";\nimport("./EditorView-GGGGGGGG.js");import("./print-JJJJJJJJ.js");',
      'assets/print-JJJJJJJJ.js': 'export const p = 2;',
    };
    const entry = 'import "./shared-BBBBBBBB.js";\nimport("./EditorView-GGGGGGGG.js");';
    const before = run(fakeRoot(tree(entry), BASE)).report.operator;
    const { report } = run(fakeRoot(tree(entry, decks), BASE));
    expect(plain.decksOnly).toEqual({ files: 0, raw: 0 });
    expect(report.operator.decksOnly).toEqual({
      files: 2,
      raw: decks['assets/decks-HHHHHHHH.js'].length + decks['assets/print-JJJJJJJJ.js'].length,
    });
    expect(report.operator.regularTotal).toEqual(before.regularTotal);
  });
});

/*
 * Track H (C1 headroom, H1): the WordArt warp code built once. The 0.14.0 build had three warp chunks (the editor
 * page's, the bake worker's and the desktop thumbnail worker's), each with the 12 kB preset table, all counted in
 * the regular total. The check: exactly one file's map lists the preset table (or none, a build without WordArt),
 * that file imports no other chunk (statically or dynamically: the same bytes in every Rollup build), and no other
 * file's map lists a warp core module.
 */
describe('bundle report: the warp code built once', () => {
  const TABLE = '../../../packages/renderer/src/geom/textwarps.gen.ts';
  const CORE_G = '../../../packages/renderer/src/geom/textwarp-core.ts';
  const CORE_T = '../../../packages/renderer/src/text/warp-core.ts';
  const copy = (host: string) => ({
    [`assets/warp-${host}.js`]: `import{a as b}from"./${host}.js";const h1=new Map([]);export{h1};`,
    [`assets/warp-${host}.js.map`]: map(TABLE, '../../../packages/renderer/src/text/warp.ts'),
  });

  it('three warp copies (one per page and worker build, as 0.14.0) are a violation; --check fails', () => {
    const root = fakeRoot(
      tree('console.log(1);', { ...copy('AAAAAAAA'), ...copy('BBBBBBBB'), ...copy('CCCCCCCC') }),
      BASE,
    );
    const { report, status, stderr } = run(root, '--check');
    expect(report.operator.warpViolations).toEqual([
      'the warp preset table is built 3 times: warp-AAAAAAAA.js, warp-BBBBBBBB.js, warp-CCCCCCCC.js',
      'warp-AAAAAAAA.js: the warp core imports ./AAAAAAAA.js',
      'warp-BBBBBBBB.js: the warp core imports ./BBBBBBBB.js',
      'warp-CCCCCCCC.js: the warp core imports ./CCCCCCCC.js',
    ]);
    expect(status).toBe(1);
    expect(stderr).toContain('warp code violation');
  });

  it('one self-contained warpcore chunk and three glue chunks pass', () => {
    const glue = (host: string) => ({
      [`assets/warp-${host}.js`]: `import{a}from"./${host}.js";import{m}from"./warpcore-WWWWWWWW.js";`,
      [`assets/warp-${host}.js.map`]: map('../../../packages/renderer/src/text/warp.ts'),
    });
    const root = fakeRoot(
      tree('console.log(1);', {
        'assets/warpcore-WWWWWWWW.js': 'const h1=new Map([]);function m(){}export{h1,m};',
        'assets/warpcore-WWWWWWWW.js.map': map(TABLE, CORE_G, CORE_T),
        ...glue('AAAAAAAA'),
        ...glue('BBBBBBBB'),
      }),
      BASE,
    );
    const { report, status, stdout } = run(root, '--check');
    expect(report.operator.warpViolations).toEqual([]);
    expect(status).toBe(0);
    expect(stdout).toContain('bundle-report: the warp code is built once');
  });

  it('a core chunk with a dynamic import, or a core module in a second file, is a violation', () => {
    const root = fakeRoot(
      tree('console.log(1);', {
        'assets/warpcore-WWWWWWWW.js':
          'const h1=new Map([]);const l=()=>import("./x-XXXXXXXX.js");export{h1,l};',
        'assets/warpcore-WWWWWWWW.js.map': map(TABLE, CORE_G),
        'assets/warp-AAAAAAAA.js': 'export const w = 1;',
        'assets/warp-AAAAAAAA.js.map': map(CORE_T),
        'assets/warp-BBBBBBBB.js': 'export const w = 1;',
        'assets/warp-BBBBBBBB.js.map': map(CORE_T),
      }),
      BASE,
    );
    const { report, status } = run(root, '--check');
    expect(report.operator.warpViolations).toEqual([
      'warpcore-WWWWWWWW.js: the warp core imports ./x-XXXXXXXX.js',
      'the warp core module packages/renderer/src/text/warp-core.ts is built outside the preset table’s file: warp-AAAAAAAA.js, warp-BBBBBBBB.js',
    ]);
    expect(status).toBe(1);
  });

  it('the glyph outline reader (warp code, C3 X2b) in two files is a violation; in one self-contained file, none (deepen 1, H)', () => {
    const GLYF = '../../../../packages/renderer/src/text/sfnt/glyf.ts';
    const two = fakeRoot(
      tree('console.log(1);', {
        'assets/glyf-GGGGGGGG.js': 'export function outlineFace(){}',
        'assets/glyf-GGGGGGGG.js.map': map(GLYF),
        'assets/warp-AAAAAAAA.js': 'import{a}from"./AAAAAAAA.js";function outlineFace(){}',
        'assets/warp-AAAAAAAA.js.map': map('../../../../packages/renderer/src/text/warp.ts', GLYF),
      }),
      BASE,
    );
    const r = run(two, '--check');
    expect(r.report.operator.warpViolations).toEqual([
      'the glyph outline reader is built 2 times: glyf-GGGGGGGG.js, warp-AAAAAAAA.js',
      'warp-AAAAAAAA.js: the glyph outline reader imports ./AAAAAAAA.js',
    ]);
    expect(r.status).toBe(1);
    const once = fakeRoot(
      tree('console.log(1);', {
        'assets/glyf-GGGGGGGG.js': 'export function outlineFace(){}',
        'assets/glyf-GGGGGGGG.js.map': map(GLYF),
        'assets/warp-AAAAAAAA.js': 'import{a}from"./AAAAAAAA.js";const l=()=>import("./glyf-GGGGGGGG.js");',
        'assets/warp-AAAAAAAA.js.map': map('../../../../packages/renderer/src/text/warp.ts'),
      }),
      BASE,
    );
    expect(run(once, '--check').report.operator.warpViolations).toEqual([]);
    const importing = fakeRoot(
      tree('console.log(1);', {
        'assets/glyf-GGGGGGGG.js': 'import{a}from"./index-AAAAAAAA.js";export function outlineFace(){}',
        'assets/glyf-GGGGGGGG.js.map': map(GLYF),
      }),
      BASE,
    );
    expect(run(importing, '--check').report.operator.warpViolations).toEqual([
      'glyf-GGGGGGGG.js: the glyph outline reader imports ./index-AAAAAAAA.js',
    ]);
  });

  it('a build with no warp code (no preset table) has no violation', () => {
    const { report, status } = run(fakeRoot(tree('console.log(1);'), BASE), '--check');
    expect(report.operator.warpViolations).toEqual([]);
    expect(status).toBe(0);
  });
});

/*
 * Track K, deepen 2 (BND): the chart drawer's core (`chartcore`: chart/format.ts and layout.ts) is built once and
 * self-contained in every app, as the warp code is. The output app built the whole drawer once per worker that draws
 * slides (asset, link and prepare workers: three ~14 kB copies) before its builds named the chunk too.
 */
describe('bundle report: the chart core built once', () => {
  const FORMAT = '../../../packages/renderer/src/chart/format.ts';
  const LAYOUT = '../../../packages/renderer/src/chart/layout.ts';
  const DRAW = '../../../packages/renderer/src/chart/draw.ts';
  const INDEX = '../../../packages/renderer/src/chart/index.ts';
  const copy = (host: string) => ({
    [`assets/index-${host}.js`]: `import{a}from"./${host}.worker-${host}.js";function layoutChart(){}export{layoutChart};`,
    [`assets/index-${host}.js.map`]: map(FORMAT, LAYOUT, DRAW),
  });
  const outputTree = (extra: Files) => ({
    'index.html': '<script type="module" crossorigin src="./assets/index-OOOOOOOO.js"></script>',
    'assets/index-OOOOOOOO.js': 'console.log(1);',
    'assets/index-OOOOOOOO.js.map': map('../../src/main.ts'),
    ...extra,
  });

  it('three chart drawer copies in the output app (one per worker build) are a violation; --check fails', () => {
    const root = fakeRoot(tree('console.log(1);'), BASE, {
      output: outputTree({ ...copy('AAAAAAAA'), ...copy('BBBBBBBB'), ...copy('CCCCCCCC') }),
    });
    const { report, status, stderr } = run(root, '--check');
    expect(report.operator.chartViolations).toEqual([]);
    expect(report.output.chartViolations).toEqual([
      'the chart core is built 3 times: index-AAAAAAAA.js, index-BBBBBBBB.js, index-CCCCCCCC.js',
      'index-AAAAAAAA.js: the chart core imports ./AAAAAAAA.worker-AAAAAAAA.js',
      'index-BBBBBBBB.js: the chart core imports ./BBBBBBBB.worker-BBBBBBBB.js',
      'index-CCCCCCCC.js: the chart core imports ./CCCCCCCC.worker-CCCCCCCC.js',
    ]);
    expect(status).toBe(1);
    expect(stderr).toContain('bundle-report: chart core violation (built once, self-contained): output: ');
  });

  it('one self-contained chartcore chunk and a glue chunk per worker build pass, in the operator and the output app', () => {
    const shared = {
      'assets/chartcore-KKKKKKKK.js': 'function layoutChart(){}export{layoutChart};',
      'assets/chartcore-KKKKKKKK.js.map': map(FORMAT, LAYOUT, DRAW),
    };
    const glue = (host: string) => ({
      [`assets/index-${host}.js`]: `import{a}from"./${host}.js";import{layoutChart}from"./chartcore-KKKKKKKK.js";`,
      [`assets/index-${host}.js.map`]: map(INDEX),
    });
    const root = fakeRoot(tree('console.log(1);', { ...shared, ...glue('AAAAAAAA') }), BASE, {
      output: outputTree({ ...shared, ...glue('BBBBBBBB'), ...glue('CCCCCCCC') }),
    });
    const { report, status, stdout } = run(root, '--check');
    expect(report.operator.chartViolations).toEqual([]);
    expect(report.output.chartViolations).toEqual([]);
    expect(status).toBe(0);
    expect(stdout).toContain('bundle-report: the chart core is built once (operator, output)');
  });

  it('a chart core chunk that imports another chunk is a violation in the operator too', () => {
    const root = fakeRoot(
      tree('console.log(1);', {
        'assets/chartcore-KKKKKKKK.js': 'import{a}from"./index-AAAAAAAA.js";export{a};',
        'assets/chartcore-KKKKKKKK.js.map': map(FORMAT, LAYOUT),
      }),
      BASE,
    );
    const { report, status, stderr } = run(root, '--check');
    expect(report.operator.chartViolations).toEqual([
      'chartcore-KKKKKKKK.js: the chart core imports ./index-AAAAAAAA.js',
    ]);
    expect(status).toBe(1);
    expect(stderr).toContain('chart core violation (built once, self-contained): operator: ');
  });
});
