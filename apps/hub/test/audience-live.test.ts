/**
 * Going live and running a service on a hub with accounts (design/34 §4.4 and §6): decks that are not shared with Booth are
 * left out and stay a secret, a running service keeps its copy whatever is unshared since, the files it draws reach the
 * outputs and Booth and nobody else by way of the live process, and someone without Booth learns little of it. In one
 * process and in two, with the copy sent by name (ORDO_LIVE_BYREF) and whole.
 */
import type { LiveState, Media, Playlist } from '@ordo/domain';
import { LEFT_OUT_REASON, newId } from '@ordo/domain';
import type { LibrarySnapshot, LiveSummaryRes } from '@ordo/protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Library } from '../src/library.ts';
import { servicePlaylist } from '../src/liveview.ts';
import { makerScope } from '../src/reqctx.ts';
import { Store } from '../src/store.ts';
import {
  ACCOUNTS_ON,
  accountsHub,
  accountsTwoProcesses,
  addPerson,
  pinIn,
  placeOf,
  type PersonClient,
} from './accounts-helpers.ts';
import { byType, type Client, client, connectWs, song, startHub, tempDir, type TestHub } from './helpers.ts';
import { refusal, type TwoProcesses } from './phones-helpers.ts';

const SECRET = 'A deck nobody in Booth may know';

for (const mode of ['one process', 'two processes'] as const)
  for (const liveByRef of [true, false])
    describe(`a service: ${mode}, ORDO_LIVE_BYREF ${liveByRef ? 'on' : 'off'}`, () => {
      let h: TestHub | TwoProcesses;
      let maria: PersonClient;
      let ben: PersonClient;
      let cleo: PersonClient;
      let pin: Client;
      const lib = (): Library => ('base' in h ? h.lib.lib : h.lib);
      const url = () => placeOf(h).url;
      const say = (e: object) => ben.json<{ seq: number }>('/live/events', { method: 'POST', json: e });
      const state = async () => (await ben.json<{ state: LiveState }>('/live')).state;
      const share = (c: Client, id: string, w: object, can: 'view' | 'edit' | null) =>
        c.json(`/presentations/${id}/shares`, { method: 'PUT', json: { with: w, can } });
      const make = (c: Client, title: string, o: object = {}) =>
        c.json<{ id: string; rev: number }>('/presentations', {
          method: 'POST',
          json: { ...song(title), kind: 'slides', ...o },
        });
      /** A picture of Maria's, kept with the decks that name it. */
      const picture = async (name: string): Promise<Media> => {
        const store = new Store('base' in h ? h.lib.cfg.dataDir : h.cfg.dataDir, lib());
        const file = await store.putBytes(Buffer.from(`${mode} ${liveByRef} ${name}`), {
          ext: 'png',
          mime: 'image/png',
        });
        return makerScope.run({ owner: maria.id, booth: false, everyone: false }, () =>
          lib().media.insert({
            id: newId(),
            rev: 1,
            name,
            tags: [],
            kind: 'image',
            original: file,
            delivery: file,
            state: 'ready',
            loop: false,
            isBackground: false,
            createdAt: new Date().toISOString(),
          } as unknown as Media),
        );
      };
      const file = async (c: Client, hash: string) => (await c.fetch(`/files/${hash}`)).status;

      let shown: { id: string; rev: number };
      let hidden: { id: string; rev: number };
      let deleted: { id: string; rev: number };
      let grace: { id: string; rev: number };
      let shownPicture: Media;
      let hiddenPicture: Media;
      let playlist: Playlist;
      const items = { shown: newId(), hidden: newId(), again: newId(), deleted: newId(), song: newId() };

      beforeAll(async () => {
        const o = { liveByRef };
        h = mode === 'one process' ? await accountsHub(o) : await accountsTwoProcesses(o);
        maria = addPerson(h, { name: 'Maria' });
        ben = addPerson(h, { name: 'Ben', booth: 'run', app: 'booth' });
        cleo = addPerson(h, { name: 'Cleo' });
        pin = await pinIn(h, 'booth');
        shownPicture = await picture('shown');
        hiddenPicture = await picture('hidden');
        const withPicture = (m: Media) => {
          const p = song('x');
          p.sections[0]!.slides[0]!.backgroundMediaId = m.id;
          return { sections: p.sections, arrangements: p.arrangements };
        };
        shown = await make(maria, 'Shown', withPicture(shownPicture));
        hidden = await make(maria, SECRET, withPicture(hiddenPicture));
        deleted = await make(maria, 'Gone');
        grace = await make(ben, 'Grace', { kind: 'song' });
        for (const d of [shown, hidden, deleted]) await share(maria, d.id, { kind: 'booth' }, 'view');
        const row = (id: string, presentationId: string) => ({ id, kind: 'presentation', presentationId });
        playlist = await ben.json<Playlist>('/playlists', {
          method: 'POST',
          json: {
            name: 'Sunday',
            items: [
              { id: newId(), kind: 'header', title: 'Welcome' },
              row(items.shown, shown.id),
              row(items.hidden, hidden.id),
              row(items.deleted, deleted.id),
              row(items.song, grace.id),
              row(items.again, hidden.id),
            ],
          },
        });
        // Their owner takes one back and deletes another; the playlist is not theirs to change.
        await share(maria, hidden.id, { kind: 'booth' }, null);
        expect((await maria.fetch(`/presentations/${deleted.id}`, { method: 'DELETE' })).ok).toBe(true);
      });
      afterAll(async () => ('base' in h ? h.close() : h.cleanup()));

      it('someone without Booth hears that no service runs, and nothing of it is theirs to ask', async () => {
        expect(await maria.json('/live/summary')).toEqual({
          seq: expect.any(Number),
          mode: 'idle',
          lockedPresentationIds: [],
        });
        for (const p of ['/live', '/cache/manifest', `/playlists/${playlist.id}`])
          expect((await maria.fetch(p)).status, p).toBe(403);
        expect(
          (await maria.fetch('/live/events', { method: 'POST', json: { k: 'message.clear' } })).status,
        ).toBe(403);
      });

      it('Go live leaves out what is not shared with Booth, and says so without a title or a deck', async () => {
        // the check beforehand and Go live agree
        const check = await ben.json<{ missing: { itemId: string; why: string }[] }>(
          `/playlists/${playlist.id}/check`,
        );
        const missing = [
          { itemId: items.hidden, why: 'not_shared', owner: 'Maria' },
          { itemId: items.deleted, why: 'trash' },
          { itemId: items.again, why: 'not_shared', owner: 'Maria' },
        ];
        expect(check.missing).toEqual(missing);
        // prepared beside a running service, as the operator does it, then live
        const ws = await connectWs(url(), { cookie: ben.cookie, hello: { role: 'operate', app: 'booth' } });
        await ben.fetch('/live/prepare', { method: 'POST', json: { playlistId: playlist.id } });
        ws.send({ t: 'live.event', id: 'go', event: { k: 'goLive', playlistId: playlist.id } });
        expect(await ws.next(byType('live.ack'), 20_000)).toMatchObject({ seq: expect.any(Number) });
        const s = await state();
        const r = s.resolved!;
        expect(r.playlist.items.map((i) => i.id)).toEqual([playlist.items[0]!.id, items.shown, items.song]);
        expect(Object.keys(r.presentations).sort()).toEqual([shown.id, grace.id].sort());
        expect(Object.keys(r.media)).toContain(shownPicture.id);
        expect(r.degraded).toEqual(
          missing.map((m) => ({
            cueIndex: -1,
            itemId: m.itemId,
            // the live process knows of no trash
            reason: LEFT_OUT_REASON[m.why === 'trash' ? 'gone' : 'not_shared'],
          })),
        );
        expect(new Set(s.cues.map((c) => c.itemId))).toEqual(new Set([items.shown, items.song]));
        for (const secret of [hidden.id, SECRET, deleted.id, hiddenPicture.id, hiddenPicture.original.hash])
          for (const m of [
            JSON.stringify(s),
            JSON.stringify(ws.messages),
            await (await ben.fetch('/cache/manifest')).text(),
          ])
            expect(m).not.toContain(secret);
        ws.close();
      });

      it('the summary: Booth has all of it, someone else only that a service runs and which of their decks it holds', async () => {
        const both = [shown.id, grace.id].sort();
        const sorted = (r: LiveSummaryRes) => ({
          ...r,
          lockedPresentationIds: [...r.lockedPresentationIds].sort(),
        });
        for (const c of [ben, pin])
          expect(sorted(await c.json<LiveSummaryRes>('/live/summary'))).toMatchObject({
            mode: 'live',
            playlistId: playlist.id,
            playlistName: 'Sunday',
            lockedPresentationIds: both,
          });
        await say({ k: 'go', cueIndex: 0, at: Date.now() });
        const only = (ids: string[]) => ({
          seq: expect.any(Number),
          mode: 'live',
          lockedPresentationIds: ids,
        });
        expect(await maria.json('/live/summary')).toEqual(only([shown.id]));
        expect(await cleo.json('/live/summary')).toEqual(only([]));
        await share(maria, shown.id, { kind: 'user', id: cleo.id }, 'view');
        expect(await cleo.json('/live/summary')).toEqual(only([shown.id]));
        await share(maria, shown.id, { kind: 'user', id: cleo.id }, null);
      });

      it('a deck the service holds is not betrayed: 404 for a stranger, and its owner goes on working on it', async () => {
        const put = (c: Client, id: string) =>
          c.fetch(`/presentations/${id}`, {
            method: 'PUT',
            json: { ...song('Changed'), kind: 'slides', id, rev: 1 },
          });
        const [real, never] = [await put(cleo, shown.id), await put(cleo, 'never-was')];
        expect([real.status, never.status]).toEqual([404, 404]);
        expect(JSON.stringify(await refusal(real)).replaceAll(shown.id, 'never-was')).toBe(
          JSON.stringify(await refusal(never)),
        );
        expect((await cleo.fetch(`/presentations/${shown.id}`, { method: 'DELETE' })).status).toBe(404);
        const held = await maria.json<{ rev: number }>(`/presentations/${shown.id}`);
        const path = `/presentations/${shown.id}`;
        expect(
          (await maria.fetch(path, { method: 'PUT', json: { ...held, title: 'Next time' } })).status,
        ).toBe(200);
        // left out of the service: the same
        const now = await maria.json<{ rev: number }>(`/presentations/${hidden.id}`);
        expect(
          (
            await maria.fetch(`/presentations/${hidden.id}`, {
              method: 'PUT',
              json: { ...now, title: `${SECRET}, still` },
            })
          ).status,
        ).toBe(200);
      });

      it('an unshare during the service changes nothing for it: same copy, same files, for the outputs and Booth', async () => {
        const before = await state();
        const f = shownPicture.original.hash;
        const token = lib().getSetting('outputs')[0]!.token!;
        const output = client(url(), '', { 'x-ordo-token': token });
        await share(maria, shown.id, { kind: 'booth' }, null);
        const books = await ben.json<LibrarySnapshot>('/library/snapshot');
        expect(JSON.stringify([books.presentations, books.media])).not.toContain(shown.id);
        const after = await state();
        expect(after.resolved).toEqual(before.resolved);
        expect(after.cues).toEqual(before.cues);
        expect(await file(output, f)).toBe(200);
        expect((await fetch(`${url()}/api/v1/files/${f}?token=${token}`)).status).toBe(200);
        expect(await file(ben, f)).toBe(200);
        expect(await file(pin, f)).toBe(200);
        // its owner has it as their own; a stranger is told there is no such file, service or not
        expect(await file(maria, f)).toBe(200);
        expect(await file(cleo, f)).toBe(404);
        expect((await cleo.fetch(`/files/${f}`, { method: 'HEAD' })).status).toBe(404);
        expect((await client(url()).fetch(`/files/${f}`)).status).toBe(401);
        // a file of a deck that is left out is Booth's no more than the deck
        expect(await file(ben, hiddenPicture.original.hash)).toBe(404);
        expect((await say({ k: 'next', at: Date.now() })).seq).toBeGreaterThan(after.seq);
        // and going live again now leaves it out, for it is not shared any more
        expect(servicePlaylist(lib(), playlist.id)!.leftOut.map((x) => x.itemId)).toContain(items.shown);
      });

      it('after the service the file is its deck’s again', async () => {
        await say({ k: 'endService', at: Date.now() });
        expect(await file(ben, shownPicture.original.hash)).toBe(404);
        expect(await file(maria, shownPicture.original.hash)).toBe(200);
      });

      it('a playlist with nothing left to show still goes live', async () => {
        const pl = await ben.json<{ id: string }>('/playlists', {
          method: 'POST',
          json: { name: 'Songs', items: [{ id: 'row', kind: 'presentation', presentationId: grace.id }] },
        });
        // as an older copy of the playlist might hold it
        const stored = lib().playlists.must(pl.id);
        lib().playlists.update(
          pl.id,
          { ...stored, items: [{ id: 'row', kind: 'presentation', presentationId: hidden.id }] },
          stored.rev,
        );
        await say({ k: 'goLive', playlistId: pl.id });
        const s = await state();
        expect(s.resolved!.degraded).toEqual([
          { cueIndex: -1, itemId: 'row', reason: LEFT_OUT_REASON.not_shared },
        ]);
        expect(s.cues).toEqual([]);
        await say({ k: 'endService', at: Date.now() });
      });
    });

describe('without the library, and after a restart', () => {
  it('someone without Booth learns of no deck while the library does not answer; Booth goes on', async () => {
    const h = await accountsTwoProcesses();
    const maria = addPerson(h, { name: 'Maria' });
    const ben = addPerson(h, { name: 'Ben', booth: 'run', app: 'booth' });
    const d = await maria.json<{ id: string }>('/presentations', {
      method: 'POST',
      json: { ...song('Shown'), kind: 'slides' },
    });
    await maria.json(`/presentations/${d.id}/shares`, {
      method: 'PUT',
      json: { with: { kind: 'booth' }, can: 'view' },
    });
    const pl = await ben.json<{ id: string }>('/playlists', {
      method: 'POST',
      json: { name: 'Sunday', items: [{ id: 'row', kind: 'presentation', presentationId: d.id }] },
    });
    const say = (e: object) => ben.json<{ seq: number }>('/live/events', { method: 'POST', json: e });
    await say({ k: 'goLive', playlistId: pl.id });
    expect(await maria.json('/live/summary')).toMatchObject({ lockedPresentationIds: [d.id] });
    h.live.setLibrary(undefined, 'down');
    expect(await maria.json('/live/summary')).toEqual({
      seq: expect.any(Number),
      mode: 'live',
      lockedPresentationIds: [],
    });
    expect(await ben.json('/live/summary')).toMatchObject({
      playlistName: 'Sunday',
      lockedPresentationIds: [d.id],
    });
    await say({ k: 'go', cueIndex: 1, at: Date.now() });
    // unshared while the live process cannot hear of it, and the library back: the service is as it was
    h.live.setLibrary(h.lib.url, 'up');
    await maria.json(`/presentations/${d.id}/shares`, {
      method: 'PUT',
      json: { with: { kind: 'booth' }, can: null },
    });
    const s = await ben.json<{ state: LiveState }>('/live');
    expect(s.state.live).toBe(1);
    expect(Object.keys(s.state.resolved!.presentations)).toEqual([d.id]);
    await h.close();
  });

  it('going live from the saved copy, the library down, says what was left out when it was taken', async () => {
    const h = await accountsTwoProcesses();
    const maria = addPerson(h, { name: 'Maria' });
    const ben = addPerson(h, { name: 'Ben', booth: 'run', app: 'booth' });
    const d = await maria.json<{ id: string }>('/presentations', {
      method: 'POST',
      json: { ...song(SECRET), kind: 'slides' },
    });
    const share = (can: 'view' | null) =>
      maria.json(`/presentations/${d.id}/shares`, { method: 'PUT', json: { with: { kind: 'booth' }, can } });
    await share('view');
    const pl = await ben.json<{ id: string }>('/playlists', {
      method: 'POST',
      json: { name: 'Sunday', items: [{ id: 'row', kind: 'presentation', presentationId: d.id }] },
    });
    await share(null);
    const say = (e: object) => ben.json<{ seq: number }>('/live/events', { method: 'POST', json: e });
    await say({ k: 'goLive', playlistId: pl.id });
    await say({ k: 'endService', at: Date.now() });
    h.live.setLibrary(undefined, 'failed');
    await say({ k: 'goLive', playlistId: pl.id });
    const s = await ben.json<{ state: LiveState }>('/live');
    expect(s.state.resolved!.degraded).toEqual([
      { cueIndex: -1, reason: expect.stringContaining('the library is not running') },
      { cueIndex: -1, itemId: 'row', reason: LEFT_OUT_REASON.not_shared },
    ]);
    expect(JSON.stringify(s)).not.toMatch(new RegExp(`${SECRET}|${d.id}`));
    await h.close();
  });

  it('a restart during a service keeps a deck that was unshared since', async () => {
    const dataDir = tempDir();
    const o = { accounts: ACCOUNTS_ON, dataDir };
    let h = await startHub(o);
    const maria = addPerson(h, { name: 'Maria' });
    const ben = addPerson(h, { name: 'Ben', booth: 'run', app: 'booth' });
    const d = await maria.json<{ id: string }>('/presentations', {
      method: 'POST',
      json: { ...song('Shown'), kind: 'slides' },
    });
    const share = (can: 'view' | null) =>
      maria.json(`/presentations/${d.id}/shares`, { method: 'PUT', json: { with: { kind: 'booth' }, can } });
    await share('view');
    const pl = await ben.json<{ id: string }>('/playlists', {
      method: 'POST',
      json: { name: 'Sunday', items: [{ id: 'row', kind: 'presentation', presentationId: d.id }] },
    });
    await ben.json('/live/events', { method: 'POST', json: { k: 'goLive', playlistId: pl.id } });
    await share(null);
    const before = h.live.state.resolved;
    await h.cleanup();
    h = await startHub(o);
    expect(h.live.state.mode).toBe('live');
    expect(h.live.state.resolved).toEqual(before);
    expect(h.lib.access.inBooth(d.id)).toBe(false);
    await h.cleanup();
  });
});

it('without accounts a playlist is taken as it is stored, and a deck that is gone refuses the service as ever', async () => {
  const hub = await startHub();
  const items = [{ id: 'row', kind: 'presentation' as const, presentationId: 'never-was' }];
  const pl = hub.lib.playlists.insert({ id: newId(), rev: 1, name: 'Sunday', items });
  expect(servicePlaylist(hub.lib, pl.id)).toEqual({ playlist: hub.lib.playlists.must(pl.id), leftOut: [] });
  const ben = await pinIn(hub, 'booth');
  const res = await ben.fetch('/live/events', { method: 'POST', json: { k: 'goLive', playlistId: pl.id } });
  expect(res.status).toBe(409);
  expect((await refusal(res)).message).toMatch(/was deleted from the library/);
  await hub.cleanup();
});
