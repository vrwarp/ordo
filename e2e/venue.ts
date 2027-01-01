import {
  type APIRequestContext,
  type BrowserContext,
  chromium,
  expect,
  type Locator,
  type Page,
} from '@playwright/test';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { deflateSync } from 'node:zlib';
import { basename, join } from 'node:path';
import { CHROMIUM_ARGS } from './chromiumargs.ts';
import { json } from './helpers.ts';
import { HubProcess } from './hubproc.ts';
import { hubApi, outputPages } from './linkhelpers.ts';
import { TcpProxy } from './tcpproxy.ts';

/*
 * A retreat (design/42): one laptop, away from the hub, that is switched off for the night and cold in the morning. The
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

/** A file as its contents: with a second laptop open, Playwright gives the first one nothing for a path, and says nothing. */
export const contents = (file: string) => ({
  name: basename(file),
  mimeType: 'application/octet-stream',
  buffer: readFileSync(file),
});

/** Sharper for people: `ORDO_SHOTS` makes the journeys (`journeys.spec.ts`) take their pictures. */
export const SHOTS = process.env.ORDO_SHOTS;
const SCALE = SHOTS ? 2 : 1;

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
      deviceScaleFactor: SCALE,
      args: [
        ...CHROMIUM_ARGS,
        ...PEER_ARGS,
        // No name resolves but the hub's own: whatever needs the internet fails here, as it would there.
        '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE *.localhost, EXCLUDE 127.0.0.1',
      ],
    });
    await withCamera(this.context);
    this.context.on('request', (r) => {
      const { protocol, hostname } = new URL(r.url());
      if (protocol.startsWith('http') && !/(^|\.)localhost$/.test(hostname)) this.strangers.push(r.url());
    });
    this.page = this.context.pages()[0] ?? (await this.context.newPage());
    return this;
  }

  /** The browser has put the sign-in on its disk: it takes its time with `localStorage` and with cookies. */
  async signInKept(app: 'op' | 'decks' = 'op'): Promise<void> {
    const own = join(this.profile, 'Default');
    const holds = (dir: string, name: RegExp, words: string) =>
      existsSync(dir) &&
      readdirSync(dir).some((f) => name.test(f) && readFileSync(join(dir, f)).includes(words));
    const kept = () =>
      holds(
        join(own, 'Local Storage', 'leveldb'),
        /./,
        app === 'op' ? 'ordo.op.lastRole' : 'ordo.op.lastPerson',
      ) && [own, join(own, 'Network')].some((d) => holds(d, /^Cookies/, `${app}.localhost`));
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
      await page.getByRole('button', { name: 'OK', exact: true }).click();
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

  /** "Run without the hub": the screen was open once, and every session to come is fetched. Answers the line it ends with. */
  async getReady(): Promise<string> {
    const out = await this.launch();
    await this.openReady();
    await this.page.locator('[data-ready-get]').click();
    const line = this.page.locator('[data-ready-line]');
    await expect(line).toHaveAttribute('data-ready-line', 'yes', { timeout: 60_000 });
    const text = ((await line.textContent()) ?? '').trim();
    await this.page.keyboard.press('Escape');
    await out.close();
    return text;
  }

  async openReady(): Promise<void> {
    await this.page.bringToFront();
    await this.page.evaluate(() => {
      location.hash = '#/playlists';
    });
    await this.page.locator('[data-open-ready]').click();
  }

  /** "Save to a file", as it lands in Downloads; answers where. */
  async saveWeekend(dir: string): Promise<string> {
    await this.openReady();
    const down = this.page.waitForEvent('download');
    await this.page.locator('[data-weekend-save]').click();
    const file = await down;
    const to = join(dir, file.suggestedFilename());
    await file.saveAs(to);
    await expect(this.page.locator('[data-weekend-says="yes"]')).toBeVisible();
    await this.page.keyboard.press('Escape');
    return to;
  }

  /** Opens a file another laptop saved. Answers what it says. */
  async openWeekend(file: string): Promise<string> {
    await this.openReady();
    await this.page.locator('[data-weekend-file] input[type=file]').setInputFiles(contents(file));
    const says = this.page.locator('[data-weekend-says]');
    await expect(says).toBeVisible({ timeout: 30_000 });
    const text = (await says.textContent()) ?? '';
    await this.page.keyboard.press('Escape');
    return text;
  }

  /** "Let it follow" for every iPad that is there, and they do. */
  async letIpadsFollow(n = 1): Promise<void> {
    await this.openReady();
    for (let i = 0; i < n; i++)
      await this.page.locator('[data-let-follow]').first().click({ timeout: 20_000 });
    await expect(this.page.locator('[data-ipad][data-state="follows"]')).toHaveCount(n, { timeout: 20_000 });
    await this.page.keyboard.press('Escape');
  }

  /** An iPad that was lost, introduced again with a code each way. */
  async introduce(ipad: Ipad): Promise<void> {
    await this.openReady();
    await this.page.locator('[data-ipad-connect]').click();
    await this.page.locator('[data-ipad-code]').click();
    await ipad.connect('With a code');
    await looksAt(ipad.page, this.page);
    await looksAt(this.page, ipad.page);
    await expect(ipad.lost()).toHaveCount(0, { timeout: 20_000 });
    await this.page.keyboard.press('Escape');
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

  /** An entry of the menu under a right click. A menu closes when the page under it still scrolls, so it may take two. */
  private async menuOf(what: Locator, item: RegExp): Promise<void> {
    const entry = this.page.getByRole('menuitem', { name: item });
    await expect(async () => {
      await what.click({ button: 'right' });
      await expect(entry).toBeVisible({ timeout: 1000 });
      await this.page.waitForTimeout(100);
      await entry.click({ timeout: 1000 });
    }).toPass({ timeout: 20_000 });
  }

  async slideMenu(cue: number, item: RegExp): Promise<void> {
    await this.page.bringToFront();
    await this.menuOf(this.slide(cue), item);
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
    // In one look: between two of them the line can go, and the second would wait for it.
    const [text] = await this.page.locator('[data-changes]').allTextContents();
    return text?.trim() ?? null;
  }

  /** The Library's Import tab, and this file given to it. */
  async startImport(file: string) {
    await this.page.bringToFront();
    await this.page.evaluate(() => {
      location.hash = '#/library/import';
    });
    await this.page.locator('input[type=file][accept*=".pptx"]').setInputFiles(contents(file));
    // The cards of earlier imports stay below it.
    return this.page.getByRole('region', { name: basename(file) }).first();
  }
  /** Imports a PowerPoint. Answers what the import says about it. */
  async importDeck(file: string): Promise<string> {
    const card = await this.startImport(file);
    await expect(card.getByText(/^Done$/)).toBeVisible({ timeout: 90_000 });
    const notes = card.locator('[data-import-notes]');
    if (await notes.count()) await notes.locator('summary').click();
    return (await card.textContent()) ?? '';
  }

  /** Adds this deck or song to the end of the playlist, from what "Add to playlist" opens. */
  /** At the end, or after the first item when that one is chosen (`afterFirst`). */
  async addToPlaylist(id: string, title: string, afterFirst = false): Promise<void> {
    await this.openPlaylist(id);
    if (afterFirst) await this.page.locator('.pl-item').first().click();
    await this.page.getByRole('button', { name: 'Add to playlist' }).click();
    const list = this.page.locator('[data-add-popover]');
    const row = list.locator('.vrow', { hasText: title }).first();
    await expect(row).toBeVisible({ timeout: 15_000 });
    await row.getByRole('button', { name: /^Add / }).click();
    // It stays open for more.
    await list.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(list).toHaveCount(0);
    await expect(this.page.getByText(title, { exact: true }).first()).toBeVisible();
  }

  /** Into the service that runs, after the item named `after`. */
  async addNow(after: string, title: string): Promise<void> {
    await this.page.locator('.pl-pane .vrow', { hasText: after }).first().click();
    await this.page.locator('[data-live-add-toggle]').click();
    await this.choose(title);
    await this.page.locator('[data-live-add-toggle]').click();
    await expect(this.page.locator('.pl-pane .vrow', { hasText: title })).toHaveCount(1, { timeout: 20_000 });
  }

  /** "Replace with…" on an item of the service that runs. */
  async replaceNow(was: string, by: string): Promise<void> {
    await this.menuOf(this.page.locator('.pl-pane .vrow', { hasText: was }).first(), /^Replace with…/);
    await this.choose(by, 'Replace with this');
    await expect(this.page.locator('.pl-pane .vrow', { hasText: by })).toHaveCount(1, { timeout: 20_000 });
  }

  /** "Bible": a passage, and Enter puts it on the screens. */
  async bible(passage: string, title: string): Promise<void> {
    await this.page.locator('[data-bible]').click();
    await this.page.locator('[data-bible-typed]').fill(passage);
    await expect(this.page.locator('[data-bible-title]')).toHaveText(title);
    await this.page.keyboard.press('Enter');
    await expect(this.page.locator('.bible-card.air')).toBeVisible();
  }

  /** "Find a song": types, and shows what is found first. */
  async find(words: string, title: string): Promise<void> {
    await this.page.locator('[data-live-find]').click();
    await this.page.locator('.find-box').fill(words);
    await expect(this.page.locator(`[data-find-hit="${title}"][aria-selected="true"]`)).toBeVisible();
    await expect(this.page.locator('.find-slides .thumb').first()).toBeVisible();
    await this.page.keyboard.press('Enter');
    await expect(this.page.locator('.dialog')).toHaveCount(0);
  }

  private async choose(title: string, button = 'Add'): Promise<void> {
    const list = this.page.locator('[data-live-add-popover]');
    await list.getByPlaceholder(/Search title/).fill(title);
    const row = list.locator('.vrow', { hasText: title }).first();
    await expect(row).toBeVisible({ timeout: 15_000 });
    await row.getByRole('button', { name: button, exact: true }).click();
  }

  /** "New song", from its words. */
  async newSong(text: string): Promise<void> {
    await this.page.bringToFront();
    await this.page.evaluate(() => {
      location.hash = '#/library';
    });
    await this.page.getByRole('button', { name: 'New song' }).click();
    const d = this.page.locator('.dialog');
    await d.locator('textarea').fill(text);
    await d.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(d).toHaveCount(0);
  }

  /** Other words in a song, written in the editor and saved by it. */
  async editLyrics(song: string, from: string, to: string): Promise<void> {
    await this.page.bringToFront();
    await this.page.evaluate((id) => {
      location.hash = `#/edit/${id}`;
    }, song);
    await this.page.getByRole('button', { name: 'Lyric script', exact: true }).click();
    const box = this.page.locator('.reflow-slide-body textarea').filter({ hasText: from }).first();
    await box.fill(((await box.inputValue()) ?? '').replace(from, to));
    await this.page.keyboard.press('ControlOrMeta+s');
    await expect(this.page.getByText('Saved', { exact: true }).first()).toBeVisible();
  }

  async hubStatus(): Promise<string> {
    const t = await this.page.locator('[data-hub-status]').first().textContent();
    return (t ?? '').trim();
  }
  /** Booth has noticed that the hub is there, or is not. */
  async sees(hub: 'connected' | 'away' | 'back'): Promise<void> {
    if (hub === 'back') {
      // A service that began here stays here until End service, and it says that the hub is there again.
      await expect(this.page.locator('[data-hub-status]').first()).toContainText('hub back', {
        timeout: 40_000,
      });
      return;
    }
    const bar = this.page.locator('.studio-statusbar');
    const is = expect(bar);
    if (hub === 'connected') await is.toHaveAttribute('data-sb-hub-status', 'connected', { timeout: 40_000 });
    else await is.not.toHaveAttribute('data-sb-hub-status', 'connected', { timeout: 40_000 });
  }

  close(): Promise<void> {
    return this.context.close().catch(() => undefined);
  }
}

/**
 * A camera of the test's: `getUserMedia` answers with what `looksAt` puts before it, so that a code is really read off
 * another screen. Two browsers on one computer see each other by address: no local name service is running here.
 */
export async function withCamera(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    if (!navigator.mediaDevices) return;
    const canvas = document.createElement('canvas');
    canvas.width = 1280;
    canvas.height = 720;
    const c = canvas.getContext('2d')!;
    let picture: ImageBitmap | undefined;
    // Drawn when what it sees changes, and once a second: the stream keeps every picture that was drawn, in order, and
    // on a busy computer one drawn ten times a second is seen half a minute late. A real camera leaves pictures out.
    const see = () => {
      c.fillStyle = '#777';
      c.fillRect(0, 0, 1280, 720);
      if (picture) c.drawImage(picture, 320, 40, 640, 640);
    };
    setInterval(see, 1000);
    Object.assign(window, {
      __camera: async (b64: string) => {
        const bytes = Uint8Array.from(atob(b64), (x) => x.charCodeAt(0));
        picture = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
        see();
      },
    });
    // The microphone: a hiss, and what `inOneRoom` lets it hear of the other computer.
    let ear: { ctx: AudioContext; out: MediaStreamAudioDestinationNode } | undefined;
    const microphone = () => {
      if (ear) return ear.out.stream.clone();
      const ctx = new AudioContext();
      const out = ctx.createMediaStreamDestination();
      const hiss = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const h = hiss.getChannelData(0);
      for (let i = 0; i < h.length; i++) h[i] = (Math.random() - 0.5) * 0.01;
      const source = ctx.createBufferSource();
      source.buffer = hiss;
      source.loop = true;
      source.connect(out);
      ear = { ctx, out };
      source.start();
      return out.stream.clone();
    };
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...a) {
      const air = (window as unknown as { __air?: (b64: string, rate: number) => void }).__air;
      if (air && this.context !== ear?.ctx && this.buffer) {
        const x = this.buffer.getChannelData(0);
        const pcm = Int16Array.from(x, (v) => Math.max(-1, Math.min(1, v)) * 32767);
        let s = '';
        for (const b of new Uint8Array(pcm.buffer)) s += String.fromCharCode(b);
        air(btoa(s), this.buffer.sampleRate);
      }
      return start.apply(this, a);
    };
    Object.assign(window, {
      __hear: (b64: string, rate: number) => {
        if (!ear) return;
        const pcm = new Int16Array(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer);
        const heard = ear.ctx.createBuffer(1, pcm.length, rate);
        heard.getChannelData(0).set(Float32Array.from(pcm, (v) => (v / 32767) * 0.05));
        const source = ear.ctx.createBufferSource();
        source.buffer = heard;
        source.connect(ear.out);
        source.start();
      },
    });
    navigator.mediaDevices.getUserMedia = async (c) => (c?.audio ? microphone() : canvas.captureStream(10));
  });
}

/**
 * What one of the two pages plays, the other's microphone hears, quietly and over a hiss. `lost`: how many times in a row
 * nothing gets through at first. The count of what was said, by each.
 */
export async function inOneRoom(a: Page, b: Page, lost = 0): Promise<{ said: number[] }> {
  const said = [0, 0];
  const air = async (from: Page, to: Page, i: number) => {
    await from.exposeFunction('__air', async (b64: string, rate: number) => {
      said[i]!++;
      if (lost-- > 0) return;
      await to.evaluate(
        ([x, r]) => (window as unknown as { __hear(x: string, r: number): void }).__hear(x, r),
        [b64, rate] as const,
      );
    });
  };
  await air(a, b, 0);
  await air(b, a, 1);
  return { said };
}

/** What the camera of `eye` sees: the code on the screen of `other`. */
export async function looksAt(eye: Page, other: Page): Promise<void> {
  const code = other.locator('[data-qr]');
  await expect(code).toBeVisible({ timeout: 20_000 });
  const png = (await code.screenshot()).toString('base64');
  await eye.evaluate((b) => (window as unknown as { __camera(b: string): Promise<void> }).__camera(b), png);
}

/** What a browser needs so that two of them on this computer find each other (`withCamera`). */
export const PEER_ARGS = ['--disable-features=WebRtcHideLocalIpsWithMdns'];

type StageHook = {
  __ordo: {
    telemetry(): { bus?: string; seq?: number; live?: number; log?: string[]; error?: string };
    view(): { current: { text: string } | null };
  };
};

/** An iPad on a music stand, or the lectern: a stage page in a browser of its own, on another computer than Booth's. */
export class Ipad {
  context!: BrowserContext;
  page!: Page;
  readonly profile: string;
  readonly url: string;
  constructor(profile: string, url: string) {
    this.profile = profile;
    this.url = url;
  }

  async on(): Promise<this> {
    this.context = await chromium.launchPersistentContext(this.profile, {
      viewport: { width: 1180, height: 820 },
      deviceScaleFactor: SCALE,
      args: [
        ...CHROMIUM_ARGS,
        ...PEER_ARGS,
        '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE *.localhost, EXCLUDE 127.0.0.1',
      ],
    });
    await withCamera(this.context);
    this.page = this.context.pages()[0] ?? (await this.context.newPage());
    await this.page.goto(this.url);
    return this;
  }

  /** The page is there without the hub too: its service worker has it. */
  async stored(): Promise<void> {
    await expect
      .poll(
        () => this.page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => !!r?.active)),
        {
          timeout: 30_000,
        },
      )
      .toBe(true);
  }

  telemetry() {
    return this.page.evaluate(() => (window as unknown as StageHook).__ordo.telemetry());
  }

  /** The words it shows large. */
  words(): Promise<string> {
    return this.page.evaluate(() => (window as unknown as StageHook).__ordo.view().current?.text ?? '');
  }

  async shows(text: string, timeout = 10_000): Promise<void> {
    await expect.poll(() => this.words().catch(() => ''), { timeout }).toContain(text);
  }

  lost() {
    return this.page.locator('[data-out-of-date]');
  }

  /** Asks to be introduced again, in one of the two ways. */
  async connect(how: 'With a code' | 'By sound'): Promise<void> {
    await this.lost().getByRole('button', { name: 'Connect' }).click();
    await this.page.getByRole('dialog').getByRole('button', { name: how }).click();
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
  private ipads: Ipad[] = [];
  private dirs: string[] = [];

  /** `network`: the port the laptops use; `hub`: the hub's own, behind it. */
  constructor(network: number, hub: number) {
    this.port = network;
    this.hub = HubProcess.fresh(hub);
    this.proxy = new TcpProxy(this.port, this.hub.port);
    this.op = `http://op.localhost:${this.port}`;
  }

  /** `accounts`: people sign in with Google, so there is no PIN for `api`. */
  async open(accounts = false): Promise<this> {
    await this.hub.start();
    await this.proxy.start();
    if (accounts) return this;
    // Straight to the hub: whoever is at church has it all weekend.
    this.api = await hubApi(this.hub.port);
    await oneScreen(this.api);
    return this;
  }

  async close(): Promise<void> {
    for (const l of [...this.laptops, ...this.ipads]) await l.close();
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

  /** An iPad that opens the stage page, or the lectern, for the first time. */
  async ipad(view?: 'lectern'): Promise<Ipad> {
    const dir = mkdtempSync(join(tmpdir(), 'ordo-ipad-'));
    this.dirs.push(dir);
    const outs = (await (await this.api.get('settings/outputs')).json()) as {
      id: string;
      kind: string;
      token?: string;
    }[];
    const st = outs.find((o) => o.kind === 'stage')!;
    const q = new URLSearchParams({
      output: st.id,
      token: st.token ?? '',
      test: '1',
      ...(view ? { view } : {}),
    });
    const i = new Ipad(dir, `http://stage.localhost:${this.port}/?${q}`);
    this.ipads.push(i);
    return i.on();
  }

  readonly internet = {
    /** No connection: refused at once. */
    cut: (): Promise<void> => this.proxy.cut(),
    /** Connected, and nothing arrives: the worst kind. */
    stall: (): void => this.proxy.freeze(),
    /** Every connection is cut once; new ones are taken at once. */
    drop: (): void => this.proxy.dropAll(),
    /** Connected, new connections too, and nothing ever answers: a Wi-Fi that leads nowhere. */
    nowhere: (): void => this.proxy.blackhole(),
    restore: async (): Promise<void> => {
      if (this.proxy.mode !== 'pass') this.proxy.thaw();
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
 * `'#2'`: the slide of cue 2; `''`: no slide. Read it with `seen`.
 */
export async function watchScreen(out: Page): Promise<void> {
  await out.evaluate(() => {
    const w = window as unknown as {
      __ordo: { state(): { held: { live: string }[] } };
      __seen?: { at: number; slide: string }[];
    };
    const now = () => {
      // Its cue alone: the picture of a slide may be drawn again, for a look that came later, and is the same slide.
      const m = /^sl\|[^|]*\|[^|]*\|(\d+)\|/.exec(w.__ordo.state().held[1]?.live ?? '');
      return m ? `#${m[1]}` : '';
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

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
type Rgb = readonly [number, number, number];
/** A picture as a PNG: of one colour, or of the colour `rgb` says for each place (both 0 to 1). */
export function png(rgb: Rgb | ((x: number, y: number) => Rgb), w = 640, h = 360): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    let c = 0xffffffff;
    for (const b of body) c = crcTable[(c ^ b) & 0xff]! ^ (c >>> 8);
    const [len, crc] = [Buffer.alloc(4), Buffer.alloc(4)];
    len.writeUInt32BE(data.length);
    crc.writeUInt32BE((c ^ 0xffffffff) >>> 0);
    return Buffer.concat([len, body, crc]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head.set([8, 2, 0, 0, 0], 8);
  const at = typeof rgb === 'function' ? rgb : () => rgb;
  const row = (y: number) =>
    Buffer.from([0, ...Array.from({ length: w }, (_, x) => at(x / w, y / h)).flat()]);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', head),
    chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: h }, (_, y) => row(y))))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** A picture in the library, ready to be shown. */
export async function picture(
  a: APIRequestContext,
  name: string,
  rgb: Parameters<typeof png>[0],
): Promise<string> {
  const r = await a.post('media', {
    multipart: {
      file: { name: `${name}.png`, mimeType: 'image/png', buffer: png(rgb) },
      isBackground: 'true',
    },
  });
  expect(r.ok(), await r.text()).toBe(true);
  const { id } = [await r.json()].flat()[0] as { id: string };
  await expect
    .poll(async () => (await json<{ state: string }>(a.get(`media/${id}`))).state, { timeout: 60_000 })
    .toBe('ready');
  return id;
}

/** This picture behind the words of the song. */
export async function behind(a: APIRequestContext, song: string, mediaId: string): Promise<void> {
  const d = await json<{ sections: { slides: { backgroundMediaId?: string }[] }[] }>(
    a.get(`presentations/${song}`),
  );
  for (const s of d.sections) for (const sl of s.slides) sl.backgroundMediaId = mediaId;
  const r = await a.put(`presentations/${song}`, { data: d });
  expect(r.ok(), await r.text()).toBe(true);
}

/** The colour in the corner of the screen, where no word is. */
export async function corner(out: Page): Promise<number[]> {
  const shot = await out.screenshot({ clip: { x: 8, y: 100, width: 1, height: 1 } });
  return out.evaluate(async (b64) => {
    const img = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))]));
    const c = new OffscreenCanvas(1, 1).getContext('2d')!;
    c.drawImage(img, 0, 0);
    return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3);
  }, shot.toString('base64'));
}
