import {
  type APIRequestContext,
  type Browser,
  type BrowserContext,
  expect,
  type Page,
  request,
} from '@playwright/test';
import { json } from './helpers.ts';
import { cueOn } from './linkhelpers.ts';

/** What the specs of rooms (design/39 §4) share: computers, rooms, songs, and what is on a screen. */

export type Computer = { context: BrowserContext; page: Page };
type Deck = {
  id: string;
  sections: {
    id: string;
    slides: { id: string; objects: { id: string; type: string; text?: string }[] }[];
  }[];
};

export const shot = async (p: Page, name: string): Promise<void> => {
  if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
};

/** The API as somebody in a room; none: the first. */
export async function apiIn(port: number, room?: string): Promise<APIRequestContext> {
  const ctx = await request.newContext({
    baseURL: `http://localhost:${port}/api/v1/`,
    extraHTTPHeaders: { 'x-ordo': '1', ...(room ? { 'x-ordo-room': room } : {}) },
  });
  await expect
    .poll(async () => (await ctx.post('auth/pin', { data: { pin: '246810' } })).ok(), { timeout: 30_000 })
    .toBe(true);
  return ctx;
}

/** A computer account of its own that opens Booth; `room` answers the question which one it is for. */
export async function computer(browser: Browser, port: number, room?: string): Promise<Computer> {
  const context = await browser.newContext({ viewport: { width: 1440, height: 860 } });
  const page = await context.newPage();
  await openBooth(page, port);
  if (room) {
    const ask = page.getByRole('dialog', { name: 'Which room is this computer for?' });
    await expect(ask).toBeVisible({ timeout: 30_000 });
    await ask.locator('[data-room]', { hasText: room }).first().click();
    await expect(page.locator('[data-this-room]')).toHaveText(room, { timeout: 30_000 });
  }
  return { context, page };
}

export async function openBooth(page: Page, port: number): Promise<void> {
  await page.goto(`http://op.localhost:${port}/?test=1`);
  const pin = page.locator('input.pin');
  const launch = page.locator('[data-launch]').first();
  await expect(pin.or(launch).first()).toBeVisible({ timeout: 30_000 });
  if (await pin.isVisible()) {
    await pin.fill('246810');
    await page.getByRole('button', { name: 'OK' }).click();
  }
  await expect(launch).toBeVisible({ timeout: 30_000 });
}

/** Whether this hub answers in every one of its rooms: it starts again for a moment when a room is added. */
export async function roomsUp(port: number, rooms: readonly string[]): Promise<void> {
  for (const r of rooms)
    await expect
      .poll(
        () =>
          fetch(`http://localhost:${port}/api/v1/health`, { headers: { 'x-ordo-room': r } }).then(
            (x) => x.ok,
            () => false,
          ),
        { timeout: 60_000 },
      )
      .toBe(true);
}

export async function song(a: APIRequestContext, title: string, lines: readonly string[]): Promise<string> {
  const text = `${title}\n\n${lines.map((l, i) => `Verse ${i + 1}\n${l}`).join('\n\n')}\n\nCCLI Song # 1\n© Public Domain`;
  return (await json<{ id: string }>(a.post('import/songselect', { data: { text } }))).id;
}
export const deck = (a: APIRequestContext, id: string) => json<Deck>(a.get(`presentations/${id}`));
export const words = async (a: APIRequestContext, id: string): Promise<string> =>
  (await deck(a, id)).sections
    .flatMap((s) => s.slides.flatMap((x) => x.objects.map((o) => o.text ?? '')))
    .join(' / ');
/** The text box with these words. */
export async function box(a: APIRequestContext, id: string, has: string) {
  for (const s of (await deck(a, id)).sections)
    for (const x of s.slides)
      for (const o of x.objects) if (o.text?.includes(has)) return { slideId: x.id, objectId: o.id };
  throw new Error(`no box says ${has}`);
}
export async function playlist(a: APIRequestContext, name: string, decks: readonly string[]) {
  const items = decks.map((presentationId, i) => ({ id: `i${i}`, kind: 'presentation', presentationId }));
  return (await json<{ id: string }>(a.post('playlists', { data: { name, items } }))).id;
}

export const screens = (c: BrowserContext): Page[] =>
  c.pages().filter((p) => !p.isClosed() && /\/\/out\d\.localhost/.test(p.url()));

/** Only the first audience screen, so that Launch opens one window. */
export async function oneScreen(a: APIRequestContext): Promise<void> {
  const outs = await json<{ kind: string; hostIndex: number }[]>(a.get('settings/outputs'));
  await json(
    a.put('settings/outputs', {
      data: outs.map((o) => ({ ...o, enabled: o.kind !== 'stage' && o.hostIndex === 1 })),
    }),
  );
}

export async function choosePlaylist(page: Page, id: string): Promise<void> {
  await page.evaluate((x) => {
    location.hash = `#/playlists/${x}`;
  }, id);
}
export async function goLive(page: Page, playlistId: string): Promise<void> {
  await choosePlaylist(page, playlistId);
  await page.getByRole('button', { name: 'Go live', exact: true }).click();
}
export const onAir = (page: Page) =>
  expect(page.locator('[data-live-status="live"]').first()).toBeVisible({ timeout: 30_000 });

/** Launch, and the one window it opens. */
export async function launch(c: Computer): Promise<Page> {
  await c.page.locator('[data-launch]').first().click();
  await expect.poll(() => screens(c.context).length, { timeout: 30_000 }).toBe(1);
  const out = screens(c.context)[0]!;
  await out.waitForFunction(() => !!(window as unknown as { __ordo?: { state?: unknown } }).__ordo?.state);
  await c.page.bringToFront();
  return out;
}
export const shows = (out: Page, cue: number | null, timeout = 20_000) =>
  expect.poll(() => cueOn(out), { timeout }).toBe(cue);

export async function endService(page: Page): Promise<void> {
  await page.locator('.nav-end-btn').click();
  await page.locator('.backdrop button', { hasText: 'End service' }).click();
  await expect(page.locator('[data-live-status="idle"]').first()).toBeVisible({ timeout: 20_000 });
}
