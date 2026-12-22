import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { findChromium } from '../../../tools/find-chromium.ts';
import type {
  ColdResult,
  ConformanceResult,
  HangResult,
  NarrowResult,
  NeverSettlesResult,
  PrescaleResult,
  RenderResult,
  TerminateResult,
} from './picture.workers.page.test-util.ts';

/**
 * B1 C1-int L2: the REAL asset worker on a real thread in headless Chromium, the page playing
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
 * suite runs unlocked on a shared machine.
 * - The render worker's half (JoinFix): the REAL render worker on a canvas of the page (Canvas 2D): expectFlip keeps
 *   its target while later arms arrive, an evicted key and a key never offered ack `missing`, and the render clock
 *   (every `pictureHeld` stamped between the page's send and its receipt). Bitmap accounting across a terminate: the
 *   real asset worker feeding the real render worker is terminated with two decodes started. A decode that never
 *   settles: the thread keeps beating, so the verdict is HUNG (O4), once.
 * - O28 (Q158): on a 3840 window the REAL render worker scales a 1920 picture and stand-in once, on receipt (its
 *   bitmap counters: one made and the received one closed for each), and the picture flips.
 * - Review recheck-1 (performance-1's fix site): on a 1680x944 window the REAL asset worker's 1920x1080 picture
 *   reaches the REAL render worker at a size that fits its frame: held (not refused), flipped ok and presented.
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
const RENDER_URL = 'https://l2.test/render.js';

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
      // Precondition (O55): the cancel was sent while the job was held after its start, so it reached a running job.
      expect(conf.cancelled.sentAfterStartMs, 'the cancel was sent mid-job').toBeLessThan(
        conf.cancelled.holdMs,
      );
      expect(conf.cancelled.reports, 'a job cancelled mid-decode never reports').toBe(0);
      expect(conf.cancelled.rendered, 'and never reaches the renderer').toBe(0);
      expect(conf.cancelled.spanEnd, 'its span ends').toEqual({ cancelled: true });
      // Clock agreement: a beat is never received before the worker stamped it (one clock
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
      // Q146: the real worker's thread is blocked, so nothing answers the ping: the verdict is confirmed
      expect(hang.verdicts[0]!.ping, 'the ping of a blocked thread').toBe('confirmed');
      expect(hang.verdicts[0]!.at).toBeGreaterThan(hang.lastProgressAt);
      expect(hang.verdicts[0]!.at).toBeGreaterThan(hang.lastBeatAt);
    }, 180_000);

    it("the render worker's half, bitmaps across an asset terminate, a decode that never settles", async () => {
      const esbuild = await loadEsbuild();
      const [asset, render, page] = await Promise.all([
        bundle(esbuild, 'asset.worker.ts'),
        bundle(esbuild, 'render.worker.ts'),
        bundle(esbuild, 'picture.workers.page.test-util.ts'),
      ]);
      const { chromium } = await import('@playwright/test');
      const browser = await chromium.launch({ headless: true, executablePath });
      let rr: RenderResult;
      let term: TerminateResult;
      let never: NeverSettlesResult;
      const errors: string[] = [];
      try {
        const p = await browser.newPage();
        p.on('pageerror', (e) => errors.push(e.message));
        await p.route('https://l2.test/**', (route) => {
          const url = new URL(route.request().url());
          if (url.pathname === '/asset.js')
            return route.fulfill({ contentType: 'text/javascript', body: asset });
          if (url.pathname === '/render.js')
            return route.fulfill({ contentType: 'text/javascript', body: render });
          if (url.pathname.startsWith('/api/')) return route.fulfill({ status: 404, body: '' });
          return route.fulfill({
            contentType: 'text/html',
            body: '<!doctype html><html><body></body></html>',
          });
        });
        await p.goto('https://l2.test/');
        await p.addScriptTag({ content: page });
        type L2 = {
          render(u: string): Promise<RenderResult>;
          terminate(a: string, r: string): Promise<TerminateResult>;
          neverSettles(u: string): Promise<NeverSettlesResult>;
        };
        rr = await p.evaluate((u) => (window as unknown as { __l2: L2 }).__l2.render(u), RENDER_URL);
        term = await p.evaluate(([a, r]) => (window as unknown as { __l2: L2 }).__l2.terminate(a, r), [
          URL_,
          RENDER_URL,
        ] as [string, string]);
        never = await p.evaluate((u) => (window as unknown as { __l2: L2 }).__l2.neverSettles(u), URL_);
      } finally {
        await browser.close();
      }
      expect(errors).toEqual([]);

      // Render side of the conformance subset (order and counts).
      console.log(`L2 render: ${JSON.stringify(rr)}`);
      expect(rr.ready, 'the render worker started (Canvas 2D)').toBe(true);
      expect(rr.goneWhileProtected, 'expectFlip kept its target through later arms').not.toContain(
        'pic|l2a|1920',
      );
      expect(rr.protectedAck, 'the protected target flips').toBe('ok');
      expect(rr.protectedPresented, 'and presents (ring flip)').toBe(true);
      expect(rr.flipAfterSendMs, 'presented after its flipCue was sent').toBeGreaterThan(0);
      expect(rr.evicted, 'an unprotected key is evicted by later offers').toBe('pic|l2x|1920');
      expect(rr.evictedAck).toEqual({ outcome: 'missing', missing: ['pic|l2x|1920'] });
      expect(rr.neverAck).toEqual({ outcome: 'missing', missing: ['pic|l2never|1920'] });
      // Render clock: a pictureHeld is stamped after its send and before its receipt here.
      expect(rr.clock.n).toBeGreaterThan(5);
      expect(rr.clock.maxBeforeSendMs, 'a held stamp before its send: clocks disagree').toBeLessThan(1);
      expect(rr.clock.maxAfterRxMs, 'a held stamp after its receipt: clocks disagree').toBeLessThan(1);
      expect(rr.clock.minLagMs, 'smallest held lag: clocks offset').toBeLessThan(5);

      // Bitmaps across a terminate of the asset worker: printed; the render worker lives and stays consistent.
      console.log(`L2 terminate: ${JSON.stringify(term)}`);
      expect(term.started, 'both decodes had started at the terminate').toBe(2);
      expect(term.renderAlive, 'the render worker answers after the terminate').toBe(true);
      expect(term.maxHeldPerKey, 'a key held at most once').toBeLessThanOrEqual(1);
      if (term.heldAck !== null) expect(term.heldAck, 'a held picture flips').toBe('ok');
      if (term.lostAck !== null)
        expect(term.lostAck, 'a picture that never arrived acks missing').toBe('missing');

      // A decode that never settles: beats go on (no SILENT), one HUNG verdict, no report, no span end.
      console.log(`L2 never settles: ${JSON.stringify(never)}`);
      expect(never.beatsAfterStart, 'the thread beats while only awaiting').toBeGreaterThan(5);
      expect(never.verdicts.map((v) => v.verdict)).toEqual(['hung']);
      // Q146: the real worker answers the ping, naming the job with its stale progress: still confirmed
      expect(never.verdicts.map((v) => v.ping)).toEqual(['confirmed']);
      expect(never.pongAges.length, 'pongs naming the hung job').toBeGreaterThan(0);
      for (const age of never.pongAges) expect(age).toBeGreaterThanOrEqual(400);
      expect(never.reports).toBe(0);
      expect(never.spanEnds).toBe(0);
    }, 180_000);

    it('O28: a 1920 picture and stand-in on a 3840 window are scaled once, on receipt, by the render worker', async () => {
      const esbuild = await loadEsbuild();
      const [render, page] = await Promise.all([
        bundle(esbuild, 'render.worker.ts'),
        bundle(esbuild, 'picture.workers.page.test-util.ts'),
      ]);
      const { chromium } = await import('@playwright/test');
      const browser = await chromium.launch({ headless: true, executablePath });
      let pr: PrescaleResult;
      const errors: string[] = [];
      try {
        const p = await browser.newPage();
        p.on('pageerror', (e) => errors.push(e.message));
        await p.route('https://l2.test/**', (route) => {
          const url = new URL(route.request().url());
          if (url.pathname === '/render.js')
            return route.fulfill({ contentType: 'text/javascript', body: render });
          return route.fulfill({
            contentType: 'text/html',
            body: '<!doctype html><html><body></body></html>',
          });
        });
        await p.goto('https://l2.test/');
        await p.addScriptTag({ content: page });
        type L2 = { prescale(u: string): Promise<PrescaleResult> };
        pr = await p.evaluate((u) => (window as unknown as { __l2: L2 }).__l2.prescale(u), RENDER_URL);
      } finally {
        await browser.close();
      }
      expect(errors).toEqual([]);
      console.log(`L2 prescale: ${JSON.stringify(pr)}`);
      expect(pr.ready, 'the render worker started (Canvas 2D, 3840x2160)').toBe(true);
      // Deltas over the two offers. The engine's snapshots are made and handed on (created and transferred alike);
      // each received 1920 bitmap is replaced by one scaled bitmap made here, and closed. close-016 leak (GPU_UPLOAD_ON,
      // GPU_FENCE_ON): on a Canvas 2D output a received bitmap may first be replaced by its GPU copy (made, the received
      // one closed), which the scaling then replaces (made, the copy closed); the fence's 1x1 crops are made and closed.
      // Both are counted by the render worker (`gpu`), so the books still close exactly: one scaled bitmap made per
      // received one, and nothing else kept.
      const b = pr.before!.counts;
      const c = pr.after!.counts;
      const g0 = pr.before!.gpu ?? { copies: 0, crops: 0 };
      const g1 = pr.after!.gpu ?? { copies: 0, crops: 0 };
      const copies = g1.copies - g0.copies;
      const crops = g1.crops - g0.crops;
      // At most one GPU copy per received bitmap: one arriving while the uploader's last copy has not yet run on the GPU
      // is scaled from memory as it came (then nothing is left to copy); without WebGL2 there is no GPU assist at all
      // (0.15.0's path: no copy, no crop).
      expect(copies, 'at most one GPU copy per received bitmap').toBeLessThanOrEqual(2);
      expect(
        {
          received: c.received - b.received,
          closed: c.closed - b.closed - copies - crops,
          kept: c.created - c.transferred - (b.created - b.transferred) - copies - crops,
        },
        'scaled once on receipt: one made and the received one closed, each',
      ).toEqual({ received: 2, closed: 2, kept: 2 });
      expect(pr.after?.held, 'the picture and the stand-in are held').toBe(2);
      expect(pr.ack, 'the scaled picture flips').toBe('ok');
      expect(pr.presented, 'and presents (ring flip)').toBe(true);
    }, 180_000);

    it('a 1920x1080 picture on a 1680x944 window is decoded to fit the frame: held, flipped and presented (review recheck-1)', async () => {
      const esbuild = await loadEsbuild();
      const [asset, render, page] = await Promise.all([
        bundle(esbuild, 'asset.worker.ts'),
        bundle(esbuild, 'render.worker.ts'),
        bundle(esbuild, 'picture.workers.page.test-util.ts'),
      ]);
      const { chromium } = await import('@playwright/test');
      const browser = await chromium.launch({ headless: true, executablePath });
      let nr: NarrowResult;
      const errors: string[] = [];
      try {
        const p = await browser.newPage();
        p.on('pageerror', (e) => errors.push(e.message));
        await p.route('https://l2.test/**', (route) => {
          const url = new URL(route.request().url());
          if (url.pathname === '/asset.js')
            return route.fulfill({ contentType: 'text/javascript', body: asset });
          if (url.pathname === '/render.js')
            return route.fulfill({ contentType: 'text/javascript', body: render });
          if (url.pathname.startsWith('/api/')) return route.fulfill({ status: 404, body: '' });
          return route.fulfill({
            contentType: 'text/html',
            body: '<!doctype html><html><body></body></html>',
          });
        });
        await p.goto('https://l2.test/');
        await p.addScriptTag({ content: page });
        type L2 = { narrow(a: string, r: string): Promise<NarrowResult> };
        nr = await p.evaluate(([a, r]) => (window as unknown as { __l2: L2 }).__l2.narrow(a, r), [
          URL_,
          RENDER_URL,
        ] as [string, string]);
      } finally {
        await browser.close();
      }
      expect(errors).toEqual([]);
      console.log(`L2 narrow (1680x944): ${JSON.stringify(nr)}`);
      expect(nr.report, 'the asset worker decoded and sent the picture').toBe('delivered');
      expect(nr.gone, 'the render worker did not refuse it').toEqual([]);
      expect(nr.held, 'the render worker holds it').toBe(1);
      expect(nr.ack, 'its flip').toBe('ok');
      expect(nr.presented, 'and presents (ring flip)').toBe(true);
    }, 180_000);
  },
);
