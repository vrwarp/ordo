/**
 * The band's page against a real hub: a church with accounts, four songs, a set for today, and people who sign in as on an
 * iPad (through the pretend Google of the hub's tests). Shared by the worship-*.spec.ts files.
 */
import { basename } from 'node:path';
import { type Browser, type BrowserContext, expect, type Page, test } from '@playwright/test';
import { type PretendGoogle, startPretendGoogle } from '../apps/hub/test/pretend-google.ts';
import { HubProcess } from './hubproc.ts';

export const IPAD = { width: 1180, height: 820 };
export const BOOTH = { width: 1366, height: 850 };
export const PHONE = { width: 390, height: 844 };

/** Horatio Spafford, 1873; Philip Bliss, 1876. */
export const WELL = `{title: It Is Well}
{author: Horatio Spafford}
{key: D}
{time: 4/4}
{tempo: 68}

{comment: Intro}
[D] | [A/C#] | [G] | [D]

{comment: Verse 1}
When [D]peace like a [G]river at[A]tendeth my [D]way
When [Bm]sorrows like [E]sea billows [A]roll
What[D]ever my [G]lot, thou hast [E]taught me to [A]say
It is [D]well, it is [A7]well with my [D]soul

{comment: Chorus}
It is [D]well [A]with my [D]soul
It is [G]well, it is [D]well [A]with my [D]soul

{comment: Verse 2}
Though [D]Satan should [G]buffet, though [A]trials should [D]come
Let [Bm]this blest as[E]surance con[A]trol
That [D]Christ hath re[G]garded my [E]helpless e[A]state
And hath [D]shed his own [A7]blood for my [D]soul
`;
/** John Newton, 1779. */
export const GRACE = `{title: Amazing Grace}
{author: John Newton}
{key: G}
{time: 3/4}
{tempo: 72}

{comment: Verse 1}
A[G]mazing grace, how [C]sweet the [G]sound
That saved a wretch like [D]me
I [G]once was lost, but [C]now am [G]found
Was [Em]blind but [D]now I [G]see

{comment: Verse 2}
'Twas [G]grace that taught my [C]heart to [G]fear
And grace my fears re[D]lieved
How [G]precious did that [C]grace ap[G]pear
The [Em]hour I [D]first be[G]lieved

{comment: Verse 3}
Through [G]many dangers, [C]toils and [G]snares
I have already [D]come
'Tis [G]grace hath brought me [C]safe thus [G]far
And [Em]grace will [D]lead me [G]home
`;
/** Robert Robinson, 1758. */
export const FOUNT = `{title: Come, Thou Fount}
{author: Robert Robinson}
{key: E}
{time: 3/4}
{tempo: 84}

{comment: Verse 1}
Come, thou [E]Fount of every [B]blessing
Tune my [A]heart to [B]sing thy [E]grace
Streams of [E]mercy, never [B]ceasing
Call for [A]songs of [B]loudest [E]praise

{comment: Verse 2}
Here I [E]raise my Ebe[B]nezer
Hither [A]by thy [B]help I've [E]come
And I [E]hope, by thy good [B]pleasure
Safely [A]to ar[B]rive at [E]home
`;
/** Reginald Heber, 1826: words only, as it came with the slides. */
export const HOLY = `{title: Holy, Holy, Holy}
{author: Reginald Heber}

{comment: Verse 1}
Holy, holy, holy! Lord God Almighty
Early in the morning our song shall rise to thee

{comment: Verse 2}
Holy, holy, holy! All the saints adore thee
Casting down their golden crowns around the glassy sea
`;

type Song = {
  id: string;
  rev: number;
  title: string;
  sections: { id: string; label: string; short: string }[];
  meta: Record<string, unknown>;
};
export type Plan = {
  id: string;
  rev: number;
  name: string;
  items: { id: string; kind: string; presentationId?: string; [k: string]: unknown }[];
};
export const dayOf = (days = 0) => {
  const d = new Date(Date.now() + days * 86_400_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
let made = 0;
export const someId = (p = 'i') => `${p}-${Date.now().toString(36)}-${(++made).toString(36)}`;

export class BandWeek {
  songs: Record<'well' | 'grace' | 'fount' | 'holy', Song> = {} as never;
  readonly hub: HubProcess;
  readonly google: PretendGoogle & { env: Record<string, string>; close?: () => Promise<void> };
  readonly url: string;
  admin!: Page;
  /** Who may sign in already. */
  readonly invited = new Set<string>(['Vic']);
  private constructor(hub: HubProcess, google: BandWeek['google']) {
    this.hub = hub;
    this.google = google;
    this.url = `http://op.localhost:${hub.port}`;
  }

  static async start(
    browser: Browser,
    port: number,
    googlePort: number,
    env: Record<string, string> = {},
  ): Promise<BandWeek> {
    const google = await startPretendGoogle(googlePort);
    const hub = HubProcess.fresh(port);
    Object.assign(hub.env, google.env, env, { ORDO_ADMIN_EMAILS: 'vic@example.org' });
    await hub.start();
    const w = new BandWeek(hub, google as never);
    w.admin = await w.signedIn(browser, 'Vic', BOOTH);
    for (const [k, text] of Object.entries({ well: WELL, grace: GRACE, fount: FOUNT, holy: HOLY }))
      w.songs[k as 'well'] = await w.ask(w.admin, 'POST', 'import/songselect', { text });
    return w;
  }
  async stop(): Promise<void> {
    await this.admin?.context().close();
    this.hub.kill();
    await this.google.close?.();
  }

  /** Ends a service that runs, and closes what lies over Booth. */
  async quiet(): Promise<void> {
    await this.ask(this.admin, 'POST', 'live/events', { event: { k: 'endService', at: Date.now() } }).catch(
      () => {},
    );
    await this.admin.goto('about:blank');
    await this.admin.goto(this.url);
    await expect(this.admin.locator('nav.nav')).toBeVisible();
  }

  /** A plan: songs by their short names, or items as they are. */
  async plan(
    name: string,
    items: (keyof BandWeek['songs'] | { title: string } | { song: keyof BandWeek['songs']; band: object })[],
    more: object = {},
  ): Promise<Plan> {
    return this.ask(this.admin, 'POST', 'playlists', {
      name,
      serviceDate: dayOf(),
      serviceTime: '10:00',
      ...more,
      items: items.map((it) =>
        typeof it === 'string'
          ? { id: someId(), kind: 'presentation', presentationId: this.songs[it].id }
          : 'song' in it
            ? { id: someId(), kind: 'presentation', presentationId: this.songs[it.song].id, band: it.band }
            : { id: someId(), kind: 'header', title: it.title },
      ),
    });
  }

  /** A request of a page's own person. */
  async ask<T>(page: Page, method: string, path: string, data?: unknown): Promise<T> {
    const r = await page.evaluate(
      async ({ method, path, data }) => {
        const r = await fetch(`/api/v1/${path}`, {
          method,
          headers: {
            'x-ordo': '1',
            'x-ordo-app': 'booth',
            ...(data === undefined ? {} : { 'content-type': 'application/json' }),
          },
          body: data === undefined ? undefined : JSON.stringify(data),
        });
        return { status: r.status, text: await r.text() };
      },
      { method, path, data },
    );
    expect(r.status, `${method} ${path}: ${r.text}`).toBeLessThan(300);
    return (r.text ? JSON.parse(r.text) : undefined) as T;
  }

  async context(browser: Browser, size = IPAD): Promise<BrowserContext> {
    const touch = size !== BOOTH;
    const ctx = await browser.newContext({
      viewport: size,
      screen: size,
      hasTouch: touch,
      deviceScaleFactor: process.env.ORDO_SHOTS ? 1.5 : 1,
    });
    await ctx.addInitScript(() => {
      localStorage.setItem('ordo.test', '1');
      // A headless browser has no screen to keep on; `ordo.dark` makes it refuse, as an iPad with a low battery does.
      Object.defineProperty(navigator, 'wakeLock', {
        value: {
          request: async () => {
            if (localStorage.getItem('ordo.dark')) throw new Error('low battery');
            return Object.assign(new EventTarget(), { release: async () => undefined });
          },
        },
      });
    });
    return ctx;
  }

  /** Somebody signs in to Booth, invited before with this level. */
  async signedIn(
    browser: Browser,
    name: string,
    size = IPAD,
    booth = 'view',
    to = '/',
    links = true,
  ): Promise<Page> {
    const email = `${name.toLowerCase()}@example.org`;
    if (!this.invited.has(name)) {
      await this.ask(this.admin, 'POST', 'invitations', {
        kind: 'address',
        email,
        decks: false,
        booth,
        admin: false,
      });
      this.invited.add(name);
    }
    const ctx = await this.context(browser, size);
    if (!links) await ctx.addInitScript(() => Reflect.deleteProperty(globalThis, 'RTCPeerConnection'));
    const page = await ctx.newPage();
    page.setDefaultTimeout(15_000);
    this.google.person = { sub: `sub-${name}`, email, name };
    await page.goto(this.url + to);
    if (to !== '/') await page.getByRole('link', { name: 'Sign in' }).click();
    await page.locator('[data-google]').click();
    if (to === '/') await expect(page.locator('nav.nav')).toBeVisible({ timeout: 30_000 });
    return page;
  }

  /**
   * Somebody of the band with their iPad, signed in, at the set. `links: false`: it hears the hub and nobody else, as on a
   * network that keeps devices from each other; taking a context offline does not end a link between two pages.
   */
  async ipad(browser: Browser, name: string, plays = 'Guitar', size = IPAD, links = true): Promise<Page> {
    const page = await this.signedIn(browser, name, size, 'view', '/band/', links);
    const what = page.getByRole('button', { name: plays, exact: true });
    await expect(what.or(page.locator('.set')).first()).toBeVisible({ timeout: 30_000 });
    if (await what.isVisible()) await what.click();
    await expect(page.locator('.set')).toBeVisible();
    return page;
  }
}

/** Opens a song from the set. */
export async function openSong(page: Page, title: string): Promise<void> {
  await page.locator('.songs button', { hasText: title }).click();
  await expect(page.locator('.chart')).toHaveAttribute('data-song', title);
}
export const chart = (page: Page) => page.locator('.chart');
export const pill = (page: Page) => page.locator('.fo');
export const nowStep = (page: Page) => page.locator('.chart').getAttribute('data-at');

/** A picture of a step for the walkthrough (tools/worship/walkthrough), when one is asked for. */
export const shot = async (page: Page, name: string): Promise<void> => {
  if (!process.env.ORDO_SHOTS) return;
  // What slides in has arrived.
  await page.waitForTimeout(250);
  await page.screenshot({
    path: `${process.env.ORDO_SHOTS}/${basename(test.info().file, '.spec.ts')}/${name}.jpg`,
    type: 'jpeg',
    quality: 82,
  });
};

/** A PDF with these lines on each of its pages, `y` from the top (0 to 1). */
export function pdfOf(pages: { text: string; y: number; size?: number }[][]): Buffer {
  const parts: string[] = [];
  const kids = pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ');
  parts.push('<< /Type /Catalog /Pages 2 0 R >>');
  parts.push(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
  parts.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  pages.forEach((lines, i) => {
    const body = lines
      .map((l) => {
        const text = l.text.replace(/[\\()]/g, '\\$&');
        return `BT /F1 ${l.size ?? 13} Tf 60 ${Math.round(792 * (1 - l.y))} Td (${text}) Tj ET`;
      })
      .join('\n');
    parts.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${5 + i * 2} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`,
    );
    parts.push(`<< /Length ${body.length} >>\nstream\n${body}\nendstream`);
  });
  let out = '%PDF-1.4\n';
  const at = parts.map((p, i) => {
    const here = out.length;
    out += `${i + 1} 0 obj\n${p}\nendobj\n`;
    return here;
  });
  const xref = out.length;
  out += `xref\n0 ${parts.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer << /Size ${parts.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
/** "It Is Well" as a sheet somebody made of it. */
export const wellSheet = (key: string) =>
  pdfOf([
    [
      { text: 'It Is Well', y: 0.08, size: 26 },
      { text: `Key of ${key}`, y: 0.12 },
      { text: 'Intro', y: 0.18, size: 16 },
      { text: `${key}  |  ${key}  |`, y: 0.21 },
      { text: 'Verse 1', y: 0.3, size: 16 },
      { text: 'When peace like a river attendeth my way', y: 0.35 },
      { text: 'When sorrows like sea billows roll', y: 0.41 },
      { text: 'Whatever my lot, thou hast taught me to say', y: 0.47 },
      { text: 'It is well, it is well with my soul', y: 0.53 },
      { text: 'Chorus', y: 0.65, size: 16 },
      { text: 'It is well with my soul', y: 0.7 },
      { text: 'It is well, it is well with my soul', y: 0.76 },
    ],
    [
      { text: 'Verse 2', y: 0.1, size: 16 },
      { text: 'Though Satan should buffet, though trials should come', y: 0.15 },
      { text: 'Let this blest assurance control', y: 0.21 },
    ],
  ]);

export const step = (ids: string, what: string, run: () => Promise<void>) => test.step(`${ids} ${what}`, run);
/** Booth's Live page with this plan chosen. */
export async function live(page: Page, name: string) {
  await page.evaluate(() => {
    location.hash = '#/live';
  });
  const pick = page.locator('.pl-pane').getByRole('combobox', { name: 'Select service playlist' });
  const option = pick.locator('option', { hasText: name });
  await expect(option).toHaveCount(1);
  await pick.selectOption((await option.getAttribute('value'))!);
  await expect(option).toHaveJSProperty('selected', true);
}
export const toSong = async (page: Page, title: string) => {
  await page.getByRole('button', { name: '☰ Set' }).click();
  await openSong(page, title);
};
export const strip = (page: Page) => page.locator('[data-band-strip]');
export const order = (page: Page) => strip(page).locator('ol button');
export const end = async (page: Page) => {
  await page.getByRole('button', { name: 'End service' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'End service' }).click();
};

/** The first slide of an item goes on, by a double click; right after "Go live" the service may still be starting. */
export async function first(page: Page, title: string): Promise<void> {
  const item = page.locator('.playlist-item-section', {
    has: page.locator('.playlist-item-head', { hasText: title }),
  });
  await expect(async () => {
    await item.locator('.slide-grid .thumb').first().dblclick();
    await expect(item.locator('.live-pill-mini')).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 20_000 });
}
export const keyOn = (page: Page) => page.locator('.chart .key');
export const say = (page: Page, id: string) => page.locator(`.say[data-say="${id}"]`);
export const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: true });
/** Somebody sets the key of the song that is open for everyone, on their iPad. */
export async function setKey(page: Page, k: string) {
  await keyOn(page).click();
  await page
    .getByRole('group', { name: /^Everyone/ })
    .getByRole('button', { name: new RegExp(`^${k}( · own)?$`) })
    .click();
}

/**
 * Loads the page again. What was just closed by a touch takes its step out of the browser's history a moment later
 * (packages/client historyLayers.ts), and a reload beside that step is given up: net::ERR_ABORTED.
 */
export async function reload(page: Page): Promise<void> {
  // As long as the app itself waits for the step.
  await page.waitForTimeout(300);
  await page.reload();
}

/** Another set than the one the iPad opened with. */
export async function openSet(page: Page, name: string): Promise<void> {
  if ((await page.locator('.set').getAttribute('data-set')) === name) return;
  await page.getByRole('button', { name: 'Other sets' }).click();
  // By its whole name: the day of another set may hold it ("Saturday", on "Friday, January 1").
  await page
    .locator('.checks li')
    .filter({ has: page.getByText(name, { exact: true }) })
    .getByRole('button', { name: 'Open' })
    .click();
  await expect(page.locator('.set')).toHaveAttribute('data-set', name);
}
export const nowIn = (page: Page) => chart(page).locator('section.now');
