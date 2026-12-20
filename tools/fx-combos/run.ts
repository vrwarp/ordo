import { execSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WARP_BOX_ON, WARP_SPACING_ON } from '../../packages/domain/src/fx016.ts';
import { WARP_OUTLINE_ON } from '../../packages/domain/src/warpOutline.ts';
import { chromium } from '@playwright/test';
import { allCases, HOST_WORDS, HOSTS, type Host, settingsOf } from './cases.ts';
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
 * --switches: `on` injects every new 0.16.0 bent-text switch on (WARP_SPACING_ON, WARP_BOX_ON; WARP_OUTLINE_ON at the
 * build's value), `all` every text-effects switch on (those and WARP_OUTLINE_ON), `off` all off, `build` (default) the
 * build's values. The cases are drawn `CHUNK` to a fresh page (a page holding every case's pictures ran out of memory).
 * Output: <out>/<run-id>/{README.md, run.json, cases.json, flags.json, <case>/expectation.md, <case>/<host>.png,
 * <case>/diff-<a>-<b>.png}: README.md says how to read it without the code.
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
/** Cases drawn per page. */
const CHUNK = 8;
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
    mode === 'all'
      ? { outline: true, spacing: true, box: true }
      : mode === 'on'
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
  const results: PageOut[] = [];
  let version = '';
  try {
    version = browser.version();
    const fonts = FONTS.map((f) => ({ family: f.family, b64: readFileSync(f.path).toString('base64') }));
    for (let i = 0; i < cases.length; i += CHUNK) {
      const chunk = cases.slice(i, i + CHUNK);
      const page = await browser.newPage();
      page.on('pageerror', (e) => console.error('page error:', e.message));
      await page.setContent('<!doctype html><html><body></body></html>');
      await page.addScriptTag({ content: built.outputFiles[0]!.text });
      results.push(
        ...(await page.evaluate(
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
            chunk.map((c) => ({ id: c.id, object: c.object, hosts: c.hosts })),
            hosts,
            switches,
            { level: LEVEL, share: SHARE },
          ] as const,
        )),
      );
      await page.close();
      console.log(`  ${Math.min(i + CHUNK, cases.length)} of ${cases.length} cases drawn`);
    }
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
  const flagged = flags as { case: string; hosts: [Host, Host]; differingPx: number; maxLevel: number }[];
  for (const c of cases) {
    const r = results.find((x) => x.id === c.id);
    const mine = flagged.filter((f) => f.case === c.id);
    const lines = [
      `# Case ${c.id}`,
      '',
      'One text object on an otherwise empty slide. Its settings:',
      '',
      ...settingsOf(c.factors, c.object).map((l) => `- ${l}`),
      '',
      'What it should look like (from how PowerPoint draws these settings):',
      '',
      ...c.expectation.map((l) => `- ${l}`),
      '',
      'Pictures in this folder, one per place the slide is drawn (all should show the same thing, up to size):',
      '',
      ...hosts.filter((h) => r?.images[h]).map((h) => `- ${h}.png: ${HOST_WORDS[h]}`),
      ...(r?.errors.length ? ['', `Not drawn: ${r.errors.join('; ')}`] : []),
      '',
      mine.length
        ? `Pairs whose pictures differ by more than the harness's threshold (a hint where to look, not a verdict; diff-<a>-<b>.png marks the differing pixels at 320x180):\n\n${mine.map((f) => `- ${f.hosts[0]} vs ${f.hosts[1]}: ${f.differingPx} of 57600 pixels, largest difference ${f.maxLevel} of 255`).join('\n')}`
        : 'No pair of pictures differs by more than the harness threshold.',
      '',
    ];
    mkdirSync(join(dir, c.id), { recursive: true });
    writeFileSync(join(dir, c.id, 'expectation.md'), lines.join('\n'));
  }
  writeFileSync(join(dir, 'README.md'), readme(sha, mode, switches, hosts, cases.length, flags.length));
  writeFileSync(join(dir, 'flags.json'), `${JSON.stringify(flags, null, 2)}\n`);
  console.log(`fx-combos: ${cases.length} cases x ${hosts.length} hosts, ${flags.length} flags -> ${dir}`);
  return 0;
}

/** The run folder's README.md: its layout and how to judge it, for a reader without the code. */
function readme(
  sha: string,
  mode: string,
  sw: { outline: boolean; spacing: boolean; box: boolean },
  hosts: Host[],
  count: number,
  flags: number,
): string {
  return [
    '# Text effects combination run',
    '',
    `Drawn from commit ${sha} with the switches ${mode === 'build' ? 'as built' : `injected (${mode})`}: ` +
      `letter spacing on bent text ${sw.spacing ? 'on' : 'off'}, Boxed look on bent text ${sw.box ? 'on' : 'off'}, ` +
      `bent text drawn from glyph outlines ${sw.outline ? 'on' : 'off'}. ${count} cases, ${flags} flagged pairs.`,
    '',
    'Each case is one text object on an empty 1920 x 1080 slide, with one combination of text settings (bend, letter',
    'spacing, box fill, outline, glow, shadow, look, size, lines, font). The cases cover every pair of settings at least',
    'once (p01 ... p34) plus six named regression cases (bt1-..., bt2-..., bt3-...).',
    '',
    '## Layout',
    '',
    '- `README.md`: this file.',
    '- `cases.json`: every case: `id`, `factors` (the settings), `object` (the stored text object), `expectation` (the',
    '  expected look, one sentence per line) and `hosts`.',
    '- `run.json`: commit, switches, Chromium version, the factors and their levels, settings that cannot be drawn and',
    '  why (`notDrawable`), the diff thresholds, and any case a host failed to draw (`errors`).',
    '- `flags.json`: every pair of hosts whose pictures differ past the threshold, per case.',
    '- `<case>/expectation.md`: the case in words: its settings, what it should look like, the pictures, its flags.',
    '- `<case>/<host>.png`: the case as each place in the product draws it:',
    ...hosts.map((h) => `  - \`${h}.png\`: ${HOST_WORDS[h]}`),
    '- `<case>/diff-<a>-<b>.png`: for a flagged pair only: both pictures reduced to 320 x 180; red pixels differ by',
    `  more than ${LEVEL} of 255 in a channel, the rest shows the difference scaled up.`,
    '',
    '## How to judge',
    '',
    '1. Read `<case>/expectation.md`, then look at `output.png`: does it show what the expectation says?',
    '2. Compare the other pictures of the case with `output.png`: do they show the same thing (sizes differ; small',
    '   text in `thumbnail.png` is naturally softer)? Something missing, cut off, moved or of another colour is a defect.',
    '3. Flags are hints only: a flag between `thumbnail` and the larger pictures is usually the small size',
    '   (text rasterised at 320 px), on flat text too; a flag between two of the larger pictures is worth a close look.',
    '',
  ].join('\n');
}

process.exit(await main());
