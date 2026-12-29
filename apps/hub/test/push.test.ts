/** Notifications for "ready" and "Tell the band" (prd/16 NEWS-5), to a push service that reads them as a browser does. */
import { newId, type Playlist } from '@ordo/domain';
import { afterEach, describe, expect, it } from 'vitest';
import { startPretendPush } from '../../../e2e/pushservice.ts';
import { mayPushTo } from '../src/push.ts';
import { accountsHub, addPerson } from './accounts-helpers.ts';

const until = async (f: () => boolean) => {
  for (let i = 0; i < 300 && !f(); i++) await new Promise((r) => setTimeout(r, 10));
};

describe('notifications', () => {
  const ends: (() => unknown)[] = [];
  afterEach(async () => {
    for (const e of ends.splice(0).reverse()) await e();
  });

  it('go to the services of browsers and nowhere else', () => {
    for (const ok of [
      'https://web.push.apple.com/abc',
      'https://fcm.googleapis.com/fcm/send/x',
      'https://updates.push.services.mozilla.com/wpush/v2/x',
    ])
      expect(mayPushTo(ok), ok).toBe(true);
    for (const no of [
      'http://web.push.apple.com/abc',
      'https://web.push.apple.com:8443/abc',
      'https://apple.com/',
      'https://push.apple.com.example.org/',
      'https://192.168.1.1/',
      'http://localhost:8080/api',
    ])
      expect(mayPushTo(no), no).toBe(false);
  });

  it('come once for "ready" and once for what was told later, until they are not wanted', async () => {
    const service = await startPretendPush();
    ends.push(service.close);
    const h = await accountsHub({ pushTest: service.url });
    ends.push(() => h.close());
    const leah = addPerson(h, { name: 'Leah', booth: 'view', app: 'booth' });
    const grace = addPerson(h, { name: 'Grace', booth: 'prepare', app: 'booth' });
    expect((await leah.json<{ key: string }>('/band/push')).key).toMatch(/^[\w-]{87}$/);
    const put = (sub: object | null) =>
      leah.fetch('/band/push', { method: 'POST', json: { device: 'ipad', sub } });
    expect((await put({ ...service.sub, endpoint: 'https://192.168.1.1/x' })).status).toBe(400);
    expect((await put(service.sub)).status).toBe(204);

    let plan = await grace.json<Playlist>('/playlists', {
      method: 'POST',
      json: { name: 'Sunday', items: [{ id: newId(), kind: 'header', title: 'Welcome' }] },
    });
    const save = async (band: object) => {
      plan = await grace.json<Playlist>(`/playlists/${plan.id}`, { method: 'PUT', json: { ...plan, band } });
    };
    const told = (at: string) => ({ at, songs: [{ item: 'a', title: 'It Is Well' }] });
    const [one, two] = [new Date().toISOString(), new Date(Date.now() + 5).toISOString()];
    await save({ ready: { at: one }, told: told(one) });
    await until(() => service.got.length > 0);
    expect(service.got).toEqual([
      { title: 'Sunday is ready', body: '1 song', url: `#set=${plan.id}`, tag: plan.id },
    ]);
    // Saved again: nobody said anything new.
    await save({ ...plan.band, maybe: [] });
    await save({ ready: { at: one }, told: told(two) });
    await until(() => service.got.length > 1);
    expect(service.got.slice(1).map((m) => m.title)).toEqual(['Sunday has changed']);
    await put(null);
    const three = new Date(Date.now() + 9).toISOString();
    await save({ ready: { at: one }, told: told(three) });
    await new Promise((r) => setTimeout(r, 200));
    expect(service.got).toHaveLength(2);
  });
});
