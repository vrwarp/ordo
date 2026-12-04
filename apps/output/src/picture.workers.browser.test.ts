import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { findChromium } from '../../../tools/find-chromium.ts';
import type { ColdResult, ConformanceResult, HangResult } from './picture.workers.page.test-util.ts';

/**
 * B1 C1-int L2 (guidance 23 step 2): the REAL asset worker on a real thread in headless Chromium, the page playing
 * the link (picture.workers.page.test-util.ts) with the pure watchdog module. What only real threads show: a real
 * decode, real beats during it, a real blocked thread, and the worker's clock against the page's.
 *
 * - "Conformance subset on real workers (asset side, 5 of the contract's cases)": the shared contract suite is
 *   synchronous (picture-fakes.test-util.ts) and cannot be pointed at a Worker; these cases replay five of its asset
 *   rules over real ports, asserting ORDER and COUNTS only.
 * - Cold decodes do not restart (Q128 a): sequential real decodes with the watchdog judging on the link's cadence:
 *   zero stall verdicts (a count).
 * - A real hang is seen: the thread blocked 2 s with a live job outstanding: exactly one verdict, after the last
 *   progress event (order).
 *
 * Milliseconds are printed, never asserted, except the clock agreement (a constant error, not a race): the unit
 * suite runs unlocked on a shared machine (guidance 23). Not covered here (open in the C1-int notes): the render
 * worker's half of the subset, bitmap accounting across a terminate, a decode that never settles.
 * Skipped only when no Chromium is found; the C1-int acceptance run sets ORDO_TEST_CHROMIUM and reads the result
 * as passed, not skipped.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');

type Esbuild = { build(o: Record<string, unknown>): Promise<{ outputFiles: { text: string }[] }> };

async function loadEsbuild(): Promise<Esbuild> {
  const name = 'esbuild';
  try {
    return (await import(name)) as Esbuild;
  } catch {
    const fromOutput = createRequire(join(root, 'apps/output/package.json'));
    return (await import(createRequire(fromOutput.resolve('vite')).resolve(name))) as Esbuild;
  }
}

async function bundle(esbuild: Esbuild, entry: string): Promise<string> {
  const built = await esbuild.build({
    entryPoints: [join(here, entry)],
    bundle: true,
    write: false,
    format: 'iife',
    target: 'es2022',
    absWorkingDir: root,
    logLevel: 'silent',
  });
  return built.outputFiles[0]!.text;
}

const executablePath = await findChromium();
const URL_ = 'https://l2.test/asset.js';

describe.skipIf(!executablePath)(
  'B1 pictures on the real asset worker in headless Chromium (C1-int L2)',
  () => {
    it('conformance subset, cold decodes without a stall verdict, a real hang seen once', async () => {
      const esbuild = await loadEsbuild();
      const [worker, page] = await Promise.all([
        bundle(esbuild, 'asset.worker.ts'),
        bundle(esbuild, 'picture.workers.page.test-util.ts'),
      ]);
      const { chromium } = await import('@playwright/test');
      const browser = await chromium.launch({ headless: true, executablePath });
      let conf: ConformanceResult;
      let cold: ColdResult;
      let hang: HangResult;
      const errors: string[] = [];
      try {
        const p = await browser.newPage();
        p.on('pageerror', (e) => errors.push(e.message));
        await p.route('https://l2.test/**', (route) => {
          const url = new URL(route.request().url());
          if (url.pathname === '/asset.js')
            return route.fulfill({ contentType: 'text/javascript', body: worker });
          // The hub: nothing is served (every picture is in OPFS; a read through the hub would be a defect here).
          if (url.pathname.startsWith('/api/')) return route.fulfill({ status: 404, body: '' });
          return route.fulfill({
            contentType: 'text/html',
            body: '<!doctype html><html><body></body></html>',
          });
        });
        await p.goto('https://l2.test/');
        await p.addScriptTag({ content: page });
        type L2 = {
          conformance(u: string): Promise<ConformanceResult>;
          cold(u: string, n: number): Promise<ColdResult>;
          hang(u: string, ms: number): Promise<HangResult>;
        };
        conf = await p.evaluate((u) => (window as unknown as { __l2: L2 }).__l2.conformance(u), URL_);
        cold = await p.evaluate((u) => (window as unknown as { __l2: L2 }).__l2.cold(u, 20), URL_);
        hang = await p.evaluate((u) => (window as unknown as { __l2: L2 }).__l2.hang(u, 2000), URL_);
      } finally {
        await browser.close();
      }
      expect(errors).toEqual([]);

      // Conformance subset (asset side, 5 cases), order and counts.
      console.log(
        `L2 conformance: ${JSON.stringify(conf)}; clock: min beat lag ${conf.clock.minLagMs.toFixed(2)} ms over ${conf.clock.beats} beats`,
      );
      expect(conf.beatsBeforeWatch, 'no beats before watch').toBe(0);
      expect(conf.spansBeforeWatch, 'no spans before watch').toBe(0);
      expect(conf.beatGens, 'beats carry the watch generation').toEqual([3]);
      expect(conf.delivered, 'the picture was delivered to the render port').not.toBeNull();
      expect(conf.delivered!.decodeEndAt, 'decode end <= span end').toBeLessThanOrEqual(
        conf.delivered!.spanEndAt,
      );
      expect(conf.cancelled.reports, 'a job cancelled mid-decode never reports').toBe(0);
      expect(conf.cancelled.rendered, 'and never reaches the renderer').toBe(0);
      expect(conf.cancelled.spanEnd, 'its span ends').toEqual({ cancelled: true });
      // Clock agreement (guidance 23 "Clock" 1): a beat is never received before the worker stamped it (one clock
      // domain, timeOrigin + performance.now()), and the smallest one-way lag is under 5 ms.
      expect(conf.clock.beats).toBeGreaterThan(5);
      expect(conf.clock.maxNegativeMs, 'a beat received before its stamp: clocks disagree').toBeLessThan(1);
      expect(conf.clock.minLagMs, 'smallest beat lag: clocks offset').toBeLessThan(5);

      // Cold decodes: healthy work is never judged a stall.
      const sorted = [...cold.wallMs].sort((a, b) => a - b);
      console.log(
        `L2 cold: ${cold.delivered}/${cold.jobs} delivered, verdicts ${cold.verdicts}, job wall p50 ${sorted[Math.floor(sorted.length / 2)]!.toFixed(0)} ms, max ${sorted.at(-1)!.toFixed(0)} ms, longest gap between progress events ${cold.longestGapMs.toFixed(0)} ms`,
      );
      expect(cold.delivered).toBe(cold.jobs);
      expect(cold.verdicts, 'stall verdicts during healthy cold decodes').toBe(0);

      // A real hang: exactly one verdict, after the last progress and the last beat.
      console.log(
        `L2 hang: ${JSON.stringify(hang.verdicts)}; verdict - last beat ${(hang.verdicts[0]?.at ?? Number.NaN) - hang.lastBeatAt} ms`,
      );
      expect(hang.verdicts.length, 'verdicts for one 2 s stall').toBe(1);
      expect(hang.verdicts[0]!.at).toBeGreaterThan(hang.lastProgressAt);
      expect(hang.verdicts[0]!.at).toBeGreaterThan(hang.lastBeatAt);
    }, 180_000);
  },
);
