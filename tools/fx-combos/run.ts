import { execSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WARP_BOX_ON, WARP_SPACING_ON } from '../../packages/domain/src/fx016.ts';
import { WARP_OUTLINE_ON } from '../../packages/domain/src/warpOutline.ts';
import { chromium } from '@playwright/test';
import { allCases, HOSTS, type Host } from './cases.ts';
import { FACTORS, NOT_DRAWABLE } from './factors.ts';
import type { PageOut } from './page.ts';

/**
 * The text-effects combination harness (spec-fx H1/H2): every case (cases.ts) drawn in four hosts (page.ts) to PNG,
 * with its written expectation and cross-host diff flags, laid out for separate judges. It judges nothing; the flags
 * are notes, not a gate. Chromium only. Run it under the heavy lock:
 *
 *   pnpm --filter @ordo/renderer exec tsx ../../tools/fx-combos/run.ts --out <dir> [--cases id,...] [--hosts ...]
 *     [--switches on|off|build]
 *
 * --switches: `on` injects every new 0.16.0 bent-text switch on, `off` all off, `build` (default) the build's values.
 * Output: <out>/<run-id>/{run.json, cases.json, flags.json, <case>/<host>.png, <case>/diff-<a>-<b>.png}.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
/** A pair of hosts is flagged when more than SHARE of the thumbnail-size pixels differ by more than LEVEL. */
const LEVEL = 24;
const SHARE = 0.005;
const FONTS = [
  { family: 'Liberation Sans', path: '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf' },
  { family: 'Liberation Serif', path: '/usr/share/fonts/truetype/liberation/LiberationSerif-Regular.ttf' },
  { family: 'IPAGothic', path: '/usr/share/fonts/opentype/ipafont-gothic/ipag.ttf' },
];

type Esbuild = {
  build(o: Record<string, unknown>): Promise<{ outputFiles: { text: string }[] }>;
};
/** esbuild is no dependency of the repository's root; vite is the output's, and depends on it. */
async function loadEsbuild(): Promise<Esbuild> {
  const name = 'esbuild';
  try {
    return (await import(name)) as Esbuild;
  } catch {
    const fromOutput = createRequire(join(root, 'apps/output/package.json'));
    return (await import(createRequire(fromOutput.resolve('vite')).resolve(name))) as Esbuild;
  }
}

async function main(): Promise<number> {
  const out = resolve(arg('--out') ?? join(root, 'test-results/fx-combos'));
  const pick = arg('--cases')?.split(',');
  const hosts = (arg('--hosts')?.split(',') ?? [...HOSTS]) as Host[];
  const mode = arg('--switches') ?? 'build';
  const switches =
    mode === 'on'
      ? { outline: WARP_OUTLINE_ON, spacing: true, box: true }
      : mode === 'off'
        ? { outline: false, spacing: false, box: false }
        : { outline: WARP_OUTLINE_ON, spacing: WARP_SPACING_ON, box: WARP_BOX_ON };
  const cases = allCases().filter((c) => !pick || pick.includes(c.id));
  const sha = execSync('git rev-parse --short HEAD', { cwd: root }).toString().trim();
  const runId = `${new Date().toISOString().replace(/[:.]/g, '-')}-${sha}-${mode}`;
  const dir = join(out, runId);
  mkdirSync(dir, { recursive: true });
  const esbuild = await loadEsbuild();
  const built = await esbuild.build({
    entryPoints: [join(here, 'page.ts')],
    bundle: true,
    write: false,
    format: 'iife',
    target: 'es2022',
    absWorkingDir: root,
    logLevel: 'silent',
  });
  const browser = await chromium
    .launch({ headless: true })
    .catch(() => chromium.launch({ headless: true, executablePath: '/usr/bin/google-chrome' }));
  let results: PageOut[];
  let version = '';
  try {
    version = browser.version();
    const page = await browser.newPage();
    page.on('pageerror', (e) => console.error('page error:', e.message));
    await page.setContent('<!doctype html><html><body></body></html>');
    await page.addScriptTag({ content: built.outputFiles[0]!.text });
    const fonts = FONTS.map((f) => ({ family: f.family, b64: readFileSync(f.path).toString('base64') }));
    results = await page.evaluate(
      ([f, c, h, s, t]) =>
        (window as unknown as { __fxCombos: (...a: unknown[]) => Promise<PageOut[]> }).__fxCombos(
          f,
          c,
          h,
          s,
          t,
        ),
      [
        fonts,
        cases.map((c) => ({ id: c.id, object: c.object, hosts: c.hosts })),
        hosts,
        switches,
        { level: LEVEL, share: SHARE },
      ] as const,
    );
  } finally {
    await browser.close();
  }
  const flags: unknown[] = [];
  for (const r of results) {
    const cd = join(dir, r.id);
    mkdirSync(cd, { recursive: true });
    for (const [h, b64] of Object.entries(r.images))
      writeFileSync(join(cd, `${h}.png`), Buffer.from(b64, 'base64'));
    for (const d of r.diffs) {
      if (!d.png) continue;
      writeFileSync(join(cd, `diff-${d.hosts[0]}-${d.hosts[1]}.png`), Buffer.from(d.png, 'base64'));
      flags.push({
        case: r.id,
        hosts: d.hosts,
        differingPx: d.differingPx,
        maxLevel: d.maxLevel,
        scaledTo: '320x180',
      });
    }
    if (r.errors.length) console.error(`  ${r.id}: ${r.errors.join('; ')}`);
  }
  writeFileSync(
    join(dir, 'run.json'),
    `${JSON.stringify(
      {
        head: sha,
        switches: {
          WARP_OUTLINE_ON: switches.outline,
          WARP_SPACING_ON: switches.spacing,
          WARP_BOX_ON: switches.box,
          mode,
        },
        chromium: version,
        date: new Date().toISOString(),
        factors: FACTORS,
        notDrawable: NOT_DRAWABLE,
        thresholds: { level: LEVEL, share: SHARE, scaledTo: '320x180', filter: 'box' },
        hosts,
        errors: Object.fromEntries(results.filter((r) => r.errors.length).map((r) => [r.id, r.errors])),
      },
      null,
      2,
    )}\n`,
  );
  writeFileSync(join(dir, 'cases.json'), `${JSON.stringify(cases, null, 2)}\n`);
  writeFileSync(join(dir, 'flags.json'), `${JSON.stringify(flags, null, 2)}\n`);
  console.log(`fx-combos: ${cases.length} cases x ${hosts.length} hosts, ${flags.length} flags -> ${dir}`);
  return 0;
}

process.exit(await main());
