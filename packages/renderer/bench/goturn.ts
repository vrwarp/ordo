import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import type { GoReport } from './goturn.page.ts';

/**
 * GO draw-turn bench (deepen round 2, d2-MEM item 3; page: goturn.page.ts): a hurried GO's one synchronous draw turn
 * at 1920 and 3840 with charts at their cost caps (track K: `CHART_DRAW_COST`, `CHART_SLIDE_COST`) and pictures with
 * every picture effect (C3 X1, B5), the effect cache cold, over a B2 composite's picture target. `--check` fails when
 * a case's p95 passes design/27 §13's 50 ms task at either size.
 *
 *   pnpm --filter @ordo/renderer bench:goturn [--iterations 30] [--only <name part>] [--charts inturn] [--check]
 *
 * The stepped GO lays each chart out in a turn of its own after the picture-effect turns (`CHARTS_AHEAD_ON`, as the
 * asset worker does); `--charts inturn` runs it off (charts laid out in the draw turn, 0.15.0).
 *
 * Run it inside the bench lock: its numbers are milliseconds and depend on the machine and its load.
 */

/** design/27 §13: a task of the asset worker within 50 ms. */
const GO_TASK_MS = 50;

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');
const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const iterations = Math.max(5, Number(arg('--iterations') ?? 30));
const only = arg('--only');
const check = process.argv.includes('--check');
const chartsAhead = arg('--charts') !== 'inturn';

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

async function main(): Promise<number> {
  const esbuild = await loadEsbuild();
  const built = await esbuild.build({
    entryPoints: [join(here, 'goturn.page.ts')],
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
    const r: GoReport = await page.evaluate(
      ([n, o, c]) =>
        (window as unknown as { __goturn(n: number, o?: string, c?: boolean): Promise<GoReport> }).__goturn(
          n as number,
          (o as string) || undefined,
          c as boolean,
        ),
      [iterations, only ?? '', chartsAhead] as const,
    );
    console.log(
      `bench:goturn: ${await browser.version()}, ${iterations} GOs a row, CPU canvas, effects cold, charts ${chartsAhead ? 'ahead' : 'in the draw turn'}`,
    );
    if (!r.chartsLoaded) {
      console.log('  the chart drawer did not load: no chart was drawn');
      return 1;
    }
    let over = 0;
    for (const row of r.rows) {
      // The GO as the asset worker runs it: its picture-effect turns, then its draw turn (the longest task held).
      const bad = row.stepped.p95 > GO_TASK_MS;
      if (bad) over++;
      console.log(
        `  ${row.name} @${row.width} (chart cost ${row.chartCost}): GO longest task p50 ${f(row.stepped.p50)} p95 ${f(row.stepped.p95)} max ${f(row.stepped.max)} ms (budget p95 ${GO_TASK_MS} ms${bad ? ': OVER' : ''}) ` +
          `[draw turn p95 ${f(row.steppedDraw.p95)}, ${row.turns} picture-effect turns, longest p95 ${f(row.steppedTurn.p95)} max ${f(row.steppedTurn.max)} ms]; ` +
          `in one turn (0.15.0 draft) p50 ${f(row.steady.p50)} p95 ${f(row.steady.p95)} max ${f(row.steady.max)} ms; effects warm p50 ${f(row.warm.p50)} p95 ${f(row.warm.p95)} ms`,
      );
      // From the GO to the picture sent (warm turns, draw turn and the lane yields between them), before vs after.
      console.log(
        `    GO to picture sent: stepped p50 ${f(row.steppedSent.p50)} p95 ${f(row.steppedSent.p95)} max ${f(row.steppedSent.max)} ms; ` +
          `in one turn (0.15.0 draft) p50 ${f(row.steadySent.p50)} p95 ${f(row.steadySent.p95)} max ${f(row.steadySent.max)} ms; ` +
          `stepped draw turn: effect-layer px made max ${row.drawFxPx}, chart layouts made max ${row.drawLayouts}` +
          (row.slowDraws.length
            ? `; draw turns over ${GO_TASK_MS} ms: ${row.slowDraws.map((d) => `${f(d.ms)} ms/${d.px} px`).join(', ')}`
            : ''),
      );
    }
    return check && over ? 1 : 0;
  } finally {
    await browser.close();
  }
}

process.exit(await main());
