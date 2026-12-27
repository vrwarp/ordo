import {
  type APIRequestContext,
  type BrowserContext,
  expect,
  type Page,
  request,
  test,
} from '@playwright/test';
import { closeContextsAfterEach } from './contexts.ts';
import { json, SONG } from './helpers.ts';
import { HubProcess } from './hubproc.ts';
import { portOf } from './ports.ts';

/*
 * Two operator computers on one hub (design/39 step 0): the second one is told whose service End service ends, is asked before
 * Launch takes the screens of the first, gives back a look the first one changed, and a word fixed live is saved with every page closed.
 */

closeContextsAfterEach(test);

const PORT = portOf('guard-rails');
const op = `http://op.localhost:${PORT}`;

/** The API as another signed-in operator computer. */
async function session(): Promise<APIRequestContext> {
  const ctx = await request.newContext({
    baseURL: `http://localhost:${PORT}/api/v1/`,
    extraHTTPHeaders: { 'x-ordo': '1' },
  });
  expect((await ctx.post('auth/pin', { data: { pin: '246810' } })).ok()).toBe(true);
  return ctx;
}

async function operator(context: BrowserContext): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`${op}/?test=1`);
  await page.locator('input.pin').fill('246810');
  await page.getByRole('button', { name: 'OK' }).click();
  await expect(page.getByRole('button', { name: 'Launch screens', exact: true })).toBeVisible({
    timeout: 30_000,
  });
  return page;
}

test('two operator computers: nothing of the one is ended, taken or lost by the other without a question', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  const [one, two] = [await browser.newContext(), await browser.newContext()];
  try {
    const a = await operator(one);
    const b = await operator(two);
    const [as, bs] = [await session(), await session()];
    const song = await json<{ id: string }>(as.post(`import/songselect`, { data: { text: SONG } }));
    const pl = await json<{ id: string }>(
      as.post(`playlists`, {
        data: { name: 'Sunday 9:00', items: [{ id: 'it-1', kind: 'presentation', presentationId: song.id }] },
      }),
    );
    const outs = await json<{ kind: string; hostIndex: number }[]>(as.get(`settings/outputs`));
    await json(
      as.put(`settings/outputs`, {
        data: outs.map((o) => ({ ...o, enabled: o.kind !== 'stage' && o.hostIndex === 1 })),
      }),
    );
    const event = (who: APIRequestContext, e: object) =>
      who.post(`live/events`, { data: { id: `g-${Math.random()}`, event: e } });
    expect((await event(as, { k: 'goLive', playlistId: pl.id })).ok()).toBe(true);

    // Launch at the first computer, then at the second: asked, and Cancel leaves the screen where it is.
    await a.getByRole('button', { name: 'Launch screens', exact: true }).click();
    const windows = (c: BrowserContext) =>
      c.pages().filter((p) => !p.isClosed() && /\/\/out\d\.localhost/.test(p.url())).length;
    await expect.poll(() => windows(one), { timeout: 20_000 }).toBe(1);
    // the second page has heard that the screen is open
    await expect(b.locator('[data-lamp]:not([data-lamp="off"])').first()).toBeVisible({ timeout: 20_000 });
    await b.getByRole('button', { name: 'Launch screens', exact: true }).click();
    const dialog = b.getByRole('dialog');
    await expect(dialog).toContainText('is open in another tab or on another computer');
    if (process.env.SHOTS) await b.screenshot({ path: `${process.env.SHOTS}/launch.png` });
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    expect([windows(one), windows(two)]).toEqual([1, 0]);

    // The first one changes a look; the second one brings the old one back from the history.
    const looks = await json<{ name: string }[]>(as.get(`settings/looks`));
    await json(
      as.put(`settings/looks`, {
        data: looks.map((l, i) => (i ? l : { ...l, name: 'Changed by A' })),
      }),
    );
    await b.evaluate(() => {
      location.hash = '#/settings/looks';
    });
    await b.getByRole('button', { name: 'History…' }).click();
    const history = b.getByRole('dialog');
    await expect(history).toContainText('Changed by A');
    if (process.env.SHOTS) await b.screenshot({ path: `${process.env.SHOTS}/history.png` });
    await history.getByRole('button', { name: 'Restore' }).last().click();
    await b.getByRole('dialog').last().getByRole('button', { name: 'Restore', exact: true }).click();
    await expect
      .poll(async () => (await json<{ name: string }[]>(bs.get(`settings/looks`)))[0]!.name)
      .toBe(looks[0]!.name);

    // A word fixed live at the first computer, and then its page is gone.
    const deck = () =>
      json<{
        sections: { slides: { id: string; objects: { id: string; type: string; text?: string }[] }[] }[];
      }>(bs.get(`presentations/${song.id}`));
    const last = (d: Awaited<ReturnType<typeof deck>>) => d.sections.at(-1)!.slides.at(-1)!;
    const text = (d: Awaited<ReturnType<typeof deck>>) => last(d).objects.find((o) => o.type === 'text')!;
    const d = await deck();
    const fixed = await event(as, {
      k: 'slide.editText',
      presentationId: song.id,
      slideId: last(d).id,
      objectId: text(d).id,
      text: 'Fixed while live',
    });
    expect(fixed.ok(), await fixed.text()).toBe(true);
    await one.close();

    // End service at the second computer says whose it is.
    await b.evaluate(() => {
      location.hash = '#/live';
    });
    await b.getByRole('button', { name: 'End service' }).click();
    const end = b.getByRole('dialog');
    await expect(end).toContainText(/“Sunday 9:00” was started at .+ on another computer\./);
    if (process.env.SHOTS) await b.screenshot({ path: `${process.env.SHOTS}/end.png` });
    await end.getByRole('button', { name: 'End service' }).click();
    // Nobody's page saved it: the hub did.
    await expect.poll(async () => text(await deck()).text, { timeout: 15_000 }).toBe('Fixed while live');
  } finally {
    hub.kill();
  }
});
