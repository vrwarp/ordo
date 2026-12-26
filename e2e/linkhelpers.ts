import {
  type APIRequestContext,
  type BrowserContext,
  expect,
  type Frame,
  type Page,
  request,
} from '@playwright/test';
import { SONG, shownSlideCue, waitCacheReady } from './helpers.ts';
import { leftBusIn } from './linklog.ts';

/** Shared steps for the operator-to-output link specs (items 1, 2 and 13 of the 2026-11-03 review). */

export async function hubApi(port: number): Promise<APIRequestContext> {
  const ctx = await request.newContext({
    baseURL: `http://localhost:${port}/api/v1/`,
    extraHTTPHeaders: { 'x-ordo': '1' },
  });
  expect((await ctx.post('auth/pin', { data: { pin: '246810' } })).ok()).toBe(true);
  return ctx;
}

/** A song in a playlist that is live, with only the audience outputs up to `maxHost` enabled. */
export async function liveService(a: APIRequestContext, maxHost: number): Promise<string> {
  const song = await (await a.post('import/songselect', { data: { text: SONG } })).json();
  const outs = (await (await a.get('settings/outputs')).json()) as {
    id: string;
    hostIndex: number;
    kind: string;
    enabled: boolean;
  }[];
  const settings = outs.map((o) => ({ ...o, enabled: o.kind !== 'stage' && o.hostIndex <= maxHost }));
  expect((await a.put('settings/outputs', { data: settings })).ok()).toBe(true);
  const pl = await (
    await a.post('playlists', {
      data: { name: 'Link', items: [{ id: 'i1', kind: 'presentation', presentationId: song.id }] },
    })
  ).json();
  expect(
    (await a.post('live/events', { data: { id: 'gl', event: { k: 'goLive', playlistId: pl.id } } })).ok(),
  ).toBe(true);
  return pl.id as string;
}

export async function hubLive(a: APIRequestContext): Promise<number | undefined> {
  return (await (await a.get('live')).json()).state.live as number | undefined;
}

export async function login(page: Page, op: string): Promise<void> {
  await page.goto(op + '/');
  const pin = page.locator('input.pin');
  const launch = page.getByRole('button', { name: 'Launch screens', exact: true });
  await expect(pin.or(launch)).toBeVisible({ timeout: 20_000 });
  if (await pin.isVisible()) {
    await pin.fill('246810');
    await page.getByRole('button', { name: 'OK' }).click();
  }
  await expect(launch).toBeVisible({ timeout: 20_000 });
}

export function outputPages(context: BrowserContext): Page[] {
  return context.pages().filter((p) => !p.isClosed() && /\/\/out\d\.localhost/.test(p.url()));
}

/**
 * Click Launch (or Relaunch) and wait for `n` output windows with their caches filled. The click waits until the
 * operator lists its outputs (the Program pane): the button shows as soon as the live view does, and a Launch
 * before the library has come from the hub opens nothing (it says the library is still loading), as seen on a
 * loaded machine.
 */
export async function launchOutputs(
  page: Page,
  context: BrowserContext,
  n: number,
  button: 'Launch screens' | 'Relaunch screens' = 'Launch screens',
): Promise<Page[]> {
  const before = new Set(outputPages(context));
  await expect(page.locator('.program .pv').first()).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: button, exact: true }).click();
  await expect
    .poll(() => outputPages(context).filter((p) => !before.has(p)).length, { timeout: 20_000 })
    .toBe(n);
  const pages = outputPages(context).filter((p) => !before.has(p));
  for (const p of pages) await waitCacheReady(p);
  return pages;
}

export async function cueOn(p: Page): Promise<number | null> {
  await p.bringToFront();
  return shownSlideCue(p);
}

export async function expectCue(pages: Page[], cue: number, timeout = 15_000): Promise<void> {
  for (const p of pages) await expect.poll(() => cueOn(p), { timeout }).toBe(cue);
}

/** The window's live bus, or '' while the page is still loading (its __ordo hook not yet defined). */
export async function busOf(p: Page | Frame): Promise<string> {
  return p
    .evaluate(
      () => (window as unknown as { __ordo?: { state(): { bus: string } } }).__ordo?.state().bus ?? '',
    )
    .catch(() => '');
}

/**
 * When the window left its bus for none at or after `since` (epoch ms), by its own clock, and why: the first
 * `bus: none (<reason>)` line of its link's recent log (`linklog.ts`). Undefined when it has not logged one
 * (yet).
 */
export async function leftBusAt(p: Page, since: number): Promise<{ at: number; reason: string } | undefined> {
  const log = await p
    .evaluate(
      () =>
        (window as unknown as { __ordo?: { telemetry(): { recentLog?: string[] } } }).__ordo?.telemetry()
          .recentLog ?? [],
    )
    .catch(() => [] as string[]);
  return leftBusIn(log, since);
}

export async function go(page: Page): Promise<void> {
  await page.bringToFront();
  await page.keyboard.press('Space');
}
