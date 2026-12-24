import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { type APIRequestContext, expect, type Locator, type Page, test } from '@playwright/test';
import pptxgen from 'pptxgenjs';
import { pro7Type } from '../packages/importers/src/proto.ts';
import { portOf } from './ports.ts';
import {
  clickObject,
  editorHub,
  editorState,
  frames,
  openEditor,
  opOrigin,
  type PresentationRec,
  slidesOf,
} from './editorhelpers.ts';
import { uploadMedia } from './helpers.ts';
import type { HubProcess } from './hubproc.ts';
import { hubApi, login } from './linkhelpers.ts';
import { decodePng, type Pixels } from './png.ts';
import { ffmpeg } from './pptxdecks.ts';
import {
  apiJson,
  at,
  cacheReady,
  capture,
  importPptx,
  liveEvent,
  type OutputRec,
  roleWindow,
  settledOn,
} from './pptxlive.ts';

/**
 * A ProPresenter song as a church brings it in (design/20 "ProPresenter"): one `.pro` picked from the NAS,
 * its picture from its folder, on its presentation's background colour. The picture keeps its round
 * corners with its shadow (design/27 §7.1 "Picture effects"), and the editor's background replace shows the
 * new picture instead of a slide still covered by the colour it was imported on (the backdrop,
 * `origin.role: 'bg'`). Its port: e2e/ports.ts row 'pro7-import'.
 */
const PORT = portOf('pro7-import');
const OUT = 'test-results/pro7-import';

const BLUE = { red: 0.1, green: 0.2, blue: 0.55, alpha: 1 };
/** The picture element: a rounded rectangle with a drop shadow up and to the right (ProPresenter's 315 degrees). */
const PICTURE = { x: 660, y: 120, w: 600, h: 400 };

function rtf(text: string): Uint8Array {
  return new TextEncoder().encode(
    `{\\rtf1\\ansi\\ansicpg1252\\cocoartf2639\n{\\fonttbl\\f0\\fnil\\fcharset0 Helvetica;}\n` +
      `{\\colortbl;\\red255\\green255\\blue255;}\n\\pard\\qc\\f0\\fs120 \\cf1 ${text}}`,
  );
}

/** A song of one slide: a lyric under a rounded, shadowed picture of `Media/hall.png`, on a blue background. */
function song(): Uint8Array {
  const t = pro7Type('rv.data.Presentation');
  const slide = {
    size: { width: 1920, height: 1080 },
    elements: [
      {
        element: {
          uuid: { string: 'E-LYRIC' },
          name: 'Lyric',
          bounds: { origin: { x: 160, y: 700 }, size: { width: 1600, height: 260 } },
          opacity: 1,
          text: { rtfData: rtf('Holy, holy, holy') },
        },
      },
      {
        element: {
          uuid: { string: 'E-HALL' },
          name: 'Hall',
          bounds: { origin: { x: PICTURE.x, y: PICTURE.y }, size: { width: PICTURE.w, height: PICTURE.h } },
          opacity: 1,
          path: { shape: { type: 'TYPE_ROUNDED_RECTANGLE', roundedRectangle: { roundness: 0.4 } } },
          shadow: { enable: true, angle: 315, offset: 24, radius: 12, opacity: 1, color: { alpha: 1 } },
          fill: {
            enable: true,
            media: {
              url: { absoluteString: 'file:///Users/worship/Documents/ProPresenter/Media/hall.png' },
              image: { drawing: { scaleBehavior: 'SCALE_BEHAVIOR_STRETCH' } },
            },
          },
          text: { rtfData: rtf('') },
        },
      },
    ],
  };
  return t
    .encode(
      t.fromObject({
        uuid: { string: 'P-HOLY' },
        name: 'Holy Holy Holy',
        background: { isEnabled: true, color: BLUE },
        cues: [
          {
            uuid: { string: 'C-1' },
            isEnabled: true,
            actions: [
              {
                uuid: { string: 'A-1' },
                type: 'ACTION_TYPE_PRESENTATION_SLIDE',
                isEnabled: true,
                slide: { presentation: { baseSlide: slide } },
              },
            ],
          },
        ],
      }),
    )
    .finish();
}

/** The editor's canvas as drawn, and the colour at a logical slide point. */
async function canvas(page: Page, file: string): Promise<(x: number, y: number) => [number, number, number]> {
  await frames(page);
  const png = await page.locator('.canvasbox .konvajs-content').first().screenshot({ path: file });
  const img: Pixels = decodePng(png);
  return (x, y) => {
    const px = Math.min(img.width - 1, Math.round((x * img.width) / 1920));
    const py = Math.min(img.height - 1, Math.round((y * img.height) / 1080));
    const o = (py * img.width + px) * 4;
    return [img.data[o]!, img.data[o + 1]!, img.data[o + 2]!];
  };
}

const near = (c: [number, number, number], want: [number, number, number], tol = 40) =>
  c.every((v, i) => Math.abs(v - want[i]!) <= tol);

/** The song and its picture on the NAS (the hub's import root), imported from its path; a red picture uploaded. */
async function importSong(
  a: APIRequestContext,
  hub: HubProcess,
): Promise<{ id: string; p: PresentationRec; series: { id: string } }> {
  const folder = resolve(hub.dataDir, 'import', 'Sunday');
  mkdirSync(join(folder, 'Media'), { recursive: true });
  ffmpeg([
    '-f',
    'lavfi',
    '-i',
    'color=c=0x22aa44:s=600x400',
    '-frames:v',
    '1',
    join(folder, 'Media', 'hall.png'),
  ]);
  writeFileSync(join(folder, 'Holy Holy Holy.pro'), song());
  const red = join(OUT, 'series-red.png');
  ffmpeg(['-f', 'lavfi', '-i', 'color=c=0xdd2222:s=1920x1080', '-frames:v', '1', red]);
  const series = await uploadMedia(a, red, 'image/png', true);

  const queued = await apiJson<{ id: string }>(a, 'import/pro7', {
    post: { path: join(folder, 'Holy Holy Holy.pro') },
  });
  type Job = { state: string; log: string[]; result?: { presentationId?: string; media?: number } };
  let job: Job | undefined;
  await expect
    .poll(
      async () => {
        job = await apiJson<Job>(a, `jobs/${queued.id}`);
        return job.state;
      },
      { timeout: 60_000 },
    )
    .toMatch(/^(done|failed)$/);
  expect(job!.state, job!.log.join('\n')).toBe('done');
  // The picture beside the song came with it ("Media found alongside is uploaded").
  expect(job!.result?.media, job!.log.join('\n')).toBe(1);
  const id = job!.result!.presentationId!;
  const p = await apiJson<PresentationRec>(a, `presentations/${id}`);
  // The picture's media job (its delivery file) is done before the song goes live.
  for (const o of slidesOf(p)[0]!.objects as { type: string; mediaId?: string }[])
    if (o.type === 'image' && o.mediaId)
      await expect
        .poll(async () => (await apiJson<{ state: string }>(a, `media/${o.mediaId}`)).state, {
          timeout: 60_000,
        })
        .toBe('ready');
  return { id, p, series };
}

const BLUE_PX: [number, number, number] = [26, 51, 140];
const GREEN_PX: [number, number, number] = [34, 170, 68];
const RED_PX: [number, number, number] = [221, 34, 34];

test.describe.configure({ mode: 'serial' });

test('a ProPresenter song from the NAS: its picture from its folder, round with its shadow, its colour replaceable', async ({
  page,
}) => {
  test.setTimeout(240_000);
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  const hub = await editorHub(PORT);
  try {
    const a = await hubApi(PORT);
    const { id, p, series } = await importSong(a, hub);
    // The presentation's colour is the slide's backdrop; the picture keeps its corner radius and shadow.
    const [backdrop, picture] = slidesOf(p)[0]!.objects as {
      type: string;
      origin?: { role?: string };
      radius?: number;
      shadow?: unknown;
    }[];
    expect(backdrop).toMatchObject({ type: 'shape', origin: { src: 'pro7', role: 'bg' } });
    // The radius is the roundness of the shorter side, as ProPresenter's exports measure: 0.4 of 400 px.
    expect(picture).toMatchObject({ type: 'image', radius: 160 });
    expect(picture!.shadow).toBeDefined();
    await openEditor(page, PORT, id);
    const before = await canvas(page, join(OUT, 'imported.png'));
    const blue = BLUE_PX;
    expect(near(before(40, 40), blue), `${before(40, 40)}`).toBe(true);
    expect(near(before(PICTURE.x + PICTURE.w / 2, PICTURE.y + PICTURE.h / 2), GREEN_PX)).toBe(true);
    // The round corner: outside the corner's arc the slide shows, not the picture (#20 drew it square).
    const corner = before(PICTURE.x + 6, PICTURE.y + 6);
    expect(near(corner, GREEN_PX), `${corner}`).toBe(false);
    // The shadow, up and to the right of the picture, darkens the blue; below the picture there is none.
    const shade = before(PICTURE.x + PICTURE.w + 10, PICTURE.y + PICTURE.h / 2);
    expect(shade[2], `${shade}`).toBeLessThan(blue[2] - 30);
    const above = before(PICTURE.x + PICTURE.w / 2, PICTURE.y - 10);
    expect(above[2], `${above}`).toBeLessThan(blue[2] - 30);
    const below = before(PICTURE.x + PICTURE.w / 2, PICTURE.y + PICTURE.h + 10);
    expect(near(below, blue), `${below}`).toBe(true);

    // Replace the slide's background: the new picture shows where the imported colour was.
    await page.getByRole('button', { name: 'Slide', exact: true }).click();
    const section = page.locator('[data-slide-background]');
    await section.getByRole('button', { name: 'Replace…' }).click();
    await page.getByRole('dialog').locator('.thumb', { hasText: 'series-red' }).click();
    await expect
      .poll(async () => slidesOf((await editorState(page)).draft!)[0]!.backgroundMediaId)
      .toBe(series.id);
    const replaced = slidesOf((await editorState(page)).draft!)[0]!.objects as { type: string }[];
    expect(replaced.map((o) => o.type)).toEqual(['image', 'text']);
    await expect
      .poll(async () => near((await canvas(page, join(OUT, 'replaced.png')))(40, 40), RED_PX))
      .toBe(true);
  } finally {
    hub.kill();
  }
});

test("a Background override for this service shows on the song's slides, its picture still round and shadowed", async ({
  context,
}) => {
  test.setTimeout(240_000);
  mkdirSync(OUT, { recursive: true });
  const hub = await editorHub(PORT);
  try {
    const a = await hubApi(PORT);
    const { id, series } = await importSong(a, hub);
    // The item's Background override: the series picture for this service.
    const pl = await apiJson<{ id: string }>(a, 'playlists', {
      post: {
        name: 'Sunday',
        items: [{ id: 'song', kind: 'presentation', presentationId: id, backgroundMediaId: series.id }],
      },
    });
    await liveEvent(a, { k: 'goLive', playlistId: pl.id });
    const outs = await apiJson<OutputRec[]>(a, 'settings/outputs');
    const audience = outs.find((o) => o.hostIndex === 1 && o.kind !== 'stage')!;
    const w = await roleWindow(context, PORT, audience, { width: 1920, height: 1080 }, 'renderer=2d');
    await cacheReady(w);
    await liveEvent(a, { k: 'go', cueIndex: 0, at: Date.now() });
    await settledOn(w, 0);
    const shot = await capture(w, join(OUT, 'override.png'));
    // The override shows where the song's colour was (its backdrop is not drawn over it).
    expect(near(at(shot, [40, 40]), RED_PX), `${at(shot, [40, 40])}`).toBe(true);
    // The picture, prepared by the output with its round corners and its shadow over the override.
    expect(near(at(shot, [PICTURE.x + PICTURE.w / 2, PICTURE.y + PICTURE.h / 2]), GREEN_PX)).toBe(true);
    const corner = at(shot, [PICTURE.x + 6, PICTURE.y + 6]);
    expect(near(corner, RED_PX), `${corner}`).toBe(true);
    const shade = at(shot, [PICTURE.x + PICTURE.w + 10, PICTURE.y + PICTURE.h / 2]);
    expect(shade[0], `${shade}`).toBeLessThan(RED_PX[0] - 60);
  } finally {
    hub.kill();
  }
});

/** A song of one lyric slide per font, its fonts named as a Mac's ProPresenter stores them. */
function songIn(name: string, fonts: readonly string[]): Uint8Array {
  const t = pro7Type('rv.data.Presentation');
  const text = (font: string) =>
    new TextEncoder().encode(
      `{\\rtf1\\ansi\\ansicpg1252\\cocoartf2639\n{\\fonttbl\\f0\\fnil\\fcharset0 ${font};}\n` +
        `{\\colortbl;\\red255\\green255\\blue255;}\n\\pard\\qc\\f0\\fs160 \\cf1 Holy, holy, holy}`,
    );
  return t
    .encode(
      t.fromObject({
        uuid: { string: `P-${name}` },
        name,
        background: { isEnabled: true, color: BLUE },
        cues: fonts.map((font, i) => ({
          uuid: { string: `C-${i}` },
          isEnabled: true,
          actions: [
            {
              uuid: { string: `A-${i}` },
              type: 'ACTION_TYPE_PRESENTATION_SLIDE',
              isEnabled: true,
              slide: {
                presentation: {
                  baseSlide: {
                    size: { width: 1920, height: 1080 },
                    elements: [
                      {
                        element: {
                          uuid: { string: `E-${i}` },
                          name: 'Lyric',
                          bounds: { origin: { x: 160, y: 340 }, size: { width: 1600, height: 400 } },
                          opacity: 1,
                          text: { rtfData: text(font) },
                        },
                      },
                    ],
                  },
                },
              },
            },
          ],
        })),
      }),
    )
    .finish();
}

/**
 * Font matches (packages/domain/src/standins.ts) as a church uses them: a song in two Mac fonts the hub lacks, their
 * matches used from the import's card, drawn at once, kept over a reload, undone and drawn as before without one, and
 * not to be changed during a service. One on its way is shown after a reload too, can be cancelled, and waits for the
 * end of a service. The song's third font is one Google Fonts has itself. Google is e2e/google-fonts-stub.mjs in the hub: every match is Liberation Mono,
 * which nobody could take for the Liberation Sans that draws the text without a match.
 */
test('the fonts an import lacks: a match used from its card, on the Fonts page, undone, and left alone while live', async ({
  page,
  context,
}) => {
  test.setTimeout(240_000);
  mkdirSync(OUT, { recursive: true });
  const down = resolve(OUT, 'google-is-down');
  const hold = resolve(OUT, 'google-does-not-answer');
  writeFileSync(down, '');
  rmSync(hold, { force: true });
  const hub = await editorHub(PORT, {
    NODE_OPTIONS: `--import ${pathToFileURL(resolve('e2e/google-fonts-stub.mjs')).href}`,
    ORDO_E2E_GOOGLE_FONT: '/usr/share/fonts/truetype/liberation/LiberationMono-Regular.ttf',
    ORDO_E2E_GOOGLE_DOWN: down,
    ORDO_E2E_GOOGLE_HOLD: hold,
  });
  try {
    const a = await hubApi(PORT);
    const folder = resolve(hub.dataDir, 'import', 'Songs');
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      join(folder, 'Holy.pro'),
      songIn('Holy', ['Avenir-Book', 'Futura-Medium', 'Oswald-Regular']),
    );
    const queued = await apiJson<{ id: string }>(a, 'import/pro7', {
      post: { path: join(folder, 'Holy.pro') },
    });
    type Job = {
      state: string;
      log: string[];
      result?: { presentationId?: string; missingFonts?: string[] };
    };
    let job: Job | undefined;
    await expect
      .poll(async () => (job = await apiJson<Job>(a, `jobs/${queued.id}`)).state, { timeout: 60_000 })
      .toBe('done');
    expect(job!.result!.missingFonts).toEqual(['Avenir', 'Futura', 'Oswald']);
    const id = job!.result!.presentationId!;

    // The editor stays open beside the card: what it draws must follow without a reload.
    const editor = await context.newPage();
    await openEditor(editor, PORT, id);
    const drawn = async (file: string) => {
      await canvas(editor, join(OUT, file));
      return readFileSync(join(OUT, file)).toString('base64');
    };
    const before = await drawn('no-match.png');

    await login(page, opOrigin(PORT));
    await page.evaluate(() => {
      location.hash = '#/library/import';
    });
    const card = page.locator('[data-missing-fonts]');
    const useGeom = card.getByRole('button', { name: 'Use Geom for Avenir' });
    const undoGeom = card.getByRole('button', { name: 'Undo: stop using Geom for Avenir' });
    await expect(useGeom).toBeVisible();
    await expect(card).toContainText('Applies to every presentation that uses these fonts, on every screen.');

    // Google out of reach: the reason in the row, nothing changed, the button still there and focused.
    await useGeom.click();
    await expect(card.getByRole('alert')).toContainText(
      'Could not add Geom for Avenir: The hub could not reach Google Fonts. Check its internet connection.',
      { timeout: 30_000 },
    );
    await expect(useGeom).toBeFocused();
    expect(await drawn('no-match-after-failure.png')).toBe(before);

    // On its way: said after a reload too, and cancelled there; the other one is still added.
    rmSync(down);
    writeFileSync(hold, '');
    await card.getByRole('button', { name: 'Use all 2 matches' }).click();
    await expect(card.getByRole('button', { name: 'Adding matches: 0 of 2' })).toBeVisible();
    await page.reload();
    await expect(card).toContainText('Avenir: Adding Geom…', { timeout: 20_000 });
    // After the reload the row turned from 'Use' to 'Cancel': a press this soon is not taken (`DOUBLE_PRESS_MS`).
    await page.waitForTimeout(700);
    await card.getByRole('button', { name: 'Cancel adding Jost for Futura' }).click();
    const useJost = card.getByRole('button', { name: 'Use Jost for Futura' });
    await expect(useJost).toBeFocused();
    await expect(card).toContainText('Avenir: Adding Geom…');
    rmSync(hold);
    await expect(card).toContainText('Avenir is drawn with Geom now. Upload Avenir for exact line breaks.', {
      timeout: 30_000,
    });
    await expect(useJost).toBeVisible();
    // A press this soon after the button changed is taken for the second of a double press (`DOUBLE_PRESS_MS`).
    await page.waitForTimeout(700);
    await useJost.click();
    await expect(card).toContainText('Futura is drawn with Jost now.', { timeout: 30_000 });
    await expect(card.getByRole('alert')).toHaveCount(0);
    await expect(card.getByRole('button', { name: /^Use all/ })).toHaveCount(0);
    await expect.poll(() => drawn('match.png'), { timeout: 20_000 }).not.toBe(before);

    // The library says so, not this visit: a reload shows the same.
    await page.reload();
    await expect(undoGeom).toBeVisible({ timeout: 20_000 });

    // Undone: drawn as before the match, in the page that was open all along.
    await undoGeom.click();
    await expect(useGeom).toBeVisible({ timeout: 20_000 });
    await expect.poll(() => drawn('undone.png'), { timeout: 20_000 }).toBe(before);

    // The Fonts page: Futura's match with its Remove, and Avenir missing again, named by this song.
    await card.getByRole('link', { name: 'Upload fonts' }).click();
    const matched = page.getByRole('region', { name: 'Matched fonts' });
    const missing = page.getByRole('region', { name: 'Missing fonts' });
    await expect(matched).toContainText('Drawn with Jost and Poppins');
    await expect(missing).toContainText('Named by 1 presentation');
    // What there is to do comes before the long list of the fonts that are here.
    const top = async (l: Locator) => (await l.boundingBox())!.y;
    const hubFonts = page.getByText(/^Hub Fonts \(\d+\)$/);
    expect(await top(missing)).toBeLessThan(await top(matched));
    expect(await top(matched)).toBeLessThan(await top(hubFonts));
    // A font Google Fonts has itself: its download, as on the card. The keyboard's focus follows each family's row.
    await expect(missing).toContainText('Google Fonts has it.');
    await expect(missing).not.toContainText('No close match');
    await missing.getByRole('button', { name: 'Download Oswald from Google Fonts' }).press('Enter');
    await expect(page.getByRole('button', { name: /^Oswald 1 weight/ })).toBeFocused({ timeout: 30_000 });
    await missing.getByRole('button', { name: 'Use Geom for Avenir' }).press('Enter');
    await expect(matched).toContainText('Drawn with Geom and Nunito Sans', { timeout: 30_000 });
    await expect(matched.getByRole('button', { name: /^Avenir/ })).toBeFocused();
    await expect(missing).toHaveCount(0);
    await matched.getByRole('button', { name: 'Remove the match for Futura' }).click();
    const ask = page.getByRole('dialog').filter({ hasText: 'Remove match' });
    await expect(ask).toContainText('Stop drawing Futura with Jost and Poppins?');
    await ask.getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(missing).toContainText('Futura');
    await expect(matched).not.toContainText('Futura');
    await expect(missing.getByRole('button', { name: 'Use Jost for Futura' })).toBeFocused();

    // During a service nothing here can be changed, and the page says why; the hub refuses it too.
    const pl = await apiJson<{ id: string }>(a, 'playlists', {
      post: { name: 'Sunday', items: [{ id: 'song', kind: 'presentation', presentationId: id }] },
    });
    await liveEvent(a, { k: 'goLive', playlistId: pl.id });
    const why = 'A service is running. Fonts can be changed after it ends.';
    await expect(matched).toContainText(why);
    await expect(missing).toContainText(why);
    await expect(matched.getByRole('button', { name: 'Remove the match for Avenir' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await expect(missing.getByRole('button', { name: 'Use Jost for Futura' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    const refused = await a.delete('fonts/matches/Avenir');
    expect(refused.status()).toBe(423);
    expect(await refused.text()).toContain(why);

    // Asked for just before a service: it waits for the end, says so on a page opened meanwhile, and then comes.
    await liveEvent(a, { k: 'endService', at: Date.now() });
    writeFileSync(hold, '');
    await missing.getByRole('button', { name: 'Use Jost for Futura' }).click();
    await expect(missing).toContainText('Adding Jost…');
    await liveEvent(a, { k: 'goLive', playlistId: pl.id });
    rmSync(hold);
    await expect(missing).toContainText('Jost is added after the service ends.', { timeout: 30_000 });
    await page.reload();
    await expect(missing).toContainText('Jost is added after the service ends.', { timeout: 20_000 });
    await expect(matched).not.toContainText('Futura');
    await liveEvent(a, { k: 'endService', at: Date.now() });
    await expect(matched).toContainText('Drawn with Jost and Poppins', { timeout: 30_000 });
    await expect(missing).toHaveCount(0);
  } finally {
    hub.kill();
  }
});

/** One slide whose text is in two fonts the hub lacks: one Google Fonts has itself, one whose match comes with ordo. */
async function deckIn(file: string): Promise<string> {
  const p = new pptxgen();
  const s = p.addSlide();
  s.addText('Holy, holy, holy', { x: 0.5, y: 0.5, w: 9, h: 1, fontFace: 'Oswald', fontSize: 40 });
  s.addText('Lord God Almighty', { x: 0.5, y: 2, w: 9, h: 1, fontFace: 'Century Gothic', fontSize: 40 });
  await p.writeFile({ fileName: file });
  return file;
}

/**
 * The matches whose files come with ordo: a close one (TeX Gyre Adventor for Century Gothic) and two that are the font
 * itself. The hub's Google never answers (ORDO_E2E_GOOGLE_HOLD), so whatever is added here needed no network. Then the
 * keyboard's place on a card when its button goes: after 'Use all', and after the download of a font Google Fonts has,
 * which a PowerPoint import's card offers too.
 */
test('the fonts that come with ordo: used from the card without any network, named truthfully, and undone', async ({
  page,
  context,
}) => {
  test.setTimeout(240_000);
  mkdirSync(OUT, { recursive: true });
  const hold = resolve(OUT, 'google-never-answers');
  writeFileSync(hold, '');
  const hub = await editorHub(PORT, {
    NODE_OPTIONS: `--import ${pathToFileURL(resolve('e2e/google-fonts-stub.mjs')).href}`,
    ORDO_E2E_GOOGLE_FONT: '/usr/share/fonts/truetype/liberation/LiberationMono-Regular.ttf',
    ORDO_E2E_GOOGLE_HOLD: hold,
  });
  try {
    const a = await hubApi(PORT);
    const folder = resolve(hub.dataDir, 'import', 'Songs');
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      join(folder, 'Holy.pro'),
      songIn('Holy', ['CenturyGothic', 'TeXGyreAdventor-Regular', 'BebasNeueBook']),
    );
    const queued = await apiJson<{ id: string }>(a, 'import/pro7', {
      post: { path: join(folder, 'Holy.pro') },
    });
    type Job = {
      state: string;
      log: string[];
      result?: { presentationId?: string; missingFonts?: string[] };
    };
    let job: Job | undefined;
    await expect
      .poll(async () => (job = await apiJson<Job>(a, `jobs/${queued.id}`)).state, { timeout: 60_000 })
      .toBe('done');
    expect(job!.result!.missingFonts).toEqual(['Bebas Neue Book', 'Century Gothic', 'TeX Gyre Adventor']);

    const editor = await context.newPage();
    await openEditor(editor, PORT, job!.result!.presentationId!);
    const drawn = async (file: string) => {
      await canvas(editor, join(OUT, file));
      return readFileSync(join(OUT, file)).toString('base64');
    };
    const before = await drawn('included-before.png');

    await login(page, opOrigin(PORT));
    await page.evaluate(() => {
      location.hash = '#/library/import';
    });
    const card = page.locator('[data-missing-fonts]');
    await expect(card).toContainText(
      'Upload Century Gothic for exact line breaks, or use a close match that comes with ordo.',
    );
    await expect(card).toContainText('TeX Gyre Adventor comes with ordo.');
    await expect(card).not.toContainText('Google');

    // One of them, then undone: the text is drawn as before.
    const use = card.getByRole('button', { name: 'Use TeX Gyre Adventor for Century Gothic' });
    const undo = card.getByRole('button', { name: 'Undo: stop using TeX Gyre Adventor for Century Gothic' });
    await use.press('Enter');
    await expect(card).toContainText('Century Gothic is drawn with TeX Gyre Adventor now.', {
      timeout: 20_000,
    });
    await expect(undo).toBeFocused();
    await expect.poll(() => drawn('included-used.png'), { timeout: 20_000 }).not.toBe(before);
    // A press this soon after the button changed is taken for the second of a double press (`DOUBLE_PRESS_MS`).
    await page.waitForTimeout(700);
    await undo.press('Enter');
    await expect(use).toBeFocused({ timeout: 20_000 });
    await expect.poll(() => drawn('included-undone.png'), { timeout: 20_000 }).toBe(before);

    // All of them: the button goes when they are in, and the keyboard stays in the list, on no other button.
    await card.getByRole('button', { name: 'Use all 3 matches' }).press('Enter');
    await expect(card).toContainText('TeX Gyre Adventor is drawn with the copy that comes with ordo.', {
      timeout: 20_000,
    });
    await expect(card).toContainText('Bebas Neue Book is drawn with the copy that comes with ordo.');
    await expect(undo).toBeVisible();
    await expect(card.getByRole('button', { name: /^(Use all|Adding)/ })).toHaveCount(0);
    await expect(card).toBeFocused();

    // The Fonts page says the same.
    await card.getByRole('link', { name: 'Upload fonts' }).click();
    const matched = page.getByRole('region', { name: 'Matched fonts' });
    await expect(matched).toContainText('Drawn with TeX Gyre Adventor');
    await matched.getByRole('button', { name: "Remove ordo's copy of Bebas Neue Book" }).click();
    const ask = page.getByRole('dialog').filter({ hasText: "Remove ordo's copy" });
    await expect(ask).toContainText('Stop drawing Bebas Neue Book with the copy that comes with ordo?');
    await ask.getByRole('button', { name: 'Remove', exact: true }).click();
    const missing = page.getByRole('region', { name: 'Missing fonts' });
    await expect(missing).toContainText('Named by 1 presentation. It comes with ordo.');
    await expect(missing.getByRole('button', { name: 'Use it: Bebas Neue Book' })).toBeFocused();

    // A PowerPoint import's card: the download of a font Google Fonts has, and the focus on its row once it is here.
    await importPptx(a, await deckIn(join(OUT, 'Two fonts.pptx')));
    rmSync(hold);
    await page.evaluate(() => {
      location.hash = '#/library/import';
    });
    const deck = page.locator('[data-pptx-import] [data-missing-fonts]');
    await expect(deck).toContainText('Century Gothic is drawn with TeX Gyre Adventor now.', {
      timeout: 20_000,
    });
    await deck.getByRole('button', { name: 'Download Oswald from Google Fonts' }).press('Enter');
    await expect(deck).toContainText('Oswald is on the hub now.', { timeout: 30_000 });
    await expect(deck.getByRole('listitem').filter({ hasText: 'Oswald' })).toBeFocused();
  } finally {
    rmSync(hold, { force: true });
    hub.kill();
  }
});

/** Whether two boxes share any area. */
const overlap = (a: Box, b: Box) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
type Box = { x: number; y: number; width: number; height: number };

/**
 * The same matches on the Fonts page, where a font Google Fonts has is one press away beside them: the keyboard after
 * 'Use all' is on no button, a file chosen for one family replaces its match only when it is that font, and the font's
 * tag in the editor's Tune panel is beside nothing it could cover.
 */
test('the fonts that come with ordo on the Fonts page: Enter twice asks Google nothing, an upload is filed truthfully', async ({
  page,
}) => {
  test.setTimeout(240_000);
  mkdirSync(OUT, { recursive: true });
  const asked = resolve(OUT, 'google-was-asked');
  rmSync(asked, { force: true });
  const hub = await editorHub(PORT, {
    NODE_OPTIONS: `--import ${pathToFileURL(resolve('e2e/google-fonts-stub.mjs')).href}`,
    ORDO_E2E_GOOGLE_FONT: '/usr/share/fonts/truetype/liberation/LiberationMono-Regular.ttf',
    ORDO_E2E_GOOGLE_LOG: asked,
  });
  try {
    const a = await hubApi(PORT);
    const folder = resolve(hub.dataDir, 'import', 'Songs');
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      join(folder, 'Holy.pro'),
      songIn('Holy', ['CenturyGothic', 'BebasNeueBook', 'TeXGyreAdventor-Regular', 'Oswald-Regular']),
    );
    const queued = await apiJson<{ id: string }>(a, 'import/pro7', {
      post: { path: join(folder, 'Holy.pro') },
    });
    type Job = { state: string; result?: { presentationId?: string } };
    let job: Job | undefined;
    await expect
      .poll(async () => (job = await apiJson<Job>(a, `jobs/${queued.id}`)).state, { timeout: 60_000 })
      .toBe('done');
    const id = job!.result!.presentationId!;

    await page.setViewportSize({ width: 1440, height: 900 });
    await login(page, opOrigin(PORT));
    await page.evaluate(() => {
      location.hash = '#/library/fonts';
    });
    const missing = page.getByRole('region', { name: 'Missing fonts' });
    const matched = page.getByRole('region', { name: 'Matched fonts' });
    const download = missing.getByRole('button', { name: 'Download Oswald from Google Fonts' });
    await expect(download).toBeVisible();

    // The matches are in at once, and the button goes with them: the second Enter is for no button at all.
    await missing.getByRole('button', { name: 'Use all 3 matches' }).press('Enter');
    await expect(matched).toContainText('Matched fonts (3)', { timeout: 20_000 });
    await expect(page.getByRole('group', { name: 'Fonts', exact: true })).toBeFocused();
    await page.keyboard.press('Enter');
    await page.waitForTimeout(700);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(500);
    await expect(download).toBeVisible();
    await expect(matched).toContainText('Matched fonts (3)');
    expect(existsSync(asked), 'Google Fonts was asked').toBe(false);

    // The tag in the Tune panel, whatever its length: whole at both widths the editor has, and under nothing.
    const slides = slidesOf(await apiJson<PresentationRec>(a, `presentations/${id}`));
    await openEditor(page, PORT, id);
    for (const [slide, tag] of [
      [0, 'Drawn with TeX Gyre Adventor'],
      [1, 'From ordo'],
    ] as const) {
      await page.locator('.ed-slide').nth(slide).click();
      const text = slides[slide]!.objects.find((o) => o.type === 'text')!;
      await clickObject(page, text);
      const drawer = page.getByRole('complementary', { name: 'Inspector drawer' });
      if (!(await drawer.isVisible())) await page.getByRole('button', { name: 'Tune', exact: true }).click();
      const card = drawer.getByRole('toolbar', { name: 'Typography' });
      const label = card.getByText(tag, { exact: true });
      for (const width of [1440, 1024]) {
        await page.setViewportSize({ width, height: 900 });
        await expect(label).toBeVisible();
        const box = async (l: Locator) => (await l.boundingBox())!;
        const [panel, select, stepper, said] = [
          await box(card),
          await box(card.getByRole('combobox', { name: 'Font', exact: true })),
          await box(card.locator('.stepper-box')),
          await box(label),
        ];
        expect(overlap(select, stepper), `the select and the size at ${width}`).toBe(false);
        for (const other of [select, stepper]) expect(overlap(said, other), `${tag} at ${width}`).toBe(false);
        expect(said.x + said.width).toBeLessThanOrEqual(panel.x + panel.width);
        expect(stepper.x + stepper.width).toBeLessThanOrEqual(panel.x + panel.width + 0.5);
        expect(await label.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
      }
      await page.setViewportSize({ width: 1440, height: 900 });
    }

    // A file chosen for a family is stored under it only when it says it is that font, each of several on its own.
    const files = resolve('apps/hub/assets/match-fonts');
    const upload = async (family: string, names: string[]) => {
      await matched.getByRole('button', { name: new RegExp(`^${family} Drawn`) }).click();
      const chooser = page.waitForEvent('filechooser');
      await page.getByRole('button', { name: `Upload ${family}` }).click();
      await (await chooser).setFiles(names.map((n) => join(files, n)));
    };
    type FontRec = { family: string; weight: number; standIn?: object };
    const stored = async (family: string) =>
      (await apiJson<FontRec[]>(a, 'fonts')).filter((f) => f.family === family && !f.standIn);
    await page.evaluate(() => {
      location.hash = '#/library/fonts';
    });
    await upload('Century Gothic', ['selawik/selawksb.ttf']);
    await expect(
      page.getByText(
        'Added selawksb.ttf as Selawik 600, the name in the file. It is not used for Century Gothic.',
      ),
    ).toBeVisible();
    await expect(matched).toContainText('Matched fonts (3)');
    expect(await stored('Century Gothic')).toEqual([]);

    await upload('Bebas Neue Book', ['bebas-neue-book/BebasNeue-Book.otf', 'selawik/selawk.ttf']);
    await expect(page.getByText('Added BebasNeue-Book.otf as Bebas Neue Book 400.')).toBeVisible();
    await expect(
      page.getByText(
        'Added selawk.ttf as Selawik 400, the name in the file. It is not used for Bebas Neue Book.',
      ),
    ).toBeVisible();
    await expect(matched).toContainText('Matched fonts (2)');
    await expect(matched).not.toContainText('Bebas');
    await expect(page.getByRole('button', { name: /^Bebas Neue Book 1 weight/ })).toBeVisible();
    expect(await stored('Bebas Neue Book')).toMatchObject([{ weight: 400 }]);
    expect(await stored('Bebas Neue')).toEqual([]);
    expect(existsSync(asked), 'Google Fonts was asked').toBe(false);
  } finally {
    hub.kill();
  }
});
