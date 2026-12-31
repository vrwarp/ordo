import { expect, test } from '@playwright/test';
import { go } from './linkhelpers.ts';
import { portOf } from './ports.ts';
import { shows } from './roomshelpers.ts';
import { behind, corner, picture, playlist, songs, Venue } from './venue.ts';

/** "Get ready to run without the hub" (design/42 step 3): one button before leaving, and what it says is true. */

test.setTimeout(240_000);

const RED = [200, 30, 30] as const;
const BLUE = [30, 30, 200] as const;

async function threeSessions(k: number) {
  const v = await new Venue(portOf('venue-ready', 2 * k), portOf('venue-ready', 2 * k + 1)).open();
  const s = await songs(v.api, {
    Grace: ['Amazing grace', 'How sweet'],
    Holy: ['Holy, holy'],
    Doxology: ['Praise'],
  });
  await behind(v.api, s.Grace!, await picture(v.api, 'Red', RED));
  await behind(v.api, s.Holy!, await picture(v.api, 'Blue', BLUE));
  const ids: string[] = [];
  for (const [i, song] of [s.Grace!, s.Holy!, s.Doxology!].entries()) {
    const id = await playlist(v.api, `Session ${i + 1}`, [song]);
    const p = await (await v.api.get(`playlists/${id}`)).json();
    await v.api.put(`playlists/${id}`, { data: { ...p, serviceDate: `2099-01-0${i + 1}` } });
    ids.push(id);
  }
  return { v, s, ids };
}

test('T3.1 one button, and every session goes live from a cold start with its pictures', async () => {
  const { v, ids } = await threeSessions(0);
  try {
    const l = await v.laptop();
    await l.booth();
    expect(await l.getReady()).toBe('Ready without the hub until “Session 3”');
    await expect(l.page.locator('[data-ready]')).toHaveAttribute('data-ready', 'yes');
    await l.signInKept();
    await v.internet.cut();
    await l.powerOff();
    await l.on();
    await l.booth();
    const out = await l.launch();
    for (const [i, id] of ids.entries()) {
      await l.openPlaylist(id);
      await l.goLive('here');
      await go(l.page);
      await shows(out, 0);
      const want = [RED, BLUE][i];
      if (want)
        await expect
          .poll(async () => (await corner(out)).every((c, k) => Math.abs(c - want[k]!) < 12), {
            timeout: 15_000,
          })
          .toBe(true);
      await l.endService();
    }
    expect(l.strangers).toEqual([]);
  } finally {
    await v.close();
  }
});

test('T3.2 cut in the middle: it says which session is not ready, and goes on by itself when the hub is back', async () => {
  const { v } = await threeSessions(1);
  try {
    const l = await v.laptop();
    // The second session's picture does not arrive before the network goes, whatever asks for it: its card does too.
    const media = (await (await v.api.get('media')).json()) as { name: string; original: { hash: string } }[];
    const blue = media.find((m) => m.name === 'Blue')!.original.hash;
    let hold = true;
    await l.context.route(`**/api/v1/files/${blue}*`, async (r) => {
      if (hold) await r.abort('connectionfailed').catch(() => undefined);
      else await r.continue().catch(() => undefined);
    });
    await l.booth();
    await (await l.launch()).waitForTimeout(3000);
    await l.openReady();
    await l.page.locator('[data-ready-get]').click();
    await expect(l.page.locator('[data-session="Session 1"]')).toHaveAttribute('data-state', 'ready', {
      timeout: 20_000,
    });
    await v.internet.cut();
    await l.sees('away');
    const line = l.page.locator('[data-ready-line]');
    await expect(line).toHaveText('Not ready without the hub: “Session 2”', { timeout: 30_000 });
    await expect(l.page.locator('[data-session="Session 1"]')).toHaveAttribute('data-state', 'ready');
    hold = false;
    await v.internet.restore();
    await expect(line).toHaveText('Ready without the hub until “Session 3”', { timeout: 60_000 });
  } finally {
    await v.close();
  }
});

test('T3.3 a picture added at church afterwards: “ready” becomes “changed”, and names the session', async () => {
  const { v, s } = await threeSessions(2);
  try {
    const l = await v.laptop();
    await l.booth();
    await l.getReady();
    await behind(v.api, s.Doxology!, await picture(v.api, 'Green', [30, 200, 30]));
    const item = l.page.locator('[data-ready]');
    await expect(item).toHaveText('Changed since it was ready: “Session 3”', { timeout: 20_000 });
    await item.click();
    await expect(l.page.locator('[data-session="Session 3"]')).toHaveAttribute('data-state', 'changed');
    await l.page.locator('[data-ready-get]').click();
    await expect(item).toHaveAttribute('data-ready', 'yes', { timeout: 30_000 });
  } finally {
    await v.close();
  }
});
