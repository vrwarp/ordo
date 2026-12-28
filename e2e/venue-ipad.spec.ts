import { expect, test } from '@playwright/test';
import { go } from './linkhelpers.ts';
import { portOf } from './ports.ts';
import { shows } from './roomshelpers.ts';
import { cuesSeen, inOneRoom, playlist, songs, Venue, watchScreen } from './venue.ts';

/** iPads that follow the booth without the hub (design/42 step 12), between browsers that share nothing but a network. */

test.setTimeout(240_000);

const LINES = ['Amazing grace', 'How sweet', 'The sound', 'That saved', 'A wretch', 'Like me'];

const LONG = [...LINES, 'I once', 'Was lost', 'But now', 'Am found'];

async function retreat(k: number, lines = LINES) {
  const v = await new Venue(portOf('venue-ipad', 2 * k), portOf('venue-ipad', 2 * k + 1)).open();
  const s = await songs(v.api, { Grace: lines });
  const id = await playlist(v.api, 'Saturday evening', [s.Grace!]);
  const l = await v.laptop();
  await l.booth();
  return { v, l, id };
}

test('T12.1 an iPad that was paired through the hub follows every GO without it', async () => {
  const { v, l, id } = await retreat(0);
  try {
    const ipad = await v.ipad();
    const lectern = await v.ipad('lectern');
    await l.letIpadsFollow(2);
    await l.getReady();
    await l.openPlaylist(id);
    const out = await l.launch();
    await l.openPlaylist(id);
    await l.goLive('hub');
    await go(l.page);
    await shows(out, 0);
    await ipad.shows(LINES[0]!);
    expect((await ipad.telemetry()).bus).toBe('hub');

    await v.internet.cut();
    await expect.poll(async () => (await ipad.telemetry()).bus, { timeout: 30_000 }).toBe('fallback');
    await expect.poll(async () => (await lectern.telemetry()).bus, { timeout: 30_000 }).toBe('fallback');
    for (let i = 1; i < LINES.length; i++) {
      await go(l.page);
      await shows(out, i);
      await ipad.shows(LINES[i]!, 3000);
      await lectern.shows(LINES[i]!, 3000);
    }
    await expect(ipad.lost()).toHaveCount(0);

    // The hub is back: the iPad goes on with the service, over it again.
    await v.internet.restore();
    await expect.poll(async () => (await ipad.telemetry()).bus, { timeout: 60_000 }).toBe('hub');
    await ipad.shows(LINES.at(-1)!);
  } finally {
    await v.close();
  }
});

test('T12.2 an iPad that was off says that it is out of date, and is right again after a code each way', async () => {
  const { v, l, id } = await retreat(1);
  try {
    const ipad = await v.ipad();
    await ipad.stored();
    await l.letIpadsFollow();
    await l.getReady();
    await v.internet.cut();
    await l.sees('away');
    const out = await l.launch();
    await l.openPlaylist(id);
    await l.goLive('here');
    await go(l.page);
    await shows(out, 0);
    await ipad.shows(LINES[0]!);

    // Asleep for a moment: it is right again by itself.
    const cdp = await ipad.context.newCDPSession(ipad.page);
    await cdp.send('Page.setWebLifecycleState', { state: 'frozen' });
    await go(l.page);
    await shows(out, 1);
    await l.page.waitForTimeout(3000);
    await cdp.send('Page.setWebLifecycleState', { state: 'active' });
    await ipad.shows(LINES[1]!, 10_000);

    // Reloaded: it has what it showed, and does not pretend to follow.
    await ipad.page.reload();
    await ipad.shows(LINES[1]!, 10_000);
    await expect(ipad.lost()).toBeVisible({ timeout: 10_000 });
    await go(l.page);
    await shows(out, 2);
    expect(await ipad.words()).toContain(LINES[1]!);
    await expect(l.page.locator('[data-ipads-lost]')).toContainText('does not follow', { timeout: 30_000 });

    await l.introduce(ipad);
    await ipad.shows(LINES[2]!);
    await l.page.evaluate(() => {
      location.hash = '#/live';
    });
    await go(l.page);
    await shows(out, 3);
    await ipad.shows(LINES[3]!, 3000);
  } finally {
    await v.close();
  }
});

test('T12.5 an iPad that was reloaded is introduced by sound, at the second try', async () => {
  const { v, l, id } = await retreat(4);
  try {
    const ipad = await v.ipad();
    await ipad.stored();
    await l.letIpadsFollow();
    await l.getReady();
    await v.internet.cut();
    await l.sees('away');
    const out = await l.launch();
    await l.openPlaylist(id);
    await l.goLive('here');
    await go(l.page);
    await shows(out, 0);
    await ipad.shows(LINES[0]!);
    await ipad.page.reload();
    await expect(ipad.lost()).toBeVisible({ timeout: 10_000 });
    await go(l.page);
    await shows(out, 1);

    // The booth's test sound (the first) is for people; the first time it says its code (the second), somebody coughs.
    const room = await inOneRoom(l.page, ipad.page, 2);
    await ipad.connect('By sound');
    await expect(ipad.page.locator('[data-sound="listens"]')).toBeVisible();
    await l.openReady();
    // Somebody said no to the microphone, and thinks better of it.
    await l.page.evaluate(() => {
      const yes = navigator.mediaDevices.getUserMedia;
      navigator.mediaDevices.getUserMedia = async () => {
        navigator.mediaDevices.getUserMedia = yes;
        throw new DOMException('no', 'NotAllowedError');
      };
    });
    await l.page.locator('[data-ipad-connect]').click();
    await l.page.locator('[data-ipad-sound]').click();
    const booth = l.page.locator('[data-ipad-sounds]');
    await expect(booth.getByRole('alert')).toContainText('cannot use the microphone');
    await booth.getByRole('button', { name: 'Try again' }).click();
    // Both microphones hear the room's hiss, and the loudspeaker can be tried before anything is said.
    for (const p of [l.page, ipad.page])
      await expect
        .poll(async () => Number(await p.getByRole('meter').getAttribute('aria-valuenow')))
        .toBeGreaterThan(-70);
    expect(room.said).toEqual([0, 0]);
    await booth.getByRole('button', { name: 'Play a test sound' }).click();
    await expect.poll(() => room.said).toEqual([1, 0]);
    await booth.getByRole('button', { name: 'Start' }).click();
    await expect(ipad.page.locator('[data-sound="answers"]')).toBeVisible({ timeout: 40_000 });
    await expect(booth).toHaveAttribute('data-ipad-sounds', 'met', { timeout: 60_000 });
    await expect(booth).toContainText('follows this computer');
    await expect(ipad.lost()).toHaveCount(0);
    expect(room.said).toEqual([3, 1]);
    await ipad.shows(LINES[1]!);
    await booth.getByRole('button', { name: 'Back' }).click();
    await expect(l.page.locator('[data-ipad]')).toHaveAttribute('data-state', 'follows');
    await l.page.keyboard.press('Escape');
    await go(l.page);
    await shows(out, 2);
    await ipad.shows(LINES[2]!, 3000);
  } finally {
    await v.close();
  }
});

test('T12.3 an iPad that is not paired gets nothing, and what a paired one says changes nothing', async () => {
  const { v, l, id } = await retreat(2);
  try {
    const mine = await v.ipad();
    await l.letIpadsFollow();
    const stranger = await v.ipad('lectern');
    await stranger.stored();
    await l.getReady();
    await v.internet.cut();
    await l.sees('away');
    const out = await l.launch();
    await l.openPlaylist(id);
    await l.goLive('here');
    await go(l.page);
    await shows(out, 0);
    await mine.shows(LINES[0]!);

    expect(await stranger.words()).toBe('');
    expect((await stranger.telemetry()).bus).toBe('none');
    // It reads the booth's code all the same, and is told why that does not help.
    await l.openReady();
    await expect(l.page.locator('[data-ipad]')).toHaveCount(1);
    await mine.page.reload();
    await expect(mine.lost()).toBeVisible({ timeout: 10_000 });
    await l.page.locator('[data-ipad-connect]').click({ timeout: 20_000 });
    await l.page.locator('[data-ipad-code]').click();
    const code = l.page.locator('[data-qr]');
    await expect(code).toBeVisible({ timeout: 20_000 });
    const text = (await code.getAttribute('data-qr'))!;
    expect(
      await stranger.page.evaluate(
        (c) =>
          (
            window as unknown as { ordoStage: { follow: { answer(c: string): Promise<{ error?: string }> } } }
          ).ordoStage.follow.answer(c),
        text,
      ),
    ).toEqual({ error: expect.stringContaining('not paired') });
    await l.page.keyboard.press('Escape');

    // The paired one asks for the next slide in every way a client can: the service stays where it is.
    await l.introduce(mine);
    await mine.shows(LINES[0]!);
    await mine.page.evaluate(() => {
      const f = (window as unknown as { ordoStage: { follow: { say(m: object): void } } }).ordoStage.follow;
      f.say({ t: 'live.event', v: 1, id: 'x1', event: { k: 'go', at: Date.now() } });
      f.say({ t: 'live.event', v: 1, id: 'x2', event: { k: 'media.ended', cueIndex: 0, at: Date.now() } });
      f.say({ t: 'live.delta', v: 1, seq: 99, fromSeq: 98, event: { k: 'go', at: Date.now() } });
    });
    await l.page.waitForTimeout(1000);
    await shows(out, 0);
    await mine.shows(LINES[0]!);
  } finally {
    await v.close();
  }
});

test('T12.4 the connection to the iPad dies during a GO, and the screen does not notice', async () => {
  const { v, l, id } = await retreat(3, LONG);
  try {
    const ipad = await v.ipad();
    await l.letIpadsFollow();
    await l.getReady();
    await v.internet.cut();
    await l.sees('away');
    const out = await l.launch();
    await l.openPlaylist(id);
    await l.goLive('here');
    await go(l.page);
    await shows(out, 0);
    await ipad.shows(LINES[0]!);
    await watchScreen(out);
    const late = () =>
      out.evaluate(
        () =>
          (window as unknown as { __ordo: { telemetry(): { lateFlips?: number } } }).__ordo.telemetry()
            .lateFlips ?? 0,
      );
    const cut = 5;
    let before = 0;
    for (let i = 1; i < LONG.length; i++) {
      if (i === cut) before = await late();
      const gone =
        i === cut
          ? ipad.page.evaluate(() =>
              (window as unknown as { ordoStage: { follow: { cut(): void } } }).ordoStage.follow.cut(),
            )
          : undefined;
      await go(l.page);
      await gone;
      await shows(out, i);
      // As a person presses it: faster than the next slide can be got ready, a slide is late whoever else is there.
      await l.page.waitForTimeout(1500);
    }
    expect(await cuesSeen(out)).toEqual(LONG.map((_, i) => i));
    expect(await late()).toBe(before);
    await expect(ipad.lost()).toBeVisible({ timeout: 10_000 });
  } finally {
    await v.close();
  }
});
