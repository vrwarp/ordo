/**
 * What happens in the room is not a phone's to change (design/47 §9): a playlist that a phone saves keeps the triggers of its
 * items, its trigger rows and its sections. `capfields.test.ts` has the comparison; this is the route.
 */
import type { Playlist, Presentation } from '@ordo/domain';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Client, EDIT_PIN, login, song, startHub, type TestHub } from './helpers.ts';
import { phone, refusal } from './phones-helpers.ts';

describe('phones and triggers', () => {
  let hub: TestHub;
  let ipad: Client;
  let ph: Client;
  let pl: Playlist;
  beforeEach(async () => {
    hub = await startHub();
    ipad = await login(hub.url, EDIT_PIN);
    ph = await phone(hub.url);
    const p = await ipad.json<Presentation>('/presentations', { method: 'POST', json: song('Lit') });
    pl = await ipad.json<Playlist>('/playlists', {
      method: 'POST',
      json: {
        name: 'Sunday',
        items: [
          { id: 'h', kind: 'header', title: 'Worship', part: { typeId: 'part-worship', minutes: 20 } },
          { id: 't', kind: 'trigger', title: 'Doors', actions: [{ do: 'music' }] },
          {
            id: 'i',
            kind: 'presentation',
            presentationId: p.id,
            trigger: [{ do: 'lights', presetId: 'full' }],
          },
        ],
      },
    });
  });
  afterEach(async () => {
    await hub.cleanup();
  });
  const put = (items: object[]) => ph.fetch(`/playlists/${pl.id}`, { method: 'PUT', json: { ...pl, items } });

  it('changes none of them', async () => {
    const [h, t, i] = pl.items as [object, object, { trigger?: unknown }];
    const { trigger: _t, ...bare } = i;
    for (const [items, field] of [
      [[{ ...h, part: { typeId: 'part-sermon' } }, t, i], 'item.header'],
      [[h, { ...t, actions: [] }, i], 'item.trigger'],
      [[h, i], 'item.trigger'],
      [[h, t, bare], 'trigger'],
    ] as const) {
      const res = await put([...items]);
      expect(res.status).toBe(403);
      expect(await refusal(res)).toMatchObject({ code: 'cap', field });
    }
    expect(hub.lib.playlists.get(pl.id)!.rev).toBe(pl.rev);
  });
  it('saves another order, and they stay', async () => {
    const [h, t, i] = pl.items;
    expect((await put([h!, i!, t!])).status).toBe(200);
    expect(hub.lib.playlists.get(pl.id)!.items).toEqual([h, i, t]);
  });
});
