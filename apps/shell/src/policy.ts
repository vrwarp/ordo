/**
 * What the shell allows, as pure functions (no Electron): which origins are the hub's, which Chromium switches a
 * hub needs, and how a `window.open` feature string is read. main.ts wires them to Electron.
 */

/** What the user saved on the connect page. */
export type ShellConfig = {
  /** The operator URL the shell loads, e.g. `https://op.venue.example` or `http://192.168.1.20:8765`. */
  hub: string;
  /** Optional: the hub's LAN address, when the hub's names do not resolve on this PC (instead of a hosts file). */
  ip?: string;
};

export type HubSite = {
  /** The operator page. */
  operator: string;
  /** Every origin the hub serves an app on: the roles of a domain, or the one origin in path mode. */
  origins: string[];
  /** The venue domain when the address was a role host (`op.<domain>`), else '' (path mode). */
  domain: string;
  host: string;
  secure: boolean;
};

// The same role labels as packages/client/src/env.ts; outputs take host indexes 0 to 6 (domain schemas).
const ROLE_LABEL = /^(op|hub|stage|out\d+)$/;
const ROLE_HOSTS = ['op', 'hub', 'stage', ...Array.from({ length: 7 }, (_, i) => `out${i}`)];
const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;

function isLoopbackName(host: string): boolean {
  return host === 'localhost' || host.endsWith('.localhost') || host === '127.0.0.1' || host === '[::1]';
}

/**
 * The address a user typed, as a URL. Without a scheme: `http` for an IP address, a loopback name, a single-label
 * name or anything with a port (a hub on the LAN), `https` otherwise (a hub behind the venue's reverse proxy).
 * Returns null when it is not an http(s) address.
 */
export function normalizeHubAddress(input: string): URL | null {
  let s = input.trim();
  if (!s) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) {
    const hostPort = s.split('/')[0] ?? '';
    const host = hostPort.replace(/:\d+$/, '');
    const lan = hostPort !== host || IPV4.test(host) || isLoopbackName(host) || !host.includes('.');
    s = `${lan ? 'http' : 'https'}://${s}`;
  }
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  if ((u.protocol !== 'http:' && u.protocol !== 'https:') || !u.hostname || u.username || u.password)
    return null;
  return u;
}

/** The hub behind a saved address, or null when the address is not usable. */
export function hubSite(hub: string): HubSite | null {
  const u = normalizeHubAddress(hub);
  if (!u) return null;
  const port = u.port ? `:${u.port}` : '';
  const labels = u.hostname.split('.');
  const role = labels.length >= 2 && ROLE_LABEL.test(labels[0] ?? '');
  const domain = role ? labels.slice(1).join('.') : '';
  const origins = domain ? ROLE_HOSTS.map((r) => `${u.protocol}//${r}.${domain}${port}`) : [u.origin];
  return {
    operator: domain ? `${u.protocol}//op.${domain}${port}/` : `${u.origin}/`,
    origins,
    domain,
    host: u.hostname,
    secure: u.protocol === 'https:',
  };
}

/** Is this URL a page of the hub? Anything else never loads inside the shell. */
export function isHubUrl(url: string, site: HubSite | null): boolean {
  if (!site) return false;
  try {
    return site.origins.includes(new URL(url).origin);
  } catch {
    return false;
  }
}

/**
 * The Chromium switches a hub needs. They only take effect at process start, so a change of hub that changes
 * them restarts the shell (main.ts).
 *
 * - A hub on plain HTTP that is not loopback gets its origins treated as secure contexts: the apps need service
 *   workers, WebHID, Window Management and WebCodecs, which Chromium only gives a secure context.
 * - With `ip`, the hub's names resolve to it inside the shell, in place of the hosts file of design/22.
 */
export function startupSwitches(cfg: ShellConfig | null): Record<string, string> {
  const site = cfg ? hubSite(cfg.hub) : null;
  if (!cfg || !site) return {};
  const out: Record<string, string> = {};
  if (!site.secure && !isLoopbackName(site.host))
    out['unsafely-treat-insecure-origin-as-secure'] = site.origins.join(',');
  const ip = cfg.ip?.trim();
  if (ip && IPV4.test(ip))
    out['host-resolver-rules'] = site.domain
      ? `MAP ${site.domain} ${ip}, MAP *.${site.domain} ${ip}`
      : `MAP ${site.host} ${ip}`;
  return out;
}

export type WindowFeatures = {
  fullscreen: boolean;
  left?: number;
  top?: number;
  width?: number;
  height?: number;
};

/** Read a `window.open` feature string (`popup,fullscreen,left=1920,top=0,width=1920,height=1080`). */
export function parseFeatures(features: string): WindowFeatures {
  const out: WindowFeatures = { fullscreen: false };
  for (const part of features.split(',')) {
    const [k, v] = part.split('=').map((s) => s.trim().toLowerCase());
    if (k === 'fullscreen')
      out.fullscreen = v === undefined || v === '' || v === 'yes' || v === '1' || v === 'true';
    else if (k === 'left' || k === 'top' || k === 'width' || k === 'height') {
      const n = Number(v);
      if (v !== undefined && v !== '' && Number.isFinite(n)) out[k] = n;
    }
  }
  return out;
}

type Rect = { x: number; y: number; width: number; height: number };

/**
 * The window of a full-screen output on display `d`. With one display it lies over Booth, so it keeps a frame: Escape
 * leaves full screen (main.ts), and then there is a small window with a title bar to move or close.
 */
export function screenWindow(d: Rect, onlyDisplay: boolean): Rect & { frame: boolean; fullscreen: true } {
  if (!onlyDisplay) return { ...pick(d), frame: false, fullscreen: true };
  const width = Math.min(960, Math.round(d.width * 0.6));
  const height = Math.round((width * 9) / 16);
  return {
    x: d.x + Math.round((d.width - width) / 2),
    y: d.y + Math.round((d.height - height) / 2),
    width,
    height,
    frame: true,
    fullscreen: true,
  };
}
const pick = ({ x, y, width, height }: Rect): Rect => ({ x, y, width, height });

/** Permissions the hub's apps use (the hub's own Permissions-Policy, design/21, still narrows them per role). */
export const HUB_PERMISSIONS: ReadonlySet<string> = new Set([
  'window-management',
  'fullscreen',
  'automatic-fullscreen',
  'hid',
  'midi',
  'midiSysex',
  'media',
  'speaker-selection',
  'screen-wake-lock',
  'clipboard-read',
  'clipboard-sanitized-write',
  'persistent-storage',
]);

/**
 * The question for a page that asks before it is left (`beforeunload`). Stay comes first and is what Enter and Escape
 * choose: in a booth, a window that stays open costs nothing.
 */
export const LEAVE_QUESTION: {
  type: 'question';
  title: string;
  message: string;
  detail: string;
  buttons: string[];
  defaultId: number;
  cancelId: number;
} = {
  type: 'question',
  title: 'ordo',
  message: 'Leave this page?',
  detail: 'A service is live here, or changes are not saved yet.',
  buttons: ['Stay', 'Leave'],
  defaultId: 0,
  cancelId: 0,
};
/** Which of its buttons lets the page go. */
export const LEAVE = 1;

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** The scheme the connect page's form submits to; main.ts catches the navigation, nothing is registered for it. */
export const CONNECT_URL = 'ordo-shell://connect';

/**
 * The shell's only page of its own: a form with no script, so the shell needs no preload and no bridge. `detail` is
 * the browser's own code for the error; `cancel` offers the way back to the hub in use (the form sends `cancel`).
 */
export function connectPage(opts: {
  hub?: string;
  ip?: string;
  error?: string;
  detail?: string;
  cancel?: boolean;
}): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Connect to a hub</title>
<style>body{font:16px system-ui,sans-serif;background:#111;color:#ddd;display:grid;place-items:center;height:100vh;margin:0}
form{width:26rem;display:grid;gap:.75rem}input{font:inherit;padding:.5rem;background:#1c1c1c;color:#eee;border:1px solid #444;border-radius:4px}
button{font:inherit;padding:.5rem;background:#2a6;color:#fff;border:0;border-radius:4px}button.back{background:#333}small{color:#999}.err{color:#f88}</style></head>
<body><form method="get" action="${CONNECT_URL}"><h1>Connect to a hub</h1>
${opts.error ? `<p class="err">${esc(opts.error)}${opts.detail ? `<br><small>${esc(opts.detail)}</small>` : ''}</p>` : ''}
<label for="hub">Hub address</label>
<input id="hub" name="hub" required autofocus placeholder="op.venue.example or 192.168.1.20:8765" value="${esc(opts.hub ?? '')}">
<label for="ip">Hub IP address <small>(optional: when the name above doesn’t resolve on this computer)</small></label>
<input id="ip" name="ip" placeholder="192.168.1.20" value="${esc(opts.ip ?? '')}">
<button type="submit">Connect</button>
${opts.cancel ? '<button type="submit" class="back" name="cancel" value="1" formnovalidate>Cancel</button>' : ''}</form></body></html>`;
}
