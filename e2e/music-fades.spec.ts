import { execFileSync } from 'node:child_process';
import { type Page, expect, test } from '@playwright/test';
import {
  goLive,
  json,
  openRoleWindow,
  operatorApi,
  outputs,
  uploadMedia,
  waitCacheReady,
} from './helpers.ts';

/*
 * A loop's music fades (design/37 "Sound"), on a real output with a real sound graph: leaving the loop turns it down
 * over the church's time with the file still playing, then pauses it; going back in the middle brings it back whole.
 */
type Sound = { paused: boolean; gain: number };

/** The music's element and the gain of its own source on the sound output. */
const sound = (p: Page) =>
  p.evaluate(() => {
    type Host = {
      slots: { id: number; key: string; el: HTMLMediaElement }[];
      engine?: { sources: Map<number, { el: HTMLMediaElement; gain?: GainNode }> };
    };
    const host = (window as unknown as { __ordo: { host: Host } }).__ordo.host;
    const slot = host.slots.find((s) => s.key.startsWith('au|'));
    const source = [...(host.engine?.sources.values() ?? [])].find((s) => s.el === slot?.el);
    return slot && source?.gain ? { paused: slot.el.paused, gain: source.gain.gain.value } : undefined;
  }) as Promise<Sound | undefined>;

test('leaving a loop fades its music, and going back brings it back', async ({ context }, info) => {
  test.setTimeout(120_000);
  const api = await operatorApi();
  const file = info.outputPath('music.wav');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=30', file]);
  const song = await uploadMedia(api, file, 'audio/wav');
  await expect
    .poll(async () => (await json<{ state: string }>(api.get(`media/${song.id}`))).state, { timeout: 60_000 })
    .toBe('ready');
  const deck = (title: string) =>
    json<{ id: string }>(
      api.post('presentations', {
        data: {
          title,
          kind: 'slides',
          sections: [{ id: 's', label: 'S', short: 'S', slides: [{ id: 'a', objects: [] }] }],
          arrangements: [],
        },
      }),
    );
  const [news, worship] = [await deck('News'), await deck('Worship')];
  const pl = await json<{ id: string }>(
    api.post('playlists', {
      data: {
        name: 'Music fades',
        items: [
          {
            id: 'loop',
            kind: 'loop',
            title: 'Before',
            defaultSlideMs: 60_000,
            audioMediaId: song.id,
            entries: [{ id: 'e', kind: 'presentation', presentationId: news.id }],
          },
          { id: 'w', kind: 'presentation', presentationId: worship.id },
        ],
      },
    }),
  );
  await goLive(api, pl.id);
  const out = (await outputs(api)).find((o) => o.audioMaster)!;
  const page = await openRoleWindow(context, out, 'test=1&renderer=2d');
  await waitCacheReady(page);
  const go = async (cueIndex: number) => {
    const r = await api.post('live/events', {
      data: { id: `fade-${cueIndex}-${Date.now()}`, event: { k: 'go', cueIndex, at: Date.now() } },
    });
    expect(r.ok(), await r.text()).toBe(true);
  };
  await go(0);
  await expect.poll(async () => (await sound(page))?.paused, { timeout: 20_000 }).toBe(false);
  // The gain settles in milliseconds; what is whole for this file depends on its loudness.
  await page.waitForTimeout(500);
  const whole = (await sound(page))!.gain;
  expect(whole).toBeGreaterThan(0.1);

  await go(1);
  const left = Date.now();
  await page.waitForTimeout(2000);
  const half = (await sound(page))!;
  expect(half.paused).toBe(false);
  expect(half.gain / whole).toBeGreaterThan(0.1);
  expect(half.gain / whole).toBeLessThan(0.9);

  await go(0);
  await expect.poll(() => sound(page), { timeout: 3000 }).toEqual({ paused: false, gain: whole });

  await go(1);
  await expect.poll(async () => (await sound(page))?.paused, { timeout: 8000 }).toBe(true);
  expect((await sound(page))!.gain).toBeLessThan(0.02);
  expect(Date.now() - left).toBeGreaterThan(5500);
  await api.post('live/events', {
    data: { id: `fade-end-${Date.now()}`, event: { k: 'endService', at: Date.now() } },
  });
});
