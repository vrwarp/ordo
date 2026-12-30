import { expect, test } from '@playwright/test';
import { portOf } from './ports.ts';
import { onHub, pause, playlist, songs, Venue } from './venue.ts';

/** Go live pressed while the connection to the hub is lost for a moment: the service starts on the hub, nothing is asked. */

test.setTimeout(120_000);

async function ready(k: number) {
  const v = await new Venue(portOf('venue-golive', 2 * k), portOf('venue-golive', 2 * k + 1)).open();
  const s = await songs(v.api, { Grace: ['Amazing grace', 'How sweet the sound'] });
  const saturday = await playlist(v.api, 'Saturday', [s.Grace!]);
  const l = await v.laptop();
  await l.booth();
  await l.openPlaylist(saturday);
  return { v, l };
}

test('Go live pressed just after the connection was lost', async () => {
  const { v, l } = await ready(0);
  try {
    v.internet.drop();
    await l.sees('away');
    await l.goLive('hub');
    await expect.poll(async () => (await onHub(v.api)).mode).toBe('live');
    await expect(l.page.locator('.backdrop')).toHaveCount(0);
  } finally {
    await v.close();
  }
});

test('Go live pressed just before the connection is lost', async () => {
  const { v, l } = await ready(1);
  try {
    // What is pressed goes nowhere, and then every connection is cut.
    v.internet.nowhere();
    const live = l.goLive('hub');
    await pause(700);
    await v.internet.restore();
    await live;
    await expect.poll(async () => (await onHub(v.api)).mode).toBe('live');
    await expect(l.page.locator('.backdrop')).toHaveCount(0);
  } finally {
    await v.close();
  }
});
