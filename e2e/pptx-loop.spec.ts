import { mkdirSync, rmSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { openEditor, openPanel, stored } from './editorhelpers.ts';
import { PORT } from './helpers.ts';
import { hubApi } from './linkhelpers.ts';
import { apiJson, importPptx, liveEvent, type OutputRec, roleWindow } from './pptxlive.ts';
import { LYRIC_LOOP, lyricLoopDeck } from './pptxdecks.ts';

/**
 * A worship lyric deck saved as a looping PowerPoint show, every slide timed (design/27 §8, design/37): it comes in
 * as a deck with its times, the import report says that PowerPoint loops it and where to do the same, and one playlist
 * plays it both ways: by hand, where the Stage shows its words, and as a loop, where the Stage shows standby.
 */

const OUT = 'test-results/pptx-loop';

test('a lyric deck that PowerPoint loops is a deck, and a playlist plays it by hand and as a loop', async ({
  page,
  context,
}) => {
  test.setTimeout(240_000);
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  const a = await hubApi(PORT);
  // Imports are refused while a service is live (another spec may have left one running).
  const before = await apiJson<{ state: { mode: string } }>(a, 'live');
  if (before.state.mode === 'live') await liveEvent(a, { k: 'endService', at: Date.now() });
  const job = await importPptx(a, lyricLoopDeck(OUT));
  const id = job.result!.presentationId;
  const p = await stored(a, id);
  const imported = p as unknown as { kind: string; loop?: unknown; source?: { log?: string } };
  expect(imported.kind).toBe('slides');
  expect(imported.loop).toBeUndefined();
  expect(imported.source?.log).toMatch(/PowerPoint plays this deck as a loop/);

  await openEditor(page, PORT, id);
  await openPanel(page, 'Presentation');
  const report = page.getByRole('region', { name: 'Import report' });
  await expect(report.locator('[data-loops]')).toContainText('choose Play as a loop');

  const pl = await apiJson<{ id: string }>(a, 'playlists', {
    post: {
      name: `Loop ${Date.now()}`,
      items: ['by-hand', 'looping'].map((i) => ({ id: i, kind: 'presentation', presentationId: id })),
    },
  });
  await page.evaluate((pid) => {
    location.hash = `#/playlists/${pid}`;
  }, pl.id);
  await page.locator('[data-playlist-item="looping"]').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Play as a loop' }).click();
  const items = async () =>
    (await apiJson<{ items: { kind: string; defaultSlideMs?: number }[] }>(a, `playlists/${pl.id}`)).items;
  await expect.poll(async () => (await items()).map((it) => it.kind)).toEqual(['presentation', 'loop']);

  // Live: by hand the Stage shows the lyric and stays; in the loop it shows standby and goes on by itself.
  await liveEvent(a, { k: 'goLive', playlistId: pl.id });
  const outs = await apiJson<OutputRec[]>(a, 'settings/outputs');
  const stage = await roleWindow(context, PORT, outs.find((o) => o.kind === 'stage')!, {
    width: 1280,
    height: 720,
  });
  await liveEvent(a, { k: 'go', cueIndex: 0, at: Date.now() });
  await stage.bringToFront();
  await expect(stage.locator('.current')).toContainText(LYRIC_LOOP[0]!, { timeout: 30_000 });
  await expect(stage.locator('body')).not.toContainText('Service starting soon');
  const live = async () => (await apiJson<{ state: { live?: number } }>(a, 'live')).state.live!;
  const first = LYRIC_LOOP.length;
  await liveEvent(a, { k: 'go', cueIndex: first, at: Date.now() });
  await expect(stage.locator('body')).toContainText('Service starting soon');
  await expect.poll(live, { timeout: 15_000 }).toBe(first + 1);
  await liveEvent(a, { k: 'endService', at: Date.now() });
});
