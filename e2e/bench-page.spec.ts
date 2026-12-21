import { existsSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { SONG } from './helpers.ts';
import { HubProcess } from './hubproc.ts';
import { hubApi, login } from './linkhelpers.ts';
import { portOf } from './ports.ts';

/**
 * d/svc deepen 2 (BENCH_PAGE_ON, on in 0.16.0; ORDO_BENCH_PAGE=on for this hub, as before): the hub serves the venue
 * bench page, so a venue machine is measured in its own Chrome without a checkout (design/14 "Measuring on venue machines").
 * The operator's Diagnostics offers "Measure this computer" (only when the hub serves the page); the page, opened in a
 * tab of its own, runs its three parts (the machine and its graphics; slides drawn at 1080p and 4K in a worker with the
 * hub's faces; the compositor in a worker) and offers one JSON download. Headless and quick here: the frame-interval
 * and live runs need a display (`&headless=1`).
 */
const PORT = portOf('bench-page', 0);
/** The faces the hub draws the slide part with on this machine (benchPage.ts `BENCH_FONTS`' first pair). */
const DEJAVU = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf';

type Part = { report?: unknown; error?: string };
type Report = {
  venue: Part & { report?: { machine: { cores: number } } };
  slides: Part & { report?: { rows: { width: number; kind: string }[] } };
  gpuVenue: Part & { report?: { sizes: unknown[] } };
};

test('the operator opens the bench page; it measures the machine, slides and the compositor and offers the JSON', async ({
  context,
  page,
}) => {
  test.setTimeout(300_000);
  const hub = HubProcess.fresh(PORT);
  hub.env.ORDO_BENCH_PAGE = 'on';
  await hub.start();
  try {
    const a = await hubApi(PORT);
    const song = await (await a.post('import/songselect', { data: { text: SONG } })).json();
    const pl = await (
      await a.post('playlists', {
        data: { name: 'Bench', items: [{ id: 'i1', kind: 'presentation', presentationId: song.id }] },
      })
    ).json();
    expect(
      (await a.post('live/events', { data: { id: 'gl', event: { k: 'goLive', playlistId: pl.id } } })).ok(),
    ).toBe(true);
    const op = `http://op.localhost:${PORT}`;
    await login(page, op);

    // Diagnostics links to the page (the hub serves it) and opens it in a tab of its own.
    await page.getByRole('button', { name: 'Diagnostics' }).click();
    const link = page.getByTestId('bench-page-link');
    await expect(link).toBeVisible({ timeout: 15_000 });
    await expect(link).toHaveText('Measure this computer');
    await expect(link).toHaveAttribute('href', '/bench/venue');
    await expect(link).toHaveAttribute('target', '_blank');
    const [tab] = await Promise.all([context.waitForEvent('page'), link.click()]);
    await tab.waitForLoadState();
    expect(new URL(tab.url()).pathname).toBe('/bench/venue');
    await expect(tab.getByRole('heading', { name: 'Measure this computer' })).toBeVisible();

    // A quick headless run of every part (the frame intervals and live runs need a display).
    const errors: string[] = [];
    tab.on('pageerror', (e) => errors.push(e.message));
    await tab.goto(`${op}/bench/venue?quick=1&headless=1`);
    await tab.bringToFront();
    const report = (await (
      await tab.waitForFunction(() => (window as unknown as { __report?: unknown }).__report, undefined, {
        timeout: 240_000,
        polling: 500,
      })
    ).jsonValue()) as Report;
    const text = (await tab.locator('#out').textContent()) ?? '';
    console.log(`bench page:\n${text}`);
    expect(errors).toEqual([]);
    // 1. The machine and its graphics.
    expect(report.venue.error, text).toBeUndefined();
    expect(report.venue.report!.machine.cores).toBeGreaterThan(0);
    // 2. Slides at 1080p and 4K, drawn with the hub's faces (this machine has them); else the part says it is skipped.
    if (existsSync(DEJAVU)) {
      expect(report.slides.error, text).toBeUndefined();
      const widths = new Set(report.slides.report!.rows.map((r) => r.width));
      expect([...widths].sort()).toEqual([1920, 3840]);
      expect(text).toMatch(/slides \(\d+ rows\): slowest raster p95 at 1080p [\d.]+ ms/);
    } else expect(report.slides.error).toMatch(/^skipped: the hub has no sans-serif face/);
    // 3. The compositor: measured, or a clean reason (no WebGPU adapter in this browser).
    if (report.gpuVenue.error !== undefined) expect(report.gpuVenue.error).toMatch(/WebGPU|adapter|device/i);
    else expect(report.gpuVenue.report!.sizes.length).toBeGreaterThan(0);
    // One JSON download of the whole report.
    const save = tab.getByRole('link', { name: 'Download the result' });
    await expect(save).toBeVisible();
    const [download] = await Promise.all([tab.waitForEvent('download'), save.click()]);
    expect(download.suggestedFilename()).toBe('venue.json');
  } finally {
    hub.kill();
  }
});
