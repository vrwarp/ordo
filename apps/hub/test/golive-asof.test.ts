/**
 * What the live process does by itself on a hub with accounts (design/33 §4.4, §6): whichever copy a Go live is from (kept
 * since another day, ready beforehand, or just sent by the library), what Booth has at that moment counts, with the
 * library there or not; a change of access of large decks reaches it in small parts; and health tells nobody of a save.
 */
import type { LiveState, Media } from '@ordo/domain';
import { LEFT_OUT_REASON, lyricSlide, newId } from '@ordo/domain';
import type { LivePrepareRes } from '@ordo/protocol';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AccessNotice } from '../src/access.ts';
import type { Change } from '../src/library.ts';
import type { AskBooth } from '../src/librarylink.ts';
import type { LibraryStats } from '../src/libstats.ts';
import { createLiveProcess } from '../src/liveproc.ts';
import { makerScope } from '../src/reqctx.ts';
import { Store } from '../src/store.ts';
import {
  accountsHub,
  accountsTwoProcesses,
  ACCOUNTS_ON,
  addPerson,
  type PersonClient,
} from './accounts-helpers.ts';
import { type Client, client, login, OPERATE_PIN, song } from './helpers.ts';
import { type TwoProcesses, twoProcesses } from './phones-helpers.ts';

const SECRET = 'A deck its owner took back';
const row = (id: string, presentationId: string) => ({ id, kind: 'presentation', presentationId });
const at = () => Date.now();
const say = (c: Client, json: object) => c.json<{ seq: number }>('/live/events', { method: 'POST', json });
const make = (c: Client, title: string, o: object = {}) =>
  c.json<{ id: string }>('/presentations', {
    method: 'POST',
    json: { ...song(title), kind: 'slides', ...o },
  });
const live = async (c: Client) => (await c.json<{ state: LiveState }>('/live')).state;
const shown = async (c: Client) => {
  const s = await live(c);
  return { titles: Object.values(s.resolved!.presentations).map((p) => p.title), text: JSON.stringify(s) };
};
const reasons = async (c: Client) => (await live(c)).resolved!.degraded?.map((d) => d.reason) ?? [];
const prepare = async (c: Client, playlistId: string, saved?: true) => {
  const ask = (seen?: number) =>
    c.json<LivePrepareRes>('/live/prepare', { method: 'POST', json: { playlistId, saved, seen } });
  let p = await ask();
  while (p.state === 'preparing') p = await ask(p.pct);
  expect(p.state).toBe('ready');
};

describe('what Booth has at the moment of Go live', () => {
  let h: TwoProcesses;
  let maria: PersonClient;
  let ben: PersonClient;
  let picture: Media;
  let church: { id: string };
  let taken: { id: string };
  let deleted: { id: string };
  let playlistId: string;
  const booth = (id: string, can: 'view' | null) =>
    maria.json(`/presentations/${id}/shares`, { method: 'PUT', json: { with: { kind: 'booth' }, can } });
  const takeBack = async () => {
    await booth(taken.id, null);
    expect((await maria.fetch(`/presentations/${deleted.id}`, { method: 'DELETE' })).status).toBe(204);
  };
  const goLive = (c: Client = ben) => say(c, { k: 'goLive', playlistId });
  /** Only the church's deck, a line for each of the others, and nothing that tells which they were. */
  const expectWithout = async (why?: RegExp, c: Client = ben) => {
    const s = await shown(c);
    expect(s.titles).toEqual(['Church']);
    expect(s.text).not.toMatch(new RegExp(`${SECRET}|${taken.id}|${deleted.id}|${picture.original.hash}`));
    const said = await reasons(c);
    if (why) expect(said.shift()).toMatch(why);
    expect(said).toEqual([LEFT_OUT_REASON.not_shared, LEFT_OUT_REASON.gone]);
  };

  beforeEach(async () => {
    h = await accountsTwoProcesses();
    maria = addPerson(h, { name: 'Maria' });
    ben = addPerson(h, { name: 'Ben', booth: 'run', app: 'booth' });
    const { lib, cfg } = h.lib;
    const file = await new Store(cfg.dataDir, lib).putBytes(Buffer.from('hers'), {
      ext: 'png',
      mime: 'image/png',
    });
    picture = makerScope.run({ owner: maria.id, booth: false, everyone: false }, () =>
      lib.media.insert({
        id: newId(),
        rev: 1,
        name: 'hers',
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
    const p = song('x');
    p.sections[0]!.slides[0]!.backgroundMediaId = picture.id;
    church = await make(ben, 'Church');
    taken = await make(maria, SECRET, { sections: p.sections, arrangements: p.arrangements });
    deleted = await make(maria, `${SECRET}, deleted`);
    for (const d of [taken, deleted]) await booth(d.id, 'view');
    const pl = await ben.json<{ id: string }>('/playlists', {
      method: 'POST',
      json: {
        name: 'Sunday',
        items: [row('church', church.id), row('taken', taken.id), row('deleted', deleted.id)],
      },
    });
    playlistId = pl.id;
  });
  afterEach(() => h.close());
  const once = async () => {
    await goLive();
    expect((await shown(ben)).titles).toHaveLength(3);
    await say(ben, { k: 'endService', at: at() });
  };

  it('from the saved copy, the library away: without what was taken back or deleted since', async () => {
    await once();
    await takeBack();
    h.live.setLibrary(undefined, 'failed');
    await goLive();
    await expectWithout(/the library is not running/);
    h.live.setLibrary(h.lib.url, 'up');
    expect((await ben.fetch(`/files/${picture.original.hash}`)).status).toBe(404);
  });

  it('from the saved copy by choice, the library there: the same, and it says who chose it', async () => {
    await once();
    await takeBack();
    await prepare(ben, playlistId, true);
    await goLive();
    await expectWithout(/^Went live from the copy of this playlist saved .* as the operator chose/);
    expect((await reasons(ben))[0]).not.toMatch(/did not answer/);
  });

  it('taken back while the live process was not running: the copy it finds on its disk is held to it too', async () => {
    await once();
    await new Promise((r) => setTimeout(r, 50));
    await h.live.close();
    // its owner, by way of the library process alone
    const { access } = h.lib.lib;
    access.share('presentation', taken.id, { kind: 'booth' }, null);
    h.lib.lib.presentations.delete(deleted.id);
    h.live = await createLiveProcess({ ...h.lib.cfg, port: 0, minFreeBytes: 0 }, { secret: 'test-secret' });
    h.live.setLibrary(undefined, 'failed');
    const again = client(h.live.url, ben.cookie, { 'x-ordo-app': 'booth' });
    await goLive(again);
    await expectWithout(/the library is not running/, again);
  });

  it('ready beforehand, or on its way from the library when it was taken back: the moment of Go live counts', async () => {
    await prepare(ben, playlistId);
    await takeBack();
    await goLive();
    await expectWithout();
    await say(ben, { k: 'endService', at: at() });

    // and the other way round it is in again
    const back = await make(maria, SECRET);
    await booth(back.id, 'view');
    const pl = await ben.json<{ id: string }>('/playlists', {
      method: 'POST',
      json: { name: 'Next', items: [row('church', church.id), row('back', back.id)] },
    });
    const { link } = h.live;
    const bundle = link.bundle.bind(link);
    let sent = 0;
    link.bundle = async (id, o) => {
      const b = await bundle(id, o);
      sent = b!.bytes.byteLength;
      expect(new TextDecoder().decode(b!.bytes)).toContain(SECRET);
      await booth(back.id, null);
      return b;
    };
    await say(ben, { k: 'goLive', playlistId: pl.id });
    expect(sent).toBeGreaterThan(0);
    const s = await shown(ben);
    expect(s.titles).toEqual(['Church']);
    expect(s.text).not.toMatch(new RegExp(`${SECRET}|${back.id}`));
    expect(await reasons(ben)).toEqual([LEFT_OUT_REASON.not_shared]);
  });

  it('when that cannot be asked the service goes live from the copy as it is', async () => {
    await once();
    await takeBack();
    h.live.setLibrary(undefined, 'failed');
    (h.live.link as unknown as { askBooth: AskBooth }).askBooth = () => {
      throw new Error('ordo.db is not available yet');
    };
    await goLive();
    expect((await shown(ben)).titles).toHaveLength(3);
    expect(await reasons(ben)).toEqual([expect.stringContaining('the library is not running')]);
  });
});

it('the first start with accounts, the library slow to come: a deck nobody was given yet goes live as before', async () => {
  const h = await accountsTwoProcesses();
  const ben = addPerson(h, { name: 'Ben', booth: 'run', app: 'booth' });
  const d = await make(ben, 'From before accounts');
  const pl = await ben.json<{ id: string }>('/playlists', {
    method: 'POST',
    json: { name: 'Sunday', items: [row('row', d.id)] },
  });
  await say(ben, { k: 'goLive', playlistId: pl.id });
  await say(ben, { k: 'endService', at: at() });
  h.live.setLibrary(undefined, 'failed');
  const { db, lib } = h.lib;
  db.prepare(`DELETE FROM shares WHERE id = ?`).run(d.id);
  db.prepare(`DELETE FROM owners WHERE id = ?`).run(d.id);
  expect(lib.access.marked()).toBe(false);
  await say(ben, { k: 'goLive', playlistId: pl.id });
  expect((await shown(ben)).titles).toEqual(['From before accounts']);
  await say(ben, { k: 'endService', at: at() });
  // once the library holds private decks a missing record is a fault, and stays closed (AccessStore.adopt)
  makerScope.run({ owner: addPerson(h).id, booth: false, everyone: false }, () =>
    lib.presentations.insert({ ...song('Private'), kind: 'slides' }),
  );
  expect(lib.access.marked()).toBe(true);
  await say(ben, { k: 'goLive', playlistId: pl.id });
  expect((await shown(ben)).titles).toEqual([]);
  await h.close();
});

it('without accounts the saved copy goes live as it was kept', async () => {
  const h = await twoProcesses();
  const op = await login(h.base, OPERATE_PIN);
  const d = await make(op, 'Deleted since');
  const pl = await op.json<{ id: string }>('/playlists', {
    method: 'POST',
    json: { name: 'Sunday', items: [row('row', d.id)] },
  });
  await say(op, { k: 'goLive', playlistId: pl.id });
  await say(op, { k: 'endService', at: at() });
  h.lib.lib.presentations.delete(d.id);
  h.live.setLibrary(undefined, 'failed');
  await say(op, { k: 'goLive', playlistId: pl.id });
  expect((await shown(op)).titles).toEqual(['Deleted since']);
  await h.close();
});

it('sharing a folder of large decks reaches the live process in parts of about a megabyte', async () => {
  type Told = { changes: Change[]; seq: number; access?: AccessNotice };
  const told: Told[] = [];
  const h = await twoProcesses(
    0,
    { accounts: ACCOUNTS_ON },
    { onChanges: (changes, seq, access) => told.push({ changes, seq, access }) },
  );
  const { lib } = h.lib;
  const maria = addPerson(h, { name: 'Maria' });
  const folder = lib.folders;
  const [large, small] = makerScope.run({ owner: maria.id, booth: false, everyone: false }, () => {
    const f = folder.insert({ id: newId(), name: 'Year' });
    const deck = (slides: number) => {
      const p = song('x');
      p.sections[0]!.slides = Array.from({ length: slides }, () => ({
        ...lyricSlide('x'),
        notes: 'n'.repeat(150_000),
      }));
      return lib.presentations.insert({ ...p, kind: 'slides', folderId: f.id }).id;
    };
    const ids = [Array.from({ length: 6 }, () => deck(3)), Array.from({ length: 40 }, () => deck(0))];
    ids[0]!.push(deck(17), deck(3));
    lib.access.drain();
    lib.access.rememberTree('folder', f.id);
    lib.access.share('folder', f.id, { kind: 'everyone' }, 'view');
    return ids;
  });
  told.length = 0;
  const seq = lib.emit([], { reload: ['x'] });
  const size = (t: Told) => t.changes.reduce((n, c) => n + JSON.stringify(c.entity ?? null).length, 0);
  for (const t of told) {
    expect(t.changes.length).toBeLessThanOrEqual(25);
    if (t.changes.length > 1) expect(size(t)).toBeLessThan(1_100_000);
  }
  // every deck once, the small ones together; who lost access first, and `seq` when all is told
  const decks = told.flatMap((t) => t.changes.filter((c) => c.kind === 'presentation').map((c) => c.id));
  expect(decks.sort()).toEqual([...large!, ...small!].sort());
  expect(told.length).toBeLessThan(12);
  expect(told.map((t) => t.access)).toEqual([{ reload: ['x'] }, ...told.slice(1).map(() => undefined)]);
  expect(told.map((t) => t.seq)).toEqual([...told.slice(1).map(() => seq - 1), seq]);
  await h.close();
});

describe('GET /health, which anyone may ask', () => {
  const MIB = 1024 * 1024;
  const free = 40_000 * MIB + 12_345;
  const statfs = async () => ({ bsize: 1, blocks: free * 2, bfree: free, bavail: free }) as never;
  const health = async (url: string) =>
    (await (await fetch(`${url}/api/v1/health`)).json()) as Record<string, number>;
  /** Asked until the volume was measured. */
  const measured = async (url: string) => {
    let s = await health(url);
    for (const end = Date.now() + 5000; s.diskFreeBytes === undefined && Date.now() < end; )
      s = await health(url);
    return s;
  };

  it('one process, with accounts: sizes in whole megabytes, rounded up', async () => {
    const h = await accountsHub({ statfs });
    const s = await measured(h.url);
    expect(s.librarySnapshotBytes).toBe(MIB);
    expect(h.lib.snapshotStats().snapshotBytes).toBeLessThan(MIB);
    expect(s.diskFreeBytes).toBe(40_001 * MIB);
    await h.cleanup();
  });

  it('two processes, with accounts: the same; without: to the byte, as before', async () => {
    for (const accounts of [ACCOUNTS_ON, undefined]) {
      let told: LibraryStats | undefined;
      const h = await twoProcesses(
        0,
        { statfs, ...(accounts ? { accounts } : {}) },
        { onStats: (s) => (told = s) },
      );
      for (const end = Date.now() + 5000; told?.diskFreeBytes === undefined && Date.now() < end; )
        await new Promise((r) => setTimeout(r, 20));
      h.live.setLibraryStats(told!);
      const s = await health(h.base);
      expect(s.librarySnapshotBytes).toBe(accounts ? MIB : h.lib.lib.snapshotStats().snapshotBytes);
      expect(s.diskFreeBytes).toBe(accounts ? 40_001 * MIB : free);
      await h.close();
    }
  });
});
