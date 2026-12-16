import { mkdirSync, rmSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import { editorState, openEditor, save, slidesOf, stored } from './editorhelpers.ts';
import type { HubProcess } from './hubproc.ts';
import { hubApi } from './linkhelpers.ts';
import { portOf } from './ports.ts';
import type { Pixels } from './png.ts';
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
} from './pptxlive.ts';
import { SONG_TOOLS, songToolsDeck } from './pptxdecks.ts';

/**
 * B4 song tools, the one happy path (spec-b4-songs.md §12; owner OQ3/OQ4, narrow scope): a deck with a bilingual
 * slide and labelled lyric slides imports with the second language marked 'translation'; in the editor, Split
 * reveal makes one slide per line of the chorus (the steps share object ids), Convert to song makes sections at
 * the labels; saved, live on the Lobby (a lower-third, lyric-only look), the bilingual slide's band shows both
 * languages and a reveal step's band only the lines it reveals. One hub without LibreOffice, on its row of ports.ts.
 */
const PORT = portOf('song-tools');
const OUT = 'test-results/song-tools';

let hub: HubProcess;

test.beforeAll(async () => {
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  hub = await liteHub(PORT, 'off');
});

test.afterAll(() => {
  hub?.kill();
});

type Obj = {
  id: string;
  type: string;
  text?: string;
  origin?: { role?: string };
  paras?: ({ hidden?: boolean } | null)[];
};
type SlideRec = { id: string; objects: Obj[]; lyricObjectId?: string };
type Pres = {
  kind: string;
  sections: { id: string; label: string; slides: SlideRec[] }[];
  arrangements: { sectionIds: string[] }[];
};

/**
 * The lines of white text in the frame's lower third (the Lobby's band: white words on a dark band over black):
 * runs of rows holding near-white pixels, gaps of a few rows (a letter's counters) bridged.
 */
function bandLines(img: Pixels): number {
  const rows: boolean[] = [];
  for (let y = Math.floor(img.height * 0.7); y < img.height; y++) {
    let n = 0;
    for (let x = 0; x < img.width; x++) {
      const i = (y * img.width + x) * 4;
      if (img.data[i]! > 200 && img.data[i + 1]! > 200 && img.data[i + 2]! > 200) n++;
    }
    rows.push(n >= 2);
  }
  const gap = Math.max(2, Math.round(img.height * 0.004));
  let lines = 0;
  let off = gap + 1;
  for (const on of rows) {
    if (on) {
      if (off > gap) lines++;
      off = 0;
    } else off++;
  }
  return lines;
}

async function inDrawer(page: Page, tab: 'Slide' | 'Presentation') {
  await page
    .getByRole('group', { name: 'Inspector panels' })
    .first()
    .getByRole('button', { name: tab })
    .click();
}

test('Split reveal, Convert to song and the bilingual band, end to end', async ({ page, context }) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  const a = await hubApi(PORT);
  const job = await importPptx(a, songToolsDeck(OUT));
  const id = job.result!.presentationId;

  // The converter marks the Spanish box of the bilingual slide as its translation; the English one is the lyric.
  const imported = (await stored(a, id)) as unknown as Pres;
  expect(imported.kind).toBe('slides');
  const first = imported.sections[0]!.slides[0]!;
  const lyricOf = (s: SlideRec) => s.objects.find((o) => o.id === s.lyricObjectId);
  expect(lyricOf(first)?.text).toBe(SONG_TOOLS.english);
  expect(first.objects.find((o) => o.text === SONG_TOOLS.spanish)?.origin?.role).toBe('translation');

  // Split reveal on the chorus (slide 2), from its card's menu: four steps sharing the object ids.
  await openEditor(page, PORT, id);
  await page.locator('.ed-slide').nth(1).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Split reveal into slides' }).click();
  await expect.poll(async () => slidesOf((await editorState(page)).draft!).length).toBe(7);

  // Convert to song, from the Presentation panel: sections at the labels.
  await inDrawer(page, 'Presentation');
  await page.locator('[data-song-tools="convert"]').getByRole('button', { name: 'Convert to song' }).click();
  await expect
    .poll(async () => ((await editorState(page)).draft as unknown as Pres | undefined)?.kind)
    .toBe('song');
  await save(page);

  const song = (await stored(a, id)) as unknown as Pres;
  // The bilingual slide carries no label: it stays in the deck's section, which keeps its id.
  expect(song.sections[0]!.id).toBe(imported.sections[0]!.id);
  expect(song.sections.slice(1).map((s) => s.label)).toEqual(['Chorus', 'Verse 1', 'Chorus']);
  const chorus = song.sections.find((s) => s.label === 'Chorus')!;
  expect(chorus.slides).toHaveLength(4);
  expect(new Set(chorus.slides.map((s) => s.id)).size).toBe(4);
  expect(new Set(chorus.slides.map((s) => s.objects.map((o) => o.id).join()))).toHaveProperty('size', 1);
  const hiddenCount = (s: SlideRec) => (lyricOf(s)?.paras ?? []).filter((p) => p?.hidden).length;
  expect(chorus.slides.map(hiddenCount)).toEqual([3, 2, 1, 0]);

  // Live on the Lobby (lyric-only, lower third).
  const pl = await apiJson<{ id: string }>(a, 'playlists', {
    post: {
      name: `Song tools ${Date.now()}`,
      items: [{ id: 'song', kind: 'presentation', presentationId: id }],
    },
  });
  const live = await apiJson<{ state: { mode: string } }>(a, 'live');
  if (live.state.mode === 'live') await liveEvent(a, { k: 'endService', at: Date.now() });
  await liveEvent(a, { k: 'goLive', playlistId: pl.id });
  const cues = (await apiJson<{ state: { cues: { slideId?: string }[] } }>(a, 'live')).state.cues;
  const cueOf = (slideId: string) => cues.findIndex((c) => c.slideId === slideId);
  const outs = await apiJson<OutputRec[]>(a, 'settings/outputs');
  const lobbyRec = outs.find((o) => o.lookId === 'look-lower-third');
  expect(lobbyRec, 'a Lobby output').toBeDefined();
  const lobby = await roleWindow(context, PORT, lobbyRec!, { width: 960, height: 540 }, 'renderer=2d');
  await cacheReady(lobby);

  const band = async (slideId: string, name: string) => {
    const cue = cueOf(slideId);
    expect(cue, `the cue of ${name}`).toBeGreaterThanOrEqual(0);
    await liveEvent(a, { k: 'go', cueIndex: cue, at: Date.now() });
    await lobby.bringToFront();
    await settledOn(lobby, cue);
    let n = 0;
    await expect
      .poll(
        async () => {
          n = bandLines(await capture(lobby, `${OUT}/lobby-${name}.png`));
          return n;
        },
        { timeout: 20_000, message: `${name}: the band's lines` },
      )
      .toBeGreaterThan(0);
    return n;
  };
  // The bilingual slide: English and Spanish, two lines.
  expect(await band(first.id, 'bilingual')).toBe(2);
  // The chorus's first step: only its first line; the last step: all four.
  expect(await band(chorus.slides[0]!.id, 'step-1')).toBe(1);
  expect(await band(chorus.slides[3]!.id, 'step-4')).toBe(4);
  await liveEvent(a, { k: 'endService', at: Date.now() });

  // Reloaded, the editor holds what was saved.
  await page.reload();
  await expect
    .poll(
      async () =>
        ((await editorState(page).catch(() => undefined))?.draft as unknown as Pres | undefined)?.kind,
    )
    .toBe('song');
  expect(slidesOf((await editorState(page)).draft!).length).toBe(7);
});
