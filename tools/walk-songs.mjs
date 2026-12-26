import { mkdirSync } from 'node:fs';
import { chromium } from '@playwright/test';

/*
 * The pictures of the songs walkthrough (prd/11 J19 to J23), taken in the demo: `ORDO_VM=off pnpm build:pages`, then
 * `node tools/serve-demo.mjs`, then `node tools/walk-songs.mjs <folder>`.
 */
const S = process.argv[2] ?? 'test-results/walk-songs';
const BASE = 'http://localhost:5173/ordo/';
(async () => {
  mkdirSync(S, { recursive: true });
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  await page.addInitScript(() => localStorage.setItem('ordo.myName', 'Sam'));
  const shot = async (n, p = page) => {
    await p.waitForTimeout(900);
    await p.screenshot({ path: `${S}/${n}.jpg`, type: 'jpeg', quality: 82 });
    console.log('shot', n);
  };
  await page.goto(`${BASE}?hub=legacy`);
  await page.getByRole('link', { name: 'Decks' }).waitFor({ timeout: 40000 });
  // A second version of a hymn, as a library that has grown has: no verse 3.
  console.log(
    await page.evaluate(async () => {
      const all = await (await fetch('api/v1/presentations')).json();
      const p = all.find((x) => x.title === 'Amazing Grace');
      const q = structuredClone(p);
      const id = () => 'w' + Math.random().toString(36).slice(2, 12);
      q.id = id();
      q.title = 'Amazing Grace (short)';
      q.rev = 0;
      q.sections = q.sections.filter((s) => s.short !== 'V3');
      q.arrangements = [];
      delete q.backgroundMediaId;
      delete q.createdAt;
      delete q.updatedAt;
      const r = await fetch('api/v1/presentations', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-ordo': '1' },
        body: JSON.stringify(q),
      });
      return [
        r.status,
        (await r.text()).slice(0, 200),
        p.sections.map((s) => s.short),
        p.arrangements.length,
      ];
    }),
  );
  await page.getByRole('link', { name: 'Decks' }).click();
  await page.getByRole('button', { name: /^Sermon/ }).click();
  const title = page.getByLabel('Presentation title');
  await title.fill('Youth night');
  await title.press('Enter');
  await page.waitForTimeout(1500);
  // J19
  await page.getByRole('button', { name: 'Song', exact: true }).click();
  await page.getByRole('searchbox', { name: 'Search songs' }).fill('a wretch like me');
  await page.waitForTimeout(500);
  await page.locator('.song-list button').first().click();
  await shot('19-versions');
  // J20
  await page.getByLabel('Order').fill('v1 c v2 c');
  await page.locator('.song-looks').scrollIntoViewIfNeeded();
  await page.locator('.song-chosen').evaluate((e) => {
    e.scrollTop = 190;
  });
  await shot('20-looks');
  await page.locator('[data-song-look="song"]').click();
  await page.locator('[data-song-bar]').waitFor();
  await page.waitForTimeout(1500);
  await shot('20-added');
  const order = page.locator('[data-song-bar] .order input');
  await page.locator('.ed-slide-card', { hasText: 'Chorus · 2 of 2' }).click();
  const box = await page.locator('[data-stage-box]').boundingBox();
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('I once was lost, but now am found');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Was blind, but now I see (x2)');
  await page.keyboard.press('Escape');
  await page.locator('[data-song-note]').waitFor();
  await page.waitForTimeout(900);
  await shot('20-both');
  await page.getByRole('button', { name: 'Only this one' }).click();
  await shot('20-one');
  await order.fill('v1 c x v2 c');
  await order.press('Enter');
  await shot('20-unknown');
  await order.press('Escape');
  await order.fill('v1 c v2 c c2');
  await order.press('Enter');
  await shot('20-order');
  await page.getByRole('button', { name: 'Look' }).click();
  await shot('20-look-menu');
  await page.getByRole('menuitem', { name: 'This deck’s theme' }).click();
  await shot('20-theme');
  await page.getByRole('button', { name: /^Undo/ }).first().click();
  await page.waitForTimeout(500);
  // A second song, with a moving background.
  await page
    .getByRole('button', { name: 'Edit', exact: true })
    .first()
    .focus()
    .catch(() => {});
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Insert', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Song…' }).click();
  await page.getByRole('searchbox', { name: 'Search songs' }).fill('holy');
  await page.waitForTimeout(400);
  await page.locator('.song-list button').first().click();
  await shot('20-moving');
  await page.locator('[data-song-look="song"]').click();
  await page.waitForTimeout(2500);
  // J21
  await page.locator('.ed-slide-card').first().click();
  await page.getByRole('button', { name: 'Where to present' }).click();
  await shot('21-where');
  const opened = ctx.waitForEvent('page');
  await page.getByRole('menuitem', { name: 'Present in a window for a video call' }).click();
  const show = await opened;
  await show.setViewportSize({ width: 1280, height: 720 });
  await page.bringToFront();
  await page.getByRole('button', { name: 'All slides' }).click();
  await page.waitForTimeout(3000);
  const part = (n, i = 0) =>
    page
      .locator('.presenter-part')
      .filter({ has: page.locator('h4', { hasText: n }) })
      .nth(i);
  await part(/^Chorus$/)
    .getByRole('button')
    .click();
  await shot('21-grid');
  await shot('21-tv', show);
  await part(/^Verse 1$/)
    .getByRole('button')
    .click();
  await shot('21-back');
  await part(/^Verse 3/)
    .getByRole('button')
    .click();
  await shot('22-grid');
  await shot('22-tv', show);
  await page.bringToFront();
  await page.keyboard.press('PageDown');
  await shot('22-next');
  // Moving background, over two slides
  await part(/^Verse 1$/, 1)
    .getByRole('button')
    .click();
  const vids = () =>
    show.evaluate(() =>
      [...document.querySelectorAll('video')].map((v) => [
        v.src.slice(-14),
        +v.currentTime.toFixed(2),
        v.paused,
      ]),
    );
  await page.waitForTimeout(2500);
  console.log('video', JSON.stringify(await vids()));
  await shot('20-move1', show);
  await page.bringToFront();
  await page.keyboard.press('PageDown');
  await page.waitForTimeout(1500);
  console.log('video after Next', JSON.stringify(await vids()));
  await shot('20-move2', show);
  // J23
  await page.bringToFront();
  await page.keyboard.press('w');
  await page.getByRole('button', { name: 'Show words' }).waitFor();
  await shot('23-off');
  await shot('23-tv', show);
  console.log('video words off', JSON.stringify(await vids()));
  await page.bringToFront();
  await page.keyboard.press('w');
  await shot('23-tv-back', show);
  // After the song
  await page.bringToFront();
  await page.keyboard.press('PageDown');
  await page.keyboard.press('PageDown');
  await shot('21-after', page);
  await shot('21-after-tv', show);
  await page.getByRole('button', { name: 'End show' }).click();
  await b.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
