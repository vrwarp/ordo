import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import pptxgen from 'pptxgenjs';
import { openPanel, opOrigin, type PresentationRec, slidesOf } from './editorhelpers.ts';
import { hubApi, login } from './linkhelpers.ts';
import { comparable, diffJson } from '../tools/pptx-fidelity/src/equivalence.ts';
import { EMBEDDED_FONT, embeddedTableDeck, ffmpeg } from './pptxdecks.ts';
import { apiJson, importPptx, pptxHub } from './pptxlive.ts';
import { portOf } from './ports.ts';

/**
 * The Import tab's PowerPoint import as a volunteer runs it (design/27 §2 "Where the deck is parsed",
 * design/15 "Import"): a multi-slide deck with a table, a picture and a clip dropped on the PowerPoint drop
 * zone in 'Editable' mode is parsed in the operator's import worker and uploaded with its scene; the hub checks
 * the scene and builds version 1 from it. Checked:
 * - the hub built from the browser's scene (its job log), and Settings › Diagnostics counts the parse;
 * - the table is one table object (M9 tables-conv), measured with the bundled faces on both sides;
 * - what it stored equals what the hub stores when it parses the same deck itself (posted without a scene),
 *   modulo ids, media ids (compared by file) and times;
 * - the deck opens canvas-first with no strip over the stage (nothing is missing), and the slide's
 *   PowerPoint card is in the Slide panel;
 * - with a playlist live the browser does not parse: the hub refuses the import as it always did, and the
 *   Diagnostics page counts the deck as left to the hub.
 * Own hub with the bundled fonts on its own port (e2e/ports.ts row 'pptx-import-tab'), so the table is measured with them.
 */
const PORT = portOf('pptx-import-tab');
const OUT = 'test-results/pptx-import-tab';

/** A deck with a title, a table, a picture and a clip (pptxgenjs; media made by ffmpeg). */
async function importTabDeck(dir: string): Promise<string> {
  mkdirSync(dir, { recursive: true });
  const photo = join(dir, 'photo.png');
  const clip = join(dir, 'clip.mp4');
  ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=s=640x360', '-frames:v', '1', photo]);
  ffmpeg([
    '-f',
    'lavfi',
    '-i',
    'testsrc2=s=320x180:r=10',
    '-t',
    '1',
    '-pix_fmt',
    'yuv420p',
    '-c:v',
    'libx264',
    clip,
  ]);
  const b64 = (f: string, mime: string) => `${mime};base64,${readFileSync(f).toString('base64')}`;
  const p = new pptxgen();
  p.layout = 'LAYOUT_WIDE';
  const s1 = p.addSlide();
  s1.addText('Sunday announcements', { x: 0.8, y: 2.5, w: 11.7, h: 2, fontFace: 'Calibri', fontSize: 54 });
  const s2 = p.addSlide();
  s2.addTable(
    [
      [{ text: 'Event' }, { text: 'When' }],
      [{ text: 'Potluck lunch in the hall after the service' }, { text: 'Sunday 12:30' }],
      [{ text: 'Youth group' }, { text: 'Friday 19:00' }],
    ],
    {
      x: 1,
      y: 1.5,
      w: 11,
      colW: [7, 4],
      fontFace: 'Calibri',
      fontSize: 28,
      border: { pt: 1, color: '666666' },
    },
  );
  const s3 = p.addSlide();
  s3.addImage({ data: b64(photo, 'image/png'), x: 2.2, y: 0.8, w: 8.9, h: 5 });
  s3.addText('Our new hall', { x: 0.8, y: 6.1, w: 11.7, h: 1, fontFace: 'Calibri', fontSize: 36 });
  const s4 = p.addSlide();
  s4.addMedia({ type: 'video', data: b64(clip, 'video/mp4'), x: 1.7, y: 1.2, w: 9.9, h: 5.6 });
  const file = join(dir, 'Announcements.pptx');
  writeFileSync(file, (await p.write({ outputType: 'nodebuffer' })) as Buffer);
  return file;
}

type Job = { id: string; kind: string; state: string; log: string[]; result?: { presentationId: string } };

test('a deck dropped on the Import tab is parsed in the browser and stored as the hub stores it', async ({
  page,
}) => {
  test.setTimeout(300_000);
  rmSync(OUT, { recursive: true, force: true });
  const deck = await importTabDeck(join(OUT, 'deck'));
  const hub = await pptxHub(PORT);
  try {
    const a = await hubApi(PORT);
    await login(page, opOrigin(PORT));
    await page.evaluate(() => {
      location.hash = '#/library/import';
    });
    await page.locator('input[name="pptx-import-mode"][value="native"]').check();
    await page.locator('input[type=file][accept*=".pptx"]').setInputFiles(deck);
    const card = page.locator('[data-pptx-import]').first();
    await expect(card.getByText(/^Done$/)).toBeVisible({ timeout: 120_000 });

    // The hub built version 1 from the browser's scene, and the browser counted its parse.
    const jobs = (await (await a.get('jobs')).json()) as Job[] | { jobs: Job[] };
    const job = (Array.isArray(jobs) ? jobs : jobs.jobs).find((j) => j.kind === 'pptx-native')!;
    const full = await apiJson<Job>(a, `jobs/${job.id}`);
    expect(full.log.join('\n')).toMatch(/parsed in the browser: the hub checked its scene/);
    const fromBrowser = await apiJson<PresentationRec>(a, `presentations/${full.result!.presentationId}`);

    // The same deck parsed by the hub itself (no scene): the same presentation.
    const hubJob = await importPptx(a, deck);
    const fromHub = await apiJson<PresentationRec>(a, `presentations/${hubJob.result!.presentationId}`);
    const media = (await apiJson<{ id: string; original: { hash: string } }[]>(a, 'media')).map(
      (m) => [m.id, m.original.hash] as const,
    );
    const fileOf = new Map(media);
    expect(slidesOf(fromBrowser).length).toBe(4);
    // Modulo ids, media ids (by their file), times and the import log: no difference at all.
    const same = (p: PresentationRec) => comparable({ ...p, title: '' }, (id) => fileOf.get(id));
    expect(diffJson(same(fromHub), same(fromBrowser))).toEqual([]);
    // The table, the picture and the clip are there as objects (the table one table object, M9 tables-conv).
    expect(
      slidesOf(fromBrowser)[1]!.objects.filter((o) => o.type === 'shape' && (o as { table?: unknown }).table),
    ).toHaveLength(1);
    expect(slidesOf(fromBrowser)[2]!.objects.some((o) => o.type === 'image')).toBe(true);
    expect(
      slidesOf(fromBrowser)[3]!.objects.some((o) => o.type === 'image' && (o as { play?: unknown }).play),
    ).toBe(true);

    // Canvas-first editor: no strip over a slide that came in whole; its PowerPoint card is in the Slide panel.
    await card.getByRole('button', { name: 'Edit' }).click();
    await expect(page.locator('.ed-toolbar-calm')).toBeVisible();
    await expect(page.locator('[data-pptx-stage-pill]')).toHaveCount(0);
    await openPanel(page, 'Slide');
    await expect(page.locator('[data-pptx-card]')).toBeVisible();
    await expect(page.locator('[data-pptx-card] [data-class]')).toHaveAttribute('data-class', 'native');

    // Settings › Diagnostics counts the parse.
    await page.evaluate(() => {
      location.hash = '#/settings/diagnostics';
    });
    await expect(page.locator('[data-import-parsed]')).toHaveText('1');

    // With a playlist live the browser leaves the parse to the hub, which imports it during the service.
    const song = await (
      await a.post('import/songselect', { data: { text: 'Live song\n\nVerse 1\nLine one' } })
    ).json();
    const pl = await (
      await a.post('playlists', {
        data: { name: 'Live', items: [{ id: 'i1', kind: 'presentation', presentationId: song.id }] },
      })
    ).json();
    expect(
      (await a.post('live/events', { data: { id: 'gl', event: { k: 'goLive', playlistId: pl.id } } })).ok(),
    ).toBe(true);
    await page.evaluate(() => {
      location.hash = '#/library/import';
    });
    // The nav's Live link with its dot: the operator knows the playlist is live.
    await expect(page.getByRole('link', { name: 'Live, on air' })).toBeVisible({ timeout: 20_000 });
    await page.locator('input[type=file][accept*=".pptx"]').setInputFiles(deck);
    await expect(
      page
        .locator('[data-pptx-import]')
        .first()
        .getByText(/^Done$/),
    ).toBeVisible({ timeout: 120_000 });
    await page.evaluate(() => {
      location.hash = '#/settings/diagnostics';
    });
    await expect(page.locator('[data-import-reason="live"]')).toContainText('a playlist was live');
    await expect(page.locator('[data-import-parsed]')).toHaveText('1');
  } finally {
    hub.kill();
  }
});

/**
 * C4 (track B): a deck whose table wraps text in the deck's embedded face, dropped on the Import tab of a hub with
 * ORDO_EMBEDDED_FONTS and ORDO_BROWSER_FONTS on: the import worker starts the font decode worker (never before the
 * deck is dropped: the first load is untouched), decodes the face with the hub's decoder, measures the table with it
 * and names it in the scene; the hub decodes the face itself, finds the same one and keeps the scene. What it stores
 * equals what it stores when it parses the same deck itself. (With the switch off the hub refuses such a scene as in
 * 0.14.0: unit-tested, `apps/hub/test/pptx-browser-fonts.test.ts`.)
 */
test('a deck with an embedded face is parsed in the browser and the hub keeps its scene (C4)', async ({
  page,
  context,
}) => {
  test.setTimeout(240_000);
  const dir = join(OUT, 'fonts');
  rmSync(dir, { recursive: true, force: true });
  const deck = embeddedTableDeck(dir);
  const hub = await pptxHub(PORT, { ORDO_EMBEDDED_FONTS: 'on', ORDO_BROWSER_FONTS: 'on' });
  try {
    const a = await hubApi(PORT);
    // Every script the page and its workers load (the service worker's own precache fetches left out: it precaches
    // every worker of the build, as for every other worker).
    const loaded: string[] = [];
    context.on('request', (r) => {
      if (!r.serviceWorker()) loaded.push(r.url());
    });
    const decodeWorker = (urls: string[]) => urls.filter((u) => /fontDecode\.worker/.test(u));
    await login(page, opOrigin(PORT));
    await page.evaluate(() => {
      location.hash = '#/library/import';
    });
    await page.locator('input[name="pptx-import-mode"][value="native"]').check();
    const caps = await apiJson<{ embeddedFonts?: { hub: boolean; browser: boolean } }>(a, 'capabilities');
    expect(caps.embeddedFonts).toEqual({ hub: true, browser: true });
    // Lazy: nothing has loaded the decoder before the deck is dropped.
    expect(decodeWorker(loaded)).toEqual([]);
    const before = loaded.length;
    await page.locator('input[type=file][accept*=".pptx"]').setInputFiles(deck);
    const card = page.locator('[data-pptx-import]').first();
    await expect(card.getByText(/^Done$/)).toBeVisible({ timeout: 120_000 });
    expect(decodeWorker(loaded.slice(before)).length).toBeGreaterThan(0);

    const jobs = (await (await a.get('jobs')).json()) as Job[] | { jobs: Job[] };
    const job = (Array.isArray(jobs) ? jobs : jobs.jobs).find((j) => j.kind === 'pptx-native')!;
    const full = await apiJson<Job>(a, `jobs/${job.id}`);
    const log = full.log.join('\n');
    expect(log).toMatch(/parsed in the browser: the hub checked its scene/);
    expect(log).toMatch(/1 embedded face\(s\) matched/);
    expect(log).not.toMatch(/was not used/);
    const pid = full.result!.presentationId;
    const fromBrowser = await apiJson<PresentationRec>(a, `presentations/${pid}`);
    // The face is the hub's own row, scoped to the presentation.
    const fonts = await apiJson<{ family: string; scope?: string }[]>(a, 'fonts');
    expect(fonts.filter((f) => f.family === EMBEDDED_FONT.family).map((f) => f.scope)).toContain(pid);

    // The same deck parsed by the hub itself (no scene): the same presentation.
    const hubJob = await importPptx(a, deck);
    expect(hubJob.log.join('\n')).not.toMatch(/the hub checked its scene/);
    const fromHub = await apiJson<PresentationRec>(a, `presentations/${hubJob.result!.presentationId}`);
    const same = (p: PresentationRec) => comparable({ ...p, title: '' }, () => undefined);
    expect(diffJson(same(fromHub), same(fromBrowser))).toEqual([]);
    expect(
      slidesOf(fromBrowser)[0]!.objects.filter((o) => o.type === 'shape' && (o as { table?: unknown }).table),
    ).toHaveLength(1);

    await page.evaluate(() => {
      location.hash = '#/settings/diagnostics';
    });
    await expect(page.locator('[data-import-parsed]')).toHaveText('1');
  } finally {
    hub.kill();
  }
});
