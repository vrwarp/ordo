import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { GeometryCase, JumpArrival, PictureRun, PropsRun } from './asset.lanes.page.test-util.ts';
import { findChromium } from '../../../tools/find-chromium.ts';

/**
 * Headless check of the asset worker's raster lanes and crop-aware decode (design/27 §7.5, M7): bundles
 * the real asset worker and asset.lanes.page.test-util.ts, and runs them in headless Chromium on an HTTPS
 * origin (OPFS and ImageDecoder need a secure context, as the venue's HTTPS outputs have).
 *
 * - The M7 exit: a props job sent while a 4K slide decodes and prepares two large photos is not delayed by
 *   it. Its bitmap reaches the renderer before the slide's (one chain, the asset worker before M7, always
 *   delivered it after), it waited in the lanes for at most the slice running when it arrived, and it
 *   arrives within the link's 150 ms lead plus one frame (checked on the median here, since a test run
 *   shares the machine with others; `pnpm --filter @ordo/output bench:lanes --check` checks every run on
 *   a quiet machine). The slide itself takes longer than the lead, so the check means something.
 * - The crop-aware decode lands every marker where the whole-file decode does, within half a pixel, and
 *   banded preparation is the one-pass bitmap byte for byte, masked and mirrored pictures included; a turned
 *   masked picture within a few levels on its own edge.
 *
 * Skipped when no Chromium is found (ORDO_TEST_CHROMIUM, Playwright's, or the system's Google Chrome).
 * Timings are of a software canvas on whatever machine runs it; the bound is the props deadline only.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');
/** The link sends each props job this long before its second (link/props-layer.ts PROPS_LEAD_MS). */
const PROPS_LEAD_MS = 150;
const FRAME_MS = 1000 / 60;

type Esbuild = { build(o: Record<string, unknown>): Promise<{ outputFiles: { text: string }[] }> };

/** esbuild through vite, which this app depends on. */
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

describe.skipIf(!executablePath)('asset worker raster lanes in headless Chromium (design/27 §7.5)', () => {
  it('a props flip is never more than one frame late while a 4K slide decodes; crops land exactly', async () => {
    const esbuild = await loadEsbuild();
    const [worker, page] = await Promise.all([
      bundle(esbuild, 'asset.worker.ts'),
      bundle(esbuild, 'asset.lanes.page.test-util.ts'),
    ]);
    const { chromium } = await import('@playwright/test');
    const browser = await chromium.launch({ headless: true, executablePath });
    let props: { runs: PropsRun[]; errors: string[]; failures: unknown[] };
    let geometry: {
      cases: GeometryCase[];
      bands: { name: string; differing: number; steps: number; levels: number }[];
    };
    try {
      const p = await browser.newPage();
      const errors: string[] = [];
      p.on('pageerror', (e) => errors.push(e.message));
      await p.route('https://lanes.test/**', (route) => {
        const url = new URL(route.request().url());
        if (url.pathname === '/asset.js')
          return route.fulfill({ contentType: 'text/javascript', body: worker });
        return route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' });
      });
      await p.goto('https://lanes.test/');
      await p.addScriptTag({ content: page });
      geometry = await p.evaluate(() =>
        (window as unknown as { __lanes: { geometry(): Promise<never> } }).__lanes.geometry(),
      );
      props = await p.evaluate(
        (offsets) =>
          (
            window as unknown as {
              __lanes: { props(u: string, w: number, h: number, o: number[]): Promise<never> };
            }
          ).__lanes.props('https://lanes.test/asset.js', 3840, 2160, offsets),
        [2, 20, 45, 80, 120],
      );
      expect(errors).toEqual([]);
    } finally {
      await browser.close();
    }

    // The crop-aware decode: scaled (and cut where that is worth it), every marker in place.
    console.log(
      `crop-aware decode: ${geometry.cases.map((c) => `${c.name}: ${c.scaled ? (c.cropped ? 'scaled, cropped' : 'scaled') : 'whole'}, ${c.markers} markers moved ${c.markerShift.toFixed(3)} px, mean diff ${c.meanDiff.toFixed(2)}, PSNR ${c.psnr.toFixed(1)} dB`).join('; ')}`,
    );
    for (const c of geometry.cases) {
      expect(c.scaled, c.name).toBe(true);
      expect(c.markers, c.name).toBeGreaterThan(0);
      expect(c.markerShift, c.name).toBeLessThanOrEqual(0.5);
      expect(c.meanDiff, c.name).toBeLessThanOrEqual(2.5);
      expect(c.psnr, c.name).toBeGreaterThanOrEqual(32);
    }
    expect(geometry.cases.filter((c) => c.cropped).map((c) => c.name)).toEqual([
      'crop, stretched, sub-pixel box',
      'cover overflowing',
    ]);
    console.log(
      `banded preparation: ${geometry.bands.map((b) => `${b.name}: ${b.steps} steps, ${b.differing} px differ (premultiplied up to ${b.levels})`).join('; ')}`,
    );
    for (const b of geometry.bands) {
      expect(b.steps, b.name).toBeGreaterThan(1);
      // A turned picture's own edge is anti-aliased differently under a band's clip: a few levels on a few
      // edge pixels (design/27 §7.5); every other band is the one pass byte for byte.
      if (b.name.startsWith('turned')) {
        expect(b.levels, b.name).toBeLessThanOrEqual(24);
        expect(b.differing, b.name).toBeLessThanOrEqual(2_000);
      } else expect(b.differing, b.name).toBe(0);
    }

    // The props job is never held up by the slide; the deadline holds, while the slide takes longer.
    expect(props.errors).toEqual([]);
    expect(props.failures).toEqual([]);
    console.log(
      `lanes: props ${props.runs.map((r) => r.propsMs.toFixed(1)).join(', ')} ms after sending (lead ${PROPS_LEAD_MS} ms); slide ${props.runs.map((r) => r.slideMs.toFixed(0)).join(', ')} ms; slide raster ${props.runs.map((r) => r.slide?.rasterMs).join(', ')} ms, longest slice ${props.runs.map((r) => r.slide?.longestMs).join(', ')} ms`,
    );
    for (const r of props.runs) {
      expect(r.propsFirst, `props sent ${r.offsetMs} ms after the slide`).toBe(true);
      // It waited (queue, turns) for at most the longest slice of the slide running meanwhile.
      expect(r.props!.waitMs!).toBeLessThanOrEqual(r.slide!.longestMs! + 5);
      expect(r.slide?.lane).toBe('interactive');
      expect(r.props?.lane).toBe('interactive');
    }
    const sorted = props.runs.map((r) => r.propsMs).sort((a, b) => a - b);
    expect(sorted[Math.floor(sorted.length / 2)]! - PROPS_LEAD_MS).toBeLessThanOrEqual(FRAME_MS);
    expect(Math.max(...props.runs.map((r) => r.slideMs - r.offsetMs))).toBeGreaterThan(
      PROPS_LEAD_MS + FRAME_MS,
    );
  }, 180_000);

  it('B1 pictures: a 1920 PNG at 3840 arrives 1920 wide with scale 2, opaque; at 1280 it arrives 1280x720, whole; a 4000x3000 PNG is refused undecoded', async () => {
    const esbuild = await loadEsbuild();
    const [worker, page] = await Promise.all([
      bundle(esbuild, 'asset.worker.ts'),
      bundle(esbuild, 'asset.lanes.page.test-util.ts'),
    ]);
    const { chromium } = await import('@playwright/test');
    const browser = await chromium.launch({ headless: true, executablePath });
    let runs: PictureRun[];
    try {
      const p = await browser.newPage();
      const errors: string[] = [];
      p.on('pageerror', (e) => errors.push(e.message));
      await p.route('https://lanes.test/**', (route) => {
        const url = new URL(route.request().url());
        if (url.pathname === '/asset.js')
          return route.fulfill({ contentType: 'text/javascript', body: worker });
        return route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' });
      });
      await p.goto('https://lanes.test/');
      await p.addScriptTag({ content: page });
      runs = await p.evaluate(
        (u) =>
          (window as unknown as { __lanes: { pictures(u: string): Promise<never> } }).__lanes.pictures(u),
        'https://lanes.test/asset.js',
      );
      expect(errors).toEqual([]);
    } finally {
      await browser.close();
    }
    const [k4, small, big] = runs;
    console.log(
      `B1 pictures: ${JSON.stringify(runs.map((r) => ({ w: r.window, report: r.report, content: r.content })))}`,
    );
    // 3840: the 1920 copy, upscaled when it composites; opaque from its RGB header.
    expect(k4!.report).toMatchObject({ t: 'picture', key: 'pic|b1-quad-1920', outcome: 'delivered' });
    expect(k4!.content).toEqual({ width: 1920, height: 1080, scale: 2, opaque: true, what: 'picture' });
    // 1280: decoded at the window's size (resized in the decode, never cropped): every quadrant where it belongs.
    expect(small!.report).toMatchObject({ outcome: 'delivered' });
    expect(small!.content).toEqual({ width: 1280, height: 720, opaque: true, what: 'picture' });
    const want = [
      [255, 0, 0],
      [0, 255, 0],
      [0, 0, 255],
      [255, 255, 0],
      [255, 0, 0],
      [0, 255, 0],
      [0, 0, 255],
      [255, 255, 0],
      [255, 0, 0],
      [0, 255, 0],
    ];
    expect(
      small!.pixels.map((p) =>
        p.slice(2).map((v, i) => Math.abs(v - want[small!.pixels.indexOf(p)]![i]!) <= 8),
      ),
    ).toEqual(want.map(() => [true, true, true]));
    // 4000x3000: refused from its header, never decoded, nothing sent to the renderer.
    expect(big!.report).toMatchObject({ outcome: 'refused' });
    expect(big!.report).not.toHaveProperty('decodeStartAt');
    expect(big!.content).toBeUndefined();
  }, 120_000);

  it('B1 stand-in: it waits for a font load sent before it, not for one sent after', async () => {
    const esbuild = await loadEsbuild();
    const [worker, page] = await Promise.all([
      bundle(esbuild, 'asset.worker.ts'),
      bundle(esbuild, 'asset.lanes.page.test-util.ts'),
    ]);
    const { chromium } = await import('@playwright/test');
    const browser = await chromium.launch({ headless: true, executablePath });
    // Each font file's hub read is held until the test releases it.
    const holds = new Map<string, () => void>();
    const held = (hash: string) => new Promise<void>((r) => holds.set(hash, r));
    const gates = { 'font-a': held('font-a'), 'font-b': held('font-b') } as Record<string, Promise<void>>;
    type Lanes = {
      fontGateStart(u: string): Promise<void>;
      fontGateStep(o: string[], h: string, k: string, ms: number): Promise<string[]>;
      fontGateWait(k: string): Promise<string[]>;
    };
    try {
      const p = await browser.newPage();
      const errors: string[] = [];
      p.on('pageerror', (e) => errors.push(e.message));
      await p.route('https://lanes.test/**', async (route) => {
        const url = new URL(route.request().url());
        if (url.pathname === '/asset.js')
          return route.fulfill({ contentType: 'text/javascript', body: worker });
        const font = /\/api\/v1\/files\/(font-[ab])/.exec(url.pathname)?.[1];
        if (font) {
          await gates[font];
          return route.fulfill({ status: 200, contentType: 'font/woff2', body: Buffer.from('not a font') });
        }
        return route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' });
      });
      await p.goto('https://lanes.test/');
      await p.addScriptTag({ content: page });
      const lanes = (fn: string, ...args: unknown[]) =>
        p.evaluate(
          ([f, a]) =>
            (window as unknown as Record<string, Record<string, (...x: unknown[]) => unknown>>).__lanes![f!]!(
              ...(a as unknown[]),
            ),
          [fn, args] as const,
        ) as Promise<string[]>;
      await lanes('fontGateStart' satisfies keyof Lanes, 'https://lanes.test/asset.js');
      // Fonts sent before it, their read held: the stand-in waits.
      expect(
        await lanes('fontGateStep' satisfies keyof Lanes, ['fonts', 'standIn'], 'font-a', 'si:a', 400),
      ).toEqual([]);
      holds.get('font-a')!();
      expect(await lanes('fontGateWait' satisfies keyof Lanes, 'si:a')).toEqual(['si:a:delivered']);
      // Fonts sent after it, held: it does not wait for them.
      expect(
        await lanes('fontGateStep' satisfies keyof Lanes, ['standIn', 'fonts'], 'font-b', 'si:b', 0),
      ).toBeDefined();
      expect(await lanes('fontGateWait' satisfies keyof Lanes, 'si:b')).toEqual([
        'si:a:delivered',
        'si:b:delivered',
      ]);
      expect(errors).toEqual([]);
    } finally {
      for (const r of holds.values()) r();
      await browser.close();
    }
  }, 120_000);

  it('d/svc deepen1 (JUMP_STANDIN_ON): a jump to a cold slide posts its stand-in first, then the full copy as a fading refresh (?jump=standin, test mode); the build (off in 0.16.0) and ?jump=whole post one whole copy', async () => {
    const esbuild = await loadEsbuild();
    const [worker, page] = await Promise.all([
      bundle(esbuild, 'asset.worker.ts'),
      bundle(esbuild, 'asset.lanes.page.test-util.ts'),
    ]);
    const { chromium } = await import('@playwright/test');
    const browser = await chromium.launch({ headless: true, executablePath });
    const runs: { arrivals: JumpArrival[]; errors: string[] }[] = [];
    try {
      const p = await browser.newPage();
      const errors: string[] = [];
      p.on('pageerror', (e) => errors.push(e.message));
      await p.route('https://lanes.test/**', (route) => {
        const url = new URL(route.request().url());
        if (url.pathname === '/asset.js')
          return route.fulfill({ contentType: 'text/javascript', body: worker });
        return route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' });
      });
      await p.goto('https://lanes.test/');
      await p.addScriptTag({ content: page });
      for (const jump of ['standin', undefined, 'whole'] as const)
        runs.push(
          await p.evaluate(
            ([u, j]) =>
              (
                window as unknown as {
                  __lanes: { jump(u: string, j?: 'whole' | 'standin'): Promise<never> };
                }
              ).__lanes.jump(u, j ?? undefined),
            ['https://lanes.test/asset.js', jump ?? null] as const,
          ),
        );
      expect(errors).toEqual([]);
    } finally {
      await browser.close();
    }
    const [on, build, whole] = runs;
    console.log(
      `jump stand-in: ?jump=standin ${JSON.stringify(on)}; build ${JSON.stringify(build)}; ?jump=whole ${JSON.stringify(whole)}`,
    );
    expect(on!.errors).toEqual([]);
    expect(build!.errors).toEqual([]);
    expect(whole!.errors).toEqual([]);
    // On: the stand-in (live, not a refresh) reaches the render port first, then the full copy, which fades in.
    expect(on!.arrivals.length).toBeGreaterThanOrEqual(2);
    expect(on!.arrivals[0]).toMatchObject({ refresh: false, role: 'live' });
    const full = on!.arrivals.slice(1).find((a) => a.refresh);
    expect(full, 'the full copy follows as a refresh').toBeDefined();
    expect(full!.fadeMs).toBeGreaterThan(0);
    expect(full!.atMs).toBeGreaterThan(on!.arrivals[0]!.atMs);
    // The build (JUMP_STANDIN_ON off in 0.16.0, owner "wait") and ?jump=whole: one whole copy, no refresh (0.15.0).
    expect(build!.arrivals.map((a) => a.refresh)).toEqual([false]);
    expect(whole!.arrivals.map((a) => a.refresh)).toEqual([false]);
  }, 180_000);
});
