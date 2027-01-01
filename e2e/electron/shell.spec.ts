import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { _electron, type ElectronApplication, expect, type Page, test } from '@playwright/test';
import { GPU_ARGS } from '../chromiumargs.ts';
import { HubProcess } from '../hubproc.ts';
import { hubApi, liveService } from '../linkhelpers.ts';
import { portOf } from '../ports.ts';

/**
 * The Electron shell (apps/shell) against a real hub, as the venue would run it: a hub on plain HTTP whose
 * names (`op.venue.test`, `out1.venue.test`, …) resolve only inside the shell, the operator's own PIN form and
 * Launch button, and the windows the shell makes of them.
 *
 * Every test starts its own shell on a profile of its own; the hub is shared. The project needs the Electron
 * binary (`pnpm --filter @ordo/shell electron:install`), the shell's build (`pnpm build`) and, on Linux, a
 * display (`xvfb-run -a pnpm e2e --project=electron-shell`): without them the tests skip, except in CI.
 */
const PORT = portOf('electron-shell');
const DEAD_PORT = portOf('electron-shell', 1);
const DOMAIN = 'venue.test';
const HUB_ADDRESS = `op.${DOMAIN}:${PORT}`;
const OP = `http://${HUB_ADDRESS}`;
const PIN = '246810';
const SHELL_DIR = resolve('apps/shell');

// ORDO_SHELL_APP: the executable of a packaged shell (`pnpm --filter @ordo/shell dist`) to test in place of the
// build in apps/shell.
const PACKAGED = process.env.ORDO_SHELL_APP ? resolve(process.env.ORDO_SHELL_APP) : undefined;

const ready =
  (PACKAGED
    ? existsSync(PACKAGED)
    : existsSync(join(SHELL_DIR, 'node_modules/electron/dist')) &&
      existsSync(join(SHELL_DIR, 'dist/main.cjs'))) &&
  (process.platform !== 'linux' || !!process.env.DISPLAY);
test.skip(
  !ready && !process.env.ORDO_CI,
  'needs the Electron binary (pnpm --filter @ordo/shell electron:install), pnpm build and a display',
);

type Rect = { x: number; y: number; width: number; height: number };
type Win = { url: string; pid: number; fullscreen: boolean; bounds: Rect };
type Out = { id: string; kind: string; enabled: boolean; screen?: unknown };

const hub = HubProcess.fresh(PORT);
hub.env.ORDO_DOMAIN = DOMAIN;
const apps: ElectronApplication[] = [];

test.beforeAll(async () => {
  await hub.start();
});
test.afterAll(() => hub.kill());
test.afterEach(async () => {
  for (const a of apps.splice(0)) await a.close().catch(() => undefined);
});

/** Start the shell on this test's profile; `saved` is what an earlier connect would have left there. */
async function startShell(saved?: { hub: string; ip?: string }): Promise<ElectronApplication> {
  const profile = test.info().outputPath('profile');
  if (saved) {
    mkdirSync(profile, { recursive: true });
    writeFileSync(join(profile, 'ordo-shell.json'), JSON.stringify(saved));
  }
  const app = await _electron.launch({
    cwd: SHELL_DIR,
    ...(PACKAGED ? { executablePath: PACKAGED } : {}),
    // Software WebGPU as the suite's browsers (no GPU on a runner); no Chromium sandbox on Linux, where a
    // container's root and a runner's AppArmor profile both refuse it.
    args: [
      ...(PACKAGED ? [] : ['.']),
      ...(process.platform === 'linux' ? ['--no-sandbox'] : []),
      ...GPU_ARGS,
    ],
    // The shell leaves its restart to the test (apps/shell/src/main.ts connect).
    env: { ...process.env, ORDO_SHELL_DATA: profile, ORDO_SHELL_RELAUNCH: 'exit' },
  });
  apps.push(app);
  return app;
}

const connected = () => startShell({ hub: HUB_ADDRESS, ip: '127.0.0.1' });

async function login(page: Page): Promise<void> {
  const pin = page.locator('input.pin');
  const launch = page.getByRole('button', { name: /^(Launch|Relaunch) screens$/ });
  await expect(pin.or(launch).first()).toBeVisible({ timeout: 30_000 });
  if (await pin.isVisible()) {
    await pin.fill(PIN);
    await page.getByRole('button', { name: 'OK' }).click();
  }
  await expect(launch.first()).toBeVisible({ timeout: 30_000 });
}

const displaysOf = (app: ElectronApplication): Promise<Rect[]> =>
  app.evaluate(({ screen }) => screen.getAllDisplays().map((d) => d.bounds));

const windowsOf = (app: ElectronApplication): Promise<Win[]> =>
  app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().map((w) => ({
      url: w.webContents.getURL(),
      pid: w.webContents.getOSProcessId(),
      fullscreen: w.isFullScreen(),
      bounds: w.getBounds(),
    })),
  );

const isOutput = (url: string) => /\/\/out\d+\./.test(url);
const outputPages = (app: ElectronApplication): Page[] => app.windows().filter((p) => isOutput(p.url()));

/** Two audience outputs enabled, each saved on a display (the second on the second display when there is one). */
async function placeOutputs(displays: Rect[]): Promise<string[]> {
  const api = await hubApi(PORT);
  const outs = (await (await api.get('settings/outputs')).json()) as Out[];
  const audience = outs.filter((o) => o.kind !== 'stage').slice(0, 2);
  const next = outs.map((o) => {
    const d = displays[audience.indexOf(o)] ?? displays[0]!;
    return audience.includes(o)
      ? { ...o, enabled: true, screen: { label: '', left: d.x, top: d.y, width: d.width, height: d.height } }
      : { ...o, enabled: false };
  });
  expect((await api.put('settings/outputs', { data: next })).ok()).toBe(true);
  await api.dispose();
  return audience.map((o) => o.id);
}

/** A connected shell, signed in, with its two outputs launched by the operator's own button. */
async function launched(): Promise<{
  app: ElectronApplication;
  op: Page;
  ids: string[];
  displays: Rect[];
}> {
  const app = await connected();
  const op = await app.firstWindow();
  const displays = await displaysOf(app);
  const ids = await placeOutputs(displays);
  await login(op);
  await expect(op.locator('.program .pv').first()).toBeVisible({ timeout: 30_000 });
  await op.getByRole('button', { name: 'Launch screens', exact: true }).click();
  // On the only display they would cover Booth: it asks first.
  if (displays.length === 1) await oneDisplay(op).getByRole('button', { name: 'Full screen' }).click();
  await expect.poll(() => outputPages(app).length, { timeout: 30_000 }).toBe(2);
  return { app, op, ids, displays };
}
const oneDisplay = (op: Page) => op.getByRole('dialog', { name: 'This computer has one display' });

test('the connect form saves a hub, the shell restarts and loads the operator from it', async () => {
  const first = await startShell();
  const form = await first.firstWindow();
  await expect(form.getByRole('heading', { name: 'Connect to a hub' })).toBeVisible();
  await form.locator('#hub').fill(HUB_ADDRESS);
  await form.locator('#ip').fill('127.0.0.1');
  // A plain-HTTP hub on a name to resolve needs Chromium switches, which are read at start: the shell exits.
  const closed = new Promise<void>((done) => first.once('close', () => done()));
  await form.getByRole('button', { name: 'Connect' }).click();
  await closed;
  const saved = JSON.parse(readFileSync(test.info().outputPath('profile', 'ordo-shell.json'), 'utf8'));
  expect(saved).toEqual({ hub: HUB_ADDRESS, ip: '127.0.0.1' });

  const app = await startShell();
  const op = await app.firstWindow();
  await login(op);
  expect(op.url()).toBe(`${OP}/`);
  // What the apps need of a secure context, on plain HTTP and with no hosts file.
  const caps = await op.evaluate(() => ({
    secure: isSecureContext,
    screens: 'getScreenDetails' in window,
    hid: 'hid' in navigator,
    serviceWorker: 'serviceWorker' in navigator,
  }));
  expect(caps).toEqual({ secure: true, screens: true, hid: true, serviceWorker: true });
  // Window Management answers without a prompt (the operator places outputs with it).
  const screens = await op.evaluate(async () => {
    const w = window as unknown as { getScreenDetails(): Promise<{ screens: unknown[] }> };
    return (await w.getScreenDetails()).screens.length;
  });
  expect(screens).toBe((await displaysOf(app)).length);
});

test('the connect form refuses what is not an address and comes back when the hub cannot be reached', async () => {
  const app = await startShell();
  const form = await app.firstWindow();
  await form.locator('#hub').fill('file:///etc/passwd');
  await form.getByRole('button', { name: 'Connect' }).click();
  await expect(form.locator('.err')).toContainText('not a hub address');
  expect(existsSync(test.info().outputPath('profile', 'ordo-shell.json'))).toBe(false);

  // A loopback hub needs no switches, so the shell loads it at once; nothing listens there.
  const dead = `localhost:${DEAD_PORT}`;
  await form.locator('#hub').fill(dead);
  await form.getByRole('button', { name: 'Connect' }).click();
  await expect(form.locator('.err')).toContainText('Couldn’t reach', { timeout: 20_000 });
  await expect(form.locator('#hub')).toHaveValue(dead);
});

test('Launch opens each screen fullscreen without a click, with its opener, in its own process', async () => {
  const { app, displays } = await launched();
  await expect
    .poll(async () => (await windowsOf(app)).filter((w) => isOutput(w.url) && w.fullscreen).length)
    .toBe(2);
  const wins = await windowsOf(app);
  const outs = wins.filter((w) => isOutput(w.url));
  const operator = wins.find((w) => w.url.startsWith(OP))!;
  expect(operator.fullscreen).toBe(false);

  // Each output on the display the operator saved for it. A machine with one display (Xvfb) cannot tell.
  if (displays.length >= 2) {
    for (const d of displays.slice(0, 2))
      expect(
        outs.some((w) => w.bounds.x === d.x && w.bounds.y === d.y),
        JSON.stringify(outs),
      ).toBe(true);
  } else test.info().annotations.push({ type: 'not checked', description: 'placement on a second display' });

  for (const page of outputPages(app)) {
    // The output's own requestFullscreen() on load succeeded: no "Enter full screen" button (apps/output main.ts).
    await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
    await expect(page.locator('.fs-prompt')).toHaveCount(0);
    // ADR 0003: the opener is the fallback bus when the hub is away.
    expect(await page.evaluate(() => !!window.opener)).toBe(true);
    expect(await page.evaluate(() => isSecureContext)).toBe(true);
  }
  // Process isolation between the roles (their own origins, ADR 0003 and 0014).
  expect(new Set([operator.pid, ...outs.map((w) => w.pid)]).size).toBe(3);
});

test('with one display Launch asks first: Cancel opens nothing, and small windows stay windows', async () => {
  const app = await connected();
  const op = await app.firstWindow();
  const displays = await displaysOf(app);
  test.skip(displays.length !== 1, 'needs a computer with one display');
  await placeOutputs(displays);
  await login(op);
  await expect(op.locator('.program .pv').first()).toBeVisible({ timeout: 30_000 });
  const launch = op.getByRole('button', { name: 'Launch screens', exact: true });
  await launch.click();
  await oneDisplay(op).getByRole('button', { name: 'Cancel' }).click();
  await expect(oneDisplay(op)).toHaveCount(0);
  expect(outputPages(app)).toHaveLength(0);

  await launch.click();
  await oneDisplay(op).getByRole('button', { name: 'Small windows' }).click();
  await expect.poll(() => outputPages(app).length, { timeout: 30_000 }).toBe(2);
  for (const page of outputPages(app)) await page.waitForLoadState('load');
  const outs = (await windowsOf(app)).filter((w) => isOutput(w.url));
  expect(outs.map((w) => w.fullscreen)).toEqual([false, false]);
  for (const w of outs) expect(w.bounds.width).toBeLessThan(displays[0]!.width);
});

test('with one display a full-screen window becomes a small one when its full screen is left', async () => {
  const { app, displays } = await launched();
  test.skip(displays.length !== 1, 'needs a computer with one display');
  const page = outputPages(app)[0]!;
  await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
  // What Escape does.
  await page.evaluate(() => document.exitFullscreen());
  await expect
    .poll(async () => (await windowsOf(app)).filter((w) => isOutput(w.url) && !w.fullscreen).length)
    .toBe(1);
});

/** The output's render size (the canvas's backing store) and what the page reads of its screen. */
const canvasOf = (page: Page) =>
  page.evaluate(() => {
    const c = document.getElementById('out') as HTMLCanvasElement;
    return {
      width: c.width,
      height: c.height,
      screen: { width: screen.width, height: screen.height },
      dpr: window.devicePixelRatio,
    };
  });

test('an output draws at 1920x1080 whatever the pixel ratio: on its display, on a 4K panel at 200 % and at 100 % (Q105.a)', async () => {
  const { app } = await launched();
  const [page] = outputPages(app);
  await expect.poll(() => page!.evaluate(() => document.readyState)).toBe('complete');
  // The display the shell gave it: 16:9 inside the device pixels, never above 1080 (1280x720 on xvfb-run's
  // 1280x1024; 1920x1080 on a display of 1080 or more, whatever its scale).
  const own = await canvasOf(page!);
  const device = { width: own.screen.width * own.dpr, height: own.screen.height * own.dpr };
  if (device.width >= 1920 && device.height >= 1080) expect(own).toMatchObject({ width: 1920, height: 1080 });
  else {
    expect(own.width, JSON.stringify(own)).toBeLessThanOrEqual(Math.min(1920, device.width));
    expect(own.height, JSON.stringify(own)).toBeLessThanOrEqual(Math.min(1080, device.height));
    expect(Math.abs(own.width * 9 - own.height * 16), JSON.stringify(own)).toBeLessThan(32);
  }
  // A 4K panel at 200 % (main drew 3840x2160 there) and a 4K screen at 100 %: the output page's screen and pixel
  // ratio emulated (DevTools protocol, kept across its reload), then the page reloaded (its size is read at load).
  const cdp = await page!.context().newCDPSession(page!);
  for (const [screenSize, deviceScaleFactor] of [
    [{ width: 1920, height: 1080 }, 2],
    [{ width: 3840, height: 2160 }, 1],
  ] as const) {
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 0,
      height: 0,
      mobile: false,
      deviceScaleFactor,
      screenWidth: screenSize.width,
      screenHeight: screenSize.height,
    });
    await page!.reload();
    await expect.poll(() => page!.evaluate(() => document.readyState)).toBe('complete');
    const got = await canvasOf(page!);
    // the emulation reached the page (else this proves nothing)
    expect(got.screen, JSON.stringify(got)).toEqual(screenSize);
    expect(got.dpr, JSON.stringify(got)).toBe(deviceScaleFactor);
    expect(got, JSON.stringify(got)).toMatchObject({ width: 1920, height: 1080 });
  }
});

test('after an operator reload the output windows are found again by name, and none is opened', async () => {
  const { app, op, ids } = await launched();
  await op.reload();
  await login(op);
  // What services/outputs.ts reacquire does: an existing window of another origin throws on location.
  const found = await op.evaluate(
    (names) =>
      names.map((name) => {
        const w = window.open('', name);
        if (!w) return 'blocked';
        try {
          return w.location.href === 'about:blank' ? 'a new blank window' : 'a window of this origin';
        } catch {
          return 'the output';
        }
      }),
    ids.map((id) => `ordo-out-${id}`),
  );
  expect(found).toEqual(['the output', 'the output']);
  expect((await windowsOf(app)).length).toBe(3);
});

test('outputs outlive the operator window', async () => {
  const { app, op } = await launched();
  await op.close();
  await expect.poll(async () => (await windowsOf(app)).length).toBe(2);
  // Still there, and still drawing pages of the hub, a moment later.
  await new Promise((r) => setTimeout(r, 1500));
  const wins = await windowsOf(app);
  expect(wins.map((w) => isOutput(w.url))).toEqual([true, true]);
});

test('an output whose renderer crashed is reloaded in its window', async () => {
  const { app } = await launched();
  // Up, with the full screen held by the page: what a crash takes with it.
  for (const page of outputPages(app))
    await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
  const before = (await windowsOf(app)).filter((w) => isOutput(w.url));
  const victim = before[0]!;
  await app.evaluate(({ BrowserWindow }, url) => {
    BrowserWindow.getAllWindows()
      .find((w) => w.webContents.getURL() === url)!
      .webContents.forcefullyCrashRenderer();
  }, victim.url);
  // The same window, the same URL, a new renderer process, and the page answers again.
  await expect
    .poll(
      () =>
        app.evaluate(async ({ BrowserWindow }, url) => {
          const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL() === url);
          if (!w || w.webContents.isCrashed() || w.webContents.isLoading()) return null;
          const state = await w.webContents.executeJavaScript('document.readyState').catch(() => null);
          return state === 'complete'
            ? { pid: w.webContents.getOSProcessId(), fullscreen: w.isFullScreen() }
            : null;
        }, victim.url),
      { timeout: 30_000 },
    )
    .toMatchObject({ fullscreen: true });
  const after = (await windowsOf(app)).filter((w) => isOutput(w.url));
  expect(after.length).toBe(2);
  expect(after.find((w) => w.url === victim.url)!.pid).not.toBe(victim.pid);
});

test('only the hub loads: foreign pages are refused, WebHID needs no chooser, Change hub brings the form back', async () => {
  const app = await connected();
  const op = await app.firstWindow();
  await login(op);
  // The shell would hand these to the system browser; none may open one on the machine under test.
  await app.evaluate(({ shell }) => {
    shell.openExternal = async () => undefined;
  });

  const count = (await windowsOf(app)).length;
  await op.evaluate(() => void window.open('https://example.com/', '_blank'));
  await op.evaluate(() => {
    location.href = 'https://example.com/';
  });
  // A name that looks like the hub's is not the hub.
  await op.evaluate((u) => void window.open(u, '_blank'), `http://op.${DOMAIN}.example.com/`);
  await new Promise((r) => setTimeout(r, 1000));
  expect((await windowsOf(app)).length).toBe(count);
  expect(op.url()).toBe(`${OP}/`);

  // Chrome shows a device chooser for requestDevice(); the shell answers it (no HID device on a runner: none).
  type Hid = { getDevices(): Promise<unknown[]>; requestDevice(o: unknown): Promise<unknown[]> };
  await op.evaluate(() => {
    const hid = (navigator as unknown as { hid: Hid }).hid;
    (window as unknown as { hidAnswer: Promise<unknown> }).hidAnswer = new Promise((resolve) =>
      addEventListener(
        'pointerdown',
        () =>
          hid.requestDevice({ filters: [] }).then(
            (d) => resolve(d.length),
            (e) => resolve(String(e)),
          ),
        { once: true, capture: true },
      ),
    );
  });
  await op.mouse.click(5, 5);
  const answer = await Promise.race([
    op.evaluate(() => (window as unknown as { hidAnswer: Promise<unknown> }).hidAnswer),
    new Promise((r) => setTimeout(() => r('no answer'), 10_000)),
  ]);
  expect(typeof answer, String(answer)).toBe('number');

  // The menu's first entry (hidden until Alt, and without an accelerator a service could press).
  await app.evaluate(({ Menu }) => {
    Menu.getApplicationMenu()!
      .items[0]!.submenu!.items.find((i) => i.label.startsWith('Change hub'))!
      .click();
  });
  await expect(op.getByRole('heading', { name: 'Connect to a hub' })).toBeVisible();
  await expect(op.locator('#hub')).toHaveValue(HUB_ADDRESS);
  await expect(op.locator('#ip')).toHaveValue('127.0.0.1');
  await op.getByRole('button', { name: 'Cancel' }).click();
  await expect(op).toHaveURL(`${OP}/`);
});

// Last: it leaves a song, a playlist and an ended service on the hub the tests share.
test('a window that runs a live service asks before it is closed: Stay keeps it, Leave lets it go', async () => {
  const app = await connected();
  const op = await app.firstWindow();
  const api = await hubApi(PORT);
  // The hub is every test's: the service ends here whatever happens, or the next shell would open into it.
  const end = () =>
    api.post('live/events', {
      data: { id: `end-${Date.now()}`, event: { k: 'endService', at: Date.now() } },
    });
  try {
    await liveService(api, 1);
    await login(op);
    await expect(op.getByRole('button', { name: 'End service' }).first()).toBeEnabled({ timeout: 30_000 });
    // A key of the service: the page asks only once somebody has used it.
    await op.keyboard.press('Space');
    // Playwright hears of the page's wish too and would answer it for itself, after the shell has: its answer has
    // nothing left to land on.
    op.on('dialog', (d) => void d.dismiss().catch(() => undefined));
    // The shell's question is a native one: answered here in its place, and counted.
    const answer = (button: number) =>
      app.evaluate(({ dialog }, b) => {
        const g = globalThis as unknown as { asked?: string[] };
        g.asked ??= [];
        dialog.showMessageBoxSync = ((...args: unknown[]) => {
          g.asked?.push((args.at(-1) as { message: string }).message);
          return b;
        }) as typeof dialog.showMessageBoxSync;
      }, button);
    const asked = () => app.evaluate(() => (globalThis as unknown as { asked?: string[] }).asked ?? []);
    const closeOperator = () =>
      app.evaluate(({ BrowserWindow }) => {
        for (const w of BrowserWindow.getAllWindows())
          if (!/\/\/out\d+\./.test(w.webContents.getURL())) w.close();
      });

    await answer(0);
    await closeOperator();
    await expect.poll(asked, { timeout: 15_000 }).toEqual(['Leave this page?']);
    // Stay: the window is still there, with the service.
    expect((await windowsOf(app)).filter((w) => !isOutput(w.url))).toHaveLength(1);
    await expect(op.getByRole('button', { name: 'End service' }).first()).toBeEnabled();

    // Leave: it was the shell's last window, so the shell goes with it.
    await answer(1);
    const quit = new Promise<void>((done) => app.once('close', () => done()));
    await closeOperator().catch(() => undefined);
    await quit;
  } finally {
    await end().catch(() => undefined);
    await api.dispose();
  }
});
