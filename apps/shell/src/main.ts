/**
 * ordo shell: a minimal Electron wrapper around the apps a hub serves. It asks for a hub once, then loads the
 * operator from it; the hub keeps serving the current client, so the shell holds no app code and gives pages no
 * bridge (no preload, no IPC). Everything here is main-process policy:
 *
 * - `window.open` from a hub page with the `fullscreen` feature (lib/screens.ts windowFeatures) opens a
 *   frameless fullscreen window on the display it names, with the opener kept (ADR 0003); with one display it has a
 *   frame, and Escape leaves full screen, because it lies over Booth;
 * - the hub's origins get the permissions the venue PC sets by Chrome policy in design/22 (Window Management,
 *   HID, MIDI, fullscreen without a gesture, autoplay with sound, pop-ups), and nothing else loads;
 * - a page that asks before it is left (Booth with a service live, or with work unsaved) gets the question Chrome
 *   would show.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  app,
  BrowserWindow,
  type BrowserWindowConstructorOptions,
  dialog,
  Menu,
  screen,
  session,
  shell,
  type WebContents,
  type WindowOpenHandlerResponse,
} from 'electron';
import {
  CONNECT_URL,
  connectPage,
  HUB_PERMISSIONS,
  type HubSite,
  hubSite,
  isHubUrl,
  LEAVE,
  LEAVE_QUESTION,
  parseFeatures,
  screenWindow,
  type ShellConfig,
  startupSwitches,
} from './policy.ts';

// ORDO_SHELL_DATA: a profile of its own (the smoke test, or two shells on one PC).
if (process.env.ORDO_SHELL_DATA) app.setPath('userData', process.env.ORDO_SHELL_DATA);
const configFile = () => join(app.getPath('userData'), 'ordo-shell.json');

function readConfig(): ShellConfig | null {
  try {
    const c = JSON.parse(readFileSync(configFile(), 'utf8')) as Partial<ShellConfig>;
    return typeof c.hub === 'string' && hubSite(c.hub) ? { hub: c.hub, ip: c.ip || undefined } : null;
  } catch {
    return null;
  }
}

function writeConfig(c: ShellConfig): void {
  mkdirSync(app.getPath('userData'), { recursive: true });
  writeFileSync(configFile(), JSON.stringify(c, null, 2));
}

let config = readConfig();
let site: HubSite | null = config ? hubSite(config.hub) : null;
let mainWin: BrowserWindow | null = null;

// Chromium switches: only read at process start, so they come from the saved hub (a new hub restarts the shell).
const applied = startupSwitches(config);
for (const [k, v] of Object.entries(applied)) app.commandLine.appendSwitch(k, v);
// What design/22 sets by policy or flag on the venue PC: sound without a click, and windows that keep drawing
// when covered (an output behind another window must not drop frames).
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');

const WEB_PREFS = {
  sandbox: true,
  contextIsolation: true,
  nodeIntegration: false,
  backgroundThrottling: false,
} as const;

function showConnect(opts: { error?: string; detail?: string; cancel?: boolean } = {}): void {
  if (!mainWin) return;
  const html = connectPage({ hub: config?.hub, ip: config?.ip, ...opts });
  void mainWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
}

function connect(hub: string, ip: string): void {
  const next: ShellConfig = { hub: hub.trim(), ip: ip.trim() || undefined };
  const nextSite = hubSite(next.hub);
  if (!nextSite) {
    config = next;
    showConnect({
      error: 'That’s not a hub address. Use a name or an IP address, with a port if the hub has one.',
      cancel: !!site,
    });
    return;
  }
  writeConfig(next);
  config = next;
  if (JSON.stringify(startupSwitches(next)) !== JSON.stringify(applied)) {
    // ORDO_SHELL_RELAUNCH=exit (the smoke test): leave the restart to whoever started the shell.
    if (process.env.ORDO_SHELL_RELAUNCH !== 'exit') app.relaunch();
    app.exit(0);
    return;
  }
  site = nextSite;
  void mainWin?.loadURL(site.operator);
}

function createMain(): void {
  mainWin = new BrowserWindow({
    width: 1440,
    height: 900,
    title: 'ordo',
    backgroundColor: '#111111',
    autoHideMenuBar: true,
    webPreferences: WEB_PREFS,
  });
  const win = mainWin;
  win.on('closed', () => {
    if (mainWin === win) mainWin = null;
  });
  win.webContents.on('did-fail-load', (_e, code, description, url, isMainFrame) => {
    // -3 is ERR_ABORTED (a navigation replaced by another). A hub that cannot be reached brings the form back.
    if (isMainFrame && code !== -3 && isHubUrl(url, site))
      showConnect({
        error: `Couldn’t reach ${new URL(url).origin}. Check the address and make sure the hub is running.`,
        detail: description,
      });
  });
  if (site) void win.loadURL(site.operator);
  else showConnect();
}

/** Where a `window.open` from a hub page goes. */
function openHandler(details: { url: string; features: string }): WindowOpenHandlerResponse {
  // `window.open('', name)` (Relaunch looking for a window by name, services/outputs.ts reacquire) and the
  // pop-up test of Setup open about:blank.
  const blank = details.url === '' || details.url === 'about:blank';
  if (!blank && !isHubUrl(details.url, site)) {
    if (/^https?:/i.test(details.url)) void shell.openExternal(details.url);
    return { action: 'deny' };
  }
  const f = parseFeatures(details.features);
  const options: BrowserWindowConstructorOptions = {
    autoHideMenuBar: true,
    backgroundColor: '#000000',
    webPreferences: WEB_PREFS,
  };
  if (f.left !== undefined) options.x = f.left;
  if (f.top !== undefined) options.y = f.top;
  if (f.width !== undefined) options.width = f.width;
  if (f.height !== undefined) options.height = f.height;
  if (f.fullscreen) {
    // The display under the middle of the rectangle the operator asked for (a screen of getScreenDetails).
    const d = screen.getDisplayNearestPoint({
      x: Math.round((f.left ?? 0) + (f.width ?? 0) / 2),
      y: Math.round((f.top ?? 0) + (f.height ?? 0) / 2),
    });
    Object.assign(options, screenWindow(d.bounds, screen.getAllDisplays().length === 1));
  }
  // outlivesOpener: an output keeps running when the operator window closes or crashes, as in Chrome.
  return { action: 'allow', outlivesOpener: true, overrideBrowserWindowOptions: options };
}

function guardNavigation(wc: WebContents, e: { preventDefault(): void }, url: string): void {
  if (url.startsWith(CONNECT_URL)) {
    e.preventDefault();
    // Only the shell's own form may name a hub, never a page a hub served.
    if (wc === mainWin?.webContents && wc.getURL().startsWith('data:')) {
      const q = new URL(url).searchParams;
      if (q.get('cancel') && site) {
        config = readConfig();
        void mainWin.loadURL(site.operator);
      } else connect(q.get('hub') ?? '', q.get('ip') ?? '');
    }
    return;
  }
  if (isHubUrl(url, site)) return;
  e.preventDefault();
  if (/^https?:/i.test(url)) void shell.openExternal(url);
}

/**
 * A page asked not to be left (`beforeunload`: Booth while a service is live, or with work unsaved). Chrome asks
 * the person; Electron has no question of its own and would keep the window open without a word, whether it was
 * closed, reloaded or sent to another hub. The shell cannot know which of the two the page means, so it names both.
 */
function askBeforeLeaving(wc: WebContents, e: { preventDefault(): void }): void {
  const win = BrowserWindow.fromWebContents(wc);
  const choice = win
    ? dialog.showMessageBoxSync(win, LEAVE_QUESTION)
    : dialog.showMessageBoxSync(LEAVE_QUESTION);
  // Preventing this event is what lets the page go.
  if (choice === LEAVE) e.preventDefault();
}

/** Windows opened small ("Small windows"): their page may not put itself in full screen, only a click there may. */
const small = new WeakSet<WebContents>();

/** When a window last left full screen. */
const leftFull = new WeakMap<BrowserWindow, number>();
app.on('browser-window-created', (_e, win) => {
  win.on('leave-full-screen', () => leftFull.set(win, Date.now()));
});

app.on('web-contents-created', (_e, wc) => {
  wc.setWindowOpenHandler(openHandler);
  wc.on('did-create-window', (win, { options }) => {
    if (!options.fullscreen) small.add(win.webContents);
    // Escape ends the page's full screen; on the only display the window has to leave it too (policy.ts screenWindow).
    else if (options.frame)
      win.webContents.on('leave-html-full-screen', () => {
        if (!win.isDestroyed()) win.setFullScreen(false);
      });
  });
  wc.on('will-navigate', (e, url) => guardNavigation(wc, e, url));
  wc.on('will-redirect', (e, url) => guardNavigation(wc, e, url));
  wc.on('will-attach-webview', (e) => e.preventDefault());
  wc.on('will-prevent-unload', (e) => askBeforeLeaving(wc, e));
  // A renderer that died (out of memory, a GPU fault) comes back by itself; Chrome would show "Aw, Snap!".
  wc.on('render-process-gone', (_ev, d) => {
    if (d.reason === 'clean-exit') return;
    const win = BrowserWindow.fromWebContents(wc);
    // A page that held the full screen takes the window's with it, just before this or after: a screen is given it back.
    const full = !!win && (win.isFullScreen() || Date.now() - (leftFull.get(win) ?? 0) < 1000);
    const fill = () => {
      if (full && !win.isDestroyed() && !win.isFullScreen()) win.setFullScreen(true);
    };
    if (full) wc.once('did-finish-load', fill);
    setTimeout(() => {
      if (wc.isDestroyed()) return;
      fill();
      wc.reload();
    }, 1000);
  });
});

function installPermissions(): void {
  const ses = session.defaultSession;
  const originOk = (origin: string) => !!site && site.origins.includes(origin.replace(/\/$/, ''));
  ses.setPermissionCheckHandler(
    (wc, permission, origin) =>
      HUB_PERMISSIONS.has(permission) &&
      originOk(origin) &&
      !((permission as string) === 'automatic-fullscreen' && wc && small.has(wc)),
  );
  ses.setPermissionRequestHandler((_wc, permission, done, details) =>
    done(HUB_PERMISSIONS.has(permission) && isHubUrl(details.requestingUrl, site)),
  );
  // WebHID (the Stream Deck, design/19): the hub's pages may use any HID device. Chrome's chooser has no
  // counterpart here, so requestDevice() gets the first device that matches the page's filters.
  ses.setDevicePermissionHandler((d) => d.deviceType === 'hid' && originOk(d.origin));
  ses.on('select-hid-device', (e, details, done) => {
    e.preventDefault();
    done(details.deviceList[0]?.deviceId);
  });
}

function installMenu(): void {
  // No accelerator may take a key from the operator (Ctrl+R during a service): the menu is hidden until Alt.
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: 'ordo',
        submenu: [
          { label: 'Change hub…', click: () => (mainWin ? showConnect({ cancel: !!site }) : createMain()) },
          {
            label: 'Reload this window',
            click: (_i, w) => (w as BrowserWindow | undefined)?.webContents.reload(),
          },
          {
            label: 'Developer tools',
            accelerator: 'CmdOrCtrl+Shift+I',
            click: (_i, w) => (w as BrowserWindow | undefined)?.webContents.toggleDevTools(),
          },
          { type: 'separator' },
          { role: 'quit' },
        ],
      },
    ]),
  );
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    if (!mainWin) createMain();
    else {
      if (mainWin.isMinimized()) mainWin.restore();
      mainWin.focus();
    }
  });
  app.on('window-all-closed', () => app.quit());
  void app.whenReady().then(() => {
    if (!existsSync(app.getPath('userData'))) mkdirSync(app.getPath('userData'), { recursive: true });
    installPermissions();
    installMenu();
    createMain();
  });
}
