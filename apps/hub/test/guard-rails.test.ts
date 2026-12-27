import {
  DEFAULT_THEME,
  type LiveEvent,
  type LiveState,
  lyricSlide,
  newId,
  type Output,
  type Playlist,
  type Presentation,
  type TextObject,
} from '@ordo/domain';
import type { LiveSummaryRes, RevisionInfo, Settings } from '@ordo/protocol';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { HubConfig } from '../src/config.ts';
import { createLibraryProcess, type LibraryProcess } from '../src/libproc.ts';
import { createLiveProcess, type LiveProcess } from '../src/liveproc.ts';
import {
  byType,
  type Client,
  connectWs,
  EDIT_PIN,
  login,
  OPERATE_PIN,
  song,
  startHub,
  tempDir,
  type TestHub,
} from './helpers.ts';
import { noSystemFaces } from '../src/pptx/systemFaces.ts';

/*
 * Two people at once (docs/design/39 step 0). Two operator computers, A and B, on one hub: neither ends, replaces or
 * overwrites what the other does without being asked.
 */

let hub: TestHub | undefined;
let libp: LibraryProcess | undefined;
let livep: LiveProcess | undefined;
afterEach(async () => {
  await livep?.close();
  await libp?.close();
  await hub?.cleanup();
  hub = livep = libp = undefined;
});

const live = (c: Client, event: object) =>
  c.fetch('/live/events', { method: 'POST', json: { id: newId(), event } });
const code = async (r: Promise<Response>) => (await r).status;
const until = async (ok: () => boolean | Promise<boolean>, ms = 8000) => {
  for (const end = Date.now() + ms; !(await ok()); await new Promise((r) => setTimeout(r, 20)))
    if (Date.now() > end) throw new Error('timeout');
};

async function booths() {
  hub = await startHub();
  const [a, b] = [await login(hub.url, OPERATE_PIN), await login(hub.url, OPERATE_PIN)];
  return { hub, a, b, ...(await twoServices(a)) };
}
async function twoServices(c: Client) {
  const p = await c.json<Presentation>('/presentations', { method: 'POST', json: song() });
  const make = (name: string) =>
    c.json<Playlist>('/playlists', {
      method: 'POST',
      json: {
        id: newId(),
        rev: 1,
        name,
        items: [{ id: newId(), kind: 'presentation', presentationId: p.id }],
      },
    });
  return { p, sunday: await make('Sunday'), youth: await make('Youth') };
}
/** What it takes to change the second slide's words live: the first one is on the screens. */
const fix = (p: Presentation, text: string, live: LiveState): LiveEvent => {
  const sl = live.resolved!.presentations[p.id]!.sections[0]!.slides[1]!;
  return {
    k: 'slide.editText',
    presentationId: p.id,
    slideId: sl.id,
    objectId: sl.objects.find((o) => o.type === 'text')!.id,
    text,
  } as LiveEvent;
};
const words = (p: Presentation, i: number) =>
  (p.sections[0]!.slides[i]!.objects.find((o) => o.type === 'text') as TextObject).text;

describe('Go live while another playlist is live', () => {
  it('is refused with the running one named, unless it says which one it replaces', async () => {
    const { hub, a, b, sunday, youth } = await booths();
    expect(await code(live(a, { k: 'goLive', playlistId: sunday.id }))).toBe(200);
    const no = await live(b, { k: 'goLive', playlistId: youth.id });
    expect(no.ok).toBe(false);
    expect(await no.text()).toContain('“Sunday” is live');
    expect(hub.live.state.resolved?.playlist.id).toBe(sunday.id);
    // The wrong one named: what they saw is not what runs.
    expect((await live(b, { k: 'goLive', playlistId: youth.id, replaces: youth.id + 'x' })).ok).toBe(false);
    // The same one again is the takeover of design/17, and naming it is a yes.
    expect(await code(live(b, { k: 'goLive', playlistId: sunday.id }))).toBe(200);
    expect(await code(live(b, { k: 'goLive', playlistId: youth.id, replaces: sunday.id }))).toBe(200);
    expect(hub.live.state.resolved?.playlist.id).toBe(youth.id);
  });

  it('lets one of two through when both press at the same moment', async () => {
    const { hub, a, b, sunday, youth } = await booths();
    const said = await Promise.all([
      live(a, { k: 'goLive', playlistId: sunday.id }),
      live(b, { k: 'goLive', playlistId: youth.id }),
    ]);
    expect(said.filter((r) => r.ok)).toHaveLength(1);
    expect(hub.live.state.resolved?.playlist.id).toBe(said[0]!.ok ? sunday.id : youth.id);
  });

  it('tells a window over its socket too', async () => {
    const { hub, a, b, sunday, youth } = await booths();
    await live(a, { k: 'goLive', playlistId: sunday.id });
    const ws = await connectWs(hub.url, { cookie: b.cookie });
    await ws.next(byType('welcome'));
    ws.send({ t: 'live.event', id: 'x1', event: { k: 'goLive', playlistId: youth.id } });
    const ack = await ws.next((m) => m.t === 'live.ack' && !!m.rejected);
    expect(ack.rejected).toContain('“Sunday” is live');
    ws.close();
  });
});

describe('whose service it is', () => {
  it('says when it was started and whether it was here, and forgets it at End service', async () => {
    const { a, b, sunday } = await booths();
    const t0 = Date.now();
    await live(a, { k: 'goLive', playlistId: sunday.id });
    const [atA, atB] = [
      await a.json<LiveSummaryRes>('/live/summary'),
      await b.json<LiveSummaryRes>('/live/summary'),
    ];
    expect(atA.started).toMatchObject({ here: true });
    expect(atB.started).toMatchObject({ here: false });
    expect(atB.started!.at).toBeGreaterThanOrEqual(t0);
    await live(b, { k: 'endService', at: Date.now() });
    expect((await a.json<LiveSummaryRes>('/live/summary')).started).toBeUndefined();
  });
});

describe('settings changed by two people', () => {
  it('keeps both changes of one document', async () => {
    const { a, b } = await booths();
    const base = await a.json<Settings['general']>('/settings/general');
    const patch = (c: Client, value: object) =>
      c.json<Settings['general']>('/settings/general', { method: 'PATCH', json: { base, value } });
    await patch(a, { ...base, venueName: 'Grace' });
    expect(await patch(b, { ...base, clock24h: !base.clock24h })).toMatchObject({
      venueName: 'Grace',
      clock24h: !base.clock24h,
    });
  });

  it('keeps a screen each of them added, and one of them plays the sound', async () => {
    const { a, b } = await booths();
    const base = await a.json<Output[]>('/settings/outputs');
    const add = (c: Client, name: string, hostIndex: number) =>
      c.json<Output[]>('/settings/outputs', {
        method: 'PATCH',
        json: {
          base,
          value: [
            ...base.map((o) => ({ ...o, audioMaster: false })),
            {
              id: newId(),
              name,
              kind: 'output',
              hostIndex,
              lookId: base[0]!.lookId,
              enabled: true,
              audioMaster: true,
            },
          ],
        },
      });
    await add(a, 'Lobby', 5);
    const now = await add(b, 'Stream', 6);
    expect(now.map((o) => o.name)).toEqual(expect.arrayContaining(['Lobby', 'Stream']));
    expect(now.filter((o) => o.audioMaster).map((o) => o.name)).toEqual(['Stream']);
    // a link is only ever changed by "Reset link"
    expect(now.find((o) => o.id === base[0]!.id)!.token).toBe(base[0]!.token);
  });

  it('checks what comes out as it checks what is sent', async () => {
    const { a } = await booths();
    const base = await a.json<Output[]>('/settings/outputs');
    const none = base.map((o) => ({ ...o, audioMaster: false }));
    expect(await code(a.fetch('/settings/outputs', { method: 'PATCH', json: { base, value: none } }))).toBe(
      400,
    );
    expect(await code(a.fetch('/settings/nope', { method: 'PATCH', json: { base, value: base } }))).toBe(404);
  });
});

describe('the history of the settings', () => {
  it('lists what was changed and brings it back as a new version', async () => {
    const { a, b } = await booths();
    const base = await a.json<Settings['looks']>('/settings/looks');
    const put = (looks: object[]) => a.json('/settings/looks', { method: 'PUT', json: looks });
    await put(base.map((l, i) => (i ? l : { ...l, name: 'Broken' })));
    await put(base.map((l, i) => (i ? l : { ...l, name: 'Broken' })));
    const list = await b.json<RevisionInfo[]>('/settings/looks/revisions');
    // The one from before the first save, and the change; the same save again is none.
    expect(list.map((r) => r.title)).toEqual(['Broken', '']);
    const back = await b.json('/settings/looks/restore/' + list[1]!.rev, { method: 'POST' });
    expect(back).toEqual(base);
    expect(await b.json('/settings/looks/revisions')).toHaveLength(3);
    expect(await code(b.fetch('/settings/looks/restore/999', { method: 'POST' }))).toBe(404);
  });

  it('holds no link and brings none back', async () => {
    const { hub, a } = await booths();
    const base = await a.json<Output[]>('/settings/outputs');
    await a.json('/settings/outputs', {
      method: 'PUT',
      json: base.map((o, i) => (i ? o : { ...o, name: 'Wall' })),
    });
    const kept = JSON.stringify(hub.db.prepare(`SELECT json FROM settings_revisions`).all());
    for (const o of base) expect(kept).not.toContain(o.token);
    const next = await a.json<Output>(`/outputs/${base[0]!.id}/token/rotate`, { method: 'POST' });
    const [, first, more] = await a.json<RevisionInfo[]>('/settings/outputs/revisions');
    expect(more).toBeUndefined(); // the new link is no version
    const back = await a.json<Output[]>(`/settings/outputs/restore/${first!.rev}`, { method: 'POST' });
    expect(back[0]).toMatchObject({ name: base[0]!.name, token: next.token });
  });

  it('leaves the volume alone', async () => {
    const { a } = await booths();
    const base = await a.json<Settings['audio']>('/settings/audio');
    const put = (json: object) => a.json('/settings/audio', { method: 'PUT', json });
    await put({ ...base, masterDb: -3 });
    expect(await a.json('/settings/audio/revisions')).toEqual([]);
    const pair = { id: newId(), name: 'Pair 9', left: 4, right: 5 };
    await put({ ...base, masterDb: -3, pairs: [...base.pairs, pair] });
    await put({ ...base, masterDb: -9, pairs: [...base.pairs, pair] });
    const list = await a.json<RevisionInfo[]>('/settings/audio/revisions');
    expect(list.map((r) => r.title)).toEqual(['Stereo pairs', '']);
    expect(await a.json(`/settings/audio/restore/${list[1]!.rev}`, { method: 'POST' })).toEqual({
      ...base,
      masterDb: -9,
    });
  });

  it('keeps a look that a screen uses now', async () => {
    const { a } = await booths();
    const looks = await a.json<Settings['looks']>('/settings/looks');
    const outs = await a.json<Output[]>('/settings/outputs');
    const mine = { ...looks[0]!, id: newId(), name: 'Mine' };
    await a.json('/settings/looks', { method: 'PUT', json: [...looks, mine] });
    await a.json('/settings/outputs', {
      method: 'PUT',
      json: outs.map((o, i) => (i ? o : { ...o, lookId: mine.id })),
    });
    const list = await a.json<RevisionInfo[]>('/settings/looks/revisions');
    const back = await a.json<Settings['looks']>(`/settings/looks/restore/${list.at(-1)!.rev}`, {
      method: 'POST',
    });
    expect(back.map((l) => l.name)).toContain('Mine');
  });

  it('is not for the editor PIN', async () => {
    const { hub } = await booths();
    const e = await login(hub.url, EDIT_PIN);
    expect(await code(e.fetch('/settings/looks/revisions'))).toBe(403);
    expect(await code(e.fetch('/settings/looks/restore/1', { method: 'POST' }))).toBe(403);
    expect(await code(e.fetch('/settings/looks', { method: 'PATCH', json: { base: [], value: [] } }))).toBe(
      403,
    );
  });
});

describe('what was changed live', () => {
  it('is in the library after End service, whoever pressed it and with no page to save it', async () => {
    const { hub, a, b, p, sunday } = await booths();
    await live(a, { k: 'goLive', playlistId: sunday.id });
    expect(await code(live(a, fix(p, 'how SWEET', hub.live.state)))).toBe(200);
    await live(b, { k: 'endService', at: Date.now() });
    await until(() => words(hub.lib.presentations.must(p.id), 1) === 'how SWEET');
    expect(words(hub.lib.presentations.must(p.id), 0)).toBe('Amazing grace');
    await until(() => hub.live.aside.waiting === 0);
    expect(hub.lib.presentations.must(p.id).rev).toBe(p.rev + 1);
  });

  it('leaves words that somebody else changed in the library since, and keeps their other changes', async () => {
    const { hub, a, p, sunday } = await booths();
    await live(a, { k: 'goLive', playlistId: sunday.id });
    await live(a, fix(p, 'live words', hub.live.state));
    const theirs = structuredClone(hub.lib.presentations.must(p.id));
    (theirs.sections[0]!.slides[1]!.objects.find((o) => o.type === 'text') as TextObject).text =
      'their words';
    theirs.sections[0]!.slides.push(lyricSlide('one more', DEFAULT_THEME));
    hub.lib.savePresentation(theirs, { expectedRev: theirs.rev });
    await live(a, { k: 'endService', at: Date.now() });
    await until(() => hub.live.aside.waiting === 0);
    const now = hub.lib.presentations.must(p.id);
    expect(words(now, 1)).toBe('their words');
    expect(now.sections[0]!.slides).toHaveLength(3);
  });

  it('is saved when another playlist takes its place', async () => {
    const { hub, a, p, sunday, youth } = await booths();
    await live(a, { k: 'goLive', playlistId: sunday.id });
    await live(a, fix(p, 'fixed', hub.live.state));
    await live(a, { k: 'goLive', playlistId: youth.id, replaces: sunday.id });
    await until(() => words(hub.lib.presentations.must(p.id), 1) === 'fixed');
  });

  it('of a service that ran without the hub is taken from the page, once', async () => {
    const { hub, a, p, sunday } = await booths();
    const sl = p.sections[0]!.slides[1]!;
    const json = {
      playlist: {
        id: sunday.id,
        rev: sunday.rev,
        items: sunday.items.map((it) => ({
          id: it.id,
          kind: it.kind,
          skipped: true,
          decks: [{ id: it.id }],
        })),
      },
      decks: [
        {
          id: p.id,
          rev: p.rev,
          texts: [{ slideId: sl.id, objectId: sl.objects[0]!.id, text: 'offline', place: 2 }],
        },
      ],
    };
    for (let i = 0; i < 2; i++)
      expect(await code(a.fetch('/service-fixes', { method: 'POST', json }))).toBe(204);
    expect(words(hub.lib.presentations.must(p.id), 1)).toBe('offline');
    expect(hub.lib.presentations.must(p.id).rev).toBe(p.rev + 1);
    expect(hub.lib.playlists.must(sunday.id)).toMatchObject({
      rev: sunday.rev + 1,
      items: [{ skipped: true }],
    });
    const e = await login(hub.url, EDIT_PIN);
    expect(await code(e.fetch('/service-fixes', { method: 'POST', json }))).toBe(403);
  });

  it('waits for a library that is away at End service, through a restart of the live process', async () => {
    const dir = tempDir();
    const secret = 'test-secret';
    const cfg: Partial<HubConfig> = {
      minFreeBytes: 0,
      dataDir: dir,
      domain: 'localhost',
      devPin: `${OPERATE_PIN}:${EDIT_PIN}`,
      logToStdout: false,
      logLevel: 'error',
      scheduleBackups: false,
      appsDir: join(dir, 'no-apps'),
      importRoots: [join(dir, 'import')],
      host: '127.0.0.1',
      port: 0,
      systemFaces: noSystemFaces,
    };
    libp = await createLibraryProcess(cfg, {
      secret,
      onChanges: (c, seq) => livep?.onLibraryChanges(c, seq),
    });
    livep = await createLiveProcess(cfg, { secret, libraryUrl: libp.url });
    const a = await login(livep.url, OPERATE_PIN);
    const { p, sunday } = await twoServices(a);
    await live(a, { k: 'goLive', playlistId: sunday.id });
    await live(a, fix(p, 'kept', livep.live.state));
    livep.setLibrary(undefined, 'down');
    expect(await code(live(a, { k: 'endService', at: Date.now() }))).toBe(200);
    await until(() => livep!.live.aside.waiting === 1);
    expect(words(libp.lib.presentations.must(p.id), 1)).toBe('how sweet');
    await livep.close();
    livep = await createLiveProcess(cfg, { secret, libraryUrl: libp.url });
    await until(() => words(libp!.lib.presentations.must(p.id), 1) === 'kept', 20_000);
    await until(() => livep!.live.aside.waiting === 0);
  }, 40_000);
});
