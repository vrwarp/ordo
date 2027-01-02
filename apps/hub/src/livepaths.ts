/** What is the live process's to answer and what the library's, and how the hub's own processes find each other. */
import { createServer as createNetServer } from 'node:net';

/** API paths (after /api/v1) the live process answers itself; everything else under /api/v1 is proxied. */
export const LIVE_API_PATHS = new Set([
  '/auth/me',
  '/output/config',
  '/live',
  '/live/summary',
  '/live/events',
  '/live/alone',
  '/live/prepare',
  '/cache/manifest',
  '/actions',
  '/health',
  '/band/live',
  '/band/live/say',
]);
/**
 * Signing in and out (booth.ts): a locked booth opens while the library restarts. Only as they are posted: anything else
 * to these paths is the library process's "unknown", as before.
 */
export const LIVE_API_POSTS = new Set(['/auth/pin', '/auth/booth', '/auth/logout']);

/** Resolve once `port` can be bound on `host` (or after `ms`; the listen that follows then reports why). */
export async function waitForPort(port: number, host: string, ms: number): Promise<void> {
  if (!port) return;
  const deadline = Date.now() + ms;
  for (;;) {
    const free = await new Promise<boolean>((resolve) => {
      const srv = createNetServer();
      srv.once('error', () => resolve(false));
      srv.listen({ port, host, exclusive: true }, () => srv.close(() => resolve(true)));
    });
    if (free || Date.now() > deadline) return;
    await new Promise((r) => setTimeout(r, 100));
  }
}

/** Where a process of this hub that listens on `host` is reached from this machine. */
export function localUrl(host: string, port: number): string {
  const loopback = host === '0.0.0.0' || host === '::' || host === '' ? '127.0.0.1' : host;
  return `http://${loopback.includes(':') ? `[${loopback}]` : loopback}:${port}`;
}

/** The longest the proxy holds the answer to a library write for the live process to apply it. */
export const LIBRARY_APPLIED_WAIT_MS = 2500;

/** What an assistant reads before it signs in (design/52): at the root of the site, where OAuth looks for it. */
export const isAssistantMetadata = (url: string | undefined): boolean =>
  /^\/\.well-known\/oauth-(?:protected-resource|authorization-server)(?:[/?]|$)/.test(url ?? '');

/** Does a request go to the library process? */
export function proxied(
  method: string | undefined,
  url: string | undefined,
  known: (hash: string) => boolean,
): boolean {
  const u = url ?? '/';
  const q = u.indexOf('?');
  const path = q < 0 ? u : u.slice(0, q);
  if (isAssistantMetadata(path)) return true;
  if (!path.startsWith('/api/v1/')) return false;
  const sub = path.slice('/api/v1'.length);
  if (LIVE_API_PATHS.has(sub) || (method === 'POST' && LIVE_API_POSTS.has(sub))) return false;
  if (sub.startsWith('/files/') && (method === 'GET' || method === 'HEAD'))
    return !known(sub.slice('/files/'.length));
  return true;
}
