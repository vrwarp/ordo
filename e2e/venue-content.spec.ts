import { expect, test, type TestInfo } from '@playwright/test';
import { join } from 'node:path';
import { go } from './linkhelpers.ts';
import { portOf } from './ports.ts';
import { probeMedia, speakerDeck, TALK } from './pptxdecks.ts';
import { shows } from './roomshelpers.ts';
import { pause, playlist, songs, Venue } from './venue.ts';

/** Importing and editing without the hub, and all of it at church afterwards, once (design/42 step 5). */

test.setTimeout(300_000);

const talk = (info: TestInfo, o: Parameters<typeof speakerDeck>[2] = {}) =>
  speakerDeck(info.outputDir, probeMedia(join(info.outputDir, 'media')), o);

/** Church, a laptop that was opened there with its screen, and Saturday's playlist with one song in it. */
async function saturday(k: number) {
  const v = await new Venue(portOf('venue-content', 2 * k), portOf('venue-content', 2 * k + 1)).open();
  const s = await songs(v.api, { Grace: ['Amazing grace', 'How sweet'], Holy: ['Holy, holy', 'Lord God'] });
  const id = await playlist(v.api, 'Saturday', [s.Grace!]);
  const l = await v.laptop();
  await l.booth();
  await l.getReady();
  await l.signInKept();
  return { v, s, l, id };
}

type Deck = {
  id: string;
  rev: number;
  title: string;
  source?: { fileId?: string };
  sections: {
    slides: { id: string; hidden?: boolean; pptx?: object; objects: { type: string; text?: string }[] }[];
  }[];
};
const decks = async (v: Venue): Promise<Deck[]> => await (await v.api.get('presentations')).json();
const items = async (v: Venue, id: string): Promise<string[]> =>
  (await (await v.api.get(`playlists/${id}`)).json()).items.map(
    (i: { presentationId: string }) => i.presentationId,
  );
/** The ids in this computer's copy of the library. */
const hashesIn = (x: unknown) => [...new Set(JSON.stringify(x).match(/(?<=")[0-9a-f]{64}(?=")/g) ?? [])];

test('T5.1 T5.2 Saturday morning: a PowerPoint from a stick, with no hub, survives a power cut and goes live', async ({
  browserName: _,
}, info) => {
  const { v, l, id } = await saturday(0);
  try {
    await v.internet.cut();
    await l.powerOff();
    await l.on();
    await l.booth();
    await l.sees('away');
    const notes = await l.importDeck(talk(info));
    // What needs a look before anybody goes live, named by slide.
    expect(notes).toContain('slide 3: the video could not be imported');
    expect(notes).toContain('slide 4: linked video (example.com) not imported');
    expect(notes).toContain('slide 6: a picture is in a format this computer cannot show');
    expect(notes).toContain(TALK.font);
    await l.addToPlaylist(id, TALK.title);
    // The deck, its two films and their pictures, and the playlist.
    await expect.poll(() => l.changes()).toBe('6 changes wait for the hub');
    // The power goes between the import and the service.
    await l.powerOff();
    await l.on();
    await l.booth();
    await l.openPlaylist(id);
    await expect(l.page.getByText(TALK.title).first()).toBeVisible();
    await l.goLive('here');
    const out = await l.launch();
    await go(l.page);
    await shows(out, 0);
    // The film plays from this computer: the fourth cue is the talk's second slide.
    for (const cue of [1, 2, 3]) {
      await go(l.page);
      await shows(out, cue);
    }
    await l.page.keyboard.press('F8');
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
    expect(l.strangers).toEqual([]);
    // T5.6: the hub is back in the middle of the service, and is told nothing before it ends.
    await v.internet.restore();
    await l.sees('back');
    await pause(4000);
    expect((await decks(v)).map((d) => d.title)).not.toContain(TALK.title);
    await l.endService();
    await expect
      .poll(async () => (await decks(v)).map((d) => d.title), { timeout: 60_000 })
      .toContain(TALK.title);
  } finally {
    await v.close();
  }
});

test('T5.3 a song typed in, one changed and one moved: all in the next service, and then at church', async () => {
  const { v, s, l, id } = await saturday(1);
  try {
    await v.internet.cut();
    await l.sees('away');
    await l.newSong('New Song\n\nVerse 1\nWritten in the car\n\nVerse 2\nOn the way up');
    await l.addToPlaylist(id, 'New Song');
    await l.addToPlaylist(id, 'Holy');
    // Grace is corrected in the editor.
    await l.editLyrics(s.Grace!, 'Amazing grace', 'Amazing love');
    await l.openPlaylist(id);
    await l.page.getByRole('button', { name: 'Move up' }).last().click();
    await l.goLive('here');
    expect(await l.wordsOf(0)).toContain('Amazing love');
    await l.endService();
    await v.internet.restore();
    await expect.poll(async () => (await items(v, id)).length, { timeout: 60_000 }).toBe(3);
    const all = await decks(v);
    const fresh = all.find((d) => d.title === 'New Song')!;
    expect(await items(v, id)).toEqual([s.Grace, s.Holy, fresh.id]);
    expect(JSON.stringify(all.find((d) => d.id === s.Grace))).toContain('Amazing love');
    await expect.poll(() => l.changes(), { timeout: 20_000 }).toBeNull();
  } finally {
    await v.close();
  }
});

test('T5.4 an upload is cut off half way: the import is made here from the same file, and church has one deck', async ({
  browserName: _,
}, info) => {
  const { v, l } = await saturday(2);
  try {
    let cut = false;
    // Only the first one is cut. The route is not taken off again: that call sometimes never came back.
    await l.context.route('**/api/v1/import/document', async (r) => {
      if (cut) return r.continue();
      cut = true;
      await v.internet.cut();
      await r.abort('connectionreset');
    });
    const card = await l.startImport(talk(info));
    await expect(card.getByText(/^Done$/)).toBeVisible({ timeout: 90_000 });
    expect(cut).toBe(true);
    await expect.poll(() => l.changes()).toMatch(/change/);
    await v.internet.restore();
    const talks = async () => (await decks(v)).filter((d) => d.title === TALK.title).length;
    await expect.poll(talks, { timeout: 60_000 }).toBe(1);
    await expect.poll(() => l.changes(), { timeout: 60_000 }).toBeNull();
    expect(await talks()).toBe(1);
  } finally {
    await v.close();
  }
});

test('T5.5 back at church: the deck, its film and its PowerPoint, once each, however often the network goes', async ({
  browserName: _,
}, info) => {
  const { v, l, id } = await saturday(3);
  try {
    await v.internet.cut();
    await l.sees('away');
    await l.importDeck(talk(info));
    await l.addToPlaylist(id, TALK.title);
    // Its third slide is not for today.
    const before = (await (await v.api.get('media')).json()).length as number;
    await v.internet.flap(3, 900, 500);
    await v.internet.restore();
    await expect.poll(async () => (await items(v, id)).length, { timeout: 90_000 }).toBe(2);
    await expect.poll(() => l.changes(), { timeout: 60_000 }).toBeNull();
    const mine = (await decks(v)).filter((d) => d.title === TALK.title);
    expect(mine).toHaveLength(1);
    expect((await items(v, id))[1]).toBe(mine[0]!.id);
    const media = (await (await v.api.get('media')).json()) as { id: string; name: string; state: string }[];
    // One of each film, whole and trimmed; no second ones.
    const added = media.slice(-(media.length - before));
    expect(new Set(added.map((m) => m.name)).size).toBe(added.length);
    // Every file the deck names is there, its PowerPoint too.
    expect(mine[0]!.source?.fileId).toBeTruthy();
    for (const h of hashesIn(mine[0])) expect((await v.api.get(`files/${h}`)).status(), h).toBe(200);
  } finally {
    await v.close();
  }
});
