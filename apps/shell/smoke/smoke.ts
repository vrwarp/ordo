/**
 * Smoke test of the shell against a real hub (`pnpm --filter @ordo/shell smoke`, after `pnpm build`). Not part
 * of CI: it needs the Electron binary and a display (`xvfb-run -a pnpm --filter @ordo/shell smoke` on a machine
 * without one). On a PC with two displays it also checks that the second output opens fullscreen on the second
 * display; Xvfb only ever has one, so that check needs real hardware.
 *
 * It walks the venue's path: the connect form, a plain-HTTP hub on a domain that only resolves inside the shell,
 * PIN login, Launch outputs, an operator reload (windows found again by name) and the operator window closing.
 */
import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron, type ElectronApplication, type Page } from '@playwright/test';

const here = dirname(fileURLToPath(import.meta.url));
const shellDir = join(here, '..');
const repo = join(shellDir, '../..');
const PORT = Number(process.env.ORDO_SHELL_SMOKE_PORT ?? 15873);
const PIN = '246810';
const DOMAIN = 'venue.test';
const OP = `http://op.${DOMAIN}:${PORT}`;
const API = `http://localhost:${PORT}/api/v1`;
const tmp = mkdtempSync(join(tmpdir(), 'ordo-shell-smoke-'));

const results: { name: string; ok: boolean; detail: string }[] = [];
function check(name: string, ok: boolean, detail: unknown = ''): void {
  results.push({ name, ok, detail: typeof detail === 'string' ? detail : JSON.stringify(detail) });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail === '' ? '' : `  ${results.at(-1)!.detail}`}`);
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(
  what: string,
  f: () => Promise<T | false | undefined | null>,
  ms = 30_000,
): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await f().catch(() => undefined);
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(200);
  }
}

function startHub(): ChildProcess {
  return spawn('node', [join(repo, 'apps/hub/dist/main.js')], {
    cwd: repo,
    stdio: ['ignore', 'ignore', 'inherit'],
    env: {
      ...process.env,
      ORDO_DATA: join(tmp, 'hub'),
      ORDO_DOMAIN: DOMAIN,
      ORDO_PORT: String(PORT),
      ORDO_HOST: '127.0.0.1',
      ORDO_DEV_PIN: PIN,
      ORDO_TZ: 'UTC',
      ORDO_MIN_FREE_GB: '0',
    },
  });
}

function launchShell(): Promise<ElectronApplication> {
  return _electron.launch({
    cwd: shellDir,
    // Software WebGPU as in e2e/chromiumargs.ts (no GPU here); --no-sandbox for a container running as root.
    args: [
      '.',
      '--no-sandbox',
      '--enable-unsafe-webgpu',
      '--use-angle=swiftshader',
      '--use-vulkan=swiftshader',
      '--enable-features=Vulkan',
    ],
    env: { ...process.env, ORDO_SHELL_DATA: join(tmp, 'profile'), ORDO_SHELL_RELAUNCH: 'exit' },
  });
}

type Out = { id: string; name: string; kind: string; hostIndex: number; enabled: boolean; screen?: unknown };
type Rect = { x: number; y: number; width: number; height: number };

/** Two audience outputs enabled, each saved on a display (the second on the second display when there is one). */
async function prepareHub(displays: Rect[]): Promise<Out[]> {
  const login = await fetch(`${API}/auth/pin`, {
    method: 'POST',
    headers: { 'x-ordo': '1', 'content-type': 'application/json' },
    body: JSON.stringify({ pin: PIN }),
  });
  if (!login.ok) throw new Error(`PIN login: ${login.status} ${await login.text()}`);
  const cookie = login.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ');
  const headers = { 'x-ordo': '1', 'content-type': 'application/json', cookie };
  const outs = (await (await fetch(`${API}/settings/outputs`, { headers })).json()) as Out[];
  const audience = outs.filter((o) => o.kind !== 'stage').slice(0, 2);
  const next = outs.map((o) => {
    const i = audience.indexOf(o);
    return {
      ...o,
      enabled: i >= 0,
      screen: i >= 0 ? screenRef(displays[i] ?? displays[0]!) : o.screen,
    };
  });
  const put = await fetch(`${API}/settings/outputs`, { method: 'PUT', headers, body: JSON.stringify(next) });
  if (!put.ok) throw new Error(`settings/outputs: ${put.status} ${await put.text()}`);
  return audience;
}

const screenRef = (d: Rect) => ({ label: '', left: d.x, top: d.y, width: d.width, height: d.height });

type Win = {
  url: string;
  pid: number;
  fullscreen: boolean;
  bounds: Rect;
};
const windows = (app: ElectronApplication): Promise<Win[]> =>
  app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().map((w) => ({
      url: w.webContents.getURL(),
      pid: w.webContents.getOSProcessId(),
      fullscreen: w.isFullScreen(),
      bounds: w.getBounds(),
    })),
  );
const isOut = (url: string) => /\/\/out\d+\./.test(url);
const outPages = (app: ElectronApplication): Page[] => app.windows().filter((p) => isOut(p.url()));

async function login(page: Page): Promise<void> {
  const pin = page.locator('input.pin');
  const launch = page.getByRole('button', { name: /^(Launch outputs|Relaunch)$/ });
  await pin.or(launch).first().waitFor({ timeout: 30_000 });
  if (await pin.isVisible()) {
    await pin.fill(PIN);
    await page.getByRole('button', { name: 'OK' }).click();
  }
  await launch.first().waitFor({ timeout: 30_000 });
}

let hub: ChildProcess | undefined;
let app: ElectronApplication | undefined;
try {
  hub = startHub();
  await until('the hub', async () => (await fetch(`${API}/health`)).ok);

  // 1. First start: the connect form. The hub's switches differ from none, so the shell exits to restart.
  app = await launchShell();
  const form = await app.firstWindow();
  await form.locator('#hub').fill(`op.${DOMAIN}:${PORT}`);
  await form.locator('#ip').fill('127.0.0.1');
  const closed = new Promise((r) => app!.once('close', () => r(undefined)));
  await form.getByRole('button', { name: 'Connect' }).click();
  await closed;
  const saved = JSON.parse(readFileSync(join(tmp, 'profile/ordo-shell.json'), 'utf8'));
  check('connect form saves the hub and the shell restarts', saved.hub === `op.${DOMAIN}:${PORT}`, saved);

  // 2. Second start: straight to the operator the hub serves.
  app = await launchShell();
  const op = await app.firstWindow();
  const displays = await app.evaluate(({ screen }) => screen.getAllDisplays().map((d) => d.bounds));
  console.log(`${displays.length} display(s)`);
  const outs = await prepareHub(displays);
  await login(op);
  check('operator loads from a name only the shell resolves', op.url().startsWith(OP), op.url());
  const caps = await op.evaluate(() => ({
    secure: isSecureContext,
    screens: typeof (window as unknown as { getScreenDetails?: unknown }).getScreenDetails === 'function',
    hid: 'hid' in navigator,
    sw: 'serviceWorker' in navigator,
  }));
  check(
    'plain-HTTP hub is a secure context with Window Management, WebHID, service workers',
    Object.values(caps).every(Boolean),
    caps,
  );

  // 3. Launch outputs with the operator's own button.
  await op.locator('.program .pv').first().waitFor({ timeout: 30_000 });
  await op.getByRole('button', { name: 'Launch outputs' }).click();
  await until('two output windows', async () => outPages(app!).length === 2);
  await sleep(3000);
  let wins = await windows(app);
  const outWins = wins.filter((w) => isOut(w.url));
  const opWin = wins.find((w) => w.url.startsWith(OP))!;
  check(
    'each output window is natively fullscreen',
    outWins.every((w) => w.fullscreen),
    outWins.map((w) => w.bounds),
  );
  if (displays.length >= 2) {
    const at = (d: Rect) => outWins.some((w) => w.bounds.x === d.x && w.bounds.y === d.y);
    check(
      'each output is on its saved display',
      at(displays[0]!) && at(displays[1]!),
      outWins.map((w) => w.bounds),
    );
  } else console.log('SKIP  each output is on its saved display (one display here)');
  const pageStates = await Promise.all(
    outPages(app).map((p) =>
      p.evaluate(() => ({
        opener: !!window.opener,
        fullscreenElement: !!document.fullscreenElement,
        prompt: !!document.querySelector('.fs-prompt'),
        secure: isSecureContext,
        size: [innerWidth, innerHeight],
      })),
    ),
  );
  check(
    'outputs keep their opener (ADR 0003 fallback bus)',
    pageStates.every((s) => s.opener),
    pageStates,
  );
  check(
    'outputs are in page fullscreen with no "Enter full screen" prompt, without a click',
    pageStates.every((s) => s.fullscreenElement && !s.prompt),
  );
  const pids = new Set([opWin.pid, ...outWins.map((w) => w.pid)]);
  check('operator and each output run in their own renderer process', pids.size === 3, [...pids]);

  // 4. Operator reload: the handles are gone, the windows are found again by name, none is opened.
  await op.reload();
  await login(op);
  const found = await op.evaluate(
    (ids) => {
      return ids.map((id) => {
        const w = window.open('', `ordo-out-${id}`);
        if (!w) return 'blocked';
        try {
          const blank = w.location.href === 'about:blank';
          if (blank) w.close();
          return blank ? 'new blank window' : 'same-origin window';
        } catch {
          return 'existing';
        }
      });
    },
    outs.map((o) => o.id),
  );
  await sleep(500);
  wins = await windows(app);
  check(
    "after an operator reload window.open('', name) finds each output",
    found.every((f) => f === 'existing') && wins.length === 3,
    { found, windows: wins.length },
  );

  // 5. WebHID without Chrome's chooser: getDevices and a requestDevice from a click both settle.
  const hid = await op.evaluate(async () => {
    const h = (
      navigator as unknown as {
        hid: { getDevices(): Promise<unknown[]>; requestDevice(o: unknown): Promise<unknown[]> };
      }
    ).hid;
    const granted = (await h.getDevices()).length;
    (window as unknown as { __hid: Promise<unknown> }).__hid = new Promise((resolve) =>
      addEventListener(
        'pointerdown',
        () =>
          h.requestDevice({ filters: [] }).then(
            (d) => resolve(d.length),
            (e) => resolve(String(e)),
          ),
        { once: true, capture: true },
      ),
    );
    return granted;
  });
  await op.mouse.click(5, 5);
  const requested = await Promise.race([
    op.evaluate(() => (window as unknown as { __hid: Promise<unknown> }).__hid),
    sleep(5000).then(() => 'hung'),
  ]);
  check(
    'WebHID requestDevice settles without a chooser (no HID device on this machine)',
    typeof requested === 'number',
    { granted: hid, requested },
  );

  // 6. A page that is not the hub's never loads in the shell.
  const before = (await windows(app)).length;
  await op.evaluate(() => void window.open('https://example.com/', '_blank'));
  await op.evaluate(() => {
    location.href = 'https://example.com/';
  });
  await sleep(1000);
  check(
    'foreign pages are refused (window.open and navigation)',
    (await windows(app)).length === before && op.url().startsWith(OP),
    op.url(),
  );

  // 7. The operator window closes: the outputs stay.
  await op.close();
  await sleep(1500);
  wins = await windows(app);
  check(
    'outputs outlive the operator window',
    wins.length === 2 && wins.every((w) => isOut(w.url)),
    wins.map((w) => w.url.split('?')[0]),
  );
} catch (e) {
  check('smoke run completed', false, String(e));
} finally {
  await app?.close().catch(() => undefined);
  hub?.kill();
  if (existsSync(tmp)) rmSync(tmp, { recursive: true, force: true });
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length} of ${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
