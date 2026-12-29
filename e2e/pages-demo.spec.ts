import { execFileSync } from 'node:child_process';
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import pptxgen from 'pptxgenjs';
import { shownSlideCue } from './helpers.ts';
import { decodePng } from './png.ts';
import { portOf } from './ports.ts';
import { probeMedia, speakerDeck } from './pptxdecks.ts';

/**
 * The GitHub Pages demo (apps/demo), served exactly as Pages serves a project site: static files under
 * /ordo/. Needs `pnpm build && pnpm build:pages` (CI runs both); skipped when site/ is missing.
 * Its port: e2e/ports.ts row 'pages-demo'.
 *
 * This spec drives the demo's service-worker hub (`?hub=legacy`, packages/client demo.ts): the one browsers that
 * cannot run the VM hub get. pages-demo-vm.spec.ts drives the VM hub, the demo's default.
 */
const SITE = resolve('site');
const PORT = portOf('pages-demo');
const BASE = `http://localhost:${PORT}/ordo/`;
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.map': 'application/json',
};

test.skip(!existsSync(join(SITE, 'hub-sw.js')), 'site/ is not built (pnpm build && pnpm build:pages)');

let server: Server;
test.beforeAll(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', BASE);
    if (!url.pathname.startsWith('/ordo/')) {
      // Requests outside the project site are what GitHub answers 404 for; the demo hub never lets the
      // API reach here (its service worker answers /api/v1 for every page it controls).
      res.writeHead(404).end('not found');
      return;
    }
    let path = join(SITE, decodeURIComponent(url.pathname.slice('/ordo/'.length)));
    if (existsSync(path) && statSync(path).isDirectory()) path = join(path, 'index.html');
    if (!path.startsWith(SITE) || !existsSync(path)) {
      res.writeHead(404).end('not found');
      return;
    }
    res.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream' });
    createReadStream(path).pipe(res);
  });
  await new Promise<void>((r) => server.listen(PORT, '127.0.0.1', () => r()));
});
test.afterAll(() => new Promise<void>((r) => server.close(() => r())));

test('the Pages demo runs with no hub: sample service, ProPresenter import, go live, outputs, reset', async ({
  context,
  page,
}) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${BASE}?hub=legacy`);
  // The first visit installs the demo hub and reloads under it; no sign-in.
  await expect(page.locator('[data-demo-banner]')).toBeVisible({ timeout: 30_000 });
  await page.evaluate(() => {
    location.hash = '#/library';
  });
  await expect(page.getByText('Amazing Grace', { exact: true }).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('Welcome', { exact: true }).first()).toBeVisible();

  // Open an editor in the demo and verify that the version history shows slides without error.
  await page.evaluate(async () => {
    const res = await fetch('/api/v1/presentations');
    const list = (await res.json()) as { id: string; title: string }[];
    const grace = list.find((p) => p.title === 'Amazing Grace') ?? list[0]!;
    location.hash = `#/edit/${encodeURIComponent(grace.id)}`;
  });
  await page.getByRole('button', { name: 'Version history' }).click();
  const revDialog = page.getByRole('dialog');
  await expect(revDialog.getByRole('heading', { name: 'Version history' })).toBeVisible();
  await expect(revDialog.getByText('Version 2', { exact: true })).toBeVisible();
  await expect(revDialog.locator('.rev-preview-thumb').first()).toBeVisible();
  await revDialog.getByRole('button', { name: 'Version 1', exact: true }).click();
  await expect(revDialog.getByText('Version 1', { exact: true })).toBeVisible();
  await revDialog.getByRole('button', { name: 'Close' }).click();
  await expect(revDialog).toBeHidden();

  // ProPresenter import in the browser: a bundle ProPresenter exported, with its background picture.
  await page.evaluate(() => {
    location.hash = '#/library/import';
  });
  await page
    .locator('input[type=file][accept*=".zip"]')
    .setInputFiles(resolve('packages/importers/test-fixtures/pro7/RestBildExportFromPP.probundle'));
  await expect(page.getByText('RestBildExportFromPP.probundle').first()).toBeVisible();
  await expect(page.getByText(/^Done$/).first()).toBeVisible({ timeout: 30_000 });
  // The same file again: it is here already, and nothing is added (design/40).
  await page
    .locator('input[type=file][accept*=".zip"]')
    .setInputFiles(resolve('packages/importers/test-fixtures/pro7/RestBildExportFromPP.probundle'));
  await expect(page.locator('[data-import-again]').first()).toHaveText(
    '1 presentation was here already: left as it is.',
    { timeout: 30_000 },
  );
  await page.evaluate(() => {
    location.hash = '#/library';
  });
  await expect(page.getByText('TestBild', { exact: true }).first()).toBeVisible({ timeout: 20_000 });
  await page.evaluate(() => {
    location.hash = '#/library/media';
  });
  await expect(page.getByText('sample-media', { exact: true }).first()).toBeVisible();
  // The sample's moving background is a video (an SVG would be a still on the screens), and an SVG the
  // visitor adds is drawn into a still for the screens and says so (design/14 "Pictures").
  await expect(page.getByText('Aurora Waves', { exact: true }).first()).toBeVisible();
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles({
      name: 'Visitor wave.svg',
      mimeType: 'image/svg+xml',
      buffer: Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 9"><rect width="16" height="9" fill="#f80"/></svg>',
      ),
    });
  await expect(page.getByText('Visitor wave.svg')).toBeVisible({ timeout: 20_000 });
  // The name shows as the upload starts (0 %): read it back only once it is stored, or the reload below aborts
  // it (under load the upload outlasts the moment the name appears; review 1b's trace: reloaded at 0 %).
  await expect(
    page.locator('.row.small', { hasText: 'Visitor wave.svg' }).getByText('Uploaded', { exact: true }),
  ).toBeVisible({ timeout: 20_000 });
  // Read back from the demo hub (the search index follows the stored library).
  await page.reload();
  await page.evaluate(() => {
    location.hash = '#/library/media';
  });
  await page.getByPlaceholder('Search media').fill('Visitor');
  await expect(page.getByText('Visitor wave', { exact: true }).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/moves in previews only/).first()).toBeVisible();
  await page.getByPlaceholder('Search media').fill('');
  const visitor = await page.evaluate(async () => {
    const all = (await (await fetch('api/v1/media')).json()) as {
      name: string;
      kind: string;
      width?: number;
      delivery?: { mime: string; hash: string };
    }[];
    const aurora = all.find((m) => m.name === 'Aurora Waves');
    const svg = all.find((m) => m.name === 'Visitor wave');
    const file = svg?.delivery ? await fetch(`api/v1/files/${svg.delivery.hash}`) : undefined;
    return {
      aurora: aurora?.kind,
      svg: svg?.delivery?.mime,
      width: svg?.width,
      fileType: file?.headers.get('content-type'),
    };
  });
  expect(visitor).toEqual({ aurora: 'video', svg: 'image/png', width: 1920, fileType: 'image/png' });

  // It survives a reload: the library lives in this browser.
  await page.reload();
  await page.evaluate(() => {
    location.hash = '#/library';
  });
  await expect(page.getByText('TestBild', { exact: true }).first()).toBeVisible({ timeout: 20_000 });

  // Go live with the sample service (no dialog: the demo never has a hub), launch the outputs, GO.
  await page.evaluate(() => {
    location.hash = '#/playlists';
  });
  await page.getByText('Sample service').first().click();
  await page.getByRole('button', { name: 'Go live', exact: true }).click();
  await expect(page.locator('[data-hub-status]').first()).toContainText('Demo · Live', {
    timeout: 20_000,
  });
  await page.getByRole('button', { name: 'Launch screens', exact: true }).click();
  const outs = () => context.pages().filter((p) => !p.isClosed() && p.url().includes('/ordo/output/'));
  await expect.poll(() => outs().length, { timeout: 30_000 }).toBe(1);
  const out = outs()[0]!;
  await expect
    .poll(
      () =>
        out
          .evaluate(
            () => (window as unknown as { __ordo?: { state(): { bus: string } } }).__ordo?.state().bus,
          )
          .catch(() => undefined),
      { timeout: 30_000 },
    )
    .toBe('fallback');
  await page.bringToFront();
  await page.keyboard.press('Space');
  await expect
    .poll(
      async () => {
        await out.bringToFront();
        return shownSlideCue(out).catch(() => null);
      },
      { timeout: 30_000 },
    )
    .toBe(0);
  // The second song's aurora moves on the Audience screen (a still SVG drew nothing there before).
  const song2 = await page.evaluate(async () => {
    type P = { id: string; title: string; sections: { slides: { id: string }[] }[] };
    const all = (await (await fetch('api/v1/presentations')).json()) as P[];
    return (
      all.find((p) => p.title === 'Holy, Holy, Holy')?.sections.flatMap((s) => s.slides.map((x) => x.id)) ??
      []
    );
  });
  expect(song2.length).toBeGreaterThan(0);
  const onSong2 = (key: string) => song2.some((id) => key.includes(`|${id}|`));
  const showing = () =>
    out
      .evaluate(
        () =>
          (window as unknown as { __ordo: { state(): { held: { live: string }[] } } }).__ordo.state().held[1]
            ?.live ?? '',
      )
      .catch(() => '');
  for (let i = 0; i < 8 && !onSong2(await showing()); i++) {
    await page.bringToFront();
    await page.keyboard.press('Space');
    await expect.poll(async () => (await showing()).length > 0, { timeout: 10_000 }).toBe(true);
    await out.bringToFront();
    await out.waitForTimeout(300);
  }
  expect(onSong2(await showing())).toBe(true);
  // A grid over the lower two thirds, where the ribbons move (their colour inside runs left to right, so
  // only their moving edges change a pixel).
  const sample = async () => {
    await out.bringToFront();
    await out.waitForTimeout(200);
    const img = decodePng(await out.screenshot());
    const pts: number[][] = [];
    for (let gy = 0; gy < 16; gy++)
      for (let gx = 0; gx < 32; gx++) {
        const x = Math.round(((gx + 0.5) / 32) * (img.width - 1));
        const y = Math.round((0.33 + ((gy + 0.5) / 16) * 0.67) * (img.height - 1));
        const o = (y * img.width + x) * 4;
        pts.push([img.data[o]!, img.data[o + 1]!, img.data[o + 2]!]);
      }
    return pts;
  };
  let first: number[][] = [];
  await expect
    .poll(
      async () => {
        first = await sample();
        // The aurora, not the clear colour: most of the lower frame is bright.
        return first.filter((p) => Math.max(...p) > 60).length > first.length * 0.8;
      },
      { timeout: 30_000 },
    )
    .toBe(true);
  await out.waitForTimeout(2000);
  const later = await sample();
  const changed = later.filter((p, i) => p.some((v, c) => Math.abs(v - first[i]![c]!) > 12)).length;
  expect(changed, 'grid points of the aurora that changed in 2 s').toBeGreaterThan(later.length * 0.03);

  await page.bringToFront();
  await page.getByRole('button', { name: 'End service' }).click();
  await page.locator('.backdrop button', { hasText: 'End service' }).click();

  // Reset: back to the sample service.
  await page.locator('[data-demo-banner]').click();
  await page.getByRole('button', { name: 'Reset demo' }).click();
  await Promise.all([
    page.waitForEvent('load', { timeout: 30_000 }),
    page.locator('.backdrop button', { hasText: 'Reset' }).click(),
  ]);
  await expect(page.locator('[data-demo-banner]')).toBeVisible({ timeout: 30_000 });
  await page.evaluate(() => {
    location.hash = '#/library';
  });
  await expect(page.getByText('Amazing Grace', { exact: true }).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('TestBild', { exact: true })).toHaveCount(0);
  expect(errors).toEqual([]);
});

/**
 * Generated backgrounds in the demo (design/32): its hub sends no change messages, so the page itself has to take the
 * switch it saved: the picker offers the scenes at once, with no reload, and the chosen one is the song's.
 */
test('the Pages demo: generated backgrounds, switched on and chosen without a reload', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${BASE}?hub=legacy`);
  await expect(page.locator('[data-demo-banner]')).toBeVisible({ timeout: 30_000 });
  await page.evaluate(() => {
    location.hash = '#/settings/general';
  });
  const use = page.getByLabel('Use generated backgrounds');
  await use.click();
  // Enabled again: the save is over, and the box shows the stored value rather than the one being saved.
  await expect(use).toBeEnabled();
  await expect(page.getByLabel('Move them on the screens')).toBeEnabled();
  await expect(use).toBeChecked();

  await page.evaluate(() => {
    location.hash = '#/playlists';
  });
  await page.getByText('Sample service').first().click();
  await page.getByText('Amazing Grace', { exact: true }).first().click();
  await page.locator('[data-item-options-toggle]').click();
  await page
    .locator('button', { hasText: /^(Choose|Replace)…$/ })
    .first()
    .click();
  const picker = page.getByRole('dialog').first();
  await picker.getByRole('button', { name: 'Generated', exact: true }).click();
  await picker.getByRole('button', { name: 'First Light', exact: true }).click();
  await expect(page.locator('.mixer-preview')).toHaveAttribute('data-state', 'shown', { timeout: 60_000 });
  await page.getByRole('button', { name: 'Use this background' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 60_000 });
  await expect(page.getByText('First Light', { exact: true }).first()).toBeVisible();
  // All of the choice is inside the panel, and can be used.
  await page.getByRole('button', { name: 'Adjust', exact: true }).click({ trial: true });
  await expect(page.getByRole('button', { name: 'None', exact: true })).toBeInViewport({ ratio: 1 });
  const stored = await page.evaluate(async () => {
    const all = (await (await fetch('api/v1/media')).json()) as {
      name: string;
      generated?: { preset?: string };
    }[];
    return all.filter((m) => m.generated).map((m) => m.name);
  });
  expect(stored).toEqual(['First Light']);

  // On air: the demo has no stream from the screens, so Program draws the live slide of an open screen itself, over the
  // playlist's choice (it showed the song's own background). The lowest quarter has no words; the timer's ring is at
  // its right.
  await page.getByRole('button', { name: 'Go live', exact: true }).click();
  await expect(page.locator('[data-hub-status]').first()).toContainText('Demo · Live', { timeout: 20_000 });
  await page.getByRole('button', { name: 'Launch screens', exact: true }).click();
  await expect
    .poll(
      () =>
        page
          .context()
          .pages()
          .filter((p) => p.url().includes('/ordo/output/')).length,
      {
        timeout: 30_000,
      },
    )
    .toBe(1);
  await page.bringToFront();
  await page
    .getByText(/^Amazing grace! How sweet the sound/i)
    .first()
    .dblclick();
  const program = page.locator('.pv-screen img').first();
  await expect(program).toBeVisible({ timeout: 20_000 });
  const apart = () =>
    program.evaluate(async (img: HTMLImageElement) => {
      type Item = { generated?: unknown; original: { hash: string }; delivery?: { hash: string } };
      const all = (await (await fetch('api/v1/media')).json()) as Item[];
      const m = all.find((x) => x.generated)!;
      const still = await (await fetch(`api/v1/files/${(m.delivery ?? m.original).hash}`)).blob();
      const pixels = (source: ImageBitmap) => {
        const g = new OffscreenCanvas(64, 36).getContext('2d')!;
        g.drawImage(source, 0, 0, 64, 36);
        return g.getImageData(0, 27, 40, 9).data;
      };
      const a = pixels(await createImageBitmap(img));
      const b = pixels(await createImageBitmap(still));
      return a.reduce((sum, v, i) => sum + Math.abs(v - b[i]!), 0) / (a.length * 0.75);
    });
  await expect.poll(apart, { message: 'Program against the chosen scene, levels apart' }).toBeLessThan(6);
  expect(errors).toEqual([]);
});

/**
 * PowerPoint in the Pages demo (design/26, design/27 §2 "Where the deck is parsed"): a deck with a 3-D
 * chart of cylinders, imported as editable slides, is parsed in the operator's import worker for a
 * hub without LibreOffice and built by the demo with the import core: the chart's slide is partly drawn and
 * says what is missing, with no "Object Not Available in Demo" overlay; a deck imported as pictures shows
 * the demo's placeholder pages, each with the editor's stage pill.
 */
test('the Pages demo imports PowerPoint without LibreOffice: classes, missing lists, picture pages', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${BASE}?hub=legacy`);
  await expect(page.locator('[data-demo-banner]')).toBeVisible({ timeout: 30_000 });
  await page.evaluate(() => {
    location.hash = '#/library/import';
  });
  const pptx = page.locator('input[type=file][accept*=".pptx"]');

  // Editable: the chart's slide is hybrid, its chart listed as not drawn; nothing stands in for it. Cylinders: ordo
  // draws 3-D charts of boxes itself since 0.32.0 (CHART_PPT_ON; the census moved chart_3d_column to native), but not
  // these, which `readChart` leaves to LibreOffice.
  const p = new pptxgen();
  p.layout = 'LAYOUT_WIDE';
  p.addSlide().addChart(
    p.ChartType.bar3d,
    [{ name: 'Gifts', labels: ['Jan', 'Feb', 'Mar'], values: [3, 5, 2] }],
    { bar3DShape: 'cylinder', x: 2, y: 1.6, w: 9, h: 5 },
  );
  await page.locator('input[name="pptx-import-mode"][value="native"]').check();
  await pptx.setInputFiles({
    name: 'chart_3d_cylinder.pptx',
    mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    buffer: (await p.write({ outputType: 'nodebuffer' })) as Buffer,
  });
  const card = page.locator('[data-pptx-import]').first();
  await expect(card.getByText(/^Done$/)).toBeVisible({ timeout: 60_000 });
  await expect(card.locator('[data-class="hybrid"]')).toHaveText(/1/);
  await expect(card.locator('[data-missing]')).toContainText(/chart/i);
  // The operator's import worker parsed it; the demo built version 1 from that scene.
  await card.locator('[data-import-notes] summary').click();
  await expect(card.locator('[data-import-notes]')).toContainText('Parsed in this browser');
  const stored = await page.evaluate(async () => {
    const list = (await (await fetch('/api/v1/presentations')).json()) as { id: string; title: string }[];
    const p = list.find((x) => x.title === 'chart_3d_cylinder')!;
    const full = await (await fetch(`/api/v1/presentations/${p.id}`)).json();
    const media = (await (await fetch('/api/v1/media')).json()) as { id: string; name: string }[];
    return { p: full, fallback: media.filter((m) => /Demo Fallback/.test(m.name)).map((m) => m.id) };
  });
  const slide = stored.p.sections[0].slides[0];
  expect(slide.pptx).toMatchObject({ class: 'hybrid', missing: ['chart'] });
  expect(slide.pptx.pending).toBeUndefined();
  expect(
    slide.objects.filter((o: { mediaId?: string }) => stored.fallback.includes(o.mediaId ?? '')),
  ).toEqual([]);
  // Canvas-first: the stage pill, and the slide's PowerPoint panel through it says what is missing.
  await card.getByRole('button', { name: 'Edit' }).click();
  const pill = page.locator('[data-pptx-stage-pill]');
  await expect(pill).toContainText(/Not imported from PowerPoint: .*chart/i);
  await pill.getByRole('button', { name: /PowerPoint options/ }).click();
  await expect(page.locator('[data-pptx-card] [data-missing]')).toContainText(/chart/i);

  // Pictures: the demo's placeholder pages, one per slide, each with its stage pill.
  await page.evaluate(() => {
    location.hash = '#/library/import';
  });
  await page.locator('input[name="pptx-import-mode"][value="libreoffice"]').check();
  await pptx.setInputFiles(
    resolve('reference/golden-pptx/challenging-features/tables/table_styles_and_cells.pptx'),
  );
  const pictures = page.locator('[data-import-job]', { hasText: 'table_styles_and_cells.pptx' }).first();
  await expect(pictures.getByText(/^Done$/)).toBeVisible({ timeout: 60_000 });
  await pictures.getByRole('button', { name: 'Edit' }).click();
  await expect(page.locator('[data-pptx-stage-pill]')).toContainText('Imported as an image (page 1)');
  expect(errors).toEqual([]);
});

/** What plays on a screen: each video or sound it holds that is not paused. */
const playing = (out: Page) =>
  out.evaluate(() => {
    const { slots } = (
      window as unknown as { __ordo: { host: { slots: { key: string; el: HTMLMediaElement }[] } } }
    ).__ordo.host;
    return slots
      .filter((s) => s.key && !s.el.paused)
      .map((s) => ({ at: s.el.currentTime, long: s.el.duration, loop: s.el.loop }));
  });

test('T4.3 T4.4 a PowerPoint with films, with no hub: they play, and what cannot is named before Go live', async ({
  context,
  page,
}, info) => {
  test.setTimeout(240_000);
  await page.goto(`${BASE}?hub=legacy`);
  await expect(page.locator('[data-demo-banner]')).toBeVisible({ timeout: 30_000 });
  await page.evaluate(() => {
    location.hash = '#/library/import';
  });
  await page.locator('input[name="pptx-import-mode"][value="native"]').check();
  await page
    .locator('input[type=file][accept*=".pptx"]')
    .setInputFiles(speakerDeck(info.outputDir, probeMedia(join(info.outputDir, 'media'))));
  const card = page.locator('[data-pptx-import]').first();
  await expect(card.getByText(/^Done$/)).toBeVisible({ timeout: 90_000 });
  const notes = card.locator('[data-import-notes]');
  await notes.locator('summary').click();
  await expect(notes).toContainText(
    'slide 3: the video could not be imported (this computer cannot play its format)',
  );
  await expect(notes).toContainText('slide 4: linked video (example.com) not imported');
  await expect(notes).not.toContainText('slide 5');

  // Into a playlist, and live.
  await page.evaluate(async () => {
    const all = (await (await fetch('/api/v1/presentations')).json()) as { id: string; title: string }[];
    const p = all.find((x) => x.title === 'Walking in the light')!;
    await fetch('/api/v1/playlists', {
      method: 'POST',
      body: JSON.stringify({
        id: 'talk',
        name: 'Talk',
        date: '2030-01-01',
        items: [{ id: 'i1', kind: 'presentation', presentationId: p.id }],
      }),
    });
  });
  await page.evaluate(() => {
    location.hash = '#/playlists/talk';
  });
  await page.reload();
  await page.getByRole('button', { name: 'Go live', exact: true }).first().click();
  const sure = page.locator('.backdrop button', { hasText: 'Go live' });
  await sure.click({ timeout: 5000 }).catch(() => undefined);
  await expect(page.locator('[data-hub-status]').first()).toContainText('Demo · Live', { timeout: 20_000 });
  await page.getByRole('button', { name: 'Launch screens', exact: true }).click();
  const outs = () => context.pages().filter((p) => !p.isClosed() && p.url().includes('/ordo/output/'));
  await expect.poll(() => outs().length, { timeout: 30_000 }).toBeGreaterThan(0);
  const out = outs()[0]!;
  const url = out.url();
  for (const renderer of ['2d', 'webgpu']) {
    await out.goto(`${url}&renderer=${renderer}`);
    await page.bringToFront();
    const jump = async (n: number) => {
      await page.keyboard.type(String(n));
      await page.keyboard.press('Enter');
      await expect.poll(() => shownSlideCue(out).catch(() => null), { timeout: 30_000 }).toBe(n - 1);
    };
    // The film waits for its start (F8), and then plays in its box, with its sound.
    await jump(2);
    expect(await playing(out)).toEqual([]);
    await page.keyboard.press('F8');
    await expect.poll(async () => (await playing(out)).length, { timeout: 15_000 }).toBe(1);
    expect((await playing(out))[0]!.long).toBeCloseTo(5, 0);
    // What cannot play shows its still picture.
    for (const n of [3, 4]) {
      await jump(n);
      await out.waitForTimeout(700);
      expect(await playing(out)).toEqual([]);
    }
    // PowerPoint's trim: its middle two seconds, over and over.
    await jump(5);
    await expect.poll(async () => (await playing(out)).length, { timeout: 15_000 }).toBe(1);
    const [part] = await playing(out);
    expect(part!.long).toBeGreaterThan(1.8);
    expect(part!.long).toBeLessThan(2.3);
    await out.waitForTimeout(3000);
    expect((await playing(out)).length).toBe(1);
  }
});

test('the Pages demo has Decks: a deck is changed, commented on and presented under /ordo/', async ({
  page,
}) => {
  test.setTimeout(60_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    localStorage.setItem('ordo.myName', 'Maria');
  });
  await page.goto(`${BASE}?hub=legacy`);
  await page.getByRole('link', { name: 'Decks' }).click({ timeout: 30_000 });
  await expect(page.getByRole('searchbox', { name: 'Search decks' })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('link', { name: 'Edit The Good Samaritan' })).toBeVisible({ timeout: 30_000 });
  // A dropped file: its box counts the import as over, which no announcement says here, and closes.
  const corner = page.locator('[data-import-corner]');
  const drop = async () => {
    const data = readFileSync(
      resolve('reference/golden-pptx/challenging-features/charts/chart_3d_column.pptx'),
    );
    const files = await page.evaluateHandle((b64) => {
      const dt = new DataTransfer();
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      dt.items.add(new File([bytes], 'Dropped.pptx'));
      return dt;
    }, data.toString('base64'));
    for (const type of ['dragenter', 'dragover', 'drop'])
      await page.dispatchEvent('.decks-top', type, { dataTransfer: files });
  };
  await drop();
  await expect(corner).toContainText('Imported 1 file', { timeout: 30_000 });
  // In plain words; how each slide was made, the notes and the log are under Details.
  const about = corner.locator('[data-deck-import="done"]');
  await expect(about).toContainText('Dropped');
  await expect(about).not.toContainText(/editable|Log|notes/);
  if (process.env.ORDO_SHOTS) await corner.screenshot({ path: `${process.env.ORDO_SHOTS}/import-card.png` });
  await about.getByRole('button', { name: 'Details' }).click();
  await expect(about.locator('[data-import-details]')).toContainText('editable');
  if (process.env.ORDO_SHOTS)
    await corner.screenshot({ path: `${process.env.ORDO_SHOTS}/import-details.png` });
  await about.getByRole('button', { name: 'Hide details' }).click();
  await corner.getByRole('button', { name: 'Close' }).click();
  await expect(corner).toHaveCount(0);
  // Closed while it runs: it goes on, and says when it is done.
  await drop();
  await corner.getByRole('button', { name: 'Close' }).click();
  await expect(corner).toHaveCount(0);
  await expect(page.getByText('Imported “Dropped”.')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('link', { name: 'Edit Dropped' })).toHaveCount(2);
  await page.getByRole('link', { name: 'Edit The Good Samaritan' }).click();
  await expect(page.getByLabel('Deck title')).toHaveValue('The Good Samaritan');
  await page.getByRole('button', { name: 'New slide', exact: true }).click();
  await page.getByRole('button', { name: 'Two columns' }).click();
  await expect(page.locator('[data-slide-id]')).toHaveCount(7);
  await expect(page.getByRole('button', { name: 'Saved' })).toBeVisible();
  await page.getByRole('button', { name: 'Comments', exact: true }).click();
  await page.getByLabel('Comment on this slide').fill('Hello');
  await page.locator('[data-comments]').getByRole('button', { name: 'Send' }).click();
  await expect(page.locator('.comment')).toHaveCount(1);
  await page.reload();
  await expect(page.locator('[data-slide-id]')).toHaveCount(7);
  await page.locator('[data-slide-id]').first().click();

  await page.getByRole('button', { name: 'Where to present' }).click();
  const opened = page.context().waitForEvent('page');
  await page.getByRole('menuitem', { name: 'Present in a window for a video call' }).click();
  const show = await opened;
  expect(new URL(show.url()).pathname).toBe('/ordo/output/');
  await page.bringToFront();
  await expect(page.locator('[data-count]')).toHaveText('1 / 7');
  // The slide is on the audience's window: the Night background, not black.
  await expect
    .poll(
      async () => {
        const { width, data } = decodePng(await show.screenshot());
        const at = (20 * width + 20) * 4;
        return [...data.subarray(at, at + 3)].join();
      },
      { timeout: 30_000 },
    )
    .toBe('17,24,39');
  // Ended, and presented again: the demo's core is free for another show.
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('[data-count]')).toHaveText('2 / 7');
  await page.getByRole('button', { name: 'End show' }).click();
  await expect.poll(() => show.isClosed()).toBe(true);
  // Present, over this page now, starts at the slide the show ended on, and Escape leads back.
  await page.getByRole('button', { name: 'Present', exact: true }).click();
  await expect(page.frameLocator('.show-here iframe').locator('#out')).toBeVisible();
  await page.waitForTimeout(500);
  await page.keyboard.press('Escape');
  await expect(page.locator('.show-here')).toHaveCount(0);
  await expect(page.getByLabel('Deck title')).toBeVisible();
  expect(errors).toEqual([]);
});

test('the Pages demo: a deck with transitions and animations is edited, played and presented click by click', async ({
  context,
  page,
}) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await context.addInitScript(() => {
    try {
      localStorage.setItem('ordo.myName', 'Maria');
    } catch {
      // A page with no storage of its own (the show's window before it loads).
    }
  });
  await page.goto(`${BASE}?hub=legacy`);
  await expect(page.locator('[data-demo-banner]')).toBeVisible({ timeout: 30_000 });
  await page.goto(`${BASE}decks.html?hub=legacy`);
  await page
    .getByRole('link', { name: /Edit The Good Shepherd, in motion/ })
    .first()
    .click();
  const cards = page.locator('[data-slide-id]');
  await cards.nth(1).click();
  await page.getByRole('button', { name: 'Motion', exact: true }).click();
  await expect(page.getByText('This slide comes in with')).toBeVisible();
  // Play shows the slide before, then this one and its clicks, and ends by itself.
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(page.locator('[data-slide-play]')).toBeVisible();
  await expect(page.locator('[data-slide-play]')).toBeHidden({ timeout: 20_000 });

  await page.getByRole('button', { name: 'Where to present' }).click();
  const opening = context.waitForEvent('page');
  await page.getByRole('menuitem', { name: 'Present in a window for a video call' }).click();
  const show = await opening;
  const count = page.locator('[data-count]');
  const clicks = page.locator('[data-clicks]');
  await expect(count).toHaveText('2 / 19', { timeout: 20_000 });
  await expect(clicks).toHaveAttribute('data-clicks', '0/4');
  // What the audience sees: the green ground once the slide has come in, the first line only after its click.
  const ink = async (seen: Page = show) => {
    const png = decodePng(await seen.screenshot());
    const { width: w, height: h, data } = png;
    let dark = 0;
    for (let y = Math.round(h * 0.31); y < h * 0.36; y++)
      for (let x = Math.round(w * 0.06); x < w * 0.4; x++) {
        const i = (y * w + x) * 4;
        if (data[i]! < 80 && data[i + 1]! < 100 && data[i + 2]! < 80) dark++;
      }
    return dark;
  };
  await show.setViewportSize({ width: 960, height: 540 });
  await expect
    .poll(async () => decodePng(await show.screenshot()).data[1], { timeout: 20_000 })
    .toBeGreaterThan(200);
  expect(await ink()).toBe(0);
  await page.keyboard.press('ArrowRight');
  await expect(clicks).toHaveAttribute('data-clicks', '1/4');
  await expect.poll(() => ink(), { timeout: 10_000 }).toBeGreaterThan(200);
  // Back takes it away again; four clicks and one more bring the next slide.
  await page.keyboard.press('ArrowLeft');
  await expect(clicks).toHaveAttribute('data-clicks', '0/4');
  await expect.poll(() => ink(), { timeout: 10_000 }).toBe(0);
  for (let i = 1; i <= 4; i++) {
    await page.keyboard.press('ArrowRight');
    await expect(clicks).toHaveAttribute('data-clicks', `${i}/4`);
  }
  await page.keyboard.press('ArrowRight');
  await expect(count).toHaveText('3 / 19');
  await page.keyboard.press('ArrowLeft');
  await expect(count).toHaveText('2 / 19');
  await expect(clicks).toHaveAttribute('data-clicks', '4/4');

  // The same over this page: the slide comes without its lines, and a click brings the first.
  await page.getByRole('button', { name: 'End show' }).click();
  await page.getByRole('button', { name: 'Present', exact: true }).click();
  const shot = async () => decodePng(await page.screenshot()).data[1];
  await expect(page.frameLocator('.show-here iframe').locator('#out')).toBeVisible();
  await expect.poll(shot, { timeout: 20_000 }).toBeGreaterThan(200);
  await expect.poll(() => ink(page), { timeout: 10_000 }).toBe(0);
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => ink(page), { timeout: 10_000 }).toBeGreaterThan(200);
  await page.keyboard.press('ArrowLeft');
  await expect.poll(() => ink(page), { timeout: 10_000 }).toBe(0);
  await page.keyboard.press('Escape');
  await expect(page.locator('.show-here')).toHaveCount(0);
  await expect(cards.nth(1)).toBeVisible();
  expect(errors).toEqual([]);
});

test('the Pages demo has music: a list to change, and a strip in Live that waits for a video with sound', async ({
  page,
}, info) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const video = info.outputPath('Camp video.mp4');
  execFileSync('ffmpeg', [
    ...['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=maroon:s=320x180:r=25:d=20'],
    ...['-f', 'lavfi', '-i', 'sine=frequency=880:duration=20'],
    ...['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', video],
  ]);
  const open = (hash: string) =>
    page.evaluate((h) => {
      location.hash = h;
    }, hash);
  await page.goto(`${BASE}?hub=legacy`);
  await expect(page.locator('[data-demo-banner]')).toBeVisible({ timeout: 30_000 });
  await open('#/library/media');
  await page.locator('input[type=file]').first().setInputFiles(video);
  await expect(
    page.locator('.row.small', { hasText: 'Camp video.mp4' }).getByText('Uploaded', { exact: true }),
  ).toBeVisible({ timeout: 20_000 });

  // The sample's three hymns, and one of them again at the end; it is there after a reload.
  await open('#/library/music');
  const songs = page.getByRole('list', { name: 'Songs' });
  await expect(songs.getByRole('listitem')).toHaveCount(3, { timeout: 20_000 });
  await page.getByRole('button', { name: /^Add Silent Night/ }).click();
  await expect(songs.getByRole('listitem')).toHaveCount(4);
  await page.reload();
  await expect(songs.getByRole('listitem')).toHaveCount(4, { timeout: 20_000 });

  // The video goes into the sample's Pre-service.
  await open('#/playlists');
  await page.getByText('Sample service').first().click();
  await page.locator('[data-playlist-item]').first().click();
  await page.getByRole('button', { name: 'Add to playlist' }).click();
  const list = page.locator('[data-add-popover]');
  await list.getByText('Media', { exact: true }).click();
  await list.getByRole('button', { name: 'Add Camp video' }).click();
  await list.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.locator('[data-playlist-item]').first()).toContainText('1 video');
  await page.getByRole('button', { name: 'Go live', exact: true }).click();
  await expect(page.locator('[data-hub-status]').first()).toContainText('Live', { timeout: 20_000 });
  const grid = page.locator('[data-slide-grid-pane]');
  await page.getByRole('checkbox', { name: 'Click = GO' }).click();
  await grid.getByText('WELCOME', { exact: true }).last().click();
  const strip = page.getByRole('region', { name: 'Music' });
  await expect(strip).toContainText('Silent Night');
  await strip.getByRole('button', { name: 'Next song' }).click();
  await expect(strip).toContainText('Joy to the World');
  await grid.getByText('Camp video', { exact: true }).last().click();
  await expect(strip).toContainText('waits for the video');
  await grid.getByText('WELCOME', { exact: true }).last().click();
  await expect(strip).not.toContainText('waits for the video');
  await expect(strip).toContainText('Joy to the World');
  await strip.getByRole('button', { name: 'Fade out music' }).click();
  await expect(strip).toContainText('Music is off');
  expect(errors).toEqual([]);
});
