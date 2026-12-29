import { mkdirSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { castAppId } from '../src/config.ts';
import { appFor, cacheControlFor, securityHeaders } from '../src/static.ts';
import { startHub, type TestHub, tempDir } from './helpers.ts';

let hub: TestHub;
const apps = tempDir('ordo-apps-');

function get(path: string, host: string, headers: Record<string, string> = {}) {
  const u = new URL(hub.url);
  return new Promise<{
    status: number;
    headers: Record<string, string | string[] | undefined>;
    body: string;
  }>((resolve, reject) => {
    const req = request({ host: u.hostname, port: u.port, path, headers: { host, ...headers } }, (res) => {
      let body = '';
      res.on('data', (d) => (body += d));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

beforeAll(async () => {
  for (const name of ['operator', 'output']) {
    mkdirSync(join(apps, name, 'dist', 'assets'), { recursive: true });
    writeFileSync(join(apps, name, 'dist', 'index.html'), `<!doctype html><title>${name}</title>`);
    writeFileSync(join(apps, name, 'dist', 'assets', 'main-AbCd1234.js'), `console.log('${name}')`);
    writeFileSync(join(apps, name, 'dist', 'sw.js'), '//sw');
  }
  hub = await startHub({ appsDir: apps, domain: 'venue.example', allowedHosts: ['10.0.0.2'] });
});
afterAll(async () => {
  await hub.cleanup();
});

describe('Google Cast (design/46)', () => {
  const policy = (app: 'decks' | 'operator' | 'cast', cast?: boolean) =>
    securityHeaders(app, { https: true, host: 'h', cast })['Content-Security-Policy']!;

  it('lets in Google’s library only where it is used, and only its own folders', () => {
    expect(policy('decks')).not.toContain('gstatic');
    expect(policy('operator', true)).not.toContain('gstatic');
    expect(policy('decks', true)).toContain(' www.gstatic.com/cv/js/sender/');
    expect(policy('cast')).toMatch(/script-src 'self' https:\/\/www\.gstatic\.com\/cast\/sdk\/libs\//);
    for (const p of [policy('decks', true), policy('cast')])
      expect(p).not.toMatch(/www\.gstatic\.com\/?[ ;]/);
  });

  it('takes an application ID as Google gives it, and nothing else', () => {
    expect(castAppId(' a1b2c3d4 ')).toBe('A1B2C3D4');
    for (const v of [undefined, '', 'A1B2C3', 'A1B2C3D4; script-src *']) expect(castAppId(v)).toBeUndefined();
  });
});

describe('host routing and static apps', () => {
  it('picks the app by host label, else by path', () => {
    expect(appFor('op.venue.example', '/', 'venue.example').app).toBe('operator');
    expect(appFor('hub.venue.example:8080', '/', 'venue.example').app).toBe('operator');
    expect(appFor('out3.venue.example', '/', 'venue.example').app).toBe('output');
    expect(appFor('stage.venue.example', '/', 'venue.example').app).toBe('stage');
    // Decks: the operator's build, and the output app for a show's window, on one origin (design/31).
    expect(appFor('decks.venue.example', '/', 'venue.example').app).toBe('decks');
    expect(appFor('localhost:8080', '/decks/', 'localhost')).toMatchObject({
      app: 'decks',
      prefix: '/decks',
    });
    expect(appFor('decks.venue.example', '/output/', 'venue.example')).toMatchObject({
      app: 'output',
      prefix: '/output',
    });
    // The page of a TV (design/46): on the origin of Decks, and by path where there are no host names.
    expect(appFor('decks.venue.example', '/cast/', 'venue.example')).toMatchObject({
      app: 'cast',
      prefix: '/cast',
    });
    expect(appFor('localhost:8080', '/cast/', 'localhost').app).toBe('cast');
    expect(appFor('op.venue.example', '/cast/', 'venue.example').app).not.toBe('stage');
    expect(appFor('localhost:8080', '/output/x', 'localhost')).toMatchObject({
      app: 'output',
      prefix: '/output',
    });
    expect(appFor('out1.localhost:8080', '/', 'localhost')).toMatchObject({ app: 'output', hostMode: true });
    expect(appFor('192.168.1.5', '/stage/', 'venue.example').app).toBe('stage');
    expect(cacheControlFor('assets/main-AbCd1234.js')).toMatch(/immutable/);
    expect(cacheControlFor('index.html')).toBe('no-cache');
    expect(cacheControlFor('sw.js')).toBe('no-cache');
  });

  it('lets only the output app lie in a frame, and only of its own address', async () => {
    const framing = async (path: string, host: string) => {
      const { headers } = await get(path, host);
      return [
        /frame-ancestors [^;]+/.exec(String(headers['content-security-policy']))?.[0],
        headers['x-frame-options'],
      ];
    };
    // Where Decks shows its slides: beside it on the bare domain, on a subdomain, on an address without a name.
    for (const host of ['venue.example', 'decks.venue.example', '10.0.0.2'])
      expect(await framing('/output/', host)).toEqual(["frame-ancestors 'self'", 'SAMEORIGIN']);
    for (const [path, host] of [
      ['/', 'venue.example'],
      ['/decks/', 'venue.example'],
      ['/', 'decks.venue.example'],
      ['/', 'op.venue.example'],
      ['/output/', 'op.venue.example'],
      ['/', 'stage.venue.example'],
    ] as const)
      expect(await framing(path, host)).toEqual(["frame-ancestors 'none'", 'DENY']);
  });

  it('serves each origin its app with SPA fallback, placeholders and per-role headers', async () => {
    const op = await get('/', 'op.venue.example');
    expect(op.body).toContain('<title>operator');
    expect(op.headers['cross-origin-opener-policy']).toBe('same-origin-allow-popups');
    expect(op.headers['origin-agent-cluster']).toBe('?1');
    expect(op.headers['permissions-policy']).toMatch(/hid=\(self\).*midi=\(self\)/);
    expect(op.headers['content-security-policy']).toMatch(/worker-src 'self' blob:/);
    expect(op.headers['content-security-policy']).toMatch(/frame-ancestors 'none'/);
    expect(op.headers['cache-control']).toBe('no-cache');

    const out = await get('/', 'out2.venue.example');
    expect(out.body).toContain('<title>output');
    expect(out.headers['cross-origin-opener-policy']).toBeUndefined();
    expect(out.headers['permissions-policy']).toMatch(/screen-wake-lock=\(self\)/);
    expect(op.headers['x-frame-options']).toBe('DENY');
    expect(out.headers['content-security-policy']).toMatch(/frame-ancestors 'self'$/);
    expect(out.headers['x-frame-options']).toBe('SAMEORIGIN');
    const asset = await get('/assets/main-AbCd1234.js', 'out2.venue.example');
    expect(asset.body).toContain("'output'");
    expect(asset.headers['cache-control']).toMatch(/immutable/);
    expect(asset.headers['content-type']).toMatch(/javascript/);

    const deep = await get('/library/songs', 'op.venue.example', { accept: 'text/html' });
    expect(deep.status).toBe(200);
    expect(deep.body).toContain('<title>operator');
    expect((await get('/assets/missing.js', 'op.venue.example')).status).toBe(404);
    expect((await get('/../../etc/passwd', 'op.venue.example')).body).not.toContain('root:');
    expect((await get('/%2e%2e/%2e%2e/etc/hostname', 'op.venue.example')).body).toContain('<title>operator');

    // A person at a wrong address reads a page; a request that is no page load gets the API's error.
    const lost = await get('/a%2f..%2f..%2fx', 'op.venue.example', { accept: 'text/html' });
    expect(lost.status).toBe(404);
    expect(lost.body).toContain('<h1>This page does not exist</h1>');
    expect(JSON.parse((await get('/a%2f..%2f..%2fx', 'op.venue.example')).body).error.code).toBe('not_found');
    const other = await get('/', 'evil<b>.example', { accept: 'text/html' });
    expect(other.status).toBe(421);
    expect(other.body).toContain('This hub does not answer at');
    expect(other.body).not.toContain('evil<b>');

    const stage = await get('/', 'stage.venue.example');
    expect(stage.body).toMatch(/has not been built/);

    // Path mode on other allowed hosts (loopback, or an extra from ORDO_ALLOWED_HOSTS).
    expect((await get('/output', '127.0.0.1:8080')).status).toBe(301);
    expect((await get('/output', '10.0.0.2:8080')).status).toBe(301);
    expect((await get('/output/', '10.0.0.2:8080')).body).toContain('<title>output');
    expect((await get('/output/sw.js', '10.0.0.2:8080')).headers['cache-control']).toBe('no-cache');

    const api = await get('/api/v1/health', 'out1.venue.example');
    expect(api.headers['origin-agent-cluster']).toBe('?1');
    expect(api.headers['x-content-type-options']).toBe('nosniff');
    expect(JSON.parse(api.body)).toMatchObject({ ok: true });
  });
});
