/**
 * d/svc item 11 (0.16.0 RB, `BENCH_PAGE_ON`): the hub serves the venue bench page (`GET /bench/venue`), so a venue
 * machine is measured in its own Chrome without a checkout. Operate sessions only; with the switch off there is no
 * route (the path falls to the static apps, as in 0.15.0).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import Fastify from 'fastify';
import { afterAll, describe, expect, it } from 'vitest';
import { BENCH_PAGE_MARK, BENCH_PAGE_ON, benchFonts, registerBenchPage } from '../src/benchPage.ts';
import { benchPageConfig } from '../src/config.ts';
import { EDIT_PIN, login, OPERATE_PIN, startHub, type TestHub, tempDir } from './helpers.ts';

const hubs: TestHub[] = [];
/** A GET of a page path (the client helper prefixes /api/v1) with a session's cookie. */
const page = (hub: TestHub, path: string, cookie?: string) =>
  fetch(`${hub.url}${path}`, cookie ? { headers: { cookie } } : {});
afterAll(async () => {
  for (const h of hubs) await h.cleanup();
});

describe('the bench page (BENCH_PAGE_ON)', () => {
  it('is on in 0.16.0 (owner 2026-12-21T08:24Z, after its e2e acceptance); off is a hub of its own (below)', () => {
    expect(BENCH_PAGE_ON).toBe(true);
  });

  it('the build’s hub (no override) serves the page to an operate session', async () => {
    const hub = await startHub();
    hubs.push(hub);
    const op = await login(hub.url, OPERATE_PIN);
    const res = await page(hub, '/bench/venue', op.cookie);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain(BENCH_PAGE_MARK);
    expect(hub.routes.some((r) => r.url.startsWith('/bench'))).toBe(true);
  });

  it('on: 401 without a session, 403 for an edit session, the page with the operator CSP for operate', async () => {
    const hub = await startHub({ benchPage: true });
    hubs.push(hub);
    const anon = await fetch(`${hub.url}/bench/venue`);
    expect(anon.status).toBe(401);
    const edit = await login(hub.url, EDIT_PIN);
    const er = await page(hub, '/bench/venue', edit.cookie);
    expect(er.status, await er.clone().text()).toBe(403);
    const op = await login(hub.url, OPERATE_PIN);
    const res = await page(hub, '/bench/venue', op.cookie);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/text\/html/);
    expect(res.headers.get('content-security-policy')).toMatch(/script-src 'self'/);
    const html = await res.text();
    expect(html).toContain(BENCH_PAGE_MARK);
    expect(html).toContain('src="/bench/venue.js"');
    // No script inline (the CSP allows none).
    expect(html).not.toMatch(/<script>(?!<\/script>)/);
  });

  it('off: no bench route; the path is whatever the static apps serve (not the bench page)', async () => {
    const hub = await startHub({ benchPage: false });
    hubs.push(hub);
    const op = await login(hub.url, OPERATE_PIN);
    const res = await page(hub, '/bench/venue', op.cookie);
    expect((await res.text()).includes(BENCH_PAGE_MARK)).toBe(false);
    expect(hub.routes.some((r) => r.url.startsWith('/bench'))).toBe(false);
  });

  it('deepen 2: serves the slide and GPU-venue parts and the faces the slides are drawn with', async () => {
    const dir = tempDir();
    mkdirSync(join(dir, 'bench'));
    for (const n of ['venue.js', 'slides.js', 'gpu-venue.js'])
      writeFileSync(join(dir, 'bench', n), `/* ${n} */`);
    writeFileSync(join(dir, 'r.ttf'), 'regular face');
    writeFileSync(join(dir, 'b.ttf'), 'bold face');
    const app = Fastify();
    registerBenchPage(app, join(dir, 'bench'), { regular: join(dir, 'r.ttf'), bold: join(dir, 'b.ttf') });
    const get = (url: string) => app.inject({ method: 'GET', url });
    for (const n of ['slides.js', 'gpu-venue.js']) {
      const r = await get(`/bench/${n}`);
      expect(r.statusCode).toBe(200);
      expect(r.headers['content-type']).toMatch(/javascript/);
      expect(r.body).toBe(`/* ${n} */`);
    }
    expect((await get('/bench/font/regular')).body).toBe('regular face');
    expect((await get('/bench/font/bold')).body).toBe('bold face');
    expect((await get('/bench/font/italic')).statusCode).toBe(404);
    // A hub with no face: the page skips the slide part (404); a hub not built with a part: 404.
    const bare = Fastify();
    registerBenchPage(bare, join(dir, 'none'), null);
    expect((await bare.inject({ method: 'GET', url: '/bench/font/regular' })).statusCode).toBe(404);
    expect((await bare.inject({ method: 'GET', url: '/bench/slides.js' })).statusCode).toBe(404);
    await app.close();
    await bare.close();
  });

  it('deepen 2: the faces are the first pair whose both files exist', () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'a.ttf'), 'a');
    writeFileSync(join(dir, 'b.ttf'), 'b');
    const pairs = [
      { regular: join(dir, 'a.ttf'), bold: join(dir, 'missing.ttf') },
      { regular: join(dir, 'a.ttf'), bold: join(dir, 'b.ttf') },
    ];
    expect(benchFonts(pairs)).toEqual(pairs[1]);
    expect(benchFonts(pairs.slice(0, 1))).toBeUndefined();
  });

  it('deepen 2: ORDO_BENCH_PAGE=on|off overrides the build constant for one hub; anything else leaves it', () => {
    expect(benchPageConfig('on')).toEqual({ benchPage: true });
    expect(benchPageConfig('off')).toEqual({ benchPage: false });
    expect(benchPageConfig(undefined)).toEqual({});
    expect(benchPageConfig('yes')).toEqual({});
  });
});
