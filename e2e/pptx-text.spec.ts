import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { editorReady, opOrigin, type PresentationRec, slidesOf } from './editorhelpers.ts';
import { hubApi, login } from './linkhelpers.ts';
import type { Pixels } from './png.ts';
import { CONVERTER_VERSION } from '../packages/pptx-scene/src/version.ts';
import { webgpuLaunch } from './chromiumargs.ts';
import { EMBEDDED_FONT, embeddedFontDeck, pictureTextDeck, WORDART, wordArtDeck } from './pptxdecks.ts';
import { portOf } from './ports.ts';
import {
  apiJson,
  cacheReady,
  capture,
  importPptx,
  liteHub,
  liveEvent,
  type OutputRec,
  roleWindow,
  settledOn,
  telemetryOf,
} from './pptxlive.ts';

/**
 * PowerPoint text as an imported slide shows it on Audience (design/27 §4 "Picture-filled text"): a 200 pt
 * 'HIH' filled with a picture (`a:blipFill` in the run's properties), outlined in dark red, with a 3-D bevel,
 * imported both ways a volunteer imports a deck: dropped on the Import tab (parsed in the operator's import
 * worker) and through the hub's route (parsed by the hub). Both store the letters in the text colour (black
 * here) with their outline, and Audience 1 (1920x1080, WebGPU) draws the I's stem black: before text-fix the
 * letters were hollow, only their outline drawn. text-conv adds its vertical text case here.
 * Own hub without LibreOffice (`ORDO_LIBREOFFICE=off`, as a lite hub runs) on its row of `ports.ts`
 * ('pptx-text').
 */
const PORT = portOf('pptx-text');
// Audience composites with WebGPU through SwiftShader: the browser keeps the GL switches the WebGPU canvas needs
// (chromiumargs.ts `webgpuLaunch`), as CI's does.
test.use({ launchOptions: webgpuLaunch() });
const OUT = 'test-results/pptx-text';
/** The I's stem is within this of black in every channel (it was the white ground before). */
const BLACK_TOL = 40;

type TextRec = {
  type: string;
  text?: string;
  style?: { color: { r: number; g: number; b: number; a: number }; outline?: { width: number } };
  runs?: { color?: { a: number } }[];
};
type Job = { id: string; kind: string; state: string; log: string[]; result?: { presentationId: string } };

/** The ink of a capture (any channel darker than 200): its bounding box in device px. */
function inkBox(px: Pixels): { x0: number; y0: number; x1: number; y1: number } {
  let x0 = px.width;
  let y0 = px.height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < px.height; y++)
    for (let x = 0; x < px.width; x++) {
      const i = (y * px.width + x) * 4;
      if (Math.min(px.data[i]!, px.data[i + 1]!, px.data[i + 2]!) < 200) {
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
    }
  return { x0, y0, x1, y1 };
}

/** The brightest channel over a 5x5 patch at (cx, cy): 0 is black. */
function patchMax(px: Pixels, cx: number, cy: number): number {
  let m = 0;
  for (let y = cy - 2; y <= cy + 2; y++)
    for (let x = cx - 2; x <= cx + 2; x++) {
      const i = (y * px.width + x) * 4;
      m = Math.max(m, px.data[i]!, px.data[i + 1]!, px.data[i + 2]!);
    }
  return m;
}

/** Dark red outline pixels (red over 90, green and blue under 60). */
function outlinePixels(px: Pixels): number {
  let n = 0;
  for (let i = 0; i < px.data.length; i += 4)
    if (px.data[i]! > 90 && px.data[i + 1]! < 60 && px.data[i + 2]! < 60) n++;
  return n;
}

test('picture-filled text imported in the browser and by the hub draws its letters filled on Audience', async ({
  context,
  page,
}) => {
  test.setTimeout(300_000);
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  const deck = pictureTextDeck(join(OUT, 'deck'));

  const hub = await liteHub(PORT, 'on');
  try {
    const a = await hubApi(PORT);

    // ---- The Import tab: the deck is parsed in the operator's import worker, the hub checks its scene.
    await login(page, opOrigin(PORT));
    await page.evaluate(() => {
      location.hash = '#/library/import';
    });
    // The tab parses for the hub's kind once it has heard the hub's capabilities (`hubHasLibreOffice`: unknown
    // counts as with LibreOffice, and this hub would refuse that scene): wait for the text it shows a hub
    // without LibreOffice before dropping the deck.
    await expect(page.getByText(/anything it cannot draw is listed on the import card/)).toBeVisible({
      timeout: 30_000,
    });
    await page.locator('input[type=file][accept*=".pptx"]').setInputFiles(deck);
    await expect(
      page
        .locator('[data-pptx-import]')
        .first()
        .getByText(/^done$/),
    ).toBeVisible({
      timeout: 120_000,
    });
    const jobs = (await (await a.get('jobs')).json()) as Job[] | { jobs: Job[] };
    const tabJob = (Array.isArray(jobs) ? jobs : jobs.jobs).find((j) => j.kind === 'pptx-native')!;
    const full = await apiJson<Job>(a, `jobs/${tabJob.id}`);
    expect(full.log.join('\n')).toMatch(/parsed in the browser: the hub checked its scene/);
    const fromBrowser = await apiJson<PresentationRec>(a, `presentations/${full.result!.presentationId}`);

    // ---- The hub's route: the hub parses the deck itself.
    const hubJob = await importPptx(a, deck);
    const fromHub = await apiJson<PresentationRec>(a, `presentations/${hubJob.result!.presentationId}`);

    // Both store the letters opaque, in the text colour (tx1: black), their dark red outline kept.
    for (const [name, p] of [
      ['browser', fromBrowser],
      ['hub', fromHub],
    ] as const) {
      const [s] = slidesOf(p);
      expect(s!.pptx?.class, name).toBe('native');
      // a light deck stores no picture record on this hub (pictures on)
      expect((s as { prerender?: unknown }).prerender, name).toBeUndefined();
      const t = s!.objects.find((o) => o.type === 'text') as TextRec | undefined;
      expect(t?.text, name).toBe('HIH');
      expect(t!.style!.color, name).toEqual({ r: 0, g: 0, b: 0, a: 1 });
      expect(t!.style!.outline?.width, name).toBeGreaterThan(0);
      for (const r of t!.runs ?? []) expect(r.color?.a ?? 1, name).toBe(1);
    }

    // ---- Audience 1 at 1920x1080 on WebGPU: the I's stem is black (hollow: the white ground showed).
    const pl = await apiJson<{ id: string }>(a, 'playlists', {
      post: {
        name: 'Picture text',
        items: [
          { id: 'browser', kind: 'presentation', presentationId: fromBrowser.id },
          { id: 'hub', kind: 'presentation', presentationId: fromHub.id },
        ],
      },
    });
    await liveEvent(a, { k: 'goLive', playlistId: pl.id });
    const outs = await apiJson<OutputRec[]>(a, 'settings/outputs');
    const audience = outs.find((o) => o.hostIndex === 1 && o.kind !== 'stage')!;
    const w = await roleWindow(context, PORT, audience, { width: 1920, height: 1080 }, 'renderer=webgpu');
    await cacheReady(w);
    await expect.poll(async () => (await telemetryOf(w)).compositor).toBe('webgpu');
    for (const [cue, name] of [
      [0, 'browser'],
      [1, 'hub'],
    ] as const) {
      await liveEvent(a, { k: 'go', cueIndex: cue, at: Date.now() });
      await settledOn(w, cue);
      let stem = 255;
      let box = { x0: 0, y0: 0, x1: -1, y1: -1 };
      let red = 0;
      await expect
        .poll(
          async () => {
            const px = await capture(w, join(OUT, `audience-${name}.png`));
            box = inkBox(px);
            // 'HIH' is centred and symmetric: the middle of its ink is the middle of the I's stem.
            stem = patchMax(px, Math.round((box.x0 + box.x1) / 2), Math.round((box.y0 + box.y1) / 2));
            red = outlinePixels(px);
            return stem;
          },
          { timeout: 20_000, intervals: [300, 600, 1000] },
        )
        .toBeLessThanOrEqual(BLACK_TOL);
      console.log(
        `${name}: ink ${box.x0}-${box.x1} x ${box.y0}-${box.y1}, I stem ${stem}/255, outline pixels ${red}`,
      );
      // The letters are 200 pt (about 280 px tall at 1920) and keep their outline.
      expect(box.y1 - box.y0, name).toBeGreaterThan(200);
      expect(red, `${name}: the dark red outline is drawn`).toBeGreaterThan(1000);
    }
    // Composited by WebGPU, not by Canvas 2D after a lost device: still WebGPU and no device lost meanwhile (a poll
    // that read 'webgpu' before the first frame was presented passed even when every device was lost after it).
    const after = await telemetryOf(w);
    expect(after.compositor).toBe('webgpu');
    expect(after.gpuLost ?? 0).toBe(0);
  } finally {
    hub.kill();
  }
});

/** Ink pixels (any channel darker than 128) in a rectangle of a capture, device px. */
function inkIn(px: Pixels, r: { x0: number; y0: number; x1: number; y1: number }): number {
  let n = 0;
  for (let y = Math.max(0, Math.round(r.y0)); y < Math.min(px.height, Math.round(r.y1)); y++)
    for (let x = Math.max(0, Math.round(r.x0)); x < Math.min(px.width, Math.round(r.x1)); x++) {
      const i = (y * px.width + x) * 4;
      if (Math.min(px.data[i]!, px.data[i + 1]!, px.data[i + 2]!) < 128) n++;
    }
  return n;
}

/**
 * B3 WordArt: a title warped to a triangle (`wordArtDeck`), dropped on the Import tab (the operator's import worker
 * parses it), is stored native with its warp and drawn bent on Audience 1: no ink in the box's top-left corner (the
 * triangle's sloped top; plain text has its first letter there), ink at its top centre (the peak) and at its bottom
 * left (the straight base). Plain text, a stale flat drawing or LibreOffice's art fail one of the three or the
 * stored slide.
 */
test('WordArt is drawn bent', async ({ context, page }) => {
  test.setTimeout(300_000);
  const out = join(OUT, 'wordart');
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const deck = wordArtDeck(join(out, 'deck'));

  const hub = await liteHub(PORT, 'on');
  try {
    const a = await hubApi(PORT);
    await login(page, opOrigin(PORT));
    await page.evaluate(() => {
      location.hash = '#/library/import';
    });
    await expect(page.getByText(/anything it cannot draw is listed on the import card/)).toBeVisible({
      timeout: 30_000,
    });
    await page.locator('input[type=file][accept*=".pptx"]').setInputFiles(deck);
    await expect(
      page
        .locator('[data-pptx-import]')
        .first()
        .getByText(/^done$/),
    ).toBeVisible({ timeout: 120_000 });
    const jobs = (await (await a.get('jobs')).json()) as Job[] | { jobs: Job[] };
    const job = (Array.isArray(jobs) ? jobs : jobs.jobs).find((j) => j.kind === 'pptx-native')!;
    const full = await apiJson<Job>(a, `jobs/${job.id}`);
    expect(full.log.join('\n')).toMatch(/parsed in the browser: the hub checked its scene/);
    const p = await apiJson<PresentationRec>(a, `presentations/${full.result!.presentationId}`);

    // Stored native by this converter, nothing missing, the text carrying its warp.
    const [s] = slidesOf(p);
    const pptx = s!.pptx as { class?: string; version?: number; missing?: unknown[] } | undefined;
    expect(pptx?.class).toBe('native');
    expect(pptx?.version).toBe(CONVERTER_VERSION);
    expect(pptx?.missing ?? []).toEqual([]);
    const t = s!.objects.find((o) => o.type === 'text') as
      | (TextRec & { warp?: { preset: string } })
      | undefined;
    expect(t?.text).toBe(WORDART.text);
    expect(t?.warp?.preset).toBe(WORDART.preset);

    const pl = await apiJson<{ id: string }>(a, 'playlists', {
      post: { name: 'WordArt', items: [{ id: 'w', kind: 'presentation', presentationId: p.id }] },
    });
    await liveEvent(a, { k: 'goLive', playlistId: pl.id });
    const outs = await apiJson<OutputRec[]>(a, 'settings/outputs');
    const audience = outs.find((o) => o.hostIndex === 1 && o.kind !== 'stage')!;
    const w = await roleWindow(context, PORT, audience, { width: 1920, height: 1080 });
    await cacheReady(w);
    await liveEvent(a, { k: 'go', cueIndex: 0, at: Date.now() });
    await settledOn(w, 0);

    // The box in device px (1920 wide: 144 px an inch, 914,400 EMU an inch).
    const px = (emu: number) => (emu / 914_400) * 144;
    const bx = px(WORDART.x);
    const by = px(WORDART.y);
    const bw = px(WORDART.cx);
    const bh = px(WORDART.cy);
    const region = (fx0: number, fy0: number, fx1: number, fy1: number) => ({
      x0: bx + fx0 * bw,
      y0: by + fy0 * bh,
      x1: bx + fx1 * bw,
      y1: by + fy1 * bh,
    });
    let got = { corner: -1, peak: 0, base: 0 };
    await expect
      .poll(
        async () => {
          const shot = await capture(w, join(out, 'audience.png'));
          got = {
            corner: inkIn(shot, region(0, 0, 0.15, 0.15)),
            peak: inkIn(shot, region(0.4, 0, 0.6, 0.2)),
            base: inkIn(shot, region(0, 0.8, 0.2, 1)),
          };
          return got.corner === 0 && got.peak > 200 && got.base > 200;
        },
        { timeout: 30_000, intervals: [300, 600, 1000] },
      )
      .toBe(true);
    console.log(`WordArt: top-left corner ink ${got.corner}, peak ink ${got.peak}, base ink ${got.base}`);

    // The operator's thumbnail of the slide is bent too (owner, 2026-12-15: "bent on desktop now"): this page is a
    // desktop's, so its thumbnails come from the WordArt thumbnail worker (services/thumbs.ts thumbWorkerKind). The
    // same three regions as fractions of the picture (a thumbnail is 320 px wide: the ink counts scale by 1/36).
    await page.evaluate((pid) => {
      location.hash = `#/edit/${encodeURIComponent(pid)}`;
    }, p.id);
    await editorReady(page, p.id);
    const frac = (r: { x0: number; y0: number; x1: number; y1: number }) => ({
      x0: r.x0 / 1920,
      y0: r.y0 / 1080,
      x1: r.x1 / 1920,
      y1: r.y1 / 1080,
    });
    const thumbRegions = [region(0, 0, 0.15, 0.15), region(0.4, 0, 0.6, 0.2), region(0, 0.8, 0.2, 1)].map(
      frac,
    );
    const thumb = page.locator('.ed-slide-card').first().locator('.ed-slide-thumb-wrap img');
    let tgot = [-1, 0, 0];
    try {
      await expect
        .poll(
          async () => {
            tgot = await thumb.evaluate(async (img: HTMLImageElement, rs) => {
              await img.decode().catch(() => undefined);
              const c = document.createElement('canvas');
              c.width = img.naturalWidth;
              c.height = img.naturalHeight;
              const g = c.getContext('2d');
              if (!g || !c.width) return [-1, 0, 0];
              g.drawImage(img, 0, 0);
              const d = g.getImageData(0, 0, c.width, c.height).data;
              return rs.map((r) => {
                let n = 0;
                for (let y = Math.round(r.y0 * c.height); y < Math.round(r.y1 * c.height); y++)
                  for (let x = Math.round(r.x0 * c.width); x < Math.round(r.x1 * c.width); x++) {
                    const i = (y * c.width + x) * 4;
                    if (Math.min(d[i]!, d[i + 1]!, d[i + 2]!) < 128) n++;
                  }
                return n;
              });
            }, thumbRegions);
            return tgot[0] === 0 && tgot[1]! > 5 && tgot[2]! > 5;
          },
          {
            timeout: 30_000,
            intervals: [300, 600, 1000],
            message: "the slide's thumbnail draws the WordArt bent",
          },
        )
        .toBe(true);
    } finally {
      console.log(
        `WordArt thumbnail: top-left corner ink ${tgot[0]}, peak ink ${tgot[1]}, base ink ${tgot[2]}`,
      );
    }
  } finally {
    hub.kill();
  }
});

/** Columns of a capture with ink (any channel darker than 128). */
function inkColumns(px: Pixels): number {
  let n = 0;
  for (let x = 0; x < px.width; x++)
    for (let y = 0; y < px.height; y++) {
      const i = (y * px.width + x) * 4;
      if (Math.min(px.data[i]!, px.data[i + 1]!, px.data[i + 2]!) < 128) {
        n++;
        break;
      }
    }
  return n;
}

test('embedded font draws with its deck’s face (B3)', async ({ context }) => {
  test.setTimeout(300_000);
  const out = join(OUT, 'embedded');
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const deck = embeddedFontDeck(join(out, 'deck'));
  const hub = await liteHub(PORT, 'on', { ORDO_EMBEDDED_FONTS: 'on' });
  try {
    const a = await hubApi(PORT);
    const job = await importPptx(a, deck);
    const log = (await apiJson<Job>(a, `jobs/${job.id}`)).log.join('\n');
    expect(log).toMatch(/1 embedded face\(s\) used/);
    const p = await apiJson<PresentationRec>(a, `presentations/${job.result!.presentationId}`);
    // The face is the presentation's: listed with its scope, never as a library family.
    const fonts = await apiJson<{ family: string; scope?: string }[]>(a, 'fonts');
    expect(fonts.filter((f) => f.family === EMBEDDED_FONT.family).map((f) => f.scope)).toEqual([p.id]);
    // The import report counts the family as present (no "upload a font" prompt for it); the other is missing.
    const missing = (job.result as { missingFonts?: string[] }).missingFonts ?? [];
    expect(missing).not.toContain(EMBEDDED_FONT.family);
    expect(missing).toContain(EMBEDDED_FONT.missing);

    const pl = await apiJson<{ id: string }>(a, 'playlists', {
      post: { name: 'Embedded', items: [{ id: 'e', kind: 'presentation', presentationId: p.id }] },
    });
    await liveEvent(a, { k: 'goLive', playlistId: pl.id });
    const outs = await apiJson<OutputRec[]>(a, 'settings/outputs');
    const audience = outs.find((o) => o.hostIndex === 1 && o.kind !== 'stage')!;
    const w = await roleWindow(context, PORT, audience, { width: 1920, height: 1080 }, 'renderer=webgpu');
    await cacheReady(w);
    const width: Record<number, number> = {};
    for (const cue of [0, 1]) {
      await liveEvent(a, { k: 'go', cueIndex: cue, at: Date.now() });
      await settledOn(w, cue);
      await expect
        .poll(
          async () => {
            width[cue] = inkColumns(await capture(w, join(out, `audience-${cue}.png`)));
            return width[cue];
          },
          { timeout: 20_000, intervals: [300, 600, 1000] },
        )
        .toBeGreaterThan(0);
    }
    console.log(`embedded face: ${width[0]} ink columns; default face: ${width[1]}`);
    // DejaVu Sans Mono's i is 0.6 em wide with a long foot and serif; the default face's is a thin stem: the
    // embedded face's ten i's cover several times the columns.
    expect(width[0]!).toBeGreaterThan(2 * width[1]!);
  } finally {
    hub.kill();
  }
});
