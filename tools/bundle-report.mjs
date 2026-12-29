#!/usr/bin/env node
/**
 * Bundle report and budget (design/24 "Bundle budget"): what each built app loads before it can draw, after
 * `pnpm build`.
 *
 *   node tools/bundle-report.mjs                    print every app's chunks
 *   node tools/bundle-report.mjs --json out.json    also write them as JSON (for a PR body or a CI artifact)
 *   node tools/bundle-report.mjs --check            fail when an app's initial JavaScript, or the operator's
 *                                                   regular total (what the venue PC loads before its Shell),
 *                                                   grew more than the baseline's budget (8 %) over
 *                                                   tools/bundle-baseline.json (the regular total is held to
 *                                                   the file's fixed regularTotalLimit instead, where it
 *                                                   names one: 4,500 kB), or the operator's compact first
 *                                                   load is over its budget (600 KB gzip) or holds code a phone
 *                                                   must never load, or the WordArt warp code is built more
 *                                                   than once or its core chunk imports another chunk,
 *                                                   or any app builds the chart core more than once (or
 *                                                   its chunk imports another chunk)
 *   node tools/bundle-report.mjs --write            record the current sizes as the baseline (a PR whose
 *                                                   growth was accepted re-records it, and says why)
 *   --root <dir>                                    read <dir>/apps/<name>/dist and <dir>/tools/ (tests)
 *   --compact-start <module,...>                    the compact start modules instead of pageSets.ts's (tests)
 *
 * Per app (apps/<name>/dist): `initial` is the entry script of index.html and every chunk it imports
 * statically (what the browser fetches and parses before the first paint), with its gzip size; `css` the
 * stylesheets index.html links; `workers` each worker entry (`*.worker-*.js`); `lazy` every other chunk,
 * named by what its source map says it holds (`importer`: @ordo/importers' PowerPoint parse; `table drawer`,
 * `decor drawer`: the renderer's table and decoration drawers, loaded per object kind; `decor files`: the
 * decoration files' store, which the editor canvas loads the first time a slide names one; `editor`,
 * `live view`, `operate services`, `renderer`) or by its file name.
 *
 * The operator also gets `compact` (design/28 §3.1, §7), what a phone loads: `firstLoad` (the initial chunks,
 * the static closure of every chunk whose map lists a COMPACT_START module, the core worker and the CSS, raw and
 * gzip), `precache` (FILES_COMPACT of dist/sw.js: what a phone's service worker downloads), `chunks` (each
 * COMPACT_START chunk), `headroomGzip` (600,000 B minus the first load's gzip: what is left for the compact shell
 * and P1's views) and `violations` (a file of either set whose source map lists a COMPACT_FORBIDDEN source, or a
 * worker other than COMPACT_WORKERS, or one of those whose own file holds WARP_CODE; apps/operator/src/pageSets.ts).
 * The operator's `initialViolations` are
 * its initial chunks whose source map lists an INITIAL_FORBIDDEN source (a page B2 moved out of the first load,
 * which a merge of small chunks could put back into the entry). Only file sizes are read: no build, no
 * network. Plain Node 22 (it strips the types of pageSets.ts), no dependencies.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import {
  COMPACT_START,
  COMPACT_WORKERS,
  forbiddenEntry,
  initialForbiddenEntry,
  normalizeSource,
  WARP_CODE,
  workerName,
} from '../apps/operator/src/pageSets.ts';

const args = process.argv.slice(2);
const argOf = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const root = resolve(argOf('--root') ?? join(dirname(fileURLToPath(import.meta.url)), '..'));
const BASELINE = join(root, 'tools/bundle-baseline.json');
const APPS = ['operator', 'output', 'stage', 'cast'];
/**
 * The compact first load's budget (design/28 §7), when the baseline file names none: 300,000 B gzip until the owner
 * doubled it on 2026-11-20.
 */
const COMPACT_BUDGET_GZIP = 600_000;
const compactStart = argOf('--compact-start')?.split(',').filter(Boolean) ?? COMPACT_START;

/** What a lazy chunk holds, by a source its map lists (the first that matches). */
const LABELS = [
  ['packages/importers/src/pptx-client.ts', 'importer'],
  ['packages/renderer/src/table/draw.ts', 'table drawer'],
  ['packages/renderer/src/decor/draw.ts', 'decor drawer'],
  ['packages/renderer/src/chart/layout.ts', 'chart core'],
  ['packages/renderer/src/chart/index.ts', 'chart drawer'],
  ['packages/renderer/src/decor/files.ts', 'decor files'],
  ['src/views/editor/EditorView.tsx', 'editor'],
  ['src/views/live/LiveView.tsx', 'live view'],
  ['src/services/operateServices.ts', 'operate services'],
  ['packages/renderer/src/index.ts', 'renderer'],
];

const kb = (n) =>
  `${(n / 1000).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} kB`;
const bytes = (n) => `${n.toLocaleString('en-US')} B`;

/** The chunks a chunk imports statically (`import ... from "./x.js"` and `import "./x.js"` at its top). */
function staticImports(code) {
  const out = [];
  const re = /^\s*import\s*(?:[\w$*{}\s,]+?\s*from\s*)?["']\.\/([^"']+\.js)["']\s*;?/;
  let rest = code;
  for (;;) {
    const m = re.exec(rest);
    if (!m) break;
    out.push(m[1]);
    rest = rest.slice(m[0].length);
  }
  return out;
}

/** A built file's sources, from its map (none when it has no map or the map does not parse). */
function sourcesOf(dir, file) {
  const map = join(dir, `${file}.map`);
  if (!existsSync(map)) return [];
  try {
    return (JSON.parse(readFileSync(map, 'utf8')).sources ?? []).map((s) => normalizeSource(String(s)));
  } catch {
    return [];
  }
}

function labelOf(dir, file) {
  const sources = sourcesOf(dir, file);
  for (const [src, label] of LABELS) if (sources.some((s) => s.endsWith(src))) return label;
  return file.replace(/-[\w-]{8}\.js$/, '');
}

/** The preset table and the warp core modules (packages/renderer/src), which one self-contained file holds. */
const WARP_TABLE = 'packages/renderer/src/geom/textwarps.gen.ts';
const WARP_CORE = [
  'packages/renderer/src/geom/textwarp-core.ts',
  'packages/renderer/src/text/warp-core.ts',
  'packages/renderer/src/text/warp-outline.ts',
];

/** The TrueType glyph outline reader only the warp painter loads (C3 X2b). */
const GLYF_READER = 'packages/renderer/src/text/sfnt/glyf.ts';

/** Every chunk a built file names: static, bare and dynamic imports and re-exports of a relative path. */
function anyImports(code) {
  return [...code.matchAll(/(?:\bimport|\bfrom)\s*\(?\s*["'](\.{1,2}\/[^"']+)["']/g)].map((m) => m[1]);
}

/**
 * The warp code's violations: the preset table in more than one file, its file importing any chunk (then its
 * bytes depend on the host build and Vite writes one copy per build), or a core module in another file.
 */
function warpViolations(assets, js) {
  const out = [];
  const lists = (f, src) => sourcesOf(assets, f).some((s) => s.endsWith(src));
  const tables = js.filter((f) => lists(f, WARP_TABLE)).sort();
  if (tables.length > 1)
    out.push(`the warp preset table is built ${tables.length} times: ${tables.join(', ')}`);
  for (const f of tables)
    for (const i of anyImports(readFileSync(join(assets, f), 'utf8')))
      out.push(`${f}: the warp core imports ${i}`);
  // The glyph outline reader (C3 X2b; deepen 1, H): built once and self-contained too, one `glyf` chunk in the page
  // and in each worker build with the painter (vite.config.ts manualChunks), the same bytes in each.
  const readers = js.filter((f) => lists(f, GLYF_READER)).sort();
  if (readers.length > 1)
    out.push(`the glyph outline reader is built ${readers.length} times: ${readers.join(', ')}`);
  for (const f of readers)
    for (const i of new Set(anyImports(readFileSync(join(assets, f), 'utf8'))))
      out.push(`${f}: the glyph outline reader imports ${i}`);
  for (const src of WARP_CORE) {
    const elsewhere = js.filter((f) => !tables.includes(f) && lists(f, src)).sort();
    if (elsewhere.length)
      out.push(
        `the warp core module ${src} is built outside the preset table’s file: ${elsewhere.join(', ')}`,
      );
  }
  return out;
}

/**
 * Track K: the chart core (`chartcore`: packages/renderer/src/chart/format.ts, layout.ts and, since deepen 2 BND, the
 * drawer draw.ts) in more than one file, or
 * its file importing any chunk (then its bytes depend on the host build and Vite writes one copy per build).
 */
const CHART_CORE = [
  'packages/renderer/src/chart/format.ts',
  'packages/renderer/src/chart/ppt.ts',
  'packages/renderer/src/chart/ppt3d.ts',
  'packages/renderer/src/chart/layout.ts',
  'packages/renderer/src/chart/draw.ts',
];
function chartViolations(assets, js) {
  const out = [];
  const files = js
    .filter((f) => sourcesOf(assets, f).some((s) => CHART_CORE.some((c) => s.endsWith(c))))
    .sort();
  if (files.length > 1) out.push(`the chart core is built ${files.length} times: ${files.join(', ')}`);
  for (const f of files)
    for (const i of anyImports(readFileSync(join(assets, f), 'utf8')))
      out.push(`${f}: the chart core imports ${i}`);
  return out;
}

function reportApp(name) {
  const dist = join(root, 'apps', name, 'dist');
  const html = join(dist, 'index.html');
  if (!existsSync(html)) return undefined;
  const page = readFileSync(html, 'utf8');
  const assets = join(dist, 'assets');
  const size = (f) => readFileSync(join(assets, f)).length;
  const gz = (f) => gzipSync(readFileSync(join(assets, f))).length;
  const entries = [...page.matchAll(/<script[^>]*type="module"[^>]*src="\.\/assets\/([^"]+)"/g)].map(
    (m) => m[1],
  );
  const preloads = [...page.matchAll(/<link[^>]*rel="modulepreload"[^>]*href="\.\/assets\/([^"]+)"/g)].map(
    (m) => m[1],
  );
  const css = [...page.matchAll(/<link[^>]*rel="stylesheet"[^>]*href="\.\/assets\/([^"]+)"/g)].map(
    (m) => m[1],
  );
  const closure = (start) => {
    const seen = new Set();
    const queue = [...start];
    while (queue.length) {
      const f = queue.shift();
      if (seen.has(f) || !existsSync(join(assets, f))) continue;
      seen.add(f);
      queue.push(...staticImports(readFileSync(join(assets, f), 'utf8')));
    }
    return seen;
  };
  const initial = closure([...entries, ...preloads]);
  const js = readdirSync(assets).filter((f) => f.endsWith('.js'));
  const workers = {};
  const lazy = {};
  for (const f of js.sort()) {
    if (initial.has(f)) continue;
    if (/\.worker-[\w-]+\.js$/.test(f)) workers[f.replace(/-[\w-]{8}\.js$/, '')] = size(f);
    else {
      const label = labelOf(assets, f);
      lazy[label] = (lazy[label] ?? 0) + size(f);
    }
  }
  const r = {
    initial: [...initial].reduce((n, f) => n + size(f), 0),
    initialGzip: [...initial].reduce((n, f) => n + gz(f), 0),
    css: css.reduce((n, f) => n + size(f), 0),
    workers,
    lazy,
  };
  // Track K: the chart core built once and self-contained, in every app (deepen 2, BND: the output app had built the
  // whole drawer once per worker that draws slides).
  r.chartViolations = chartViolations(assets, js);
  if (name !== 'operator') return r;

  // The regular total: every script but the workers (what the venue PC's full profile loads, preloaded). Decks
  // (design/31) is built with it but opened by its own page: what only decks.html leads to, static imports and
  // import() alike, is never loaded there and is counted beside it (`decksOnly`).
  const reached = (file) => {
    const seen = new Set();
    if (!existsSync(join(dist, file))) return seen;
    const queue = [...readFileSync(join(dist, file), 'utf8').matchAll(/assets\/([^"]+\.js)"/g)].map(
      (m) => m[1],
    );
    while (queue.length) {
      const f = queue.pop();
      if (seen.has(f) || workerName(f) || !existsSync(join(assets, f))) continue;
      seen.add(f);
      const code = readFileSync(join(assets, f), 'utf8');
      for (const m of code.matchAll(/["'`](?:\.\/|assets\/)([\w.-]+\.js)["'`]/g)) queue.push(m[1]);
    }
    return seen;
  };
  const booth = reached('index.html');
  const decksOnly = [...reached('decks.html')].filter((f) => !booth.has(f));
  r.decksOnly = { files: decksOnly.length, raw: decksOnly.reduce((n, f) => n + size(f), 0) };
  const pageJs = js.filter((f) => !workerName(f) && !decksOnly.includes(f));
  r.regularTotal = {
    files: pageJs.length,
    raw: pageJs.reduce((n, f) => n + size(f), 0),
    gzip: pageJs.reduce((n, f) => n + gz(f), 0),
  };

  // The WordArt warp code built once (track H, C1 headroom): the page build and each worker build name the warp
  // core chunk `warpcore` (vite.config.ts manualChunks); self-contained, it has the same bytes in every Rollup
  // build and Vite writes it once. 0.14.0 built it three times (79 kB of the regular total).
  r.warpViolations = warpViolations(assets, js);

  // The first load on the build: no page B2 moved out (pageSets.ts INITIAL_FORBIDDEN), whatever chunks Rollup
  // merged into the entry.
  r.initialViolations = [];
  for (const f of [...initial].sort())
    for (const s of sourcesOf(assets, f)) {
      const e = initialForbiddenEntry(s);
      if (e) r.initialViolations.push(`${f}: ${e} (${s})`);
    }

  // The compact path (design/28 §7). A start module's chunk is the one whose map lists it; a barrel
  // (`<dir>/index.ts` that only re-exports, which leaves no code and so no source in the map) is found by the
  // files of its folder. A start module no chunk holds is a violation: the first load would be under-counted.
  const startOf = (s) =>
    compactStart.find(
      (m) => s === m || (/\/index\.tsx?$/.test(m) && s.startsWith(m.replace(/index\.tsx?$/, ''))),
    );
  const startChunks = js.filter((f) => !workerName(f) && sourcesOf(assets, f).some((s) => startOf(s)));
  const core = js.filter((f) => workerName(f) === 'core.worker');
  const first = new Set([...initial, ...closure(startChunks), ...closure(core), ...css]);
  const sum = (files, of) => [...files].reduce((n, f) => n + of(f), 0);
  const sw = join(dist, 'sw.js');
  let precacheFiles = [];
  if (existsSync(sw)) {
    const m = /const FILES_COMPACT = (\[[^\]]*\]);/.exec(readFileSync(sw, 'utf8'));
    if (m) precacheFiles = JSON.parse(m[1]);
  }
  const distSize = (f) => (existsSync(join(dist, f)) ? readFileSync(join(dist, f)).length : 0);
  const distGz = (f) => (existsSync(join(dist, f)) ? gzipSync(readFileSync(join(dist, f))).length : 0);
  const violations = [];
  const check = (f) => {
    const w = workerName(f);
    if (w) {
      if (!COMPACT_WORKERS.includes(w)) violations.push(`${f}: the worker ${w}`);
      // A phone's worker may hold the preset geometry (it draws shapes), never the warp code (deepen 1, H).
      else
        for (const s of sourcesOf(assets, f)) {
          const n = normalizeSource(s);
          if (WARP_CODE.includes(n)) violations.push(`${f}: the worker holds warp code ${n}`);
        }
      return;
    }
    for (const s of sourcesOf(assets, f)) {
      const e = forbiddenEntry(s);
      if (e) violations.push(`${f}: ${e} (${s})`);
    }
  };
  for (const m of compactStart)
    if (!startChunks.some((f) => sourcesOf(assets, f).some((s) => startOf(s) === m)))
      violations.push(`${m}: the compact start module is in no chunk`);
  for (const f of first) check(f);
  for (const f of precacheFiles) if (f.startsWith('assets/') && !first.has(f.slice(7))) check(f.slice(7));
  const firstGzip = sum(first, gz);
  r.compact = {
    firstLoad: { files: [...first].sort(), raw: sum(first, size), gzip: firstGzip },
    precache: {
      files: [...precacheFiles].sort(),
      raw: sum(precacheFiles, distSize),
      gzip: sum(precacheFiles, distGz),
    },
    chunks: startChunks.map((f) => ({
      source: startOf(sourcesOf(assets, f).find((s) => startOf(s)) ?? ''),
      raw: size(f),
      gzip: gz(f),
    })),
    headroomGzip: COMPACT_BUDGET_GZIP - firstGzip,
    violations: [...new Set(violations)],
  };
  return r;
}

const report = {};
for (const app of APPS) {
  const r = reportApp(app);
  if (r) report[app] = r;
}
if (!Object.keys(report).length) {
  console.error('bundle-report: no built app found (run pnpm build first)');
  process.exit(2);
}
for (const [app, r] of Object.entries(report)) {
  console.log(`${app}: initial ${kb(r.initial)} (gzip ${kb(r.initialGzip)}), css ${kb(r.css)}`);
  for (const [w, n] of Object.entries(r.workers)) console.log(`  worker ${w}: ${kb(n)}`);
  for (const [l, n] of Object.entries(r.lazy)) console.log(`  lazy ${l}: ${kb(n)}`);
  if (r.regularTotal)
    console.log(
      `  regular total (every script but the workers): ${kb(r.regularTotal.raw)} (gzip ${kb(r.regularTotal.gzip)}) in ${r.regularTotal.files} files`,
    );
  if (r.decksOnly?.files)
    console.log(
      `  only Decks loads, not in that total: ${kb(r.decksOnly.raw)} in ${r.decksOnly.files} files`,
    );
  if (r.compact) {
    const c = r.compact;
    console.log(
      `  compact first load: ${kb(c.firstLoad.raw)} (gzip ${kb(c.firstLoad.gzip)}) in ${c.firstLoad.files.length} files; headroom ${bytes(c.headroomGzip)} gzip under ${bytes(COMPACT_BUDGET_GZIP)}`,
    );
    for (const ch of c.chunks) console.log(`    start ${ch.source}: ${kb(ch.raw)} (gzip ${kb(ch.gzip)})`);
    console.log(
      `  compact precache: ${kb(c.precache.raw)} (gzip ${kb(c.precache.gzip)}) in ${c.precache.files.length} files`,
    );
    for (const v of c.violations) console.log(`  compact violation: ${v}`);
  }
}
const at = args.indexOf('--json');
if (at >= 0 && args[at + 1]) {
  mkdirSync(dirname(args[at + 1]), { recursive: true });
  writeFileSync(args[at + 1], `${JSON.stringify(report, null, 1)}\n`);
}

if (args.includes('--write')) {
  const apps = {};
  for (const [app, r] of Object.entries(report)) {
    apps[app] = { initial: r.initial, initialGzip: r.initialGzip, css: r.css };
    // The operator's regular total: since the code split the venue PC waits on its pages before the Shell
    // (App's gate), so it is budgeted as the entry was (review of P0).
    if (r.regularTotal) apps[app].regularTotal = r.regularTotal.raw;
    if (r.regularTotal) apps[app].regularTotalGzip = r.regularTotal.gzip;
  }
  const old = existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, 'utf8')) : {};
  // The budget, the compact budget and the regular total's fixed limit are absolute: kept as they are. A file that names none gets the growth budget's
  // fallback, 0.04 (0.02 until the owner doubled it on 2026-11-20), and the compact budget's constant.
  const next = {
    budget: old.budget ?? 0.04,
    compact: old.compact ?? { firstLoadGzip: COMPACT_BUDGET_GZIP },
    ...(typeof old.regularTotalLimit === 'number' ? { regularTotalLimit: old.regularTotalLimit } : {}),
    apps,
  };
  writeFileSync(BASELINE, `${JSON.stringify(next, null, 2)}\n`);
  console.log(`bundle-report: baseline written to ${BASELINE}`);
}

if (args.includes('--check')) {
  const base = JSON.parse(readFileSync(BASELINE, 'utf8'));
  // The growth budget of the baseline file (0.08), else the same 0.04 fallback as --write.
  const budget = typeof base.budget === 'number' ? base.budget : 0.04;
  let failed = false;
  for (const [app, b] of Object.entries(base.apps ?? {})) {
    const r = report[app];
    if (!r) {
      console.error(`bundle-report: ${app} is not built`);
      failed = true;
      continue;
    }
    const limit = Math.floor(b.initial * (1 + budget));
    const growth = ((r.initial - b.initial) / b.initial) * 100;
    const line = `${app}: initial ${kb(r.initial)} against the baseline's ${kb(b.initial)} (${growth >= 0 ? '+' : ''}${growth.toFixed(1)} %, budget +${(budget * 100).toFixed(0)} %)`;
    if (r.initial > limit) {
      console.error(`bundle-report: over budget: ${line}`);
      failed = true;
    } else console.log(`bundle-report: within budget: ${line}`);
    // The regular total, where the baseline records one (an older baseline has none: not checked).
    if (typeof b.regularTotal === 'number' && r.regularTotal) {
      // The owner's fixed limit (4,500 kB since 2026-12-29), else the growth budget.
      const fixed = typeof base.regularTotalLimit === 'number' ? base.regularTotalLimit : undefined;
      const rlimit = fixed ?? Math.floor(b.regularTotal * (1 + budget));
      const rgrowth = ((r.regularTotal.raw - b.regularTotal) / b.regularTotal) * 100;
      const rline =
        fixed === undefined
          ? `${app}: regular total ${kb(r.regularTotal.raw)} against the baseline's ${kb(b.regularTotal)} (${rgrowth >= 0 ? '+' : ''}${rgrowth.toFixed(1)} %, budget +${(budget * 100).toFixed(0)} %)`
          : `${app}: regular total ${kb(r.regularTotal.raw)} against the limit of ${kb(fixed)} (headroom ${kb(fixed - r.regularTotal.raw)})`;
      if (r.regularTotal.raw > rlimit) {
        console.error(`bundle-report: over budget: ${rline}`);
        failed = true;
      } else console.log(`bundle-report: within budget: ${rline}`);
    }
  }
  const initialViolations = report.operator?.initialViolations;
  if (initialViolations) {
    if (initialViolations.length) {
      for (const v of initialViolations)
        console.error(`bundle-report: first-load violation (the operator entry must never hold it): ${v}`);
      failed = true;
    } else console.log('bundle-report: no first-load violation');
  }
  const warp = report.operator?.warpViolations;
  if (warp) {
    if (warp.length) {
      for (const v of warp)
        console.error(`bundle-report: warp code violation (built once, self-contained): ${v}`);
      failed = true;
    } else console.log('bundle-report: the warp code is built once');
  }
  const chartApps = Object.keys(report).filter((app) => report[app].chartViolations);
  const chart = chartApps.flatMap((app) => report[app].chartViolations.map((v) => `${app}: ${v}`));
  if (chartApps.length) {
    if (chart.length) {
      for (const v of chart)
        console.error(`bundle-report: chart core violation (built once, self-contained): ${v}`);
      failed = true;
    } else console.log(`bundle-report: the chart core is built once (${chartApps.join(', ')})`);
  }
  const compact = report.operator?.compact;
  if (base.compact && compact) {
    const limit = Number(base.compact.firstLoadGzip) || COMPACT_BUDGET_GZIP;
    const line = `operator: compact first load ${bytes(compact.firstLoad.gzip)} gzip against ${bytes(limit)} (headroom ${bytes(limit - compact.firstLoad.gzip)})`;
    if (compact.firstLoad.gzip > limit) {
      console.error(`bundle-report: over budget: ${line}`);
      failed = true;
    } else console.log(`bundle-report: within budget: ${line}`);
    if (compact.violations.length) {
      for (const v of compact.violations)
        console.error(`bundle-report: compact violation (a phone must never load it): ${v}`);
      failed = true;
    } else console.log('bundle-report: no compact violation');
  }
  if (failed) {
    console.error(
      'Load the new code when it is first needed (a lazy route, a drawer loaded per object kind), or, when the growth is accepted, re-record the baseline with --write and say why in the PR. The compact path (apps/operator/src/pageSets.ts) must not import editor, live, settings, Setup or output code.',
    );
    process.exit(1);
  }
}
