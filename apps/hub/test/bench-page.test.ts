/**
 * d/svc item 11 (0.16.0 RB, `BENCH_PAGE_ON`): the hub serves the venue bench page (`GET /bench/venue`), so a venue
 * machine is measured in its own Chrome without a checkout. Operate sessions only; with the switch off there is no
 * route (the path falls to the static apps, as in 0.15.0).
 */
import { afterAll, describe, expect, it } from 'vitest';
import { BENCH_PAGE_MARK, BENCH_PAGE_ON } from '../src/benchPage.ts';
import { EDIT_PIN, login, OPERATE_PIN, startHub, type TestHub } from './helpers.ts';

const hubs: TestHub[] = [];
/** A GET of a page path (the client helper prefixes /api/v1) with a session's cookie. */
const page = (hub: TestHub, path: string, cookie?: string) =>
  fetch(`${hub.url}${path}`, cookie ? { headers: { cookie } } : {});
afterAll(async () => {
  for (const h of hubs) await h.cleanup();
});

describe('the bench page (BENCH_PAGE_ON)', () => {
  it('is off in this build until its e2e acceptance', () => {
    expect(BENCH_PAGE_ON).toBe(false);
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
});
