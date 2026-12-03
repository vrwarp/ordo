/**
 * The e2e seeding helper for pictures (e2e/prerender-seed.ts, B1 Track D step 3) against a real hub started here: it
 * finds the hub's key, PUTs pictures of exactly the asked size through the route, and hands back a refusal (paused during
 * a service, an unknown key) instead of throwing. The adapter gives it the `get`/`put` of Playwright's API context over
 * this file's `fetch` client.
 */
import { newId, type Presentation } from '@ordo/domain';
import { afterEach, describe, expect, it } from 'vitest';
import {
  heightOf,
  keyOf,
  listedKeys,
  picturePng,
  type SeedApi,
  type SeedResponse,
  seedBothSizes,
  seedPicture,
} from '../../../e2e/prerender-seed.ts';
import { prerenderConfig } from '../src/config.ts';
import { type Client, EDIT_PIN, login, OPERATE_PIN, startHub, type TestHub } from './helpers.ts';
import { bigSlide, fullOf, presentationOf, uploadSlideFile } from './prerender-helpers.ts';

let hub: TestHub | undefined;
afterEach(async () => {
  await hub?.cleanup();
  hub = undefined;
});

const wrap = (r: Response): SeedResponse => {
  let body: Promise<string> | undefined;
  const text = () => (body ??= r.text());
  return { status: () => r.status, text, json: async () => JSON.parse(await text()) };
};
const apiOf = (c: Client): SeedApi => ({
  get: async (url) => wrap(await c.fetch(`/${url}`)),
  put: async (url, o) =>
    wrap(await c.fetch(`/${url}`, { method: 'PUT', headers: o.headers, body: new Uint8Array(o.data) })),
});

async function setup() {
  hub = await startHub({ prerender: prerenderConfig('on') });
  const ed = await login(hub.url, EDIT_PIN);
  const op = await login(hub.url, OPERATE_PIN);
  const add = async (id: string, title: string) => {
    const f = fullOf(bigSlide(id, 300, title));
    await uploadSlideFile(ed, f.pages);
    return await ed.json<Presentation>('/presentations', {
      method: 'POST',
      json: presentationOf([f.standIn], title),
    });
  };
  return { ed, op, api: apiOf(ed), add };
}

describe('the pictures seeding helper of the e2e suite', () => {
  it('makes a PNG of exactly the size asked, 16:9, and the same bytes again for the same size and colour', () => {
    const png = picturePng(1920, heightOf(1920));
    expect(png.readUInt32BE(16)).toBe(1920);
    expect(png.readUInt32BE(20)).toBe(1080);
    expect(heightOf(3840)).toBe(2160);
    expect(picturePng(1920, 1080)).toBe(png);
    expect(picturePng(1920, 1080, [1, 2, 3]).equals(png)).toBe(false);
    // noise makes a file of a real picture's size: about 0.35 of the rows gives about 2 MB at 1920
    const noisy = picturePng(1920, 1080, undefined, 0.35);
    expect(noisy.length).toBeGreaterThan(1_500_000);
    expect(noisy.length).toBeLessThan(3_000_000);
    expect(png.length).toBeLessThan(100_000);
  });

  it("seeds both sizes under the hub's own key, and the listing shows them", async () => {
    const { api, add } = await setup();
    const p = await add('big', 'One');
    const key = await keyOf(api, p.id, 'big');
    const s = await seedBothSizes(api, p.id);
    expect(s.key).toBe(key);
    expect(s.files[1920]).toMatch(/^[0-9a-f]{64}$/);
    expect(s.files[3840]).toMatch(/^[0-9a-f]{64}$/);
    expect((await listedKeys(api, p.id)).find((k) => k.key === key)?.sizes.sort()).toEqual([1920, 3840]);
  });

  it('during a service: the live key is accepted, another presentation key is refused as paused, an unknown key as unknown', async () => {
    const { ed, op, api, add } = await setup();
    const live = await add('big', 'Live');
    const other = await add('other', 'Other');
    const pl = await ed.json<{ id: string }>('/playlists', {
      method: 'POST',
      json: { name: 'S', items: [{ id: newId(), kind: 'presentation', presentationId: live.id }] },
    });
    await op.json('/live/events', { method: 'POST', json: { k: 'goLive', playlistId: pl.id } });
    expect((await seedPicture(api, live.id, { size: 1920 })).ok).toBe(true);
    const paused = await seedPicture(api, other.id, { size: 1920 });
    expect(paused).toMatchObject({ ok: false, status: 503, code: 'paused_during_service' });
    await op.json('/live/events', { method: 'POST', json: { k: 'endService', at: Date.now() } });
    expect((await seedPicture(api, other.id, { size: 1920 })).ok).toBe(true);
    const unknown = await seedPicture(api, other.id, { size: 1920, key: 'e'.repeat(64) });
    expect(unknown).toMatchObject({ ok: false, status: 409, code: 'unknown_key' });
  });
});
