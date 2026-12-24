import { expect, test } from '@playwright/test';
import { fixtures, json, operatorApi, outputs, PORT, uploadMedia } from './helpers.ts';
import type { Pixels } from './png.ts';
import { cacheReady, capture, liveEvent, roleWindow } from './pptxlive.ts';

/**
 * 0.16.0 SO-2 (`ITEM_MEDIA_ON`), outputs row. The switch ships on in 0.16.0 (owner 2026-12-21T08:40Z), so this runs on
 * the plain build (before the close it ran on a TEST-ONLY build with the switch on); the first check fails loudly on a
 * build without it.
 *
 * The Lobby output's lower-third look hides the media layer but lets an item show its own (`itemMedia`). A media item
 * that asks for it (`showMedia`) shows its picture full-frame there; the same picture in an item that does not ask
 * leaves the Lobby black.
 */
const OUT = 'test-results/switches-item-media';

/** The share of the frame's upper half that is the fixture's navy (0, 0, 128). */
function navyShare(img: Pixels): number {
  let n = 0;
  let all = 0;
  for (let y = 0; y < Math.floor(img.height / 2); y += 2)
    for (let x = 0; x < img.width; x += 2) {
      const i = (y * img.width + x) * 4;
      all++;
      if (img.data[i]! < 40 && img.data[i + 1]! < 40 && img.data[i + 2]! > 90) n++;
    }
  return n / all;
}

test('a lower-third output shows the media of an item that asks for it, and only that item (SO-2)', async ({
  context,
}) => {
  test.setTimeout(240_000);
  const api = await operatorApi();
  // The build under test has the switch: the built-in Lobby look lets items show their media.
  const looks = await json<{ id: string; layers: { media: { visible: boolean; itemMedia?: boolean } } }[]>(
    api.get('settings/looks'),
  );
  const lobbyLook = looks.find((l) => l.id === 'look-lower-third');
  expect(
    lobbyLook?.layers.media,
    'this spec needs a build with ITEM_MEDIA_ON on (the 0.16.0 default)',
  ).toEqual({ visible: false, itemMedia: true });

  const pic = await uploadMedia(api, fixtures().png, 'image/png');
  const pl = await json<{ id: string }>(
    api.post('playlists', {
      data: {
        name: `Item media ${Date.now()}`,
        items: [
          { id: 'asks', kind: 'media', mediaId: pic.id, onEnd: 'hold', showMedia: true },
          { id: 'plain', kind: 'media', mediaId: pic.id, onEnd: 'hold' },
        ],
      },
    }),
  );
  const live = await json<{ state: { mode: string } }>(api.get('live'));
  if (live.state.mode === 'live') await liveEvent(api, { k: 'endService', at: Date.now() });
  await liveEvent(api, { k: 'goLive', playlistId: pl.id });

  const lobbyRec = (await outputs(api)).find((o) => o.lookId === 'look-lower-third');
  expect(lobbyRec, 'a Lobby output').toBeDefined();
  const lobby = await roleWindow(context, PORT, lobbyRec!, { width: 960, height: 540 }, 'renderer=2d');
  await cacheReady(lobby);

  // The item that asks: its picture fills the Lobby.
  await liveEvent(api, { k: 'go', cueIndex: 0, at: Date.now() });
  await expect
    .poll(async () => navyShare(await capture(lobby, `${OUT}-asks.png`)), {
      timeout: 30_000,
      message: 'the item that asks shows its picture full-frame on the Lobby',
    })
    .toBeGreaterThan(0.9);

  // The item that does not ask: the look's own rule, the media layer stays hidden.
  await liveEvent(api, { k: 'go', cueIndex: 1, at: Date.now() });
  await expect
    .poll(async () => navyShare(await capture(lobby, `${OUT}-plain.png`)), {
      timeout: 30_000,
      message: 'the item that does not ask leaves the Lobby without its picture',
    })
    .toBeLessThan(0.01);
  await lobby.waitForTimeout(1000);
  expect(navyShare(await capture(lobby, `${OUT}-plain-later.png`)), 'still without it').toBeLessThan(0.01);
  await liveEvent(api, { k: 'endService', at: Date.now() });
});
