import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { findChromium } from '../../../tools/find-chromium.ts';
import type { BlockRun, BytesCase } from './prepare.away.side.test-util.ts';

/**
 * Track H (H2-9, H2-10) in headless Chromium: the real prepare worker (prepare.worker.ts, bundled) prepares a 1920
 * picture for a 3840 x 2160 target byte for byte as the asset thread's own prepare does (decode.ts and
 * `preparePicture`, the same want), for a PNG, a JPEG and a cropped picture; and the thread that awaits it (a
 * dedicated worker playing the asset worker) is not blocked meanwhile: its longest gap between heartbeats stays
 * under 5 ms (the median of five runs), where the same prepare on that thread, in the asset worker's bands, blocks
 * it for each band (reported; that control only has to have measured). Also reported: one draw of each bitmap.
 * Skipped when no Chromium is found (CI has one).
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

async function bundle(esbuild: Esbuild, entry: string, format: 'iife' | 'esm'): Promise<string> {
  const built = await esbuild.build({
    entryPoints: [join(here, entry)],
    bundle: true,
    write: false,
    format,
    target: 'es2022',
    absWorkingDir: root,
    logLevel: 'silent',
  });
  return built.outputFiles[0]!.text;
}

/** How long the heartbeat's own check keeps the awaiting thread busy: the heartbeat must see all of it. */
const BLOCK_CHECK_MS = 8;

const executablePath = await findChromium();

describe.skipIf(!executablePath)('the prepare worker in headless Chromium (track H, H2)', () => {
  it('prepares a 3840 target byte for byte as the asset thread does, without blocking the thread that awaits it', async () => {
    const esbuild = await loadEsbuild();
    const [worker, side] = await Promise.all([
      bundle(esbuild, 'prepare.worker.ts', 'esm'),
      bundle(esbuild, 'prepare.away.side.test-util.ts', 'esm'),
    ]);
    const { chromium } = await import('@playwright/test');
    const browser = await chromium.launch({ headless: true, executablePath });
    let cases: BytesCase[];
    let runs: BlockRun[];
    try {
      const p = await browser.newPage();
      const errors: string[] = [];
      p.on('pageerror', (e) => errors.push(e.message));
      await p.route('https://away.test/**', (route) => {
        const url = new URL(route.request().url());
        if (url.pathname === '/prepare.js')
          return route.fulfill({ contentType: 'text/javascript', body: worker });
        if (url.pathname === '/side.js') return route.fulfill({ contentType: 'text/javascript', body: side });
        return route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' });
      });
      await p.goto('https://away.test/');
      const r = await p.evaluate(
        (blockMs) =>
          new Promise<{ bytes?: BytesCase[]; runs?: BlockRun[]; error?: string }>((ok) => {
            const prep = new Worker('/prepare.js', { type: 'module' });
            const side = new Worker('/side.js', { type: 'module' });
            const ch = new MessageChannel();
            prep.postMessage({ t: 'port', port: ch.port1 }, [ch.port1]);
            side.onmessage = (e) => {
              ok(e.data);
              prep.terminate();
              side.terminate();
            };
            side.onerror = (e) => ok({ error: e.message });
            side.postMessage({ port: ch.port2, runs: 5, blockMs }, [ch.port2]);
          }),
        BLOCK_CHECK_MS,
      );
      expect(r.error).toBeUndefined();
      cases = r.bytes!;
      runs = r.runs!;
      expect(errors).toEqual([]);
    } finally {
      await browser.close();
    }
    console.log(
      `prepare away, bytes: ${cases.map((c) => `${c.name} ${c.w}x${c.h}: ${c.differing} bytes differ`).join('; ')}`,
    );
    for (const c of cases) {
      expect(c.awayOk, c.name).toBe(true);
      expect([c.w, c.h], c.name).toEqual([3840, 2160]);
      expect(c.differing, c.name).toBe(0);
    }
    console.log(
      `prepare away, the awaiting thread's longest gap: ${runs.map((r) => r.awayGapMs.toFixed(1)).join(', ')} ms (${runs.map((r) => r.awayBeats).join(', ')} beats; a ${BLOCK_CHECK_MS} ms task on it seen as ${runs.map((r) => r.seenBlockMs.toFixed(1)).join(', ')} ms); on the thread itself: first band ${runs.map((r) => r.hereFirstBandMs.toFixed(1)).join(', ')} ms, longest ${runs.map((r) => r.hereLongestBandMs.toFixed(1)).join(', ')} ms; one draw of the bitmap: away ${runs.map((r) => r.awayDrawMs.toFixed(1)).join(', ')} ms, here ${runs.map((r) => r.hereDrawMs.toFixed(1)).join(', ')} ms`,
    );
    for (const r of runs) {
      expect(r.awayOk).toBe(true);
      expect(r.awayBeats).toBeGreaterThan(10);
      expect(r.hereLongestBandMs).toBeGreaterThan(0);
      // The heartbeat is not blind: it saw the whole of a task that kept its thread busy.
      expect(r.seenBlockMs).toBeGreaterThanOrEqual(BLOCK_CHECK_MS);
    }
    // The awaiting thread is not blocked: its median longest gap over the runs is under 5 ms. The heartbeat sleeps
    // between beats (the side util's `heartbeat`), so a loaded machine's scheduler does not show as a gap.
    const gaps = runs.map((r) => r.awayGapMs).sort((a, b) => a - b);
    expect(gaps[Math.floor(gaps.length / 2)]).toBeLessThan(5);
  }, 240_000);
});
