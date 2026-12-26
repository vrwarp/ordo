import {
  type APIRequestContext,
  type BrowserContext,
  type CDPSession,
  expect,
  type Page,
  test,
} from '@playwright/test';
import { SONG, fixtures, uploadMedia, waitCacheReady } from './helpers.ts';
import { HubProcess } from './hubproc.ts';
import { busOf, expectCue, go, hubApi, hubLive, launchOutputs, liveService, login } from './linkhelpers.ts';
import { inflateSync } from 'node:zlib';
import { PNG } from './png.ts';
import { portOf } from './ports.ts';

/**
 * Chaos for the operator window (design/25, phase C): the core worker dies mid-service (in hub mode, while
 * the operator is the fallback authority, and during the hand-back), the main thread blocks, the hub dies,
 * the session expires. The audience screens must not notice; no command may be lost.
 *
 * Every fault that the audience could see is watched on the output for the whole fault window (review
 * 2026-11-04 item 7): the cue the window says it holds and its bus are sampled every 100 ms by a timer
 * inside the output page (so the cadence does not depend on the test runner: a max gap of 600 ms is
 * asserted, with the first sample at the fault), and the test pixel (the cue on screen) plus a pixel of the
 * picture are a second, lower-rate series from CDP captures (as fast as the machine allows, 100 ms to
 * seconds each under load), from the fault until recovery plus 500 ms.
 *
 * Each test owns a hub on its own port and the specs share the machine's CPU with CDP captures, so the file
 * is serial: not safe to run in parallel with itself or with the other chaos specs on the same ports.
 *
 * One hub port per test: e2e/ports.ts row 'chaos-operator'.
 */
test.describe.configure({ mode: 'serial' });

type Hooks = {
  __ordo: {
    live(): {
      seq: number;
      live?: number;
      authority: string;
      hubConnected: boolean;
      hubRefused?: string;
      reconcile: string | null;
      recovering: boolean;
      generation?: number;
      endpoints: Record<string, { active: string; port: boolean; relay: boolean; ready: boolean }>;
      offers: Record<string, number>;
      mainThreadStallMaxMs?: number;
      unacknowledged: number;
    };
    onLive(fn: () => void): () => void;
    chaos: {
      killWorker(name: string): boolean;
      blockMain(ms: number): void;
      workerDispatch(action: { id: string }, delayMs: number): void;
      kickHub(): void;
    };
  };
};

function opUrl(port: number): string {
  return `http://op.localhost:${port}`;
}

/** Turn on the operator's test hooks before any page script runs. */
async function testMode(page: Page): Promise<void> {
  await page.addInitScript(() => {
    try {
      localStorage.setItem('ordo.test', '1');
    } catch {
      /* not an operator origin */
    }
  });
}

function opLive(page: Page) {
  return page.evaluate(() => (window as unknown as Hooks).__ordo.live());
}

/** The output's own view of its fallback-bus carrier ('port' or 'window'), when it reports one. */
async function outputTransport(p: Page): Promise<string | undefined> {
  return p.evaluate(
    () => (window as unknown as { __ordo: { state(): { transport?: string } } }).__ordo.state().transport,
  );
}

// ---------------------------------------------------------------- the audience screen, sampled

type Rgb = { r: number; g: number; b: number };
/** A sample taken inside the output page: the cue it holds and its bus, `t` ms after the watch began. */
type CueSample = { t: number; shown: number | null; bus: string };
/** A CDP capture: the test pixel (decoded to a cue) and the picture pixel. */
type PixelSample = { t: number; cue: number | null; px: Rgb };
type ChaosWindow = Window & { __chaos?: CueSample[]; __chaosTimer?: number; __chaosT0?: number };

async function pixel(p: Page, x: number, y: number): Promise<Rgb> {
  return PNG.firstPixel(await p.screenshot({ clip: { x, y, width: 1, height: 1 } }));
}

/** Decode an 8-bit RGB(A) PNG screenshot (all five scanline filters) and read the pixel at (x, y). */
function pngPixels(buf: Buffer): (x: number, y: number) => Rgb {
  let off = 8;
  let width = 0;
  let height = 0;
  let colorType = 6;
  const idat: Buffer[] = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      colorType = data[9]!;
    } else if (type === 'IDAT') idat.push(data);
    off += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const out = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)]!;
    const src = y * (stride + 1) + 1;
    const row = y * stride;
    for (let i = 0; i < stride; i++) {
      const v = raw[src + i]!;
      const a = i >= bpp ? out[row + i - bpp]! : 0;
      const b = y > 0 ? out[row - stride + i]! : 0;
      const c = i >= bpp && y > 0 ? out[row - stride + i - bpp]! : 0;
      let pred = 0;
      if (f === 1) pred = a;
      else if (f === 2) pred = b;
      else if (f === 3) pred = (a + b) >> 1;
      else if (f === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[row + i] = (v + pred) & 255;
    }
  }
  return (x, y) => {
    const i = y * stride + x * bpp;
    return { r: out[i]!, g: out[i + 1]!, b: out[i + 2]! };
  };
}

const cdps = new WeakMap<Page, Promise<CDPSession>>();

/**
 * One capture for both points: the test pixel at (0,0) and the picture pixel at (x, y). A raw CDP capture
 * of the compositor surface: Playwright's screenshot waits and restyles (caret, fonts) and takes 300 to
 * 800 ms here, too slow to sample every 100 ms.
 */
async function twoPixels(p: Page, x: number, y: number): Promise<[Rgb, Rgb]> {
  let s = cdps.get(p);
  if (!s) {
    s = p.context().newCDPSession(p);
    cdps.set(p, s);
  }
  const r = (await (
    await s
  ).send('Page.captureScreenshot', {
    format: 'png',
    clip: { x: 0, y: 0, width: x + 1, height: y + 1, scale: 1 },
    optimizeForSpeed: true,
  })) as { data: string };
  const at = pngPixels(Buffer.from(r.data, 'base64'));
  return [at(0, 0), at(x, y)];
}
/** The cue in the test pixel (r = cue & 255, g = cue >> 8, b = 255), null when the pixel is not a marker. */
const markerCue = (px: Rgb): number | null => (px.b < 200 ? null : px.r + (px.g << 8));
const dist = (a: Rgb, b: Rgb) => Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b);

/** A point near the top of the 16:9 picture: the navy background, away from the lyric. */
async function pictureXY(p: Page): Promise<[number, number]> {
  return p.evaluate(() => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const pw = Math.min(w, (h * 16) / 9);
    const ph = (pw * 9) / 16;
    return [Math.floor(w / 2), Math.floor((h - ph) / 2 + ph * 0.06)] as [number, number];
  });
}

async function outState(p: Page): Promise<{ shown: number | null; bus: string }> {
  return p.evaluate(() => {
    const s = (
      window as unknown as { __ordo: { state(): { held: { live: string }[]; bus: string } } }
    ).__ordo.state();
    const m = /^sl\|[^|]*\|[^|]*\|(\d+)\|/.exec(s.held[1]?.live ?? '');
    return { shown: m ? Number(m[1]) : null, bus: s.bus };
  });
}

/**
 * Watches one output until stopped. Two series:
 * - cues: a 100 ms timer in the output page records the cue the window holds (the renderer's held live
 *   slide, what `shownSlideCue` reads) and its bus into `window.__chaos`, read out at the end; its first
 *   sample is taken synchronously when the watch starts;
 * - pixels: CDP captures of the test pixel and a picture pixel from Node, as fast as they return.
 * The output is brought to the front (headless Chromium pauses rAF in hidden pages); key presses still
 * reach the operator page.
 */
class ScreenWatch {
  readonly pixels: PixelSample[] = [];
  cues: CueSample[] = [];
  readonly pre: { cue: number; px: Rgb };
  private running = true;
  private loop?: Promise<void>;
  private t0 = 0;
  /** Epoch of the in-page series' origin (before the test injects the fault). */
  private pageT0 = 0;

  private o: Page;
  private xy: [number, number];
  private constructor(o: Page, xy: [number, number], pre: { cue: number; px: Rgb }) {
    this.o = o;
    this.xy = xy;
    this.pre = pre;
  }

  static async start(o: Page): Promise<ScreenWatch> {
    await o.bringToFront();
    await o.waitForTimeout(300);
    const xy = await pictureXY(o);
    const [mark, px] = await twoPixels(o, ...xy);
    const cue = markerCue(mark);
    // The decoder agrees with the single-pixel reader.
    expect(markerCue(await pixel(o, 0, 0))).toBe(cue);
    expect(cue, 'the test pixel shows a cue before the fault').not.toBeNull();
    expect(px.r + px.g + px.b, 'the picture is not black before the fault').toBeGreaterThan(30);
    const w = new ScreenWatch(o, xy, { cue: cue!, px });
    // The in-page sampler: `t` is the page's own clock relative to the first sample (same machine, so it
    // lines up with Node's within a few ms). It returns that epoch, taken before the first sample.
    w.pageT0 = await o.evaluate(() => {
      const w = window as unknown as ChaosWindow & {
        __ordo: { state(): { held: { live: string }[]; bus: string } };
      };
      clearInterval(w.__chaosTimer);
      w.__chaos = [];
      w.__chaosT0 = Date.now();
      const read = () => {
        try {
          const st = w.__ordo.state();
          const m = /^sl\|[^|]*\|[^|]*\|(\d+)\|/.exec(st.held[1]?.live ?? '');
          w.__chaos!.push({ t: Date.now() - w.__chaosT0!, shown: m ? Number(m[1]) : null, bus: st.bus });
        } catch (e) {
          w.__chaos!.push({ t: Date.now() - w.__chaosT0!, shown: null, bus: `error ${e}` });
        }
      };
      read();
      w.__chaosTimer = window.setInterval(read, 100);
      return w.__chaosT0;
    });
    w.t0 = Date.now();
    w.loop = w.run();
    return w;
  }

  private async run(): Promise<void> {
    while (this.running) {
      const t = Date.now() - this.t0;
      try {
        const [mark, px] = await twoPixels(this.o, ...this.xy);
        this.pixels.push({ t, cue: markerCue(mark), px });
      } catch (e) {
        this.pixels.push({ t, cue: null, px: { r: 0, g: 0, b: 0 } });
        console.log(`pixel capture failed at ${t} ms: ${e}`);
      }
      const wait = 100 - (Date.now() - this.t0 - t);
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    }
  }

  /** Stop once the in-page series reaches `endAt` (epoch ms; default now) and read it out. */
  async stop(endAt = Date.now()): Promise<void> {
    const left = endAt + 150 - Date.now();
    if (left > 0) await new Promise((r) => setTimeout(r, left));
    this.running = false;
    await this.loop;
    this.cues = await this.o.evaluate(() => {
      const w = window as unknown as ChaosWindow;
      clearInterval(w.__chaosTimer);
      return w.__chaos ?? [];
    });
  }

  timeline(): string {
    const rows = [
      ...this.cues.map((x) => ({ t: x.t, s: `${x.t}ms held cue=${x.shown} bus=${x.bus}` })),
      ...this.pixels.map((x) => ({
        t: x.t,
        s: `${x.t}ms pixel cue=${x.cue} px=${x.px.r},${x.px.g},${x.px.b}`,
      })),
    ].sort((a, b) => a.t - b.t);
    return rows.map((r) => r.s).join('\n');
  }

  /**
   * Every cue sample (in-page, every 100 ms with no gap over 600 ms, from the fault to the end) holds a
   * cue from `cues` (in order: the screen may only move forward through the list, as a GO pressed during
   * the fault lands) on a bus from `buses`; every pixel capture shows a cue from the list on the test
   * pixel and the pre-fault picture pixel (never black, never a fade).
   */
  assertHeld(label: string, cues: number[], buses: string[]): void {
    const tl = this.timeline();
    const gap = (ts: number[]) => ts.reduce((g, t, i) => (i ? Math.max(g, t - ts[i - 1]!) : g), 0);
    const spanMs = Date.now() - this.t0;
    const cueGap = gap(this.cues.map((c) => c.t));
    const pxGap = gap([0, ...this.pixels.map((p) => p.t)]);
    console.log(
      `${label}: ${this.cues.length} cue samples (max gap ${cueGap} ms) and ${this.pixels.length} pixel captures ` +
        `(max gap ${pxGap} ms) over ${this.cues.at(-1)?.t ?? 0} ms, cues ${cues.join('→')}`,
    );
    expect(this.cues.length, `${label}: too few cue samples\n${tl}`).toBeGreaterThan(3);
    // The first sample was taken before `start()` returned, that is before the fault was injected.
    expect(this.pageT0 + this.cues[0]!.t, `${label}: cue sampling started late`).toBeLessThanOrEqual(this.t0);
    expect(cueGap, `${label}: cue sampling gap\n${tl}`).toBeLessThan(600);
    expect(this.cues.at(-1)!.t, `${label}: cue sampling ended early`).toBeGreaterThan(spanMs - 2000);
    expect(this.pixels.length, `${label}: no pixel capture\n${tl}`).toBeGreaterThan(0);
    const bad: string[] = [];
    let si = 0;
    for (const x of this.cues) {
      const s = x.shown === null ? -1 : cues.indexOf(x.shown, si);
      if (s < 0) bad.push(`${x.t}ms held cue ${x.shown}`);
      else si = s;
      if (!buses.includes(x.bus)) bad.push(`${x.t}ms bus ${x.bus}`);
    }
    let ci = 0;
    for (const x of this.pixels) {
      const c = x.cue === null ? -1 : cues.indexOf(x.cue, ci);
      if (c < 0) bad.push(`${x.t}ms test pixel cue ${x.cue}`);
      else ci = c;
      if (dist(x.px, this.pre.px) > 30 || x.px.r + x.px.g + x.px.b < 30)
        bad.push(`${x.t}ms picture ${x.px.r},${x.px.g},${x.px.b}`);
    }
    expect(
      bad,
      `${label}: the screen must hold cues ${cues.join('→')} on bus ${buses.join('/')}:\n${tl}`,
    ).toEqual([]);
  }
}

/** A live service whose song has a navy picture background (so "black" is never a legitimate frame). */
async function pictureService(a: APIRequestContext, maxHost: number): Promise<void> {
  const fx = fixtures();
  const bg = await uploadMedia(a, fx.png, 'image/png', true);
  const song = await (await a.post('import/songselect', { data: { text: SONG } })).json();
  const full = await (await a.get(`presentations/${song.id}`)).json();
  expect(
    (await a.put(`presentations/${song.id}`, { data: { ...full, backgroundMediaId: bg.id } })).ok(),
  ).toBe(true);
  const outs = (await (await a.get('settings/outputs')).json()) as { hostIndex: number; kind: string }[];
  const settings = outs.map((o) => ({ ...o, enabled: o.kind !== 'stage' && o.hostIndex <= maxHost }));
  expect((await a.put('settings/outputs', { data: settings })).ok()).toBe(true);
  const pl = await (
    await a.post('playlists', {
      data: { name: 'Chaos', items: [{ id: 'i1', kind: 'presentation', presentationId: song.id }] },
    })
  ).json();
  expect(
    (await a.post('live/events', { data: { id: 'gl', event: { k: 'goLive', playlistId: pl.id } } })).ok(),
  ).toBe(true);
}

/**
 * Launch one output from the operator and reload it with the test pixel (`?test=1`) and Canvas 2D (this
 * container's software WebGPU loses its device at start-up). The opener stays, so the window asks the
 * operator for a fresh bus port.
 */
async function launchWatchedOutput(page: Page, context: BrowserContext): Promise<Page> {
  const [o] = await launchOutputs(page, context, 1);
  await o!.goto(`${o!.url()}&test=1&renderer=2d`);
  await waitCacheReady(o!);
  await expect
    .poll(async () => Object.values((await opLive(page)).endpoints).some((e) => e.port && e.ready), {
      timeout: 15_000,
    })
    .toBe(true);
  return o!;
}

/** Wait until `cond` holds, polling every 100 ms (for loops that run beside a ScreenWatch). */
async function until(cond: () => Promise<boolean>, timeoutMs: number, what: string): Promise<number> {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (await cond().catch(() => false)) return Date.now();
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`timed out after ${timeoutMs} ms waiting for ${what}`);
}

// ---------------------------------------------------------------- specs

test('the core worker dies mid-service: the screen holds, GO works within ~3 s and no command is lost', async ({
  context,
  page,
}) => {
  test.setTimeout(120_000);
  const PORT = portOf('chaos-operator', 0);
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const a = await hubApi(PORT);
    await pictureService(a, 1);
    await testMode(page);
    await login(page, opUrl(PORT));
    const o = await launchWatchedOutput(page, context);
    await go(page);
    await expectCue([o], 0);
    await expect.poll(() => hubLive(a)).toBe(0);
    const before = await opLive(page);

    // Kill the core and press GO at once: the key lands in the outbox, not in the dead worker. The screen
    // is watched from before the kill.
    const watch = await ScreenWatch.start(o);
    const t0 = Date.now();
    expect(await page.evaluate(() => (window as unknown as Hooks).__ordo.chaos.killWorker('core'))).toBe(
      true,
    );
    await page.keyboard.press('Space');
    let sawRecovering = false;
    let hubAt = 0;
    const doneAt = await until(
      async () => {
        const l = await opLive(page);
        sawRecovering ||= l.recovering;
        if (!hubAt && (await hubLive(a)) === 1) hubAt = Date.now();
        return !!hubAt && !l.recovering && l.generation === (before.generation ?? 0) + 1;
      },
      15_000,
      'the restarted core and the GO at the hub',
    );
    await watch.stop(doneAt + 500);
    const recoveredMs = hubAt - t0;
    console.log(`core killed: the pending GO reached the hub after ${recoveredMs} ms`);
    // The supervisor declares the core dead after 1.5 s without heartbeats (checked every 250 ms); a new
    // core boots, reconnects and re-sends the outbox in a few hundred ms: 1.8 to 1.9 s measured here on a
    // loaded 4-core container, so 3 s leaves over a second of margin.
    expect(recoveredMs).toBeLessThan(3000);
    expect(sawRecovering, 'the UI showed "Recovering" while the core was down').toBe(true);
    // The screen held cue 0 until the GO landed, then cue 1, on the hub bus throughout.
    watch.assertHeld('core kill (hub mode)', [0, 1], ['hub']);
    await expectCue([o], 1);
    await expect(page.locator('[data-recovering]')).toBeHidden({ timeout: 5000 });
    // The worker acknowledges an action only after persisting it, so the outbox empties just after the hub
    // has applied the GO: wait for it rather than reading it at one instant.
    await expect.poll(async () => (await opLive(page)).unacknowledged, { timeout: 3000 }).toBe(0);

    // Exactly once: the hub is at cue 1, not 2 (the re-sent action kept its id).
    await page.waitForTimeout(1000);
    expect(await hubLive(a)).toBe(1);

    // GO keeps working through the new core, and the restarted core re-took a port to the output.
    await go(page);
    await expectCue([o], 2);
    await expect.poll(() => hubLive(a)).toBe(2);
    await expect
      .poll(async () => Object.values((await opLive(page)).endpoints).every((e) => e.port), {
        timeout: 10_000,
      })
      .toBe(true);
  } finally {
    hub.kill();
  }
});

test('a long main-thread block delays neither a Stream Deck GO nor the fallback heartbeat', async ({
  context,
  page,
}) => {
  test.setTimeout(120_000);
  const PORT = portOf('chaos-operator', 1);
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const a = await hubApi(PORT);
    await liveService(a, 1);
    await testMode(page);
    await login(page, opUrl(PORT));
    const outs = await launchOutputs(page, context, 1);
    await go(page);
    await expectCue(outs, 0);
    await expect.poll(() => hubLive(a)).toBe(0);

    // A GO from the surfaces path (dispatched inside the core worker 100 ms from now) while the main
    // thread is blocked for 2.5 s: the hub must see it long before the block ends.
    await page.bringToFront();
    const t0 = Date.now();
    const blocked = page.evaluate(() => {
      const o = (window as unknown as Hooks).__ordo;
      o.chaos.workerDispatch({ id: 'next' }, 100);
      o.chaos.blockMain(2500);
      return Date.now();
    });
    await expect.poll(() => hubLive(a), { timeout: 5000, intervals: [50] }).toBe(1);
    const seenAt = Date.now();
    const unblockedAt = await blocked;
    console.log(`GO during a 2.5 s main-thread block reached the hub after ${seenAt - t0} ms`);
    expect(seenAt).toBeLessThan(unblockedAt);
    expect(seenAt - t0).toBeLessThan(2000);
    // No "Recovering" flash after the block: the core never stopped (review item 29).
    const flashes: number[] = [];
    const end = Date.now() + 1500;
    while (Date.now() < end) {
      if ((await opLive(page)).recovering) flashes.push(Date.now() - unblockedAt);
      await page.waitForTimeout(50);
    }
    expect(flashes, '"Recovering" shown after a main-thread block with a healthy core').toEqual([]);
    await expectCue(outs, 1);
    await expect.poll(async () => (await opLive(page)).mainThreadStallMaxMs ?? 0).toBeGreaterThan(2000);

    // Hub gone: the operator becomes the authority over the port bus.
    hub.kill();
    await page.bringToFront();
    await expect(page.locator('body')).toContainText('running from this computer', { timeout: 25_000 });
    for (const p of outs) await expect.poll(() => busOf(p), { timeout: 15_000 }).toBe('fallback');

    // Block the operator's main thread for longer than the outputs' 5 s silence limit: the heartbeat comes
    // from the core worker over the port, so the outputs stay on the fallback bus.
    const longBlock = page.evaluate(() => (window as unknown as Hooks).__ordo.chaos.blockMain(7000));
    const buses: string[] = [];
    const deadline = Date.now() + 6500;
    while (Date.now() < deadline) {
      for (const p of outs) buses.push(await busOf(p));
      await new Promise((r) => setTimeout(r, 500));
    }
    await longBlock;
    expect(buses.every((b) => b === 'fallback')).toBe(true);

    // And a GO after the block still works through the fallback bus.
    await page.waitForTimeout(300);
    await go(page);
    await expectCue(outs, 2);
  } finally {
    hub.kill();
  }
});

test('ports are offered once in hub mode; with the hub dead GO reaches the outputs port to port', async ({
  context,
  page,
}) => {
  test.setTimeout(180_000);
  const PORT = portOf('chaos-operator', 2);
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const a = await hubApi(PORT);
    await liveService(a, 2);
    await testMode(page);
    await login(page, opUrl(PORT));
    const outs = await launchOutputs(page, context, 2);
    await go(page);
    await expectCue(outs, 0);

    // Hub mode for a minute: a proven port that is merely quiet is not re-offered (review item 16). The
    // initial offers are the launch's own (one, then retries at 1.5, 4 and 8 s in case it reached
    // about:blank) and one when the window's hub connection first comes up; after those, nothing.
    await expect
      .poll(async () => Object.values((await opLive(page)).endpoints).every((e) => e.port && e.ready), {
        timeout: 15_000,
      })
      .toBe(true);
    await page.waitForTimeout(10_000);
    const settled = (await opLive(page)).offers;
    await page.waitForTimeout(60_000);
    const later = (await opLive(page)).offers;
    console.log(`port offers per window: ${JSON.stringify(settled)} → after 60 s ${JSON.stringify(later)}`);
    expect(Object.keys(later)).toHaveLength(2);
    for (const [id, n] of Object.entries(later)) {
      expect(n, `offers to ${id} in total`).toBeLessThanOrEqual(5);
      expect(n, `re-offers to ${id} during 60 quiet seconds in hub mode`).toBe(settled[id]);
    }

    hub.kill();
    await page.bringToFront();
    await expect(page.locator('body')).toContainText('running from this computer', { timeout: 25_000 });
    await page.waitForTimeout(1000);
    await go(page);
    await expectCue(outs, 1);

    // The operator's core holds a direct port to every output and uses it.
    const eps = (await opLive(page)).endpoints;
    expect(Object.keys(eps)).toHaveLength(2);
    // A port is proven once the window answers on it; poll rather than read it at one instant.
    await expect
      .poll(
        async () =>
          Object.values((await opLive(page)).endpoints).every(
            (e) =>
              (e as { active?: string; ready?: boolean }).active === 'port' &&
              (e as { ready?: boolean }).ready,
          ),
        { timeout: 10_000 },
      )
      .toBe(true);
    for (const e of Object.values((await opLive(page)).endpoints))
      expect(e).toMatchObject({ active: 'port', port: true, ready: true });
    // The output side agrees, when it reports its carrier.
    for (const p of outs) {
      const t = await outputTransport(p);
      if (t !== undefined) expect(t).toBe('port');
    }
  } finally {
    hub.kill();
  }
});

test('the core dies while the operator is the fallback authority: it resumes the authority and the screen holds', async ({
  context,
  page,
}) => {
  test.setTimeout(120_000);
  const PORT = portOf('chaos-operator', 3);
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const a = await hubApi(PORT);
    await pictureService(a, 1);
    await testMode(page);
    await login(page, opUrl(PORT));
    const o = await launchWatchedOutput(page, context);
    await go(page);
    await expectCue([o], 0);

    hub.kill();
    await page.bringToFront();
    await expect(page.locator('body')).toContainText('running from this computer', { timeout: 25_000 });
    await expect.poll(() => busOf(o), { timeout: 15_000 }).toBe('fallback');
    const before = await opLive(page);
    expect(before.authority).toBe('fallback');

    // Kill the core and press GO: the restarted core takes the authority back at once (no second grace)
    // and applies the GO exactly once.
    const watch = await ScreenWatch.start(o);
    const t0 = Date.now();
    expect(await page.evaluate(() => (window as unknown as Hooks).__ordo.chaos.killWorker('core'))).toBe(
      true,
    );
    await page.keyboard.press('Space');
    const doneAt = await until(
      async () => {
        const l = await opLive(page);
        return (
          l.generation === (before.generation ?? 0) + 1 &&
          !l.recovering &&
          l.authority === 'fallback' &&
          (await outState(o)).shown === 1
        );
      },
      15_000,
      'the restarted core as the authority and the GO on screen',
    );
    console.log(`core killed in fallback: authority resumed and the GO shown after ${doneAt - t0} ms`);
    await watch.stop(doneAt + 500);
    watch.assertHeld('core kill (fallback authority)', [0, 1], ['fallback']);
    expect(doneAt - t0).toBeLessThan(5000);

    // Exactly once, and GO keeps working.
    await page.waitForTimeout(1000);
    expect((await outState(o)).shown).toBe(1);
    await go(page);
    await expectCue([o], 2);
    expect((await opLive(page)).authority).toBe('fallback');
  } finally {
    hub.kill();
  }
});

test('the core dies while handing the service back to the hub: the hub ends up with the operator state', async ({
  context,
  page,
}) => {
  test.setTimeout(150_000);
  const PORT = portOf('chaos-operator', 4);
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const a = await hubApi(PORT);
    await pictureService(a, 1);
    await testMode(page);
    await login(page, opUrl(PORT));
    const o = await launchWatchedOutput(page, context);
    await go(page);
    await expectCue([o], 0);

    hub.kill();
    await page.bringToFront();
    await expect(page.locator('body')).toContainText('running from this computer', { timeout: 25_000 });
    await expect.poll(() => busOf(o), { timeout: 15_000 }).toBe('fallback');
    await go(page);
    await expectCue([o], 1);
    const before = await opLive(page);

    const watch = await ScreenWatch.start(o);
    // Kill the core the moment it starts the hand-back (hub connected while still the authority). O69: the
    // probe is armed before the hub starts and checks every live state the page receives (onLive), not a
    // 2 ms sample: the core can reconnect on its own backoff while the hub starts, and the hand-back's
    // states (awaitState, adopting) can last only a few ms before the hub is the authority.
    await page.evaluate(() => {
      const w = window as unknown as Hooks & { __handBack?: Promise<string> };
      const o = w.__ordo;
      w.__handBack = new Promise<string>((resolve) => {
        let done = false;
        let off = () => {};
        const end = (phase: string) => {
          done = true;
          off();
          clearTimeout(timer);
          resolve(phase);
        };
        const check = () => {
          if (done) return;
          const l = o.live();
          if (l.authority === 'fallback' && (l.reconcile || l.hubConnected)) {
            end(l.reconcile ?? 'connected');
            o.chaos.killWorker('core');
          } else if (l.authority !== 'fallback') end(`missed (authority ${l.authority})`);
        };
        const timer = setTimeout(() => {
          if (!done) end(`missed (authority ${o.live().authority})`);
        }, 30_000);
        off = o.onLive(check);
        check();
      });
    });
    await hub.start();
    await page.evaluate(() => (window as unknown as Hooks).__ordo.chaos.kickHub());
    const phase = await page.evaluate(
      () => (window as unknown as { __handBack: Promise<string> }).__handBack,
    );
    console.log(`core killed during the hand-back, phase: ${phase}`);
    expect(phase).not.toMatch(/missed/);
    const a2 = await hubApi(PORT);
    const doneAt = await until(
      async () => {
        const l = await opLive(page);
        return (
          l.generation === (before.generation ?? 0) + 1 &&
          !l.recovering &&
          l.authority === 'hub' &&
          l.hubConnected &&
          (await hubLive(a2)) === 1 &&
          (await outState(o)).bus === 'hub'
        );
      },
      30_000,
      'the hand-back by the restarted core',
    );
    await watch.stop(doneAt + 500);
    watch.assertHeld('core kill during the hand-back', [1], ['fallback', 'hub']);

    // Exactly once on the hub, and GO goes through the hub again.
    expect(await hubLive(a2)).toBe(1);
    await go(page);
    await expect.poll(() => hubLive(a2)).toBe(2);
    await expectCue([o], 2);
  } finally {
    hub.kill();
  }
});

test('an expired session is not a hub loss: the outputs stay on the hub and the operator signs in again', async ({
  context,
  page,
}) => {
  test.setTimeout(120_000);
  const PORT = portOf('chaos-operator', 5);
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const a = await hubApi(PORT);
    await pictureService(a, 1);
    await testMode(page);
    await login(page, opUrl(PORT));
    const o = await launchWatchedOutput(page, context);
    await go(page);
    await expectCue([o], 0);
    await expect.poll(() => hubLive(a)).toBe(0);

    // The session is gone (cookies cleared; the outputs authenticate with their tokens) and the hub
    // restarts, so the operator's socket must sign in again and is refused.
    await context.clearCookies();
    const watch = await ScreenWatch.start(o);
    hub.kill();
    await hub.start();
    const upAt = Date.now();
    await page.evaluate(() => (window as unknown as Hooks).__ordo.chaos.kickHub());
    await expect(page.locator('[data-session-expired]')).toBeVisible({ timeout: 10_000 });
    console.log(`sign-in view shown ${Date.now() - upAt} ms after the hub came back`);

    // Well past the 5 s fallback grace: the operator never becomes the authority, never says the hub is
    // lost, and does not toast every reconnect attempt.
    const authorities = new Set<string>();
    while (Date.now() - upAt < 9000) {
      const l = await opLive(page);
      authorities.add(l.authority);
      expect(l.hubRefused).toBe('unauthorized');
      await page.waitForTimeout(250);
    }
    await watch.stop();
    expect([...authorities]).toEqual(['hub']);
    await expect(page.locator('body')).not.toContainText('running from this computer');
    await expect(page.locator('.toast', { hasText: 'Hub closed the connection' })).toHaveCount(0);
    // 'none' while the hub restarts (the output holds its frame, off any bus); never 'fallback'.
    watch.assertHeld('session expiry', [0], ['hub', 'none']);
    expect(await hubLive(a)).toBe(0);

    // Sign in over the running operator: it rejoins the hub as its client and GO works again.
    const overlay = page.locator('[data-session-expired]');
    await overlay.locator('input.pin').fill('246810');
    await overlay.getByRole('button', { name: 'OK' }).click();
    await expect(overlay).toBeHidden({ timeout: 10_000 });
    await expect.poll(async () => (await opLive(page)).hubConnected, { timeout: 10_000 }).toBe(true);
    const l = await opLive(page);
    expect(l.authority).toBe('hub');
    expect(l.hubRefused).toBeUndefined();
    expect(await busOf(o)).toBe('hub');
    const a2 = await hubApi(PORT);
    await go(page);
    await expect.poll(() => hubLive(a2)).toBe(1);
    await expectCue([o], 1);
  } finally {
    hub.kill();
  }
});

test('a session refusal while the operator is the fallback authority: the keys keep driving the outputs; signing in hands back', async ({
  context,
  page,
}) => {
  test.setTimeout(150_000);
  const PORT = portOf('chaos-operator', 6);
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const a = await hubApi(PORT);
    await pictureService(a, 1);
    await testMode(page);
    await login(page, opUrl(PORT));
    const o = await launchWatchedOutput(page, context);
    await go(page);
    await expectCue([o], 0);
    await expect.poll(() => hubLive(a)).toBe(0);

    // The hub dies and this PC takes over.
    hub.kill();
    await page.bringToFront();
    await expect(page.locator('body')).toContainText('running from this computer', { timeout: 25_000 });
    await expect.poll(() => busOf(o), { timeout: 15_000 }).toBe('fallback');
    expect((await opLive(page)).authority).toBe('fallback');

    // The hub comes back, but this operator's session is gone meanwhile: the socket is refused. The
    // operator stays the authority (the hub's state is older) and the outputs stay on the fallback bus.
    await context.clearCookies();
    const watch = await ScreenWatch.start(o);
    await hub.start();
    const upAt = Date.now();
    await page.evaluate(() => (window as unknown as Hooks).__ordo.chaos.kickHub());
    await expect.poll(async () => (await opLive(page)).hubRefused, { timeout: 15_000 }).toBe('unauthorized');
    const overlay = page.locator('[data-session-expired]');
    await expect(overlay).toBeVisible({ timeout: 10_000 });
    console.log(`refused while fallback: sign-in card shown ${Date.now() - upAt} ms after the hub came back`);
    // The UI says where the service runs, not "the screens stay on the hub" (review 3, O1).
    await expect(overlay).toHaveAttribute('data-session-expired-mode', 'fallback');
    await expect(page.locator('.topbar')).toContainText(
      'Running from this computer: session ended; sign in to hand back to the hub',
    );
    await expect(overlay).toContainText('running from this computer');
    await expect(page.locator('body')).not.toContainText('stay on the hub');
    await expect(page.locator('body')).not.toContainText('from the hub.');

    // GO from the keyboard, before signing in, reaches the outputs over the fallback bus; the hub stays
    // at its older state and the operator never drops the authority.
    await page.bringToFront();
    await page.keyboard.press('Space');
    await expect.poll(async () => (await outState(o)).shown, { timeout: 5000 }).toBe(1);
    expect(await busOf(o)).toBe('fallback');
    const authorities = new Set<string>();
    const until2 = Date.now() + 3000;
    while (Date.now() < until2) {
      const l = await opLive(page);
      authorities.add(l.authority);
      expect(l.hubRefused).toBe('unauthorized');
      await page.waitForTimeout(250);
    }
    expect([...authorities]).toEqual(['fallback']);
    expect(await hubLive(a)).toBe(0);
    await expect(page.locator('.toast', { hasText: 'Hub closed the connection' })).toHaveCount(0);

    // Sign in between songs: the hub accepts the socket, the operator hands its state over and the outputs
    // go back to the hub bus; the screen never moved back to the hub's older cue.
    await overlay.locator('input.pin').fill('246810');
    await overlay.getByRole('button', { name: 'OK' }).click();
    await expect(overlay).toBeHidden({ timeout: 10_000 });
    const a2 = await hubApi(PORT);
    const doneAt = await until(
      async () => {
        const l = await opLive(page);
        return (
          l.authority === 'hub' &&
          l.hubConnected &&
          !l.hubRefused &&
          (await hubLive(a2)) === 1 &&
          (await outState(o)).bus === 'hub'
        );
      },
      30_000,
      'the hand-back after signing in',
    );
    await watch.stop(doneAt + 500);
    watch.assertHeld('session refusal while fallback', [0, 1], ['fallback', 'hub']);
    await expect(page.locator('.topbar')).not.toContainText('session ended');

    // Exactly once on the hub, and GO goes through the hub again.
    expect(await hubLive(a2)).toBe(1);
    await go(page);
    await expect.poll(() => hubLive(a2)).toBe(2);
    await expectCue([o], 2);
  } finally {
    hub.kill();
  }
});

// ---------------------------------------------------------------- after a hand-back, the hub goes silent

/** One sample of the operator's own view (`__ordo.live()`), taken in the page every 20 ms. */
type OpSample = {
  t: number;
  seq: number;
  live?: number;
  authority: string;
  hubConnected: boolean;
  reconcile: string | null;
  conflict: boolean;
  generation?: number;
  recovering: boolean;
};
type OpWindow = Window & { __op?: OpSample[]; __opTimer?: number };

async function startOpSampler(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as OpWindow & {
      __ordo: {
        live(): Omit<OpSample, 't'> & { conflict?: boolean };
      };
    };
    clearInterval(w.__opTimer);
    w.__op = [];
    const t0 = Date.now();
    const read = () => {
      const l = w.__ordo.live();
      w.__op!.push({
        t: Date.now() - t0,
        seq: l.seq,
        live: l.live,
        authority: l.authority,
        hubConnected: l.hubConnected,
        reconcile: l.reconcile,
        conflict: !!l.conflict,
        generation: l.generation,
        recovering: l.recovering,
      });
    };
    read();
    w.__opTimer = window.setInterval(read, 20);
  });
}

async function stopOpSampler(page: Page): Promise<OpSample[]> {
  return page.evaluate(() => {
    const w = window as unknown as OpWindow;
    clearInterval(w.__opTimer);
    return w.__op ?? [];
  });
}

/** The samples as runs of the same view (start time and count), for the log. */
function opRuns(samples: OpSample[]): string {
  const rows: string[] = [];
  let last = '';
  let n = 0;
  let start = 0;
  const flush = () => {
    if (n) rows.push(`${start}ms x${n} ${last}`);
  };
  for (const s of samples) {
    const k = `seq=${s.seq} live=${s.live} ${s.authority}${s.hubConnected ? ' connected' : ''}${
      s.reconcile ? ` ${s.reconcile}` : ''
    }${s.conflict ? ' CONFLICT' : ''} gen=${s.generation}${s.recovering ? ' recovering' : ''}`;
    if (k !== last) {
      flush();
      last = k;
      n = 0;
      start = s.t;
    }
    n++;
  }
  flush();
  return rows.join('\n');
}

for (const variant of ['silent hub', 'core killed after the hand-back'] as const) {
  test(`after a hand-back, ${variant}: the operator never shows an older cue and one GO lands once`, async ({
    context,
    page,
  }) => {
    test.setTimeout(180_000);
    const PORT = portOf('chaos-operator', variant === 'silent hub' ? 7 : 8);
    const hub = HubProcess.fresh(PORT);
    await hub.start();
    try {
      const a = await hubApi(PORT);
      await pictureService(a, 1);
      await testMode(page);
      await login(page, opUrl(PORT));
      const o = await launchWatchedOutput(page, context);
      await go(page);
      await expectCue([o], 0);
      await expect.poll(() => hubLive(a)).toBe(0);

      // The hub dies; this PC takes over and GO moves the outputs to cue 1.
      hub.kill();
      await page.bringToFront();
      await expect(page.locator('body')).toContainText('running from this computer', { timeout: 25_000 });
      await expect.poll(() => busOf(o), { timeout: 15_000 }).toBe('fallback');
      await go(page);
      await expectCue([o], 1);
      expect((await opLive(page)).live).toBe(1);
      await startOpSampler(page);
      const watch = await ScreenWatch.start(o);
      const t0 = Date.now();

      // The hub returns and adopts cue 1 (the hand-back).
      await hub.start();
      await page.evaluate(() => (window as unknown as Hooks).__ordo.chaos.kickHub());
      const a2 = await hubApi(PORT);
      const backAt = await until(
        async () => {
          const l = await opLive(page);
          return l.authority === 'hub' && l.hubConnected && (await hubLive(a2)) === 1;
        },
        30_000,
        'the hand-back',
      );
      const gen0 = (await opLive(page)).generation ?? 0;
      if (variant === 'core killed after the hand-back')
        expect(await page.evaluate(() => (window as unknown as Hooks).__ordo.chaos.killWorker('core'))).toBe(
          true,
        );
      // One GO, and at once the whole hub goes silent (frozen: no pong, no delta, no close), past the
      // operator's liveness (9 s) and its 5 s grace: the operator becomes the authority a second time.
      await page.keyboard.press('Space');
      const pressAt = Date.now();
      hub.freeze();
      const fallbackAt = await until(
        async () => (await opLive(page)).authority === 'fallback',
        30_000,
        'the second fallback',
      );
      await page.waitForTimeout(1500);
      hub.thaw();
      const thawAt = Date.now();
      const doneAt = await until(
        async () => {
          const l = await opLive(page);
          const out = await outState(o);
          return (
            l.authority === 'hub' &&
            l.hubConnected &&
            (await hubLive(a2)) === 2 &&
            out.bus === 'hub' &&
            out.shown === 2
          );
        },
        45_000,
        'the second hand-back with the GO applied once',
      );
      await watch.stop(doneAt + 500);
      const samples = await stopOpSampler(page);
      console.log(
        `${variant}: hand-back ${backAt - t0} ms, press ${pressAt - t0} ms, second fallback ${
          fallbackAt - t0
        } ms, thaw ${thawAt - t0} ms, done ${doneAt - t0} ms (page clock starts with the sampler)\n${opRuns(
          samples,
        )}`,
      );
      const diag = await page.evaluate(() => {
        const o = (window as unknown as { __ordo?: { logs?: () => unknown[] } }).__ordo;
        return o?.logs?.().slice(-40);
      });
      console.log(`operator log: ${JSON.stringify(diag)}`);

      // The GO landed exactly once: the hub at 2 and staying there.
      const stayUntil = Date.now() + 1500;
      while (Date.now() < stayUntil) {
        expect(await hubLive(a2)).toBe(2);
        await page.waitForTimeout(150);
      }
      // The outputs went 1 then 2, never back to 0 and never black.
      watch.assertHeld(variant, [1, 2], ['fallback', 'hub', 'none']);
      // The operator's own view: never below cue 1, its seq never going back, no conflict dialog.
      const bad: string[] = [];
      let prevSeq = 0;
      for (const s of samples) {
        if (s.live === undefined || s.live < 1) bad.push(`${s.t}ms live ${s.live}`);
        if (s.seq < prevSeq) bad.push(`${s.t}ms seq ${s.seq} after ${prevSeq}`);
        prevSeq = Math.max(prevSeq, s.seq);
        if (s.conflict) bad.push(`${s.t}ms conflict dialog`);
      }
      expect(bad, opRuns(samples)).toEqual([]);
      if (variant === 'core killed after the hand-back')
        expect((await opLive(page)).generation).toBeGreaterThan(gen0);
    } finally {
      hub.kill();
    }
  });
}

/**
 * d/svc item 8c (design/23 "Not covered end to end"): the operator's IndexedDB is slow (every database open answers
 * 1.5 s late; an init script, test-only), then failing (every open errors). The operator still opens, GO reaches the
 * hub and the screen, and no command is lost.
 */
for (const [i, mode] of [
  [7, 'slow'],
  [8, 'failing'],
] as const)
  test(`${mode} IndexedDB on the operator: it opens, GO works and no command is lost`, async ({
    context,
    page,
  }) => {
    test.setTimeout(120_000);
    const PORT = portOf('chaos-operator', i);
    const hub = HubProcess.fresh(PORT);
    await hub.start();
    try {
      const a = await hubApi(PORT);
      await pictureService(a, 1);
      // The wrapper goes into the page (an init script, before the app starts) and into the core worker, where the
      // live state's IndexedDB is (core.worker.ts `JsonStore('ordo-operator')`). Init scripts reach the page only, so
      // once the core runs the wrapper is installed in it (Playwright's worker evaluate) and the page deletes that
      // database: the core's connection closes on the version change (cache JsonStore `onversionchange`) and every
      // later open goes through the wrapper, mid-service. Each wrapped open is reported on a BroadcastChannel, so the
      // test sees the core's opens were slowed or failed.
      const install = ({ mode, where }: { mode: string; where: string }) => {
        const seen = new BroadcastChannel('ordo-test-idb');
        const open = IDBFactory.prototype.open;
        IDBFactory.prototype.open = function (this: IDBFactory, ...args: Parameters<IDBFactory['open']>) {
          seen.postMessage(`${where}:${String(args[0])}`);
          if (mode === 'failing') throw new DOMException('test: IndexedDB unavailable', 'UnknownError');
          const req = open.apply(this, args);
          // Hold the success back 1.5 s: listeners added now or later see it then.
          const add = req.addEventListener.bind(req);
          let onsuccess: ((e: Event) => void) | null = null;
          Object.defineProperty(req, 'onsuccess', {
            get: () => onsuccess,
            set: (fn) => {
              onsuccess = fn;
            },
          });
          add('success', (e: Event) => {
            e.stopImmediatePropagation();
            setTimeout(() => {
              onsuccess?.call(req, e);
              req.dispatchEvent(new Event('ordo-late-success'));
            }, 1500);
          });
          req.addEventListener = ((type: string, fn: EventListener, o?: unknown) =>
            add(type === 'success' ? 'ordo-late-success' : type, fn, o as AddEventListenerOptions)) as never;
          return req;
        };
      };
      await page.addInitScript(install, { mode, where: 'page' });
      await page.addInitScript(() => {
        const opened: string[] = [];
        (window as unknown as { __idbOpens: string[] }).__idbOpens = opened;
        new BroadcastChannel('ordo-test-idb').onmessage = (e) => opened.push(String(e.data));
      });
      await testMode(page);
      await login(page, opUrl(PORT));
      const core = page.workers().find((w) => /core\.worker/.test(w.url()));
      expect(
        core,
        page
          .workers()
          .map((w) => w.url())
          .join(', '),
      ).toBeTruthy();
      await core!.evaluate(install, { mode, where: 'core' });
      expect(
        await page.evaluate(
          () =>
            new Promise<string>((done) => {
              const r = indexedDB.deleteDatabase('ordo-operator');
              r.onsuccess = () => done('deleted');
              r.onerror = () => done(`error ${r.error}`);
              r.onblocked = () => done('blocked');
            }),
        ),
      ).toBe('deleted');
      const o = await launchWatchedOutput(page, context);
      await go(page);
      await expectCue([o], 0, 30_000);
      await expect.poll(() => hubLive(a), { timeout: 15_000 }).toBe(0);
      await go(page);
      await go(page);
      await expectCue([o], 2, 30_000);
      await expect.poll(() => hubLive(a), { timeout: 15_000 }).toBe(2);
      // Nothing waits in the outbox.
      await expect.poll(async () => (await opLive(page)).unacknowledged, { timeout: 10_000 }).toBe(0);
      // The core's live-state database was opened again through the wrapper (slowed or failing), not only the page's.
      await expect
        .poll(() => page.evaluate(() => (window as unknown as { __idbOpens: string[] }).__idbOpens), {
          timeout: 10_000,
        })
        .toContain('core:ordo-operator');
    } finally {
      hub.kill();
    }
  });
