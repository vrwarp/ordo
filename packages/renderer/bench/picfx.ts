import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import type { PicFxReport, Stats, Work } from './picfx.page.ts';

/**
 * Picture-effects bench (B5 Part B: a picture's reflection and inner shadow; page: picfx.page.ts). Headless
 * Chromium on CPU canvases: a full-width reflected photo at 1920 and 3840, prepared (the outputs) and from the
 * source (thumbnails, editor), cold and warm, with the canvas px each draw makes; a thumbnail strip of reflected
 * pictures drawn twice; the inner shadow's prepare steps against the 50 ms slice cap.
 *
 *   pnpm --filter @ordo/renderer bench:picfx [--iterations 15] [--parts draw,strip,step] [--only <name part>]
 *     [--shadow-skip on|off]
 *
 * Run it inside the bench lock: its numbers are milliseconds and depend on the machine and its load.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');
const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const iterations = Math.max(3, Number(arg('--iterations') ?? 15));
const parts = arg('--parts') ?? 'draw,strip,step';
/** Only the draw rows whose name holds this; and 0.16.0 FX1's switch injected on or off (default: the build's). */
const only = arg('--only');
const skip = arg('--shadow-skip');
const shadowSkip = skip === 'on' ? true : skip === 'off' ? false : undefined;

async function loadEsbuild(): Promise<typeof import('esbuild')> {
  try {
    return await import('esbuild');
  } catch {
    const fromOutput = createRequire(join(root, 'apps/output/package.json'));
    const vitePath = fromOutput.resolve('vite');
    const esbuildPath = createRequire(vitePath).resolve('esbuild');
    return (await import(esbuildPath)) as typeof import('esbuild');
  }
}

const f = (n: number) => n.toFixed(1);
const ms = (s: Stats) => `p50 ${f(s.p50)} p95 ${f(s.p95)} max ${f(s.max)} ms`;
const mp = (p: Work) =>
  `${p.canvases} canvases, ${(p.all / 1e6).toFixed(2)} MP (effects: ${(p.full / 1e6).toFixed(2)} full, ${(p.reduced / 1e6).toFixed(2)} reduced)`;
const mb = (b: number) => `${(b / 2 ** 20).toFixed(1)} MiB`;

async function main(): Promise<number> {
  const esbuild = await loadEsbuild();
  const built = await esbuild.build({
    entryPoints: [join(here, 'picfx.page.ts')],
    bundle: true,
    write: false,
    format: 'iife',
    target: 'es2022',
    absWorkingDir: root,
    logLevel: 'silent',
  });
  const script = built.outputFiles[0]!.text;
  const browser = await chromium
    .launch({ headless: true })
    .catch(() => chromium.launch({ headless: true, executablePath: '/usr/bin/google-chrome' }));
  try {
    const page = await browser.newPage();
    page.on('pageerror', (e) => console.error('page error:', e.message));
    await page.setContent('<!doctype html><html><body></body></html>');
    await page.addScriptTag({ content: script });
    const r: PicFxReport = await page.evaluate(
      ([n, p, o]) =>
        (
          window as unknown as {
            __picfx(n: number, p: string, o: { only?: string; shadowSkip?: boolean }): PicFxReport;
          }
        ).__picfx(n as number, p as string, o as { only?: string; shadowSkip?: boolean }),
      [
        iterations,
        parts,
        { ...(only ? { only } : {}), ...(shadowSkip === undefined ? {} : { shadowSkip }) },
      ] as const,
    );
    console.log(`bench:picfx: ${await browser.version()}, ${iterations} iterations, CPU canvas`);
    for (const d of r.draws)
      console.log(
        `  ${d.name}, ${d.path} @${d.width} (area ${d.area.toFixed(2)} of 10): cold ${ms(d.cold)} [${mp(d.coldPx)}]; warm ${ms(d.warm)} [${mp(d.warmPx)}]; cache ${mb(d.cacheBytes)}`,
      );
    for (const s of r.strips)
      console.log(
        `  strip @${s.width}, ${s.name}: first ${f(s.first)} ms [${mp(s.firstPx)}], second ${f(s.second)} ms [${mp(s.secondPx)}]; cache ${mb(s.cacheBytes)}`,
      );
    for (const s of r.steps)
      console.log(
        `  steps @${s.scale}, ${s.name}: ${s.steps} steps, longest ${f(s.longest)} ms (cap 50), total ${f(s.total)} ms\n      each: ${s.each.map(f).join(' ')}`,
      );
  } finally {
    await browser.close();
  }
  return 0;
}

process.exit(await main());
