import { type Browser, type BrowserContextOptions, expect, type Page, test } from '@playwright/test';
import { portOf } from '../ports.ts';
import {
  behindKeyboard,
  layoutChecks,
  phoneKeyboard,
  phoneSlot,
  signInPhone,
  startPhoneHub,
  watchRefusals,
} from './phonehelpers.ts';

/**
 * A plan on a phone (design/28 §17.8): read, changed, undone, copied and put back, and kept for where there is no network.
 */
const SHOTS = process.env.ORDO_SHOTS;
const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${SHOTS}/${test.info().project.name}-plans-${name}.png` });
};
type Plan = {
  id: string;
  name: string;
  serviceDate?: string;
  serviceTime?: string;
  items: {
    id: string;
    kind: string;
    presentationId?: string;
    hiddenSlides?: string[];
    sections?: string[];
  }[];
};
const song = (title: string, n: number) => `${title}

Verse 1
The first line of ${title}
And a second one

Verse 2
Another verse of ${title}
That also has two lines

CCLI Song # ${1234500 + n}
Somebody
`;
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const tap = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: true }).tap();

async function phone(browser: Browser, more: BrowserContextOptions = {}): Promise<Page> {
  const page = await (await browser.newContext({ ...test.info().project.use, ...more })).newPage();
  page.setDefaultTimeout(10_000);
  return page;
}

async function seed(api: Awaited<ReturnType<typeof startPhoneHub>>['api']) {
  const ids: string[] = [];
  for (const [i, t] of ['Amazing Grace', 'Be Thou My Vision', 'Come Thou Fount'].entries())
    ids.push((await (await api.post('import/songselect', { data: { text: song(t, i) } })).json()).id);
  const make = async (name: string, date: string, items: object[]) =>
    (await (await api.post('plans', { data: { name, serviceDate: date, items } })).json()) as Plan;
  const next = await make('Next service', day(3), [
    { id: 'i1', kind: 'presentation', presentationId: ids[0] },
    { id: 'i2', kind: 'presentation', presentationId: ids[1] },
  ]);
  await make('Long ago', day(-20), []);
  return {
    ids,
    next,
    get: async (id = next.id) => (await (await api.get(`plans/${id}`)).json()) as Plan,
  };
}

test('a plan is changed on a phone, and every change can be taken back', async ({ browser }) => {
  test.setTimeout(120_000);
  const { hub, api, url } = await startPhoneHub(portOf('phone-plans', phoneSlot()));
  try {
    const { ids, next, get } = await seed(api);
    const order = async () => (await get()).items.map((i) => i.presentationId);
    const p = await phone(browser);
    const keyboard = await phoneKeyboard(p);
    const refusals = watchRefusals(p);
    await signInPhone(p, url);
    await p.goto(`${url}#/plans`);
    const row = p.locator('[data-compact-plans] .compact-row', { hasText: 'Next service' });
    await expect(row.locator('[data-plan-checks="0"]')).toHaveText('Ready');
    await expect(p.getByText('Long ago')).toBeHidden();
    await shot(p, 'list');
    await row.tap();
    await expect(p.locator('[data-plan-ready="0"]')).toBeVisible();
    expect(await layoutChecks(p, 'the plan', { root: '#root', focusFields: false })).toEqual([]);
    await shot(p, 'plan');

    await tap(p, 'Edit');
    await tap(p, 'Move Be Thou My Vision up');
    await expect.poll(order).toEqual([ids[1], ids[0]]);
    expect(await layoutChecks(p, 'the plan, edited', { root: '#root', focusFields: false })).toEqual([]);
    await shot(p, 'edit');
    await p.locator('[data-plan-undo]').getByRole('button', { name: 'Undo' }).tap();
    await expect.poll(order).toEqual([ids[0], ids[1]]);

    // A song is found and added at the end.
    await tap(p, 'Add a song or deck');
    await p.getByRole('searchbox', { name: 'Search songs and decks' }).fill('fount');
    await expect(p.locator('[data-plan-add] li')).toHaveCount(1);
    // What was found stands above the keyboard, and the sheet comes down with it.
    await keyboard.up(true);
    await expect.poll(() => behindKeyboard(p.locator('[data-plan-add] li button'))).toBe(0);
    await expect(p.getByRole('dialog').getByRole('button', { name: 'Close' })).toBeInViewport();
    await keyboard.up(false);
    await shot(p, 'add');
    await p.locator('[data-plan-add] li button').tap();
    await expect.poll(order).toEqual(ids);

    // One slide is left out this time; the song keeps it.
    if (await p.getByRole('dialog').isVisible())
      await p.getByRole('dialog').getByRole('button', { name: 'Close' }).tap();
    await tap(p, 'Change Amazing Grace');
    expect(await layoutChecks(p, 'an item’s sheet', { root: '.sheet', focusFields: false })).toEqual([]);
    await tap(p, 'Hide slides in this service…');
    await p.locator('[data-plan-hide] input').nth(1).tap();
    await expect.poll(async () => (await get()).items[0]!.hiddenSlides?.length).toBe(1);
    await shot(p, 'hide');
    await p.getByRole('dialog').getByRole('button', { name: 'Close' }).tap();
    await expect(p.locator('[data-finding="slides_hidden"]')).toContainText('1 slide hidden');

    // An order of its own for this service.
    await tap(p, 'Change Amazing Grace');
    await tap(p, 'Order for this service…');
    await p.getByRole('radio', { name: 'An order for this service only' }).tap();
    await expect.poll(async () => (await get()).items[0]!.sections?.length).toBeGreaterThan(0);
    await shot(p, 'order');
    await p.getByRole('dialog').getByRole('button', { name: 'Close' }).tap();

    await tap(p, 'Change Be Thou My Vision');
    await tap(p, 'Remove from the plan');
    await expect.poll(order).toEqual([ids[0], ids[2]]);

    // When it starts, then the first version again: the time was not in it.
    await tap(p, 'Plan settings');
    await p.getByLabel('Starts at').fill('10:00');
    await expect.poll(async () => (await get()).serviceTime).toBe('10:00');
    expect(await layoutChecks(p, 'the plan’s sheet', { root: '.sheet', focusFields: false })).toEqual([]);
    await shot(p, 'settings');
    await tap(p, 'Version history…');
    const versions = p.locator('[data-plan-history] li');
    await expect(versions.first()).toBeVisible();
    await p.locator('[data-plan-history] ol > li > button').last().tap();
    await expect(p.locator('[data-version="1"]')).toContainText('Be Thou My Vision');
    await shot(p, 'history');
    await tap(p, 'Restore this version');
    await tap(p, 'Restore');
    await expect.poll(order).toEqual([ids[0], ids[1]]);

    // A copy for another day opens as a plan of its own.
    await tap(p, 'Plan settings');
    await tap(p, 'Copy for a new date…');
    await p.locator('[data-plan-copy]').getByLabel('Date').fill(day(30));
    await p.locator('[data-plan-copy]').getByLabel('Name').fill('The month after');
    await keyboard.up(true);
    await expect
      .poll(() => behindKeyboard(p.getByRole('button', { name: 'Make the copy', exact: true })))
      .toBe(0);
    await tap(p, 'Make the copy');
    await keyboard.up(false);
    await expect(p.locator('[data-compact-header] h1')).toHaveText('The month after');
    const copy = await get(new URL(p.url()).hash.split('/')[2]);
    expect(copy.serviceDate).toBe(day(30));
    expect(copy.items.map((i) => i.presentationId)).toEqual([ids[0], ids[1]]);
    expect((await get()).name).toBe(next.name);
    expect(await refusals()).toEqual([]);
  } finally {
    hub.kill();
  }
});

test('shortly before the service it asks first, and a live plan can still be edited; one is kept offline', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { hub, api, url } = await startPhoneHub(portOf('phone-plans', 2 + phoneSlot()));
  try {
    const { next, get } = await seed(api);
    const zone = ((await (await api.get('settings')).json()) as { general: { timeZone: string } }).general
      .timeZone;
    const soon = new Date(Date.now() + 30 * 60_000);
    const at = (o: Intl.DateTimeFormatOptions) =>
      new Intl.DateTimeFormat('sv-SE', { timeZone: zone, ...o }).format(soon);
    const res = await api.put(`plans/${next.id}`, {
      data: {
        ...(await get()),
        serviceDate: at({ dateStyle: 'short' }),
        serviceTime: at({ timeStyle: 'short' }),
      },
    });
    expect(res.ok(), await res.text()).toBe(true);
    const p = await phone(browser);
    await signInPhone(p, url);
    await p.goto(`${url}#/plans/${next.id}`);
    await tap(p, 'Edit');
    await expect(p.getByRole('dialog')).toContainText('The volunteer may already have checked these slides.');
    await shot(p, 'soon');
    await p.getByRole('dialog').getByRole('button', { name: 'Cancel' }).tap();
    await expect(p.locator('[data-editing]')).toHaveCount(0);

    await p.getByRole('button', { name: /^Keep offline/ }).tap();
    await expect(p.locator('[data-plan-kept="yes"]')).toBeVisible();
    await shot(p, 'kept');
    await tap(p, 'Remove from this device');
    await expect(p.locator('[data-plan-kept="no"]')).toBeVisible();

    const live = await api.post('live/events', {
      data: { id: 'gl', event: { k: 'goLive', planId: next.id } },
    });
    expect(live.ok(), await live.text()).toBe(true);
    await expect(p.locator('[data-plan-live]')).toBeVisible();
    await expect(p.getByRole('button', { name: 'Edit', exact: true })).toBeVisible();
    await shot(p, 'live');
  } finally {
    hub.kill();
  }
});

test('a plan’s change the phone had not saved when its page went is offered again', async ({ browser }) => {
  test.setTimeout(120_000);
  const { hub, api, url } = await startPhoneHub(portOf('phone-plans', phoneSlot()));
  try {
    const { ids, next, get } = await seed(api);
    const order = async () => (await get()).items.map((i) => i.presentationId);
    // No service worker: once one has the page, WebKit sends its saves past `route` below, and they are saved.
    const p = await phone(browser, { serviceWorkers: 'block' });
    await signInPhone(p, url);
    await p.goto(`${url}#/plans/${next.id}`);
    const saves = `**/api/v1/plans/${next.id}`;
    await p.route(saves, (r) => (r.request().method() === 'PUT' ? r.abort() : r.continue()));
    await tap(p, 'Edit');
    await tap(p, 'Move Be Thou My Vision up');
    await expect(p.locator('[data-plan-unsaved]')).toBeVisible();
    await p.goto(`${url}#/plans`);
    p.on('dialog', (d) => void d.accept());
    await p.reload();
    await p.unroute(saves);

    const openMore = () => p.locator('nav.tabbar').getByRole('button', { name: 'More' }).tap();
    const more = p.locator('[data-more-drafts]');
    await openMore();
    await expect(more).toContainText('Next service · not saved yet');
    await shot(p, 'left-more');
    expect(await order()).toEqual([ids[0], ids[1]]);
    await more.getByRole('button', { name: 'Review' }).tap();
    const line = p.locator('[data-plan-unsaved]');
    await expect(line).toContainText('Not saved: the page closed before it was sent');
    await shot(p, 'left-plan');

    // Still there after another reload; then it is saved.
    await p.reload();
    await expect(line).toBeVisible();
    await line.getByRole('button', { name: 'Try again' }).tap();
    await expect.poll(order).toEqual([ids[1], ids[0]]);
    await expect(line).toBeHidden();
    await p.goto(`${url}#/plans`);
    await p.reload();
    await openMore();
    await expect(more).toContainText('All edits are synced.');
  } finally {
    hub.kill();
  }
});

test('a sheet that cannot be loaded leaves the plan’s page alone', async ({ browser }) => {
  test.setTimeout(120_000);
  const { hub, api, url } = await startPhoneHub(portOf('phone-plans', phoneSlot()));
  try {
    const { next } = await seed(api);
    // The service worker would answer with the file all the same.
    const p = await phone(browser, { serviceWorkers: 'block' });
    await p.route(/\/assets\/PlanSheets-/, (r) => r.abort());
    await signInPhone(p, url);
    await p.goto(`${url}#/plans/${next.id}`);
    await tap(p, 'Edit');
    await tap(p, 'Add a song or deck');
    const sheet = p.getByRole('dialog', { name: 'Plan', exact: true });
    await expect(sheet.getByRole('button', { name: 'Try again' })).toBeVisible();
    await sheet.getByRole('button', { name: 'Close' }).tap();
    await tap(p, 'Move Be Thou My Vision up');
    await expect(p.locator('[data-plan-undo]')).toBeVisible();
  } finally {
    await api.dispose();
    hub.kill();
  }
});
