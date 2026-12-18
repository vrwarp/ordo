import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { type APIRequestContext, type BrowserContext, expect, type Page, test } from '@playwright/test';
import type { HarnessFont } from '../tools/pptx-fidelity/src/fonts.ts';
import { shownSlideCue } from './helpers.ts';
import { HubProcess } from './hubproc.ts';
import { decodePng, type Pixels } from './png.ts';
import { wideRefusal } from './wide.ts';

/**
 * Shared steps of the native PowerPoint import specs (design/27 §14.12): a hub of their own with the
 * bundled fonts, a deck through the real upload route, output windows at a chosen size, captures and their
 * comparison.
 */

/**
 * A hub on `port` that registers the bundled fonts (the image sets ORDO_FONTS_DIR the same way). The variable
 * goes into this hub's environment only: the test worker's `process.env` stays as it was, so a later spec's hub
 * in the same worker does not inherit it.
 */
export async function pptxHub(port: number, env: Record<string, string> = {}): Promise<HubProcess> {
  const hub = HubProcess.fresh(port);
  hub.env.ORDO_FONTS_DIR = process.env.ORDO_FONTS_DIR ?? '/usr/share/fonts';
  // `env`: this hub's own variables (HubProcess.env, never written into `process.env`: nothing leaks to a later hub)
  Object.assign(hub.env, env);
  await hub.start();
  return hub;
}

/**
 * A hub without LibreOffice. `prerender` is required: no such hub starts without the spec saying which
 * plan it is about, since pictures are on by default since B1 (Q120) and the import plan of a hub without
 * LibreOffice follows them. 'off' = the plan of before B1 (the guard's cut); 'on' = the shipped default, pinned so an
 * exported ORDO_PRERENDER cannot turn a kept-on spec into an off one.
 */
export const liteHub = (port: number, prerender: 'on' | 'off', env: Record<string, string> = {}) =>
  pptxHub(port, { ORDO_LIBREOFFICE: 'off', ORDO_PRERENDER: prerender, ...env });

export type ImportJob = { id: string; state: string; log: string[]; result?: { presentationId: string } };

/** Upload a deck through POST /import/document (editable slides, the route's default) and wait for it. */
export async function importPptx(a: APIRequestContext, file: string): Promise<ImportJob> {
  const res = await a.post('import/document', {
    multipart: {
      file: {
        name: basename(file),
        mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        buffer: readFileSync(file),
      },
    },
  });
  expect(res.status(), await res.text()).toBe(202);
  const queued = (await res.json()) as { id: string };
  let job: ImportJob | undefined;
  await expect
    .poll(
      async () => {
        job = (await (await a.get(`jobs/${queued.id}`)).json()) as ImportJob;
        return job.state;
      },
      { timeout: 120_000 },
    )
    .toMatch(/^(done|failed)$/);
  expect(job!.state, job!.log.join('\n')).toBe('done');
  return job!;
}

export async function apiJson<T>(
  a: APIRequestContext,
  path: string,
  init?: { put?: unknown; post?: unknown },
) {
  const r = init?.put
    ? await a.put(path, { data: init.put })
    : init?.post
      ? await a.post(path, { data: init.post })
      : await a.get(path);
  if (!r.ok()) throw new Error(`${path} -> ${r.status()} ${await r.text()}`);
  return (await r.json()) as T;
}

let evN = 0;
export async function liveEvent(a: APIRequestContext, e: Record<string, unknown>): Promise<void> {
  await apiJson(a, 'live/events', { post: { id: `px-${Date.now()}-${evN++}`, event: e } });
}

export type OutputRec = {
  id: string;
  name: string;
  kind: string;
  hostIndex: number;
  lookId: string;
  token?: string;
  audioMaster?: boolean;
};

/**
 * An output or stage window of the hub on `port`, opened at `size` (CSS px at device scale 1). O61: a 3840 window
 * (its viewport or its `?res=`) only for a test tagged TAG_3840 (e2e/wide.ts), so the gate knows its 3840 runs.
 */
export async function roleWindow(
  ctx: BrowserContext,
  port: number,
  o: OutputRec,
  size: { width: number; height: number },
  extra = '',
): Promise<Page> {
  const refused = wideRefusal(test.info().tags, size, extra);
  if (refused) throw new Error(refused);
  const page = await ctx.newPage();
  await page.addInitScript((name) => {
    window.name = name;
  }, `ordo-out-${o.id}`);
  await page.setViewportSize(size);
  page.on('pageerror', (e) => console.error(`[${o.name}] pageerror`, e.message));
  const q = `output=${encodeURIComponent(o.id)}&token=${encodeURIComponent(o.token ?? '')}${extra ? `&${extra}` : ''}`;
  const origin =
    o.kind === 'stage' ? `http://stage.localhost:${port}` : `http://out${o.hostIndex}.localhost:${port}`;
  await page.goto(`${origin}/?${q}`);
  await page.evaluate((name) => {
    window.name = name;
  }, `ordo-out-${o.id}`);
  return page;
}

type Telemetry = {
  cache?: { ready: number; total: number };
  compositor?: string;
  error?: string;
  gpuLost?: number;
};

export const telemetryOf = (p: Page) =>
  p.evaluate(() =>
    (window as unknown as { __ordo: { telemetry(): unknown } }).__ordo.telemetry(),
  ) as Promise<Telemetry>;

/**
 * The device-lost reason Chromium gives every WebGPU device of a page when the page's connection to the GPU process
 * goes (Dawn's wire client drops its instance: the GPU process exited or was restarted). SwiftShader's GPU process on
 * a 2-CPU machine under the suite's load does this now and then; nothing the page does to its device causes it.
 */
export const GPU_PROCESS_GONE = 'A valid external Instance reference no longer exists.';

/**
 * Wait until an output asked for WebGPU (`renderer=webgpu`) composites with it, and return 'webgpu'; or, when the
 * browser lost its WebGPU device three times in a minute for the reason above, until it has taken ADR 0013's
 * documented fallback (Canvas 2D for the session, the losses named in its telemetry), and return '2d' with that
 * note, annotated on the test. Any other fallback, or any other reason for it, fails as before.
 */
export async function webgpuOrGpuProcessGone(
  p: Page,
): Promise<{ compositor: 'webgpu' | '2d'; note?: string }> {
  // engine.ts `deviceLost`: the note of the third loss in a minute, with that loss's reason.
  const tail = ` times in a minute (${GPU_PROCESS_GONE}); using Canvas 2D`;
  const lossesIn = (error = ''): number => {
    const m = /^WebGPU device lost (\d+)(.*)$/s.exec(error);
    return m && m[2] === tail ? Number(m[1]) : 0;
  };
  let t: Telemetry = {};
  await expect
    .poll(async () => {
      t = await telemetryOf(p);
      if (t.compositor === 'webgpu' || (t.compositor === '2d' && lossesIn(t.error))) return 'settled';
      return `${t.compositor}: ${t.error ?? ''}`;
    })
    .toBe('settled');
  if (t.compositor === 'webgpu') return { compositor: 'webgpu' };
  const losses = lossesIn(t.error);
  expect(losses).toBeGreaterThanOrEqual(3);
  expect(t.gpuLost ?? 0).toBeGreaterThanOrEqual(losses);
  test.info().annotations.push({ type: 'webgpu-abandoned', description: t.error });
  console.log(`WebGPU abandoned for Canvas 2D (ADR 0013): ${t.error}`);
  return { compositor: '2d', note: t.error };
}

/** Wait until an output is live with every file of the service cached. */
export async function cacheReady(p: Page): Promise<void> {
  await expect
    .poll(
      async () => {
        const t = await telemetryOf(p).catch(() => undefined);
        const mode = await p
          .evaluate(
            () => (window as unknown as { __ordo: { state(): { mode: string } } }).__ordo.state().mode,
          )
          .catch(() => '');
        return mode === 'live' && !!t?.cache && t.cache.ready >= t.cache.total;
      },
      { timeout: 90_000 },
    )
    .toBe(true);
}

/** The slide cue an output draws (it draws only while in front). */
export async function cueOn(p: Page): Promise<number | null> {
  await p.bringToFront();
  return shownSlideCue(p);
}

/** Wait until the output shows `cue` and its crossfade is over. */
export async function settledOn(p: Page, cue: number): Promise<void> {
  await expect.poll(() => cueOn(p), { timeout: 30_000 }).toBe(cue);
  await p.waitForTimeout(900);
}

/** A screenshot of the output (rAF runs only in the page in front), written to `file`. */
/**
 * A screenshot of an output window, without its "Enter full screen" prompt (`.fs-prompt`, shown while the
 * window is not full screen, which a test window never is): the capture is the slide the audience sees on a
 * full-screen output, the comparisons are about the slide, not the prompt. `file`'s folder is made if it is
 * missing: callers name files under test-results/, which only Playwright's own output (when it is there) makes.
 */
export async function capture(p: Page, file: string): Promise<Pixels> {
  await p.bringToFront();
  await p.waitForTimeout(300);
  const png = await p.screenshot({ style: '.fs-prompt { display: none !important; }' });
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, png);
  return decodePng(png);
}

/**
 * SSIM of two pictures, greyscale at 960x540 (ffmpeg), as the fidelity harness scores
 * (tools/pptx-fidelity `main.ts`): 1 is identical.
 */
export function ssim(a: string, b: string): number {
  const out = execFileSync(
    'sh',
    [
      '-c',
      'ffmpeg -hide_banner -nostats -i "$1" -i "$2" -lavfi "[0:v]scale=960:540:flags=area,format=gray[a];[1:v]scale=960:540:flags=area,format=gray[b];[a][b]ssim" -f null - 2>&1',
      'ssim',
      a,
      b,
    ],
    { encoding: 'utf8' },
  );
  const m = /All:([0-9.]+)/.exec(out);
  return m ? Number(m[1]) : 0;
}

/** Pixels whose channels differ by more than `tol` between two same-size pictures, as a share of all. */
export function diffShare(a: Pixels, b: Pixels, tol = 40): number {
  if (a.width !== b.width || a.height !== b.height) return 1;
  let n = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    if (
      Math.abs(a.data[i]! - b.data[i]!) > tol ||
      Math.abs(a.data[i + 1]! - b.data[i + 1]!) > tol ||
      Math.abs(a.data[i + 2]! - b.data[i + 2]!) > tol
    )
      n++;
  }
  return n / (a.width * a.height);
}

/** A library font as an output's config lists it (`OutputConfigRes.fonts`). */
type ConfigFont = {
  family: string;
  weight: number;
  style: 'normal' | 'italic';
  file: { hash: string; path: string };
  unicodeRange?: string;
};

/**
 * The faces output `o` of the hub on `port` draws with: its config's fonts (`GET /output/config`, as the
 * output hands them to its asset worker), each file fetched from the hub into `dir`. Given to the fidelity
 * harness's native page (`RenderOptions.fonts`), they make it draw with the output's own files rather than
 * with the faces this machine's fontconfig picks for the deck's families, which the output never uses.
 */
export async function outputFaces(port: number, o: OutputRec, dir: string): Promise<HarnessFont[]> {
  const api = `http://localhost:${port}/api/v1`;
  const headers = { 'x-ordo-token': o.token ?? '' };
  const res = await fetch(`${api}/output/config`, { headers });
  expect(res.status, 'the output config').toBe(200);
  const { fonts } = (await res.json()) as { fonts: ConfigFont[] };
  mkdirSync(dir, { recursive: true });
  const out: HarnessFont[] = [];
  for (const f of fonts) {
    const r = await fetch(`${api}/files/${f.file.hash}`, { headers });
    expect(r.status, `font file of ${f.family} ${f.weight} ${f.style}`).toBe(200);
    const ext = /\.(otf|ttf|ttc|woff2?)$/i.exec(f.file.path)?.[0] ?? '';
    const file = join(dir, `${f.file.hash}${ext}`);
    writeFileSync(file, Buffer.from(await r.arrayBuffer()));
    out.push({
      family: f.family,
      weight: f.weight,
      style: f.style,
      hash: f.file.hash,
      ...(f.unicodeRange ? { unicodeRange: f.unicodeRange } : {}),
      file,
    });
  }
  return out;
}

/**
 * The text lines of a picture of dark text on a light ground: for each band of rows with ink (a pixel darker
 * than `ink` in every channel), its top and bottom row and its leftmost and rightmost ink column, as shares
 * of the picture's width and height (so pictures of other sizes compare). Bands shorter than 1 % of the
 * height (stray pixels) are left out.
 */
export function textLines(
  px: Pixels,
  ink = 128,
): { top: number; bottom: number; left: number; right: number }[] {
  const { width: w, height: h, data } = px;
  const rows: [number, number][] = [];
  for (let y = 0; y < h; y++) {
    let l = -1;
    let r = -1;
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (data[i]! < ink && data[i + 1]! < ink && data[i + 2]! < ink) {
        if (l < 0) l = x;
        r = x;
      }
    }
    rows.push([l, r]);
  }
  const lines: { top: number; bottom: number; left: number; right: number }[] = [];
  let y = 0;
  while (y < h) {
    if (rows[y]![0] < 0) {
      y++;
      continue;
    }
    const top = y;
    let left = w;
    let right = -1;
    while (y < h && rows[y]![0] >= 0) {
      left = Math.min(left, rows[y]![0]);
      right = Math.max(right, rows[y]![1]);
      y++;
    }
    if (y - top >= h * 0.01)
      lines.push({ top: top / h, bottom: y / h, left: left / w, right: (right + 1) / w });
  }
  return lines;
}

export type RGB = [number, number, number];

/** The colour at a logical point (the output fills its 16:9 viewport). */
export function at(img: Pixels, [lx, ly]: [number, number]): RGB {
  const x = Math.min(img.width - 1, Math.round((lx * img.width) / 1920));
  const y = Math.min(img.height - 1, Math.round((ly * img.height) / 1080));
  const o = (y * img.width + x) * 4;
  return [img.data[o]!, img.data[o + 1]!, img.data[o + 2]!];
}
