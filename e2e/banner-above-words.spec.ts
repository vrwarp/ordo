import { expect, test } from '@playwright/test';
import { PORT } from './helpers.ts';
import { hubApi } from './linkhelpers.ts';
import type { Pixels } from './png.ts';
import {
  apiJson,
  cacheReady,
  capture,
  liveEvent,
  type OutputRec,
  roleWindow,
  settledOn,
  textLines,
} from './pptxlive.ts';

/**
 * The name banner on the lobby and the stream (prd/04): just above the words while words are up, so neither covers
 * the other; in its usual place, the words' own band, while none are.
 */

const OUT = 'test-results/banner-above-words';

/** The rows that hold anything but the screen's own colour (its top left corner's), as `textLines` gives them. */
function shown(px: Pixels) {
  const data = new Uint8Array(px.data.length);
  for (let i = 0; i < data.length; i += 4) {
    const same = [0, 1, 2].every((c) => Math.abs(px.data[i + c]! - px.data[c]!) < 60);
    data.fill(same ? 255 : 0, i, i + 4);
  }
  return textLines({ ...px, data } as Pixels);
}

test('the banner is above the words on the lobby and the stream, and back in its place without them', async ({
  context,
}) => {
  test.setTimeout(180_000);
  const a = await hubApi(PORT);
  const slide = (id: string, n: number) => ({
    id,
    objects: [
      {
        id: `${id}-t`,
        type: 'text',
        box: { x: 160, y: 300, w: 1600, h: 400, rotation: 0 },
        text: Array.from({ length: n }, (_, i) => `Placeholder line ${i + 1}`).join('\n'),
        style: { fontFamily: 'Inter', fontSizePx: 60, color: { r: 255, g: 255, b: 255, a: 1 } },
        opacity: 1,
      },
    ],
  });
  const p = await apiJson<{ id: string }>(a, 'presentations', {
    post: {
      title: 'Placeholder words',
      kind: 'slides',
      // Two lines, one, and more than the band holds.
      sections: [
        { id: 'sec', label: 'One', short: '1', slides: [slide('two', 2), slide('one', 1), slide('nine', 9)] },
      ],
    },
  });
  const pl = await apiJson<{ id: string }>(a, 'playlists', {
    post: {
      name: `Banner ${Date.now()}`,
      items: [{ id: 'words', kind: 'presentation', presentationId: p.id }],
    },
  });
  const live = await apiJson<{ state: { mode: string } }>(a, 'live');
  if (live.state.mode === 'live') await liveEvent(a, { k: 'endService', at: Date.now() });
  await liveEvent(a, { k: 'goLive', playlistId: pl.id });
  await liveEvent(a, { k: 'lowerThird', text: 'Fake Person, Placeholder Title', at: Date.now() });

  const outs = await apiJson<OutputRec[]>(a, 'settings/outputs');
  for (const [lookId, name] of [
    ['look-lower-third', 'lobby'],
    ['look-stream', 'stream'],
  ] as const) {
    const w = await roleWindow(
      context,
      PORT,
      outs.find((o) => o.lookId === lookId)!,
      { width: 960, height: 540 },
      'renderer=2d',
    );
    await cacheReady(w);
    await liveEvent(a, { k: 'clear', layer: 'slide', at: Date.now() });
    await w.bringToFront();
    await w.waitForTimeout(900);
    const alone = shown(await capture(w, `${OUT}-${name}-alone.png`));
    expect(alone, `${name}: the banner alone`).toHaveLength(1);
    expect(alone[0]!.top).toBeGreaterThan(0.75);

    const banners: number[] = [];
    for (const cue of [0, 1, 2]) {
      await liveEvent(a, { k: 'go', cueIndex: cue, at: Date.now() });
      await settledOn(w, cue);
      const rows = shown(await capture(w, `${OUT}-${name}-${cue}.png`));
      // The banner's own line first, as wide as it was alone, then the words (on the stream, each its card).
      const [banner, words] = rows;
      expect(rows.length, `${name}, slide ${cue}: the banner apart from the words`).toBeGreaterThan(1);
      expect(banner!.right - banner!.left).toBeCloseTo(alone[0]!.right - alone[0]!.left, 2);
      expect(words!.right - words!.left).toBeLessThan(banner!.right - banner!.left);
      expect(banner!.bottom).toBeLessThan(0.8);
      expect(banner!.top).toBeGreaterThan(0.5);
      banners.push(banner!.top);
    }
    // Slides of two lines and of one: it did not move.
    expect(banners[1]).toBeCloseTo(banners[0]!, 3);

    await liveEvent(a, { k: 'clear', layer: 'slide', at: Date.now() });
    await w.waitForTimeout(1200);
    const back = shown(await capture(w, `${OUT}-${name}-back.png`));
    expect(back).toEqual(alone);
    await w.close();
  }
  await liveEvent(a, { k: 'endService', at: Date.now() });
});
