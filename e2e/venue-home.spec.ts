import { expect, test } from '@playwright/test';
import { portOf } from './ports.ts';
import { type Laptop, playlist, rewrite, songs, Venue, words } from './venue.ts';

/** Back home, and church has gone on too: what both changed (design/42 step 9). */

test.setTimeout(240_000);

/** A laptop that was ready at church and has no hub now. */
async function away(k: number) {
  const v = await new Venue(portOf('venue-home', 2 * k), portOf('venue-home', 2 * k + 1)).open();
  const s = await songs(v.api, {
    Grace: ['Amazing grace', 'How sweet', 'That saved'],
    Holy: ['Holy, holy', 'Lord God'],
  });
  const id = await playlist(v.api, 'Sunday', [s.Grace!, s.Holy!]);
  const l = await v.laptop();
  await l.booth();
  await l.getReady();
  await v.internet.cut();
  await l.sees('away');
  return { v, s, id, l };
}
const openChanges = async (l: Laptop) => {
  await l.page.bringToFront();
  await l.page.locator('[data-changes]').click();
};
const clash = (l: Laptop) => l.page.locator('[data-clash]');

test('T9.1 church changed another verse of the same song: both are kept, and nobody is asked', async () => {
  const { v, s, l } = await away(0);
  try {
    await l.editLyrics(s.Grace!, 'Amazing grace', 'Amazing love');
    await rewrite(v.api, s.Grace!, 2, 'That found');
    await v.internet.restore();
    await expect.poll(() => words(v.api, s.Grace!)).toEqual(['Amazing love', 'How sweet', 'That found']);
    await expect.poll(() => l.changes(), { timeout: 20_000 }).toBeNull();
    // It says so, and that the computer is not needed any more.
    await l.page.locator('[data-home-done]').click();
    await expect(l.page.locator('[data-home-summary]')).toContainText('1 change went to the hub');
    await expect(l.page.locator('[data-home-summary]')).toContainText('can be cleared');
  } finally {
    await v.close();
  }
});

test('T9.2 church changed the same line: both are shown, one after the other, and each choice does what it says', async () => {
  const { v, s, l } = await away(1);
  try {
    await l.editLyrics(s.Grace!, 'Amazing grace', 'Amazing love');
    await l.editLyrics(s.Grace!, 'How sweet', 'How sweeter');
    await l.editLyrics(s.Grace!, 'That saved', 'That kept');
    await rewrite(v.api, s.Grace!, 0, 'Amazing peace');
    await rewrite(v.api, s.Grace!, 1, 'How gentle');
    await v.internet.restore();
    await expect.poll(() => l.changes(), { timeout: 60_000 }).toBe('1 change needs a decision');
    // Church's stay until somebody says otherwise, and the third, which was changed only here, is there.
    expect(await words(v.api, s.Grace!)).toEqual(['Amazing peace', 'How gentle', 'That kept']);
    await openChanges(l);
    await expect(clash(l)).toHaveCount(1);
    await expect(clash(l).locator('[data-side="theirs"]')).toContainText('Amazing peace');
    await expect(clash(l).locator('[data-side="ours"]')).toContainText('Amazing love');
    await expect(clash(l).locator('[data-clash-more="1"]')).toBeVisible();
    await clash(l).getByRole('button', { name: 'Use ours' }).click();
    await expect(clash(l).locator('[data-side="theirs"]')).toContainText('How gentle');
    await clash(l).getByRole('button', { name: 'Keep theirs' }).click();
    await expect(clash(l)).toHaveCount(0);
    await expect.poll(() => words(v.api, s.Grace!)).toEqual(['Amazing love', 'How gentle', 'That kept']);
    await expect(l.page.locator('[data-home-summary]')).toContainText('at 1 the hub kept its own');
  } finally {
    await v.close();
  }
});

test('T9.3 church deleted the song: it is asked, and comes back only when somebody says so', async () => {
  const { v, s, l, id } = await away(2);
  const has = async (song: string) => (await v.api.get(`presentations/${song}`)).ok();
  try {
    await l.editLyrics(s.Grace!, 'Amazing grace', 'Amazing love');
    await l.editLyrics(s.Holy!, 'Lord God', 'Lord our God');
    const pl = await (await v.api.get(`playlists/${id}`)).json();
    expect((await v.api.put(`playlists/${id}`, { data: { ...pl, items: [] } })).ok()).toBe(true);
    for (const x of [s.Grace!, s.Holy!]) expect((await v.api.delete(`presentations/${x}`)).ok()).toBe(true);
    await v.internet.restore();
    await expect.poll(() => l.changes(), { timeout: 60_000 }).toBe('2 changes need a decision');
    expect([await has(s.Grace!), await has(s.Holy!)]).toEqual([false, false]);
    await openChanges(l);
    for (const [title, choice] of [
      ['Grace', 'Put it back'],
      ['Holy', 'Leave it deleted'],
    ] as const) {
      const at = l.page.locator(`[data-clash="${title}"]`);
      await expect(at.or(l.page.locator('[data-clash]')).first()).toBeVisible();
      // Whichever is asked first.
      const now = (await clash(l).getAttribute('data-clash'))!;
      const press = now === title ? choice : choice === 'Put it back' ? 'Leave it deleted' : 'Put it back';
      await clash(l).getByRole('button', { name: press }).click();
      await expect(l.page.locator(`[data-clash="${now}"]`)).toHaveCount(0);
    }
    await expect.poll(() => has(s.Grace!), { timeout: 30_000 }).toBe(true);
    expect(await words(v.api, s.Grace!)).toEqual(['Amazing love', 'How sweet', 'That saved']);
    expect(await has(s.Holy!)).toBe(false);
  } finally {
    await v.close();
  }
});

test('T9.4 half a weekend: Saturday went to the hub, and only Sunday is sent', async () => {
  const { v, s, l } = await away(3);
  try {
    await l.editLyrics(s.Grace!, 'Amazing grace', 'Amazing love');
    await v.internet.restore();
    await expect.poll(() => l.changes(), { timeout: 60_000 }).toBeNull();
    const rev = async (x: string) => (await (await v.api.get(`presentations/${x}`)).json()).rev as number;
    const saturday = await rev(s.Grace!);
    // Church goes on with what came on Saturday.
    await rewrite(v.api, s.Grace!, 0, 'Amazing peace');
    await v.internet.cut();
    await l.sees('away');
    await l.editLyrics(s.Holy!, 'Lord God', 'Lord our God');
    await expect.poll(() => l.changes()).toBe('1 change waits for the hub');
    await v.internet.restore();
    await expect
      .poll(() => words(v.api, s.Holy!), { timeout: 60_000 })
      .toEqual(['Holy, holy', 'Lord our God']);
    await expect.poll(() => l.changes(), { timeout: 20_000 }).toBeNull();
    // Saturday's is not sent once more, over what was done since.
    expect(await words(v.api, s.Grace!)).toEqual(['Amazing peace', 'How sweet', 'That saved']);
    expect(await rev(s.Grace!)).toBe(saturday + 1);
  } finally {
    await v.close();
  }
});
