/** The band's page and the hub (design/44), in one process and in two. */
import { type BandWord, DEFAULT_THEME, lyricSlide, newId, type Playlist } from '@ordo/domain';
import type { BandBundle } from '@ordo/domain';
import type { BandCodeMade, BandLeft, BandMsg } from '@ordo/protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  accountsHub,
  accountsTwoProcesses,
  addPerson,
  type PersonClient,
  pinIn,
  placeOf,
} from './accounts-helpers.ts';
import { client, login, OPERATE_PIN, type TestHub } from './helpers.ts';
import type { TwoProcesses } from './phones-helpers.ts';

const song = (title: string) => {
  const id = newId();
  const [v, c] = [newId(), newId()];
  const slide = (t: string) => ({ ...lyricSlide(t, DEFAULT_THEME), id: newId() });
  return {
    id,
    title,
    kind: 'song',
    themeId: 'default',
    meta: { key: 'D', tempo: 68, time: '4/4' },
    sections: [
      { id: v, label: 'Verse 1', short: 'V1', slides: [slide('When peace like a river')] },
      { id: c, label: 'Chorus', short: 'C', slides: [slide('It is well')] },
    ],
    arrangements: [{ id: newId(), name: 'Default', sectionIds: [v, c] }],
    archived: false,
  };
};

for (const [mode, start] of [
  ['one process', accountsHub],
  ['two processes', accountsTwoProcesses],
] as const)
  describe(`the band, ${mode}`, () => {
    let h: TestHub | TwoProcesses;
    let grace: PersonClient;
    let leah: PersonClient;
    let vic: PersonClient;
    let well: ReturnType<typeof song>;
    let fount: ReturnType<typeof song>;
    let plan: Playlist;
    const base = () => ('base' in h ? h.base : h.url);
    const sync = (c: Pick<PersonClient, 'json'>, body: object = {}) =>
      c.json<BandBundle>('/band/sync', { method: 'POST', json: { songs: {}, ...body } });

    /** An iPad's stream, read into `words`. */
    const listen = async (c: { cookie?: string }, device: string) => {
      const stop = new AbortController();
      const res = await fetch(`${base()}/api/v1/band/live?device=${device}`, {
        headers: { cookie: c.cookie ?? '' },
        signal: stop.signal,
      });
      expect(res.status).toBe(200);
      const got: BandMsg[] = [];
      const read = (async () => {
        let text = '';
        try {
          const from = res.body!.pipeThrough(new TextDecoderStream()).getReader();
          for (let r = await from.read(); !r.done; r = await from.read()) {
            text += r.value;
            for (let i = text.indexOf('\n\n'); i >= 0; i = text.indexOf('\n\n')) {
              const m = /^data: (.*)$/m.exec(text.slice(0, i));
              if (m) got.push(JSON.parse(m[1]!));
              text = text.slice(i + 2);
            }
          }
        } catch {
          /* ended here */
        }
      })();
      for (let i = 0; i < 200 && !got.length; i++) await new Promise((r) => setTimeout(r, 10));
      return {
        got,
        words: () => got.flatMap((m) => ('words' in m ? m.words : [])),
        until: async (ok: (w: BandWord[]) => boolean) => {
          for (let i = 0; i < 200; i++) {
            if (ok(got.flatMap((m) => ('words' in m ? m.words : [])))) return;
            await new Promise((r) => setTimeout(r, 20));
          }
          throw new Error(`never heard: ${JSON.stringify(got).slice(0, 2000)}`);
        },
        end: async () => {
          stop.abort();
          await read;
        },
      };
    };
    const say = (c: PersonClient, dev: string, w: object) => {
      const word = { id: newId(), dev, by: c.name, c: Date.now(), ...w };
      return c.json('/band/live/say', { method: 'POST', json: { words: [word] } }).then(() => word.id);
    };

    beforeAll(async () => {
      h = await start({});
      grace = addPerson(h, { name: 'Grace', booth: 'prepare', app: 'booth' });
      leah = addPerson(h, { name: 'Leah', booth: 'view', app: 'booth' });
      vic = addPerson(h, { name: 'Vic', booth: 'run', app: 'booth', admin: true });
      well = await grace.json('/presentations', { method: 'POST', json: song('It Is Well') });
      fount = await grace.json('/presentations', { method: 'POST', json: song('Come, Thou Fount') });
      plan = await grace.json('/playlists', {
        method: 'POST',
        json: {
          name: 'Sunday',
          items: [well, fount].map((s) => ({ id: newId(), kind: 'presentation', presentationId: s.id })),
        },
      });
    }, 60_000);
    afterAll(async () => {
      if ('base' in h) await h.close();
      else await h.cleanup();
    });

    it('gives a musician all songs and plans once, and later only what is new', async () => {
      const first = await sync(leah);
      expect(first.me).toMatchObject({ id: leah.id, name: 'Leah' });
      expect(first.me.books).toBeUndefined();
      expect(first.songs.map((s) => s.title).sort()).toEqual(['Come, Thou Fount', 'It Is Well']);
      expect(first.plans.map((p) => p.name)).toEqual(['Sunday']);
      const again = await sync(leah, { songs: Object.fromEntries(first.songs.map((s) => [s.id, s.rev])) });
      expect(again.songs).toEqual([]);
      expect(again.has).toHaveLength(2);
    });

    it('keeps what is personal from everyone, and a note for everyone reaches all', async () => {
      const note = (id: string, who: 'me' | 'all', text: string) => ({
        kind: 'note',
        id,
        who,
        base: 0,
        data: { song: well.id, section: well.sections[0]!.id, text },
      });
      const r = await sync(leah, { put: [note('n1', 'me', 'Breathe'), note('n2', 'all', 'Drums out')] });
      expect(r.refused).toBeUndefined();
      const seen = async (c: PersonClient) =>
        (await sync(c)).docs.map((d) => (d.data as { text?: string }).text).sort();
      expect(await seen(leah)).toEqual(['Breathe', 'Drums out']);
      expect(await seen(grace)).toEqual(['Drums out']);
      expect(await seen(vic)).toEqual(['Drums out']);
    });

    it('lets anyone in the band change a plan, and shows who did (ALL-13)', async () => {
      const item = plan.items[0]!.id;
      await leah.json('/band/plan', {
        method: 'POST',
        json: { plan: plan.id, changes: [{ item, key: 'B' }] },
      });
      const now = await grace.json<Playlist>(`/playlists/${plan.id}`);
      expect(now.items[0]).toMatchObject({ band: { key: 'B' } });
      await leah.json('/band/plan', {
        method: 'POST',
        json: { plan: plan.id, changes: [{ item, key: null }] },
      });
      expect((await grace.json<Playlist>(`/playlists/${plan.id}`)).items[0]).not.toHaveProperty('band');
    });

    it('lets a guest in with a code: that set, no changes, and out when it ends', async () => {
      const only = await grace.json<Playlist>('/playlists', {
        method: 'POST',
        json: { name: 'Guests', items: [{ id: newId(), kind: 'presentation', presentationId: well.id }] },
      });
      const code = await leah.json<BandCodeMade>('/band/codes', {
        method: 'POST',
        json: { kind: 'guest', plan: only.id },
      });
      const open = async (c: string) =>
        fetch(`${base()}/api/v1/band/open`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ code: c }),
        });
      expect((await open('AAAA-BBBBB-CCCCC')).status).toBe(404);
      const res = await open(code.code.toLowerCase());
      expect(res.status).toBe(200);
      const guest = client(base(), res.headers.get('set-cookie')!.split(';')[0]!);
      const b = await sync(guest);
      expect(b.me.guest).toBe(true);
      expect(b.songs.map((s) => s.title)).toEqual(['It Is Well']);
      expect(b.plans.map((p) => p.name)).toEqual(['Guests']);
      expect(
        (await guest.fetch('/band/plan', { method: 'POST', json: { plan: only.id, changes: [] } })).status,
      ).toBe(403);
      expect((await guest.fetch('/playlists')).status).toBe(401);
      await grace.fetch(`/band/codes/${code.id}`, { method: 'DELETE' });
      expect((await guest.fetch('/band/sync', { method: 'POST', json: {} })).status).toBe(401);
    });

    it('refuses whoever has no Booth and whoever is not signed in', async () => {
      const emil = addPerson(h, { name: 'Emil' });
      expect((await emil.fetch('/band/sync', { method: 'POST', json: {} })).status).toBe(403);
      expect((await client(base()).fetch('/band/sync', { method: 'POST', json: {} })).status).toBe(401);
      expect((await client(base()).fetch('/band/live?once=1')).status).toBe(401);
    });

    it('passes the words of the band on, and introduces two devices to each other alone', async () => {
      const a = await listen(grace, 'ipad-grace');
      const b = await listen(leah, 'ipad-leah');
      expect(a.got[0]).toMatchObject({ t: 'hello', key: expect.any(String) });
      expect((a.got[0] as { key: string }).key).toBe((b.got[0] as { key: string }).key);
      const run = newId();
      await say(grace, 'ipad-grace', { k: 'lead', plan: plan.id, run });
      await say(grace, 'ipad-grace', { k: 'rtc', to: 'ipad-leah', half: 'x', answer: false });
      await b.until((w) => w.some((x) => x.k === 'rtc'));
      expect(b.words().some((w) => w.k === 'lead')).toBe(true);
      expect(a.words().some((w) => w.k === 'rtc')).toBe(false);
      await say(leah, 'ipad-leah', { k: 'stop', run });
      await Promise.all([a.end(), b.end()]);
    });

    it('makes a change by a musician part of the running service, and keeps what was played', async () => {
      const ipad = await listen(leah, 'ipad-leah');
      const go = (event: object) => vic.json('/live/events', { method: 'POST', json: { event } });
      await go({ k: 'goLive', playlistId: plan.id });
      await go({ k: 'next', at: Date.now() });
      // With the slide, and not with the next beat, which comes every two seconds (FOLL-4).
      const pressed = performance.now();
      await ipad.until((w) => w.some((x) => x.k === 'live' && x.live.pos?.item === plan.items[0]!.id));
      expect(performance.now() - pressed).toBeLessThan(500);
      const id = await say(leah, 'ipad-leah', {
        k: 'change',
        run: plan.id,
        item: plan.items[1]!.id,
        change: { key: 'A', sections: [fount.sections[1]!.id, fount.sections[1]!.id] },
      });
      await ipad.until((w) => w.some((x) => x.k === 'took' && x.of === id && !x.no));
      const last = ipad.words().findLast((w) => w.k === 'live');
      expect(last?.k === 'live' && last.live.items[1]).toMatchObject({
        band: { key: 'A' },
        sections: [fount.sections[1]!.id, fount.sections[1]!.id],
      });
      await go({ k: 'endService', at: Date.now() });
      let left: BandLeft[] = [];
      for (let i = 0; i < 100 && !left.length; i++) {
        left = await leah.json<BandLeft[]>('/band/records');
        await new Promise((r) => setTimeout(r, 30));
      }
      expect(left[0]).toMatchObject({
        plan: plan.id,
        rehearsal: false,
        played: [{ title: 'It Is Well', key: 'D' }],
        tried: [{ title: 'Come, Thou Fount', key: { was: 'D', now: 'A' } }],
      });
      expect((await sync(leah)).played[well.id]).toMatchObject({ key: 'D', year: 1 });
      // It was a practice after all (REH-4).
      await leah.fetch(`/band/records/${left[0]!.id}`, { method: 'PUT', json: { rehearsal: true } });
      expect((await sync(leah)).played[well.id]).toBeUndefined();
      await ipad.end();
    });

    it('says what a rehearsal skipped, and leaves the plan as it is (REH-3)', async () => {
      const go = (event: object) => vic.json('/live/events', { method: 'POST', json: { event } });
      const [a, b] = plan.items.map((it) => it.id);
      const slide = fount.sections[0]!.slides[0]!.id;
      await go({ k: 'goLive', playlistId: plan.id });
      await go({ k: 'rehearse', on: true, at: Date.now() });
      await go({ k: 'item.skip', itemId: a, skipped: true });
      await go({ k: 'item.hideSlides', itemId: b, hiddenSlides: [slide] });
      await go({ k: 'endService', at: Date.now() });
      let left: BandLeft | undefined;
      for (let i = 0; i < 100 && !left; i++) {
        left = (await leah.json<BandLeft[]>('/band/records')).find((l) => l.rehearsal && l.skips);
        await new Promise((r) => setTimeout(r, 30));
      }
      const slides = [{ deck: b, skipped: [slide] }];
      expect(left?.skips).toEqual([
        { item: a, skipped: true },
        { item: b, slides },
      ]);
      const now = await vic.json<Playlist>(`/playlists/${plan.id}`);
      expect(now.items.some((it) => it.skipped || 'hiddenSlides' in it)).toBe(false);
    });

    it('lets somebody use another iPad for today, once for each code (SPARE-1)', async () => {
      const code = await leah.json<BandCodeMade>('/band/codes', { method: 'POST', json: { kind: 'spare' } });
      const open = () =>
        fetch(`${base()}/api/v1/band/open`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ code: code.code }),
        });
      const res = await open();
      const spare = client(base(), res.headers.get('set-cookie')!.split(';')[0]!);
      expect((await sync(spare)).me.id).toBe(leah.id);
      expect((await open()).status).toBe(404);
    });

    it('ends one device, and tells it so (ACC-2)', async () => {
      await sync(leah, { device: 'leahs-old-ipad' });
      expect((await grace.fetch('/band/devices/leahs-old-ipad', { method: 'DELETE' })).status).toBe(403);
      expect((await vic.fetch('/band/devices/leahs-old-ipad', { method: 'DELETE' })).status).toBe(204);
      const r = await leah.fetch('/band/sync', { method: 'POST', json: { device: 'leahs-old-ipad' } });
      expect(r.status).toBe(403);
      expect(JSON.stringify(await r.json())).toContain('band_ended');
    });

    it('says when a sign-in ends: a PIN an hour after it was last used, a person on their day', async () => {
      const pin = await pinIn(h, 'booth');
      const { db } = placeOf(h);
      const left = async (c: Pick<PersonClient, 'json'>) => {
        const { me } = await sync(c, { device: 'an-ipad-with-a-pin' });
        return { pin: me.pin, slides: me.slides, minutes: Math.round((me.until! - Date.now()) / 60_000) };
      };
      expect(await left(pin)).toEqual({ pin: true, slides: true, minutes: 60 });
      // Used again 40 minutes later: what it says is the new end, and the one that is kept.
      const ago = 40 * 60_000;
      db.prepare('UPDATE sessions SET last_seen = last_seen - ?, expires_at = expires_at - ?').run(ago, ago);
      expect(await left(pin)).toEqual({ pin: true, slides: true, minutes: 60 });
      expect(await left(pin)).toEqual({ pin: true, slides: true, minutes: 60 });
      // A phone's: its browser forgets it an hour after the sign-in, however much it is used.
      const { url } = placeOf(h);
      const phone = client(url, (await login(url, OPERATE_PIN, { cap: 'light' })).cookie, {
        'x-ordo-app': 'booth',
      });
      db.prepare(
        'UPDATE capped_sessions SET created_at = created_at - ?, last_seen = last_seen - ?, expires_at = expires_at - ?',
      ).run(ago, ago, ago);
      expect(await left(phone)).toEqual({ pin: true, slides: undefined, minutes: 20 });
      expect(await left(leah)).toEqual({ pin: undefined, slides: undefined, minutes: 90 * 24 * 60 });
      db.prepare('UPDATE sessions SET expires_at = 1').run();
      expect((await pin.fetch('/band/sync', { method: 'POST', json: { songs: {} } })).status).toBe(401);
    });
  });
