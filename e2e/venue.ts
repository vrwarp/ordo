import { type APIRequestContext, type BrowserContext, chromium, expect, type Page } from '@playwright/test';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CHROMIUM_ARGS } from './chromiumargs.ts';
import { json } from './helpers.ts';
import { HubProcess } from './hubproc.ts';
import { hubApi, outputPages } from './linkhelpers.ts';
import { TcpProxy } from './tcpproxy.ts';

/*
 * A retreat (design/40): one laptop, away from the hub, that is switched off for the night and cold in the morning. The
 * hub goes on running at church, and only the network between them comes and goes: another case than a hub that is killed.
 */

/** The pids of the browser that uses this profile. */
function browserPids(profile: string): number[] {
  return readdirSync('/proc').flatMap((d) => {
    if (!/^\d+$/.test(d)) return [];
    try {
      return readFileSync(`/proc/${d}/cmdline`, 'utf8').split('\0').includes(`--user-data-dir=${profile}`)
        ? [Number(d)]
        : [];
    } catch {
      return [];
    }
  });
}

export type Slide = { at: number; slide: string };

export class Laptop {
  readonly profile: string;
  readonly op: string;
  context!: BrowserContext;
  page!: Page;
  /** Requests for anything but this computer's own names: a laptop at a retreat has nobody to ask. */
  readonly strangers: string[] = [];

  constructor(profile: string, op: string) {
    this.profile = profile;
    this.op = op;
  }

  /** Switched on, with the browser open and nothing in it yet. */
  async on(): Promise<this> {
    this.context = await chromium.launchPersistentContext(this.profile, {
      viewport: { width: 1440, height: 860 },
      args: [
        ...CHROMIUM_ARGS,
        // No name resolves but the hub's own: whatever needs the internet fails here, as it would there.
        '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE *.localhost, EXCLUDE 127.0.0.1',
      ],
    });
    this.context.on('request', (r) => {
      const { protocol, hostname } = new URL(r.url());
      if (protocol.startsWith('http') && !/(^|\.)localhost$/.test(hostname)) this.strangers.push(r.url());
    });
    this.page = this.context.pages()[0] ?? (await this.context.newPage());
    return this;
  }

  /** The browser has put the sign-in on its disk: it takes its time with `localStorage` and with cookies. */
  async signInKept(): Promise<void> {
    const own = join(this.profile, 'Default');
    const holds = (dir: string, name: RegExp, words: string) =>
      existsSync(dir) &&
      readdirSync(dir).some((f) => name.test(f) && readFileSync(join(dir, f)).includes(words));
    const kept = () =>
      holds(join(own, 'Local Storage', 'leveldb'), /./, 'ordo.op.lastRole') &&
      [own, join(own, 'Network')].some((d) => holds(d, /^Cookies/, 'op.localhost'));
    await expect.poll(kept, { timeout: 90_000 }).toBe(true);
  }

  /** The power is gone: the browser gets no chance to write or to say goodbye. */
  async powerOff(): Promise<void> {
    const pids = browserPids(this.profile);
    const closed = this.context.waitForEvent('close', { timeout: 20_000 }).catch(() => undefined);
    for (const pid of pids) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        /* one of them took it along */
      }
    }
    await closed;
    await expect.poll(() => browserPids(this.profile).length, { timeout: 10_000 }).toBe(0);
  }

  /** Booth, signed in if it asks. `keep`: what "Keep me signed in" is set to. */
  async booth(path = '', keep = true): Promise<Page> {
    const { page } = this;
    await page.goto(`${this.op}/${path}`);
    const pin = page.locator('input.pin');
    const launch = page.locator('[data-launch]').first();
    await expect(pin.or(launch).first()).toBeVisible({ timeout: 40_000 });
    if (await pin.isVisible()) {
      const box = page.getByRole('checkbox').first();
      if (await box.count()) await box.setChecked(keep);
      await pin.fill('246810');
      await page.getByRole('button', { name: 'OK' }).click();
    }
    await expect(launch).toBeVisible({ timeout: 40_000 });
    return page;
  }

  async openPlaylist(id: string): Promise<void> {
    await this.page.bringToFront();
    await this.page.evaluate((to) => {
      location.hash = `#/playlists/${to}`;
    }, id);
  }

  /** "Launch screens": the audience screen. */
  async launch(): Promise<Page> {
    await this.page.bringToFront();
    await this.page.evaluate(() => {
      location.hash = '#/live';
    });
    const before = new Set(outputPages(this.context));
    const fresh = () => outputPages(this.context).filter((p) => !before.has(p));
    await this.page.locator('[data-launch]').first().click();
    await expect.poll(() => fresh().length, { timeout: 30_000 }).toBeGreaterThan(0);
    const out = fresh()[0]!;
    await expect
      .poll(
        () => out.evaluate(() => !!(window as unknown as { __ordo?: unknown }).__ordo).catch(() => false),
        {
          timeout: 30_000,
        },
      )
      .toBe(true);
    await this.page.bringToFront();
    return out;
  }

  /** Go live with the open playlist, by the hub or, when it is away, from this computer. */
  async goLive(from: 'hub' | 'here'): Promise<void> {
    await this.page.bringToFront();
    await this.page.getByRole('button', { name: 'Go live', exact: true }).first().click();
    if (from === 'here') {
      const dialog = this.page.locator('.dialog', { hasText: 'Go live without the hub?' });
      await dialog.locator('[data-local-go-live]').click({ timeout: 20_000 });
    }
    await expect(this.endButton()).toBeEnabled({ timeout: 30_000 });
    // The Live page with its slides: a key pressed on the way there belongs to the page before.
    await expect(this.page.locator('.program .pv').first()).toBeVisible({ timeout: 20_000 });
    await expect(this.page.getByText('This playlist is live')).toBeVisible({ timeout: 20_000 });
  }

  endButton() {
    return this.page.getByRole('button', { name: 'End service' });
  }

  async endService(): Promise<void> {
    await this.page.bringToFront();
    await this.endButton().click();
    await this.page.locator('.backdrop button', { hasText: 'End service' }).click();
    await expect(this.endButton()).toBeDisabled({ timeout: 20_000 });
  }

  /** A slide of the service on the Live page, by its cue. */
  slide(cue: number) {
    return this.page.locator('[data-slide-grid-pane] .thumb').nth(cue);
  }

  async slideMenu(cue: number, item: RegExp): Promise<void> {
    await this.page.bringToFront();
    await this.slide(cue).click({ button: 'right' });
    await this.page.getByRole('menuitem', { name: item }).click();
  }

  /** The words of a slide fixed on the Live page while the service runs. Answers what they were. */
  async fixWords(cue: number, to?: string): Promise<string> {
    await this.slideMenu(cue, /^Fix words/);
    const card = this.page.locator('[data-hotfix-card]');
    const was = await card.locator('textarea').inputValue();
    if (to !== undefined) await card.locator('textarea').fill(to);
    await card.getByRole('button', { name: to === undefined ? /^Cancel/ : 'Save and done' }).click();
    await expect(card).toHaveCount(0);
    return was;
  }

  /** The words on a slide of the service that runs. */
  wordsOf(cue: number): Promise<string> {
    return this.fixWords(cue);
  }

  /** The line in the status bar about what the hub has not got yet; null: nothing waits. */
  async changes(): Promise<string | null> {
    const line = this.page.locator('[data-changes]');
    return (await line.count()) ? ((await line.textContent()) ?? '').trim() : null;
  }

  async hubStatus(): Promise<string> {
    const t = await this.page.locator('[data-hub-status]').first().textContent();
    return (t ?? '').trim();
  }
  /** Booth has noticed that the hub is there, or is not. */
  async sees(hub: 'connected' | 'away'): Promise<void> {
    const bar = this.page.locator('.studio-statusbar');
    const is = expect(bar);
    if (hub === 'connected') await is.toHaveAttribute('data-sb-hub-status', 'connected', { timeout: 40_000 });
    else await is.not.toHaveAttribute('data-sb-hub-status', 'connected', { timeout: 40_000 });
  }

  close(): Promise<void> {
    return this.context.close().catch(() => undefined);
  }
}

/** Church and retreat: the hub, the network in front of it, and the laptops that go along. */
export class Venue {
  readonly hub: HubProcess;
  readonly port: number;
  readonly op: string;
  api!: APIRequestContext;
  private proxy: TcpProxy;
  private laptops: Laptop[] = [];
  private dirs: string[] = [];

  /** `network`: the port the laptops use; `hub`: the hub's own, behind it. */
  constructor(network: number, hub: number) {
    this.port = network;
    this.hub = HubProcess.fresh(hub);
    this.proxy = new TcpProxy(this.port, this.hub.port);
    this.op = `http://op.localhost:${this.port}`;
  }

  async open(): Promise<this> {
    await this.hub.start();
    await this.proxy.start();
    // Straight to the hub: whoever is at church has it all weekend.
    this.api = await hubApi(this.hub.port);
    await oneScreen(this.api);
    return this;
  }

  async close(): Promise<void> {
    for (const l of this.laptops) await l.close();
    await this.proxy.stop();
    this.hub.kill();
    for (const d of this.dirs) rmSync(d, { recursive: true, force: true });
  }

  /** A laptop that was never here before. */
  laptop(): Promise<Laptop> {
    const dir = mkdtempSync(join(tmpdir(), 'ordo-laptop-'));
    this.dirs.push(dir);
    const l = new Laptop(dir, this.op);
    this.laptops.push(l);
    return l.on();
  }

  readonly internet = {
    /** No connection: refused at once. */
    cut: (): Promise<void> => this.proxy.cut(),
    /** Connected, and nothing arrives: the worst kind. */
    stall: (): void => this.proxy.freeze(),
    restore: async (): Promise<void> => {
      if (this.proxy.mode === 'freeze') this.proxy.thaw();
      await this.proxy.restore();
    },
    /** Back for `upMs` and gone again for `downMs`, `n` times; it ends without a connection. */
    flap: async (n: number, upMs: number, downMs = 400): Promise<void> => {
      for (let i = 0; i < n; i++) {
        await this.proxy.restore();
        await pause(upMs);
        await this.proxy.cut();
        await pause(downMs);
      }
    },
  };
}

export const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** The church has one audience screen, so a window is a window. */
async function oneScreen(a: APIRequestContext): Promise<void> {
  const outs = (await (await a.get('settings/outputs')).json()) as { hostIndex: number; kind: string }[];
  const data = outs.map((o) => ({ ...o, enabled: o.kind !== 'stage' && o.hostIndex === 1 }));
  expect((await a.put('settings/outputs', { data })).ok()).toBe(true);
}

/**
 * Writes down every slide the screen shows from now on, from inside its window, so nothing is missed between two looks.
 * `'song-1#2'`: the slide and its cue; `''`: no slide. Read it with `seen`.
 */
export async function watchScreen(out: Page): Promise<void> {
  await out.evaluate(() => {
    const w = window as unknown as {
      __ordo: { state(): { held: { live: string }[] } };
      __seen?: { at: number; slide: string }[];
    };
    const now = () => {
      const m = /^sl\|[^|]*\|([^|]*)\|(\d+)\|/.exec(w.__ordo.state().held[1]?.live ?? '');
      return m ? `${m[1]}#${m[2]}` : '';
    };
    const seen: { at: number; slide: string }[] = [{ at: Date.now(), slide: now() }];
    w.__seen = seen;
    const look = () => {
      const slide = now();
      if (slide !== seen.at(-1)!.slide) seen.push({ at: Date.now(), slide });
    };
    // Every frame, and between frames: a window in the background is given few of them.
    const frame = () => {
      look();
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    setInterval(look, 10);
  });
}

export const seen = (out: Page): Promise<Slide[]> =>
  out.evaluate(() => (window as unknown as { __seen?: Slide[] }).__seen ?? []);
/** The cues in the order the screen showed them; null: nothing. */
export const cuesSeen = async (out: Page): Promise<(number | null)[]> =>
  (await seen(out)).map((s) => (s.slide ? Number(s.slide.split('#').at(-1)) : null));

/** Playlists of songs, made at church. `lines`: the words of each song's slides. */
export async function songs(
  a: APIRequestContext,
  list: Record<string, readonly string[]>,
): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const [title, lines] of Object.entries(list)) {
    const verses = lines.map((l, i) => `Verse ${i + 1}\n${l}`).join('\n\n');
    const text = `${title}\n\n${verses}\n\nCCLI Song # 1\n© Public Domain`;
    out[title] = (await json<{ id: string }>(a.post('import/songselect', { data: { text } }))).id;
  }
  return out;
}

export async function playlist(
  a: APIRequestContext,
  name: string,
  decks: readonly string[],
): Promise<string> {
  const items = decks.map((presentationId, i) => ({ id: `i${i + 1}`, kind: 'presentation', presentationId }));
  const r = await a.post('playlists', { data: { name, items } });
  expect(r.ok(), await r.text()).toBe(true);
  return (await r.json()).id;
}

/** The words on each slide of a deck, as the hub has them. */
export async function words(a: APIRequestContext, deck: string): Promise<string[]> {
  const p = (await (await a.get(`presentations/${deck}`)).json()) as {
    sections: { slides: { objects: { type: string; text?: string }[] }[] }[];
  };
  return p.sections.flatMap((s) =>
    s.slides.map((sl) => sl.objects.find((o) => o.type === 'text')?.text ?? ''),
  );
}

/** What runs on the hub. */
export const onHub = async (a: APIRequestContext): Promise<{ mode: string; live?: number }> =>
  (await (await a.get('live')).json()).state;

/** Something done to the service on the hub, by somebody at church. */
export async function atChurch(a: APIRequestContext, event: object): Promise<void> {
  const r = await a.post('live/events', { data: { id: `church-${Math.random()}`, event } });
  expect(r.ok(), await r.text()).toBe(true);
}

/** Somebody at church saves other words on a slide of this deck. */
export async function rewrite(a: APIRequestContext, id: string, slide: number, text: string): Promise<void> {
  const d = await json<{ sections: { slides: { objects: { type: string; text?: string }[] }[] }[] }>(
    a.get(`presentations/${id}`),
  );
  const o = d.sections.flatMap((s) => s.slides)[slide]!.objects.find((x) => x.type === 'text')!;
  o.text = text;
  const r = await a.put(`presentations/${id}`, { data: d });
  expect(r.ok(), await r.text()).toBe(true);
}
