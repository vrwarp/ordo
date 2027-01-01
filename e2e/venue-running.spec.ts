import { expect, type Page, test, type TestInfo } from '@playwright/test';
import { join } from 'node:path';
import { budgetMs } from '../packages/domain/src/timing.test-util.ts';
import { go } from './linkhelpers.ts';
import { portOf } from './ports.ts';
import { probeMedia, speakerDeck, TALK } from './pptxdecks.ts';
import { shows } from './roomshelpers.ts';
import { cuesSeen, type Laptop, pause, playlist, songs, Venue, watchScreen } from './venue.ts';

/** Something new in the service that runs (design/42 step 7), with the hub and without it. */

test.setTimeout(300_000);

const talk = (info: TestInfo, o: Parameters<typeof speakerDeck>[2] = {}) =>
  speakerDeck(info.outputDir, probeMedia(join(info.outputDir, 'media')), o);

async function sunday(k: number, hub: 'hub' | 'here') {
  const v = await new Venue(portOf('venue-running', 2 * k), portOf('venue-running', 2 * k + 1)).open();
  const s = await songs(v.api, {
    Grace: ['Amazing grace', 'How sweet', 'That saved'],
    Holy: ['Holy, holy', 'Lord God'],
    Other: ['Beside still waters', 'He leads me'],
  });
  const id = await playlist(v.api, 'Sunday', [s.Grace!, s.Holy!]);
  const l = await v.laptop();
  await l.booth();
  await l.getReady();
  if (hub === 'here') {
    await v.internet.cut();
    await l.sees('away');
  }
  const out = await l.launch();
  await l.openPlaylist(id);
  await l.goLive(hub);
  return { v, s, l, id, out };
}

/** A GO, and how long the screen takes to show the cue. */
async function goes(l: Laptop, out: Page, cue: number): Promise<number> {
  const at = Date.now();
  await go(l.page);
  await shows(out, cue);
  return Date.now() - at;
}
const live = (l: Laptop) =>
  l.page.evaluate(() => {
    location.hash = '#/live';
  });

for (const [k, hub] of (['here', 'hub'] as const).entries()) {
  const how = hub === 'hub' ? 'T7.4 with the hub' : 'T7.1 T7.2 T7.3 without the hub';

  test(`${how}: slides imported during a song, added after it, and replaced by a later file while they are up`, async ({
    browserName: _,
  }, info) => {
    const { v, l, id, out } = await sunday(k, hub);
    try {
      await goes(l, out, 0);
      await goes(l, out, 1);
      await watchScreen(out);
      // The speaker's stick comes in the middle of the song.
      await l.importDeck(talk(info));
      if (hub === 'hub') {
        // From the card of the import, after what is on the screens.
        await l.page.locator('[data-import-add]').click();
        await expect(l.page.locator('.pl-pane .vrow', { hasText: TALK.title })).toHaveCount(1, {
          timeout: 20_000,
        });
      } else {
        await live(l);
        await l.addNow('Grace', TALK.title);
      }
      // Nothing of it was seen, and the song goes on where it was; then the talk.
      expect(await cuesSeen(out)).toEqual([1]);
      expect(await goes(l, out, 2)).toBeLessThan(budgetMs(1500));
      expect(await goes(l, out, 3)).toBeLessThan(budgetMs(2500));
      expect(await l.wordsOf(3)).toContain(TALK.slides[0]);
      // A word is fixed on the last slide; then comes the file with what was forgotten.
      await l.fixWords(9, 'Go in love');
      await goes(l, out, 4);
      await watchScreen(out);
      await l.importDeck(talk(info, { more: 2, name: 'later' }));
      await live(l);
      await l.replaceNow(TALK.title, 'later');
      expect(await cuesSeen(out)).toEqual([4]);
      await expect(l.page.locator('[data-degraded]')).toContainText('Go in love');
      await expect(l.page.locator('[data-slide-grid-pane] .thumb')).toHaveCount(3 + 9 + 2);
      expect(await goes(l, out, 5)).toBeLessThan(budgetMs(2500));
      // The playlist has both changes for the next time.
      await l.endService();
      if (hub === 'here') await v.internet.restore();
      await expect
        .poll(async () => (await (await v.api.get(`playlists/${id}`)).json()).items.length, {
          timeout: 60_000,
        })
        .toBe(3);
    } finally {
      await v.close();
    }
  });
}

test('T7.2 a song corrected in the editor while it is up: Replace, and the next GO has the new words', async () => {
  const { v, s, l, out } = await sunday(2, 'here');
  try {
    await goes(l, out, 0);
    await watchScreen(out);
    await l.editLyrics(s.Grace!, 'How sweet', 'How sweeter');
    await live(l);
    await l.page.locator('[data-take-newer]').click();
    await expect(l.page.locator('[data-take-newer]')).toHaveCount(0);
    expect(await cuesSeen(out)).toEqual([0]);
    await goes(l, out, 1);
    expect(await l.wordsOf(2)).toContain('That saved');
    expect(await l.wordsOf(1)).toContain('How sweeter');
  } finally {
    await v.close();
  }
});

/** The item that is on the screens. */
const itemOnAir = (l: Laptop) => l.page.locator('.pl-pane .vrow.live');

test('T8.1 a song nobody planned, found by its words: two GOs, and back to the slide from before', async () => {
  const { v, id, l, out } = await sunday(3, 'here');
  try {
    await goes(l, out, 0);
    await goes(l, out, 1);
    // Not in the playlist: "Other" was sung last year. It is on this computer like everything in the library.
    await l.find('still waters', 'Other');
    await shows(out, 3);
    await expect(l.page.locator('[data-once-back]')).toHaveText('Back to “Grace”');
    await goes(l, out, 4);
    await go(l.page);
    await shows(out, 1);
    await expect(l.page.locator('[data-once-back]')).toHaveCount(0);
    // The service goes on past it.
    await goes(l, out, 2);
    await go(l.page);
    await shows(out, 5);
    await expect(itemOnAir(l)).toContainText('Holy');
    // Back by the button, from its first slide.
    await l.find('still waters', 'Other');
    await l.page.locator('[data-once-back]').click();
    await expect(itemOnAir(l)).toContainText('Holy');
    await shows(out, 5);
    // The playlist is as it was planned.
    await l.endService();
    await v.internet.restore();
    await l.sees('connected');
    await pause(3000);
    const { items } = await (await v.api.get(`playlists/${id}`)).json();
    expect(items).toHaveLength(2);
    expect(JSON.stringify(items)).not.toContain('skipped');
  } finally {
    await v.close();
  }
});

for (const [k, hub] of (['here', 'hub'] as const).entries())
  test(`T8.2 a verse, ${hub === 'hub' ? 'with the hub' : 'with nobody to ask'}`, async () => {
    const { v, l, out } = await sunday(4 + k, hub);
    try {
      await goes(l, out, 0);
      await goes(l, out, 1);
      await l.bible('john 3:16', 'John 3:16 (WEB-P)');
      // The one part of the passage, which is no cue and no item of the service.
      await shows(out, 0);
      await expect(l.page.locator('.pl-pane .vrow', { hasText: 'John 3:16' })).toHaveCount(0);
      // Next stays on it: nobody takes it off by a press too many.
      await l.page.keyboard.press('Space');
      await pause(500);
      await shows(out, 0);
      await l.page.locator('[data-bible-back]').click();
      await shows(out, 1);
      await goes(l, out, 2);
    } finally {
      await v.close();
    }
  });

for (const [k, hub] of (['here', 'hub'] as const).entries())
  test(`a custom trigger cannot be set up in a service and is not offered in one, ${hub === 'hub' ? 'with' : 'without'} the hub`, async () => {
    const { v, l, out } = await sunday(6 + k, hub);
    try {
      await goes(l, out, 0);
      await live(l);
      await l.page.locator('[data-live-add-toggle]').click();
      const panel = l.page.locator('[data-live-add-popover]');
      await expect(panel).toContainText('Add to this service');
      await panel.getByText('Timers & sections').click();
      const trigger = panel.getByRole('button', { name: 'Custom trigger' });
      await expect(panel.getByRole('button', { name: 'Add elapsed timer' })).toBeVisible();
      await expect(panel.getByRole('button', { name: 'Worship' })).toBeVisible();
      await expect(trigger).toHaveCount(0);
      // Once the service is over the same panel adds to the plan, where it can be set up.
      await l.endService();
      await expect(panel).toContainText('Add to Sunday');
      await expect(trigger).toBeVisible();
    } finally {
      await v.close();
    }
  });
