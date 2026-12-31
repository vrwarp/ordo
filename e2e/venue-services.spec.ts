import { expect, test } from '@playwright/test';
import { go } from './linkhelpers.ts';
import { portOf } from './ports.ts';
import { shows } from './roomshelpers.ts';
import {
  atChurch,
  cuesSeen,
  onHub,
  pause,
  playlist,
  rewrite,
  seen,
  songs,
  Venue,
  watchScreen,
  words,
} from './venue.ts';

/** Services with and without the hub (design/42 step 1): what is on the screens is what somebody asked for, always. */

test.setTimeout(240_000);

const LINES = ['Amazing grase', 'How sweet the sound', 'That saved', 'A wretch like me'];

async function retreat(k: number) {
  const v = await new Venue(portOf('venue-services', 2 * k), portOf('venue-services', 2 * k + 1)).open();
  const s = await songs(v.api, { Grace: LINES, Holy: ['Holy, holy', 'Lord God', 'Almighty'] });
  const saturday = await playlist(v.api, 'Saturday', [s.Grace!, s.Holy!]);
  const sunday = await playlist(v.api, 'Sunday', [s.Holy!]);
  return { v, s, saturday, sunday };
}

test('T0 baseline: the hub goes and comes back in a service, and the screen shows each slide once', async () => {
  const { v, saturday } = await retreat(0);
  try {
    const l = await v.laptop();
    await l.booth();
    const out = await l.launch();
    await l.openPlaylist(saturday);
    await l.goLive('hub');
    await watchScreen(out);
    await go(l.page);
    await shows(out, 0);
    await v.internet.cut();
    await l.sees('away');
    await go(l.page);
    await shows(out, 1, 15_000);
    await v.internet.restore();
    await l.sees('connected');
    await go(l.page);
    await shows(out, 2);
    await l.endService();
    await expect.poll(async () => (await onHub(v.api)).mode).toBe('idle');
    await shows(out, null);
    expect(await cuesSeen(out)).toEqual([null, 0, 1, 2, null]);
    expect(l.strangers).toEqual([]);
  } finally {
    await v.close();
  }
});

test('T1.8 a service that ended without the hub stays ended when the hub returns', async () => {
  const { v, saturday, sunday } = await retreat(1);
  try {
    const l = await v.laptop();
    await l.booth();
    const out = await l.launch();
    await l.openPlaylist(saturday);
    await l.goLive('hub');
    await go(l.page);
    await shows(out, 0);
    await v.internet.cut();
    await l.sees('away');
    await go(l.page);
    await shows(out, 1, 15_000);
    await l.endService();
    await l.openPlaylist(sunday);
    await l.goLive('here');
    await go(l.page);
    await shows(out, 0);
    await l.endService();
    await shows(out, null);
    await watchScreen(out);
    await v.internet.restore();
    await l.sees('connected');
    await expect.poll(async () => (await onHub(v.api)).mode, { timeout: 15_000 }).toBe('idle');
    await l.page.waitForTimeout(2000);
    expect(await cuesSeen(out)).toEqual([null]);
    await expect(l.page.locator('.backdrop')).toHaveCount(0);
  } finally {
    await v.close();
  }
});

test('T1.5 what was changed in a service without the hub is there in the next one, after a night without power', async () => {
  const { v, s, saturday } = await retreat(2);
  try {
    const l = await v.laptop();
    await l.booth();
    // It comes back without the internet only once it is stored here.
    await expect
      .poll(() => l.page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 30_000 })
      .toBe(true);
    await l.openPlaylist(saturday);
    await v.internet.cut();
    await l.sees('away');
    await l.goLive('here');
    await l.fixWords(0, 'Amazing grace');
    await l.fixWords(0, 'Amazing grace!');
    await l.slideMenu(2, /^Skip slide/);
    await l.page.locator('[data-skip-item="i2"]').click({ force: true });
    await expect(l.page.locator('[data-skip-item="i2"]')).toHaveAttribute('title', /include it again/);
    await l.endService();
    await expect.poll(() => l.changes()).toBe('2 changes wait for the hub');
    await l.signInKept();
    await l.powerOff();

    await l.on();
    await l.booth();
    await l.openPlaylist(saturday);
    await l.goLive('here');
    expect(await l.wordsOf(0)).toBe('Amazing grace!');
    await expect(l.slide(2)).toHaveClass(/hidden-slide/);
    await expect(l.page.locator('[data-skip-item="i2"]')).toHaveAttribute('title', /include it again/);
    await l.endService();

    await v.internet.restore();
    await l.sees('connected');
    await expect.poll(() => words(v.api, s.Grace!)).toEqual(['Amazing grace!', ...LINES.slice(1)]);
    // The playlist is a change of its own, sent after the words.
    await expect.poll(() => l.changes()).toBeNull();
    const pl = await (await v.api.get(`playlists/${saturday}`)).json();
    expect(pl.items[1].skipped).toBe(true);
  } finally {
    await v.close();
  }
});

test('T1.6 a line fixed with the hub, and again without it: the hub has the last words, in one change', async () => {
  const { v, s, saturday } = await retreat(3);
  try {
    const l = await v.laptop();
    await l.booth();
    await l.openPlaylist(saturday);
    await l.goLive('hub');
    const rev = async () => (await (await v.api.get(`presentations/${s.Grace}`)).json()).rev as number;
    const before = await rev();
    await l.fixWords(0, 'Amazing gracee');
    await v.internet.cut();
    await l.sees('away');
    await l.fixWords(0, 'Amazing grace');
    await l.endService();
    await v.internet.restore();
    await expect
      .poll(async () => (await words(v.api, s.Grace!))[0], { timeout: 40_000 })
      .toBe('Amazing grace');
    expect(await rev()).toBe(before + 1);
    await expect.poll(async () => (await onHub(v.api)).mode).toBe('idle');
  } finally {
    await v.close();
  }
});

test('T1.7 somebody at church changed the same line: theirs stays, and ours is there to take', async () => {
  const { v, s, saturday } = await retreat(4);
  try {
    const l = await v.laptop();
    await l.booth();
    await l.openPlaylist(saturday);
    await v.internet.cut();
    await l.sees('away');
    await l.goLive('here');
    await l.fixWords(0, 'Amazing grace (ours)');
    await l.fixWords(1, 'How sweet, ours alone');
    await l.endService();
    await rewrite(v.api, s.Grace!, 0, 'Amazing grace (theirs)');
    await v.internet.restore();
    await l.sees('connected');
    await expect.poll(() => l.changes(), { timeout: 20_000 }).toBe('1 change needs a decision');
    expect((await words(v.api, s.Grace!)).slice(0, 2)).toEqual([
      'Amazing grace (theirs)',
      'How sweet, ours alone',
    ]);
    await l.page.locator('[data-changes]').click();
    const clash = l.page.locator('[data-clash]');
    await expect(clash).toContainText('Amazing grace (theirs)');
    await expect(clash).toContainText('Amazing grace (ours)');
    await expect(clash).not.toContainText('ours alone');
    await clash.getByRole('button', { name: 'Use ours' }).click();
    await expect.poll(async () => (await words(v.api, s.Grace!))[0]).toBe('Amazing grace (ours)');
    await expect(clash).toHaveCount(0);
  } finally {
    await v.close();
  }
});

/** Live on the hub, two slides in; then the hub is gone and the service ends here. */
async function endedHere(k: number) {
  const r = await retreat(k);
  const l = await r.v.laptop();
  await l.booth();
  const out = await l.launch();
  await l.openPlaylist(r.saturday);
  await l.goLive('hub');
  await go(l.page);
  await shows(out, 0);
  await r.v.internet.cut();
  await l.sees('away');
  await go(l.page);
  await shows(out, 1, 15_000);
  await l.endService();
  await shows(out, null);
  return { ...r, l, out };
}

test('T1.9 the hub returns in the middle of the next service: no slide that nobody asked for', async () => {
  const { v, sunday, l, out } = await endedHere(5);
  try {
    await l.openPlaylist(sunday);
    await l.goLive('here');
    await watchScreen(out);
    await go(l.page);
    await shows(out, 0);
    await v.internet.restore();
    // The hub is told at once: it is not live any more, while the service here goes on.
    await expect.poll(async () => (await onHub(v.api)).mode, { timeout: 40_000 }).toBe('idle');
    await go(l.page);
    await shows(out, 1);
    await l.endService();
    await shows(out, null);
    await l.page.waitForTimeout(2000);
    expect(await cuesSeen(out)).toEqual([null, 0, 1, null]);
    await expect(l.page.locator('.backdrop')).toHaveCount(0);
  } finally {
    await v.close();
  }
});

test('T1.10 church runs another service by now: it is left running', async () => {
  const { v, sunday, l } = await endedHere(6);
  try {
    await atChurch(v.api, { k: 'endService', at: Date.now() });
    await atChurch(v.api, { k: 'goLive', playlistId: sunday });
    await atChurch(v.api, { k: 'next', at: Date.now() });
    await v.internet.restore();
    await l.sees('connected');
    await expect(l.endButton()).toBeEnabled({ timeout: 20_000 });
    await l.page.waitForTimeout(2000);
    expect(await onHub(v.api)).toMatchObject({ mode: 'live', live: 0 });
    await expect(l.page.locator('.backdrop')).toHaveCount(0);
  } finally {
    await v.close();
  }
});

test('T1.10b church went on with that very service: Booth asks, and ends it only when told to', async () => {
  const { v, l, out } = await endedHere(7);
  try {
    await atChurch(v.api, { k: 'next', at: Date.now() });
    await watchScreen(out);
    await v.internet.restore();
    const ask = l.page.locator('.dialog', { hasText: 'This service ended here, but not at the hub' });
    await expect(ask).toBeVisible({ timeout: 40_000 });
    expect((await onHub(v.api)).mode).toBe('live');
    expect(await cuesSeen(out)).toEqual([null]);
    await ask.getByRole('button', { name: 'End it at the hub too' }).click();
    await expect.poll(async () => (await onHub(v.api)).mode).toBe('idle');
    expect(await cuesSeen(out)).toEqual([null]);
  } finally {
    await v.close();
  }
});

/**
 * What a loop of four slides, each for two seconds, did out of step; nothing when it kept its pace. Every change is on the
 * one beat and shows the slide of its time. Two may be off the beat: the one with which this computer takes over, anywhere
 * between two beats, and one that a busy computer drew late.
 */
function outOfStep(changes: readonly { at: number; cue: number }[]): string[] {
  const beats = (from: number, at: number) => (at - from) / 2000;
  const isOff = (b: number) => Math.abs(b - Math.round(b)) > 0.25;
  const offOf = (from: { at: number }) => changes.filter((x) => isOff(beats(from.at, x.at))).length;
  const on = [...changes].sort((a, b) => offOf(a) - offOf(b))[0]!;
  const wrong: string[] = [];
  let late = 0;
  for (const [i, x] of changes.entries()) {
    const b = beats(on.at, x.at);
    const shows = (n: number) => (((on.cue + n) % 4) + 4) % 4 === x.cue;
    const says = `change ${i + 1}, ${b.toFixed(2)} beats from slide ${on.cue}, shows ${x.cue}`;
    // A few frames before a beat, the takeover may show either slide.
    if (i > 0 && x.at - changes[i - 1]!.at > 2500) {
      if (!shows(Math.floor(b)) && !shows(Math.floor(b + 0.03))) wrong.push(says);
    } else if (!shows(Math.round(b)) || (isOff(b) && ++late > 1)) wrong.push(says);
  }
  return wrong;
}

test('T1.11 a loop goes round at its own pace while the hub goes away and comes back', async () => {
  const { v, s } = await retreat(8);
  try {
    const r = await v.api.post('playlists', {
      data: {
        name: 'Before the session',
        items: [
          {
            id: 'loop',
            kind: 'loop',
            defaultSlideMs: 2000,
            entries: [{ id: 'e1', kind: 'presentation', presentationId: s.Grace }],
          },
        ],
      },
    });
    expect(r.ok(), await r.text()).toBe(true);
    const l = await v.laptop();
    await l.booth();
    const out = await l.launch();
    await l.openPlaylist((await r.json()).id);
    await l.goLive('hub');
    await go(l.page);
    await shows(out, 0);
    await watchScreen(out);
    await pause(5000);
    await v.internet.cut();
    await l.sees('away');
    await pause(9000);
    await v.internet.restore();
    await l.sees('connected');
    await pause(6000);
    const list = await seen(out);
    const cues = (await cuesSeen(out)) as number[];
    const gaps = list.slice(2).map((x, i) => x.at - list[i + 1]!.at);
    console.log(`${gaps.join(' ')} | ${cues.join(' ')}`);
    // One wait, until this computer takes over; then it is where it would have been, and it never gets out of step again.
    const waits = gaps.filter((g) => g > 2500);
    expect(waits.length).toBeLessThanOrEqual(1);
    expect(Math.max(...gaps)).toBeLessThan(8000);
    expect(outOfStep(list.slice(1).map((x, i) => ({ at: x.at, cue: cues[i + 1]! })))).toEqual([]);
  } finally {
    await v.close();
  }
});

test('T1.12 what was shown here counts more than a loop that went round at church meanwhile', async () => {
  const { v, s } = await retreat(9);
  try {
    const id = await playlist(v.api, 'Loop and song', [s.Grace!]);
    const pl = await (await v.api.get(`playlists/${id}`)).json();
    pl.items.unshift({
      id: 'loop',
      kind: 'loop',
      defaultSlideMs: 1000,
      entries: [{ id: 'e1', kind: 'presentation', presentationId: s.Holy }],
    });
    expect((await v.api.put(`playlists/${id}`, { data: pl })).ok()).toBe(true);
    const l = await v.laptop();
    await l.booth();
    const out = await l.launch();
    await l.openPlaylist(id);
    await l.goLive('hub');
    await go(l.page);
    await shows(out, 0);
    await v.internet.cut();
    await l.sees('away');
    await l.slide(3).dblclick();
    await shows(out, 3, 15_000);
    await watchScreen(out);
    await pause(8000);
    await v.internet.restore();
    await l.sees('connected');
    await expect.poll(async () => (await onHub(v.api)).live, { timeout: 20_000 }).toBe(3);
    expect(await cuesSeen(out)).toEqual([3]);
  } finally {
    await v.close();
  }
});
