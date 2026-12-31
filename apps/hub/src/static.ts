import { stat } from 'node:fs/promises';
import { join, normalize, sep } from 'node:path';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { notFound } from './errors.ts';
import { sendFile } from './send.ts';

export type AppName = 'operator' | 'output' | 'stage' | 'decks' | 'band' | 'cast';

/** Which app a request is for: by host label under the venue domain, else by path prefix. */
export function appFor(
  hostHeader: string | undefined,
  path: string,
  domain: string,
): { app: AppName; prefix: string; hostMode: boolean } {
  const hostname = (hostHeader ?? '')
    .toLowerCase()
    .replace(/:\d+$/, '')
    .replace(/^\[|\]$/g, '');
  // The band's page is at Booth's address, so that one sign-in is for both (design/44 §1).
  const inBand = path === '/band' || path.startsWith('/band/');
  if (domain && hostname.endsWith(`.${domain}`)) {
    const label = hostname.slice(0, -domain.length - 1);
    if ((label === 'op' || label === 'hub') && inBand)
      return { app: 'band', prefix: '/band', hostMode: false };
    if (label === 'op' || label === 'hub') return { app: 'operator', prefix: '', hostMode: true };
    // The page a TV opens (design/46), on the origin of Decks: its pass and its files are of this host.
    if (label === 'decks' && (path === '/cast' || path.startsWith('/cast/')))
      return { app: 'cast', prefix: '/cast', hostMode: true };
    // Decks (design/31): the operator's build, and the output app for the audience window of a show, on one origin.
    if (label === 'decks' && path !== '/output' && !path.startsWith('/output/'))
      return { app: 'decks', prefix: '', hostMode: true };
    if (/^out\d+$/.test(label)) return { app: 'output', prefix: '', hostMode: true };
    if (label === 'stage') return { app: 'stage', prefix: '', hostMode: true };
  }
  if (path === '/output' || path.startsWith('/output/'))
    return { app: 'output', prefix: '/output', hostMode: false };
  if (path === '/cast' || path.startsWith('/cast/')) return { app: 'cast', prefix: '/cast', hostMode: false };
  if (path === '/stage' || path.startsWith('/stage/'))
    return { app: 'stage', prefix: '/stage', hostMode: false };
  if (inBand) return { app: 'band', prefix: '/band', hostMode: false };
  if (path === '/decks' || path.startsWith('/decks/'))
    return { app: 'decks', prefix: '/decks', hostMode: false };
  return { app: 'operator', prefix: '', hostMode: false };
}

/** The page an app's navigations get: Decks is a second page of the operator's build (design/31 §2). */
const pageOf = (app: AppName) => (app === 'decks' ? 'decks.html' : 'index.html');

const HASHED =
  /[-.][A-Za-z0-9_-]{8,}\.(?:js|mjs|css|woff2?|ttf|otf|png|jpe?g|svg|webp|wasm|gif|avif|json|map)$/;
const NO_CACHE = /(?:^|\/)(?:index\.html|sw\.js|service-worker\.js|manifest\.webmanifest|registerSW\.js)$/;

export function cacheControlFor(rel: string): string {
  if (NO_CACHE.test(rel) || rel.endsWith('.html')) return 'no-cache';
  if (rel.startsWith('assets/') || HASHED.test(rel)) return 'public, max-age=31536000, immutable';
  return 'no-cache';
}

/** Only the folders of the Cast libraries: the rest of gstatic.com holds scripts that would let a policy be got around. */
const CAST_RECEIVER = 'https://www.gstatic.com/cast/sdk/libs/';
/** Without a scheme, which is the page's own or better: the library loads its parts over what the page came by. */
const CAST_SENDER =
  'www.gstatic.com/cv/js/sender/ www.gstatic.com/eureka/clank/ www.gstatic.com/cast/sdk/libs/sender/';

/**
 * Google Drive's picker (design/48): the loader and the folder its parts come from, not the host, which serves far more.
 * The picker itself is a page of Google's in a frame, and a chosen file is fetched from Drive's files and nowhere else.
 */
const DRIVE_SCRIPTS =
  'https://apis.google.com/js/ https://apis.google.com/_/scs/ https://accounts.google.com/gsi/client';
const DRIVE_FILES = 'https://www.googleapis.com/drive/v3/files/';
const DRIVE_FRAME = 'https://docs.google.com';

/** Security headers per design/21, by the app being served. */
export function securityHeaders(
  app: AppName | 'api',
  opts: { https: boolean; host: string; cast?: boolean; drive?: boolean },
): Record<string, string> {
  const h: Record<string, string> = {
    'Origin-Agent-Cluster': '?1',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-site',
  };
  if (opts.https) h['Strict-Transport-Security'] = 'max-age=31536000';
  if (app === 'api') {
    // An API response opened as a page (a stored file's link, an error) is a sandboxed document with an
    // opaque origin that may load nothing: an uploaded SVG's script never runs with the viewer's session
    // (review 2026-11-13 R4). Pictures, video, fonts and fetch() that use these responses are unaffected:
    // a CSP applies only to the document it arrives with.
    h['Content-Security-Policy'] = "default-src 'none'; sandbox";
    return h;
  }
  const host = opts.host;
  const ws = host ? ` ws://${host} wss://${host}` : '';
  h['Content-Security-Policy'] = [
    "default-src 'self'",
    "script-src 'self' 'wasm-unsafe-eval'",
    "style-src 'self' 'unsafe-inline'",
    `connect-src 'self'${ws}`,
    "img-src 'self' blob: data:",
    "media-src 'self' blob:",
    "font-src 'self' blob: data:",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
  h['X-Frame-Options'] = 'DENY';
  if (opts.drive && (app === 'decks' || app === 'operator')) {
    h['Content-Security-Policy'] = h['Content-Security-Policy']!.replace(
      "script-src 'self'",
      `script-src 'self' ${DRIVE_SCRIPTS}`,
    )
      .replace("connect-src 'self'", `connect-src 'self' ${DRIVE_FILES}`)
      .replace("object-src 'none'", `frame-src 'self' ${DRIVE_FRAME}; object-src 'none'`);
    // Google checks which site the picker's key is used on. It is told the site's address, never the page's.
    h['Referrer-Policy'] = 'strict-origin-when-cross-origin';
  }
  if (app === 'cast') {
    // Google's receiver library, which may not be served from anywhere else, and its socket to the TV it runs on.
    h['Content-Security-Policy'] = h['Content-Security-Policy']!.replace(
      "script-src 'self' 'wasm-unsafe-eval'",
      `script-src 'self' ${CAST_RECEIVER}`,
    ).replace("connect-src 'self'", "connect-src 'self' ws://localhost:*");
    h['Permissions-Policy'] =
      'autoplay=(self), microphone=(), camera=(), geolocation=(), payment=(), usb=(), hid=(), midi=()';
  } else if (app === 'decks') {
    // Google's sender library, only on a hub that has a Cast application (design/46).
    if (opts.cast)
      h['Content-Security-Policy'] = h['Content-Security-Policy']!.replace(
        "script-src 'self'",
        `script-src 'self' ${CAST_SENDER}`,
      );
    // The operator's, without the control surfaces.
    h['Cross-Origin-Opener-Policy'] = 'same-origin-allow-popups';
    h['Permissions-Policy'] =
      'window-management=(self), fullscreen=(self), microphone=(), hid=(), midi=(), camera=(), geolocation=(), payment=(), usb=()';
  } else if (app === 'operator') {
    h['Cross-Origin-Opener-Policy'] = 'same-origin-allow-popups';
    h['Permissions-Policy'] =
      'hid=(self), midi=(self), window-management=(self), fullscreen=(self), microphone=(self), speaker-selection=(self), camera=(self), geolocation=(), payment=(), usb=()';
  } else if (app === 'output') {
    // Decks lays a show over its own page (services/show.ts `fillScreen`): this page in a frame, of its own origin only.
    h['Content-Security-Policy'] = h['Content-Security-Policy']!.replace(
      "frame-ancestors 'none'",
      "frame-ancestors 'self'",
    );
    h['X-Frame-Options'] = 'SAMEORIGIN';
    // No COOP on outputs: the opener handle is the fallback bus (ADR 0003).
    // O46 (Q167): cross-origin isolated without COOP, so the output's workers share the GO counter
    // (apps/output, packages/renderer/src/go-counter.ts); the opener is kept. Credentialless: a cross-origin
    // subresource without CORP still loads (without cookies). A browser without the header just is not isolated.
    h['Document-Isolation-Policy'] = 'isolate-and-credentialless';
    h['Permissions-Policy'] =
      'fullscreen=(self), screen-wake-lock=(self), window-management=(self), autoplay=(self), speaker-selection=(self), microphone=(self), camera=(), geolocation=(), payment=(), usb=(), hid=(), midi=()';
  } else {
    // The camera reads the code that introduces an iPad and the booth to each other without a hub (design/42 step 12);
    // the microphone hears it when it is said by sound.
    h['Permissions-Policy'] =
      'screen-wake-lock=(self), fullscreen=(self), camera=(self), microphone=(self), geolocation=(), payment=(), usb=(), hid=(), midi=()';
  }
  return h;
}

function page(title: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style>body{font:16px system-ui,sans-serif;background:#111;color:#ddd;display:grid;place-items:center;height:100vh;margin:0}main{max-width:32rem;padding:1rem}h1{font-size:1.5rem}code,a{color:#9cf}</style></head>
<body><main><h1>${title}</h1>${body}</main></body></html>`;
}

/** What a browser gets for an address the hub refuses, in place of the API's JSON (http.ts). */
export function errorPage(err: { status: number; message: string }): string {
  if (err.status === 404) return page('This page does not exist', '<p><a href="/">Open ordo</a></p>');
  return page(
    err.message.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`),
    '',
  );
}

function placeholder(app: AppName): string {
  return page(
    `ordo ${app}`,
    `<p>The ${app} app has not been built. Run <code>pnpm build</code> (or <code>pnpm --filter @ordo/${app} build</code>) and reload.</p><p>The hub API is running at <code>/api/v1</code>.</p>`,
  );
}

export class StaticApps {
  private appsDir: string;
  private domain: string;
  constructor(appsDir: string, domain: string) {
    this.appsDir = appsDir;
    this.domain = domain;
  }

  distOf(app: AppName): string {
    return join(this.appsDir, app === 'decks' ? 'operator' : app, 'dist');
  }

  async serve(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const url = new URL(req.url, 'http://x');
    const path = url.pathname;
    // req.host honours X-Forwarded-Host from a trusted proxy (hub.ts verifies it against the allow-list).
    const { app, prefix } = appFor(req.host, path, this.domain);
    if (prefix && path === prefix) return reply.redirect(`${prefix}/${url.search}`, 301);
    let rel: string;
    try {
      rel = decodeURIComponent(path.slice(prefix.length)).replace(/^\/+/, '');
    } catch {
      throw notFound();
    }
    const dist = this.distOf(app);
    const page = pageOf(app);
    const distOk = await stat(join(dist, page)).then(
      (s) => s.isFile(),
      () => false,
    );
    if (!distOk) {
      reply.header('Cache-Control', 'no-cache');
      return reply.type('text/html; charset=utf-8').send(placeholder(app));
    }
    const norm = normalize(rel);
    if (norm.startsWith('..') || norm.includes(`${sep}..${sep}`) || norm.includes('\0')) throw notFound();
    const candidate = rel === '' || rel.endsWith('/') ? join(dist, norm, page) : join(dist, norm);
    const st = await stat(candidate).catch(() => undefined);
    if (st?.isFile()) return sendFile(req, reply, candidate, { cacheControl: cacheControlFor(norm) });
    if (st?.isDirectory()) {
      const idx = join(candidate, 'index.html');
      if (
        await stat(idx).then(
          (s) => s.isFile(),
          () => false,
        )
      )
        return sendFile(req, reply, idx, { cacheControl: 'no-cache' });
    }
    // SPA fallback for navigations; real 404s for missing assets.
    const hasExt = /\.[a-z0-9]{1,8}$/i.test(norm);
    const wantsHtml = (req.headers.accept ?? '').includes('text/html');
    if (!hasExt || wantsHtml) return sendFile(req, reply, join(dist, page), { cacheControl: 'no-cache' });
    throw notFound();
  }
}
