import { expect, test } from '@playwright/test';
import { go } from './linkhelpers.ts';
import { portOf } from './ports.ts';
import { shows } from './roomshelpers.ts';
import {
  behind,
  corner,
  cuesSeen,
  onHub,
  pause,
  picture,
  playlist,
  songs,
  Venue,
  watchScreen,
} from './venue.ts';

/** The laptop at the retreat (design/42 step 2): switched on without the internet, and left by it in the middle. */

test.setTimeout(240_000);

const VERSES = Array.from({ length: 12 }, (_, i) => `Line ${i + 1}`);
const RED = [200, 30, 30] as const;

async function packed(k: number) {
  const v = await new Venue(portOf('venue-laptop', 2 * k), portOf('venue-laptop', 2 * k + 1)).open();
  const s = await songs(v.api, { Grace: VERSES });
  await behind(v.api, s.Grace!, await picture(v.api, 'Red', RED));
  const pl = await playlist(v.api, 'Friday', [s.Grace!]);
  const l = await v.laptop();
  await l.booth();
  return { v, s, pl, l };
}

test('T2.1 and T2.3 switched on without the hub, and after the power went in the middle of a song', async () => {
  const { v, pl, l } = await packed(0);
  try {
    await l.getReady();
    await l.signInKept();
    await v.internet.cut();
    await l.powerOff();

    const began = Date.now();
    await l.on();
    await l.booth();
    let out = await l.launch();
    await l.openPlaylist(pl);
    await l.goLive('here');
    await go(l.page);
    await shows(out, 0);
    await expect
      .poll(async () => Math.abs((await corner(out))[0]! - RED[0]) < 12, { timeout: 15_000 })
      .toBe(true);
    expect(await out.evaluate(() => document.fonts.status)).toBe('loaded');
    console.log(`cold to the first slide: ${Date.now() - began} ms`);
    await go(l.page);
    await go(l.page);
    await shows(out, 2);
    // What a slide change writes to the disk is there within a moment.
    await pause(1500);

    await l.powerOff();
    await l.on();
    await l.booth('#/live');
    await expect(l.endButton()).toBeEnabled({ timeout: 30_000 });
    out = await l.launch();
    await shows(out, 2, 20_000);
    await go(l.page);
    await shows(out, 3);
    expect(l.strangers).toEqual([]);
  } finally {
    await v.close();
  }
});

for (const [k, how] of (['cut', 'stall'] as const).entries())
  test(`T2.4 ${how} in the middle of a session: the slide stays, and the next GO works`, async () => {
    const { v, pl, l } = await packed(1 + k);
    try {
      const out = await l.launch();
      await l.openPlaylist(pl);
      await l.goLive('hub');
      await go(l.page);
      await shows(out, 0);
      await watchScreen(out);
      await v.internet[how]();
      const at = Date.now();
      await go(l.page);
      // The grace before this computer takes over: 5 s when the hub is gone; one that only says nothing is noticed
      // after 9 s, and gets one more.
      await shows(out, 1, how === 'cut' ? 8000 : 12_000);
      console.log(`${how}: GO after ${Date.now() - at} ms`);
      await go(l.page);
      await shows(out, 2);
      await v.internet.restore();
      await l.sees('connected');
      await go(l.page);
      await shows(out, 3);
      expect(await cuesSeen(out)).toEqual([0, 1, 2, 3]);
      await expect.poll(async () => (await onHub(v.api)).live).toBe(3);
    } finally {
      await v.close();
    }
  });

for (const [k, from] of (['hub', 'here'] as const).entries())
  test(`T2.5 ten times back and gone, in a service that began ${from === 'hub' ? 'on the hub' : 'here'}: every slide once`, async () => {
    const { v, pl, l } = await packed(3 + k);
    try {
      const out = await l.launch();
      await l.openPlaylist(pl);
      if (from === 'here') {
        await v.internet.cut();
        await l.sees('away');
      }
      await l.goLive(from);
      await go(l.page);
      await shows(out, 0);
      await watchScreen(out);
      const ups = [300, 2500, 700, 4000, 1200, 300, 6000, 900, 2000, 500];
      for (const [i, up] of ups.entries()) {
        await v.internet.flap(1, up, i % 3 === 2 ? 6500 : 700);
        await go(l.page);
        await shows(out, i + 1, 15_000);
      }
      await v.internet.restore();
      await l.sees(from === 'hub' ? 'connected' : 'back');
      expect(await cuesSeen(out)).toEqual([...ups.keys(), ups.length]);
    } finally {
      await v.close();
    }
  });

test('T2.6 the sign-in has ended when the hub returns: the service goes on, and nothing is lost', async () => {
  const { v, pl, l } = await packed(5);
  try {
    const out = await l.launch();
    await l.openPlaylist(pl);
    await v.internet.cut();
    await l.sees('away');
    await l.goLive('here');
    await go(l.page);
    await shows(out, 0);
    await watchScreen(out);
    await l.context.clearCookies();
    await v.internet.restore();
    const pin = l.page.locator('input.pin');
    await expect(pin).toBeVisible({ timeout: 40_000 });
    expect(await cuesSeen(out)).toEqual([0]);
    await pin.fill('246810');
    await l.page.getByRole('button', { name: 'OK', exact: true }).click();
    await expect(pin).toHaveCount(0);
    await go(l.page);
    await shows(out, 1);
    await l.endService();
    await shows(out, null);
    expect(await cuesSeen(out)).toEqual([0, 1, null]);
    await l.sees('connected');
  } finally {
    await v.close();
  }
});
