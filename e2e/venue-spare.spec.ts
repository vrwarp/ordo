import { expect, test } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { go } from './linkhelpers.ts';
import { portOf } from './ports.ts';
import { probeMedia, speakerDeck, TALK } from './pptxdecks.ts';
import { shows } from './roomshelpers.ts';
import { playlist, songs, Venue } from './venue.ts';

/** The weekend in a file, and a spare laptop that goes on from it (design/40 step 6). */

test.setTimeout(300_000);

/** Two laptops made ready at church, then no hub for either. */
async function twoLaptops(k: number) {
  const v = await new Venue(portOf('venue-spare', 2 * k), portOf('venue-spare', 2 * k + 1)).open();
  const s = await songs(v.api, { Grace: ['Amazing grace', 'How sweet'] });
  const id = await playlist(v.api, 'Session 2', [s.Grace!]);
  const [first, spare] = [await v.laptop(), await v.laptop()];
  for (const l of [first, spare]) {
    await l.booth();
    await l.getReady();
    await l.signInKept();
  }
  await v.internet.cut();
  for (const l of [first, spare]) await l.sees('away');
  return { v, s, id, first, spare };
}

test('T6.1 the laptop dies: the spare opens the file and runs the session with Saturday’s changes', async ({
  browserName: _,
}, info) => {
  const { v, id, first, spare } = await twoLaptops(0);
  try {
    await first.importDeck(speakerDeck(info.outputDir, probeMedia(join(info.outputDir, 'media'))));
    await first.addToPlaylist(id, TALK.title);
    await first.goLive('here');
    await first.fixWords(1, 'How sweet the sound');
    await first.endService();
    const file = await first.saveWeekend(info.outputDir);
    await first.powerOff();

    // A copy that was pulled out of the laptop too early changes nothing.
    const short = join(info.outputDir, 'short.ordo');
    writeFileSync(short, readFileSync(file).subarray(0, -1000));
    expect(await spare.openWeekend(short)).toContain('damaged');
    await spare.openPlaylist(id);
    await expect(spare.page.getByText(TALK.title)).toHaveCount(0);

    expect(await spare.openWeekend(file)).toBe('This computer can go on with “Session 2”.');
    await spare.openPlaylist(id);
    await expect(spare.page.getByText(TALK.title).first()).toBeVisible();
    const out = await spare.launch();
    await spare.openPlaylist(id);
    await spare.goLive('here');
    expect(await spare.wordsOf(1)).toBe('How sweet the sound');
    for (const cue of [0, 1, 2, 3]) {
      await go(spare.page);
      await shows(out, cue);
    }
    // The film is on the spare too.
    await spare.page.keyboard.press('F8');
    await expect
      .poll(
        () =>
          out.evaluate(
            () =>
              (
                window as unknown as {
                  __ordo: { host: { slots: { key: string; el: HTMLMediaElement }[] } };
                }
              ).__ordo.host.slots.filter((s) => s.key && !s.el.paused).length,
          ),
        { timeout: 15_000 },
      )
      .toBe(1);
    expect(spare.strangers).toEqual([]);
  } finally {
    await v.close();
  }
});

test('T6.2 both come home and both send: one of everything, with what each did last', async ({
  browserName: _,
}, info) => {
  const { v, s, id, first, spare } = await twoLaptops(1);
  try {
    await first.newSong('New Song\n\nVerse 1\nWritten in the car\n\nVerse 2\nOn the way up');
    await first.addToPlaylist(id, 'New Song');
    await first.editLyrics(s.Grace!, 'Amazing grace', 'Amazing love');
    const file = await first.saveWeekend(info.outputDir);
    expect(await spare.openWeekend(file)).toContain('Session 2');
    // The first goes on for itself: another slide of the same song.
    await first.editLyrics(s.Grace!, 'How sweet', 'How great');
    await v.internet.restore();
    for (const l of [first, spare]) await expect.poll(() => l.changes(), { timeout: 60_000 }).toBeNull();
    const all = (await (await v.api.get('presentations')).json()) as { id: string; title: string }[];
    expect(all.map((d) => d.title).sort()).toEqual(['Grace', 'New Song']);
    const grace = JSON.stringify(all.find((d) => d.title === 'Grace'));
    expect(grace).toContain('Amazing love');
    expect(grace).toContain('How great');
    const items = (await (await v.api.get(`playlists/${id}`)).json()).items as { presentationId: string }[];
    expect(items.map((i) => i.presentationId)).toEqual([
      s.Grace,
      all.find((d) => d.title === 'New Song')!.id,
    ]);
  } finally {
    await v.close();
  }
});
