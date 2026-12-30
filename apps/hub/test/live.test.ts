import {
  type Font,
  type LiveState,
  type Media,
  newId,
  type Playlist,
  type Presentation,
  GOLIVE_ENDED_REASON,
  type ResolvedPlaylist,
} from '@ordo/domain';
import { budgetMs } from '@ordo/domain/timing.test-util.ts';
import { APP_VERSION, LiveSummaryRes } from '@ordo/protocol';
import { join } from 'node:path';
import pino from 'pino';
import { afterEach, describe, expect, it } from 'vitest';
import { openLiveDb } from '../src/db.ts';
import { LibraryLink } from '../src/librarylink.ts';
import { LiveService } from '../src/live.ts';
import { liveSummary } from '../src/routes-live.ts';
import {
  byType,
  client,
  connectWs,
  EDIT_PIN,
  login,
  OPERATE_PIN,
  sleep,
  song,
  startHub,
  type TestHub,
  tempDir,
} from './helpers.ts';

let hub: TestHub | undefined;
afterEach(async () => {
  await hub?.cleanup();
  hub = undefined;
});

function fakeMedia(h: TestHub, state: Media['state'] = 'ready', name = 'bg'): Media {
  const hash = newId().toLowerCase().padEnd(64, '0').slice(0, 64);
  const m = h.lib.media.insert({
    id: newId(),
    rev: 1,
    name,
    tags: [],
    kind: 'video',
    original: { hash, bytes: 10, mime: 'video/mp4', path: `media/${hash.slice(0, 2)}/${hash}.mp4` },
    delivery: { hash: `d${hash.slice(1)}`, bytes: 5, mime: 'video/mp4', path: 'x' },
    poster: { hash: `p${hash.slice(1)}`, bytes: 1, mime: 'image/jpeg', path: 'y' },
    state,
    loop: true,
    isBackground: true,
  });
  return m;
}

function fakeFont(h: TestHub, family: string, weight: number): Font {
  const hash = `f${weight}`.padEnd(64, 'a');
  return h.lib.fonts.upsertFont({
    family,
    weight,
    style: 'normal',
    file: { hash, bytes: 3, mime: 'font/woff2', path: `fonts/${hash}.woff2` },
    source: 'upload',
  });
}

async function setup(h: TestHub) {
  const bg = fakeMedia(h);
  const p = h.lib.savePresentation({ ...song(), backgroundMediaId: bg.id }, { create: true });
  const loop: Presentation = {
    ...song('Announcements'),
    kind: 'slides',
  };
  const lp = h.lib.savePresentation(loop, { create: true });
  const pl = h.lib.playlists.insert({
    id: newId(),
    rev: 1,
    name: 'Sunday',
    items: [
      { id: newId(), kind: 'presentation', presentationId: p.id },
      {
        id: newId(),
        kind: 'loop',
        defaultSlideMs: 1000,
        entries: [{ id: newId(), kind: 'presentation', presentationId: lp.id }],
      },
    ],
  });
  return { bg, p, lp, pl };
}

describe('GET /live/summary', () => {
  it('tells an edit session what is live and what is locked, without the full state or tokens', async () => {
    hub = await startHub();
    const { p, lp, pl } = await setup(hub);
    const ed = await login(hub.url, EDIT_PIN);
    const op = await login(hub.url, OPERATE_PIN);
    expect(await ed.json('/live/summary')).toEqual({ seq: 0, mode: 'idle', lockedPresentationIds: [] });
    // The full state stays operate-only; an output token gets no summary.
    expect((await ed.fetch('/live')).status).toBe(403);
    const tok = hub.lib.getSetting('outputs')[0]!.token!;
    expect((await client(hub.url, '', { 'x-ordo-token': tok }).fetch('/live/summary')).status).toBe(403);
    expect((await client(hub.url).fetch('/live/summary')).status).toBe(401);

    await op.json('/live/events', { method: 'POST', json: { k: 'goLive', playlistId: pl.id } });
    await op.json('/live/events', { method: 'POST', json: { k: 'next', at: Date.now() } });
    const sum = await ed.json<LiveSummaryRes>('/live/summary');
    expect(LiveSummaryRes.parse(sum)).toEqual(sum);
    expect(sum.mode).toBe('live');
    expect(sum.playlistId).toBe(pl.id);
    expect(sum.playlistName).toBe('Sunday');
    expect(sum.liveLabel).toBeTruthy();
    expect(sum.lockedPresentationIds.sort()).toEqual([p.id, lp.id].sort());
    expect(Object.keys(sum).sort()).toEqual(
      ['seq', 'mode', 'playlistId', 'playlistName', 'liveLabel', 'lockedPresentationIds', 'started'].sort(),
    );
    // The same answer for an operate session. What it lists can be edited (design/39 §6).
    expect(await op.json('/live/summary')).toEqual({ ...sum, started: { ...sum.started, here: true } });
    expect((await ed.fetch(`/presentations/${p.id}`, { method: 'PUT', json: { ...p } })).status).toBe(200);

    await op.json('/live/events', { method: 'POST', json: { k: 'endService', at: Date.now() } });
    expect(await ed.json('/live/summary')).toMatchObject({ mode: 'idle', lockedPresentationIds: [] });
  });

  it('summarises a live state and drops anything outside the contract', () => {
    const state = {
      seq: 3,
      mode: 'live',
      live: 0,
      cues: [{ index: 0, itemId: 'i', itemIndex: 0, kind: 'slide', label: 'Verse 1' }],
      resolved: { playlist: { id: 'pl', name: 'Sunday', items: [] } },
    } as unknown as LiveState;
    expect(liveSummary(state, new Set(['a', 'b']))).toEqual({
      seq: 3,
      mode: 'live',
      playlistId: 'pl',
      playlistName: 'Sunday',
      liveLabel: 'Verse 1',
      lockedPresentationIds: ['a', 'b'],
    });
    expect(liveSummary({ ...state, mode: 'idle', resolved: undefined } as LiveState, ['a'])).toEqual({
      seq: 3,
      mode: 'idle',
      lockedPresentationIds: [],
    });
  });
});

describe('goLive resolution and manifest', () => {
  it('resolves presentations, media, fonts (all weights of used families), looks and files', async () => {
    hub = await startHub();
    const { bg, p, pl } = await setup(hub);
    fakeFont(hub, 'Inter', 400);
    fakeFont(hub, 'Inter', 700);
    fakeFont(hub, 'Unused', 400);
    const op = await login(hub.url, OPERATE_PIN);
    const r = await op.json<{ seq: number }>('/live/events', {
      method: 'POST',
      json: { id: 'c1', event: { k: 'goLive', playlistId: pl.id } },
    });
    expect(r.seq).toBe(1);
    const live = await op.json<{ state: LiveState }>('/live');
    const res = live.state.resolved!;
    expect(live.state.mode).toBe('live');
    expect(Object.keys(res.presentations)).toContain(p.id);
    expect(Object.keys(res.media)).toEqual([bg.id]);
    expect(res.fonts.map((f) => `${f.family}:${f.weight}`).sort()).toEqual(['Inter:400', 'Inter:700']);
    expect(res.looks.length).toBe(4);
    expect(res.files.map((f) => f.hash).sort()).toEqual(
      [bg.delivery!.hash, bg.poster!.hash, ...res.fonts.map((f) => f.file.hash)].sort(),
    );
    const manifest = await op.json<{ manifestId: string; files: unknown[]; resolved: ResolvedPlaylist }>(
      '/cache/manifest',
    );
    expect(manifest.manifestId).toBe(res.manifestId);
    expect(manifest.files.length).toBe(4);
    // A token reads the same manifest.
    const tok = hub.lib.getSetting('outputs')[0]!.token!;
    expect(
      (await client(hub.url, '', { 'x-ordo-token': tok }).json<{ manifestId: string }>('/cache/manifest'))
        .manifestId,
    ).toBe(res.manifestId);
  });

  it('refuses to go live while referenced media is not ready', async () => {
    hub = await startHub();
    const { pl } = await setup(hub);
    const pending = fakeMedia(hub, 'processing', 'Countdown');
    const p2 = hub.lib.playlists.update(pl.id, {
      ...pl,
      items: [...pl.items, { id: newId(), kind: 'media', mediaId: pending.id }],
    });
    const op = await login(hub.url, OPERATE_PIN);
    const res = await op.fetch('/live/events', { method: 'POST', json: { k: 'goLive', playlistId: p2.id } });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: { message: string } }).error.message).toMatch(
      /"Countdown" is still processing/,
    );
    // A client-resolved goLive is never accepted.
    const forged = await op.fetch('/live/events', { method: 'POST', json: { k: 'goLive', resolved: {} } });
    expect(forged.status).toBeGreaterThanOrEqual(400);
  });

  it('maps /actions through actionToEvent with at = now + 33 ms', async () => {
    hub = await startHub();
    const { pl } = await setup(hub);
    const op = await login(hub.url, OPERATE_PIN);
    await op.json('/live/events', { method: 'POST', json: { k: 'goLive', playlistId: pl.id } });
    const before = Date.now();
    const r = await op.json<{ seq: number }>('/actions', { method: 'POST', json: { id: 'next' } });
    expect(r.seq).toBe(2);
    expect(hub.live.state.live).toBe(0);
    const at = hub.live.state.layers.slide.at;
    expect(at).toBeGreaterThanOrEqual(before + 33);
    expect(at).toBeLessThan(Date.now() + 100);
    expect(await op.json('/actions', { method: 'POST', json: { id: 'launchOutputs' } })).toMatchObject({
      ignored: true,
    });
    expect((await op.fetch('/actions', { method: 'POST', json: { id: 'bogus' } })).status).toBe(400);
  });

  it('auto-advances a loop', async () => {
    hub = await startHub();
    const { pl } = await setup(hub);
    hub.live.submit({ k: 'goLive', playlistId: pl.id }, { role: 'operate' });
    // The loop starts at cue 2 (after two song slides).
    hub.live.submit({ k: 'go', cueIndex: 2, at: Date.now() }, { role: 'operate' });
    expect(hub.live.state.live).toBe(2);
    await sleep(500);
    expect(hub.live.state.live).toBe(2);
    await sleep(800);
    expect(hub.live.state.live).toBe(3);
    expect(hub.live.state.layers.slide.at - hub.live.state.cues.length).toBeGreaterThan(0);
    await sleep(1000);
    expect(hub.live.state.live).toBe(2); // wraps within the item
  });
});

describe('WebSocket live flow', () => {
  it('hello → welcome + state; event → ack + delta to everyone; resync; time sync', async () => {
    hub = await startHub();
    const { pl } = await setup(hub);
    const op = await login(hub.url, OPERATE_PIN);
    const out = hub.lib.getSetting('outputs')[0]!;
    const a = await connectWs(hub.url, { cookie: op.cookie });
    const w = await a.next(byType('welcome'));
    expect(w).toMatchObject({ role: 'operate', seq: 0, appVersion: APP_VERSION });
    expect(typeof w.hubMs).toBe('number');
    expect((await a.next(byType('live.state'))).seq).toBe(0);
    const o = await connectWs(hub.url, { token: out.token, hello: { role: 'output', outputId: out.id } });
    expect((await o.next(byType('welcome'))).role).toBe('output');
    await o.next(byType('live.state'));

    a.send({ t: 'live.event', id: 'e1', event: { k: 'goLive', playlistId: pl.id } });
    const ack = await a.next(byType('live.ack'));
    expect(ack).toMatchObject({ id: 'e1', seq: 1 });
    const d = await o.next(byType('live.delta'));
    expect(d).toMatchObject({ seq: 1, fromSeq: 0, id: 'e1' });
    expect((d.event as { k: string; resolved: ResolvedPlaylist }).resolved.playlist.id).toBe(pl.id);
    a.send({ t: 'live.event', id: 'e2', event: { k: 'next', at: Date.now() + 33 } });
    expect(await o.next(byType('live.delta'))).toMatchObject({ seq: 2, fromSeq: 1, id: 'e2' });
    a.send({ t: 'live.event', id: 'bad', event: { k: 'nope' } });
    // Invalid messages are dropped (schema), unknown playlists are rejected with a reason.
    a.send({ t: 'live.event', id: 'e3', event: { k: 'goLive', playlistId: 'missing', replaces: pl.id } });
    expect((await a.next((m) => m.t === 'live.ack' && m.id === 'e3')).rejected).toMatch(/no longer exists/);

    o.send({ t: 'live.resync' });
    const st = await o.next(byType('live.state'));
    expect(st.seq).toBe(2);
    expect((st.state as LiveState).live).toBe(0);

    const c = Date.now();
    o.send({ t: 'time.ping', c });
    const pong = await o.next(byType('time.pong'));
    expect(pong.c).toBe(c);
    expect(Math.abs((pong.s as number) - Date.now())).toBeLessThan(1000);

    // Outputs may only send media.ended / audio.ended.
    o.send({ t: 'live.event', id: 'o1', event: { k: 'next', at: 1 } });
    expect((await o.next(byType('live.ack'))).rejected).toMatch(/only report/);
    o.send({ t: 'live.event', id: 'o2', event: { k: 'media.ended', cueIndex: 0, at: 1 } });
    expect((await o.next(byType('live.ack'))).rejected).toMatch(/stale/);
    a.close();
    o.close();
  });

  it('rejects stale app versions, bad origins and tokenless sockets', async () => {
    hub = await startHub();
    const op = await login(hub.url, OPERATE_PIN);
    const v = await connectWs(hub.url, {
      cookie: op.cookie,
      hello: { role: 'operate', appVersion: '0.0.1' },
    });
    expect((await v.next(byType('bye'))).reason).toBe('version');
    const anon = await connectWs(hub.url, { hello: { role: 'operate' } });
    expect((await anon.next(byType('bye'))).reason).toBe('unauthorized');
    await expect(connectWs(hub.url, { cookie: op.cookie, origin: 'https://evil.example' })).rejects.toThrow(
      /403/,
    );
    const ok = await connectWs(hub.url, { cookie: op.cookie, origin: 'http://op.localhost:8080' });
    await ok.next(byType('welcome'));
    ok.close();
  });

  it('aggregates health once per second and relays rtc signalling', async () => {
    hub = await startHub();
    const op = await login(hub.url, OPERATE_PIN);
    const outs = hub.lib.getSetting('outputs');
    const out = outs[0]!;
    const a = await connectWs(hub.url, { cookie: op.cookie });
    await a.next(byType('welcome'));
    const o = await connectWs(hub.url, { token: out.token, hello: { role: 'output', outputId: out.id } });
    await o.next(byType('welcome'));
    o.send({
      t: 'health',
      health: { presented: 60, missed: 0, longTasks: 0, cache: { ready: 3, total: 4 } },
    });
    const hs = await a.next((m) => {
      if (m.t !== 'health.summary') return false;
      const e = (m.outputs as Record<string, { presented: number; connected: boolean }>)[out.id];
      return e?.presented === 60;
    });
    const entries = hs.outputs as Record<string, { connected: boolean; name: string; lastSeen: number }>;
    expect(entries[out.id]).toMatchObject({ connected: true, name: 'Audience 1' });
    expect(entries[outs[1]!.id]).toMatchObject({ connected: false, name: 'Audience 2', lastSeen: 0 });

    a.send({ t: 'rtc.signal', to: out.id, sdp: { type: 'offer', sdp: 'x' } });
    expect(await o.next(byType('rtc.signal'))).toMatchObject({ from: 'operator', to: out.id });
    o.send({ t: 'rtc.signal', to: 'operator', sdp: { type: 'answer', sdp: 'y' } });
    expect(await a.next(byType('rtc.signal'))).toMatchObject({ from: out.id, to: 'operator' });

    o.close();
    await a.next(
      (m) =>
        m.t === 'health.summary' && !(m.outputs as Record<string, { connected: boolean }>)[out.id]!.connected,
    );
    a.close();
  });

  it('adopts operator state per design/17', async () => {
    hub = await startHub();
    const { pl } = await setup(hub);
    const op = await login(hub.url, OPERATE_PIN);
    // Operator state from degraded mode: live on pl at seq 10.
    hub.live.submit({ k: 'goLive', playlistId: pl.id }, { role: 'operate' });
    const opState: LiveState = { ...hub.live.state, seq: 10, live: 1 };
    // Hub restarted idle → accepts.
    hub.live.state = { ...hub.live.state, mode: 'idle', resolved: undefined, seq: 3 };
    const a = await connectWs(hub.url, { cookie: op.cookie });
    await a.next(byType('live.state'));
    a.send({ t: 'live.adopt', state: opState });
    expect(await a.next(byType('live.ack'))).toMatchObject({ id: 'adopt', seq: 10 });
    const st = await a.next(byType('live.state'));
    expect(st.seq).toBe(10);
    expect(hub.live.state.live).toBe(1);
    // Same playlist but hub newer → refused, operator gets the hub's state.
    a.send({ t: 'live.adopt', state: { ...opState, seq: 5 } });
    expect((await a.next(byType('live.ack'))).rejected).toMatch(/newer/);
    await a.next(byType('live.state'));
    // Different playlist → refused unless forced.
    const other = hub.lib.playlists.insert({ ...pl, id: newId() } as Playlist);
    const otherState = { ...opState, seq: 20, resolved: { ...opState.resolved!, playlist: other } };
    a.send({ t: 'live.adopt', state: otherState });
    expect((await a.next(byType('live.ack'))).rejected).toMatch(/different playlist/);
    a.send({ t: 'live.adopt', state: otherState, force: true });
    expect(await a.next((m) => m.t === 'live.ack' && !m.rejected)).toMatchObject({ seq: 20 });
    expect(hub.live.state.resolved?.playlist.id).toBe(other.id);
    a.close();
  });

  it('restores live state after a restart from snapshot + journal', async () => {
    const first = await startHub();
    const dir = first.dir;
    const { pl } = await setup(first);
    first.live.submit({ k: 'goLive', playlistId: pl.id }, { role: 'operate' });
    first.live.submit({ k: 'next', at: Date.now() }, { role: 'operate' });
    first.live.submit({ k: 'next', at: Date.now() }, { role: 'operate' });
    await first.close();
    hub = await startHub({ dataDir: dir });
    expect(hub.live.state.seq).toBe(3);
    expect(hub.live.state.mode).toBe('live');
    expect(hub.live.state.live).toBe(1);
    // Journal replay without a fresh snapshot.
    hub.live.submit({ k: 'next', at: Date.now() }, { role: 'operate' });
    hub.live.restore();
    expect(hub.live.state.seq).toBe(4);
    expect(hub.live.rows.journalTail(10).map((j) => j.seq)).toEqual([1, 2, 3, 4]);
  });
});

// --- Going live beside the running service (design/29 §2.3 M8) -------------------------------------------

/** A goLive bundle of one song for playlist `id`. */
function bundleOf(id: string) {
  const p = song(`Song of ${id}`);
  return {
    playlist: {
      id,
      rev: 1,
      name: id,
      items: [{ id: `${id}-i1`, kind: 'presentation', presentationId: p.id }],
    },
    presentations: { [p.id]: p },
    media: {},
    fonts: [],
    looks: [],
    general: {},
  };
}

/**
 * A library whose goLive answer for `slow` streams over `slowMs` (its headers at once, then a chunk every
 * 100 ms), and whose other answers come at once. Aborting the request errors the stream, as fetch does.
 */
function slowLibrary(slow: string, slowMs: number) {
  const fetcher = (async (url: string, init?: RequestInit) => {
    const u = String(url);
    if (u.includes('/internal/context'))
      return Response.json({
        settings: { outputs: [], looks: [], general: {}, audio: {}, surfaces: {} },
        fonts: [],
      });
    const m = /\/internal\/golive\/([^/?]+)/.exec(u);
    if (!m) return new Response('{}', { status: 404 });
    const id = decodeURIComponent(m[1]!);
    const bytes = new TextEncoder().encode(JSON.stringify(bundleOf(id)));
    if (id !== slow) return new Response(bytes, { headers: { 'content-type': 'application/json' } });
    const steps = Math.max(1, Math.round(slowMs / 100));
    const stream = new ReadableStream<Uint8Array>({
      async start(ctrl) {
        let aborted = false;
        init?.signal?.addEventListener('abort', () => {
          aborted = true;
          ctrl.error(new Error('This operation was aborted'));
        });
        for (let i = 0; i < steps; i++) {
          await sleep(slowMs / steps);
          if (aborted) return;
          ctrl.enqueue(
            bytes.slice(Math.floor((i * bytes.length) / steps), Math.floor(((i + 1) * bytes.length) / steps)),
          );
        }
        ctrl.close();
      },
    });
    return new Response(stream, {
      headers: { 'content-type': 'application/json', 'content-length': String(bytes.length) },
    });
  }) as unknown as typeof fetch;
  return fetcher;
}

describe('going live beside the running service (design/29 M8)', () => {
  it('GO, Next and Clear during a slow prepare apply to the running service at once; the goLive applies when prepared', async () => {
    const db = openLiveDb(join(tempDir(), 'live.db'));
    const link = new LibraryLink(db, pino({ level: 'silent' }), 'secret', slowLibrary('later', 1200));
    link.setLibrary('http://library', 'up');
    const live = new LiveService(db, link, pino({ level: 'silent' }), { snapshotIntervalMs: 60_000 });
    await live.submitQueued({ k: 'goLive', playlistId: 'now' }, { role: 'operate' });
    expect(live.state.resolved?.playlist.id).toBe('now');
    const t0 = Date.now();
    const goLive = live.submitQueued(
      { k: 'goLive', playlistId: 'later', replaces: 'now' },
      { role: 'operate' },
    );
    await sleep(50);
    const waits: number[] = [];
    for (const cmd of [
      { k: 'go' as const, cueIndex: 0, at: Date.now() + 33 },
      { k: 'next' as const, at: Date.now() + 33 },
      { k: 'clear' as const, layer: 'slide' as const, at: Date.now() + 33 },
    ]) {
      const t = Date.now();
      await live.submitQueued(cmd, { role: 'operate' });
      waits.push(Date.now() - t);
      // Each applied to the running service, not to the one being prepared.
      expect(live.state.resolved?.playlist.id).toBe('now');
    }
    expect(live.state.live).toBe(1);
    expect(live.state.layers.slide.content).toBeNull();
    // Not queued behind the 1.2 s fetch: each within one turn of the loop.
    expect(Math.max(...waits)).toBeLessThan(budgetMs(150));
    await goLive;
    expect(Date.now() - t0).toBeGreaterThanOrEqual(1100);
    expect(live.state.resolved?.playlist.id).toBe('later');
    expect(live.state.resolved?.degraded).toBeUndefined();
    db.close();
  });

  it('End service sent while a goLive is being prepared ends the service: the goLive is cancelled, not applied after it', async () => {
    const db = openLiveDb(join(tempDir(), 'live.db'));
    const link = new LibraryLink(db, pino({ level: 'silent' }), 'secret', slowLibrary('later', 1500));
    link.setLibrary('http://library', 'up');
    const live = new LiveService(db, link, pino({ level: 'silent' }), { snapshotIntervalMs: 60_000 });
    await live.submitQueued({ k: 'goLive', playlistId: 'now' }, { role: 'operate' });
    const goLive = live.submitQueued({ k: 'goLive', playlistId: 'later' }, { role: 'operate' });
    const settled = goLive.then(
      () => 'applied',
      (e: unknown) => (e as Error).message,
    );
    await sleep(300);
    const t = Date.now();
    await live.submitQueued({ k: 'endService', at: Date.now() + 33 }, { role: 'operate' });
    // End service applies at once, not after the fetch.
    expect(Date.now() - t).toBeLessThan(budgetMs(150));
    expect(live.state.mode).toBe('idle');
    // The goLive sent before it settles soon (its fetch abandoned) and quietly: the operator ended the service.
    expect(await settled).toBe(GOLIVE_ENDED_REASON);
    expect(Date.now() - t).toBeLessThan(budgetMs(1000));
    await sleep(1500);
    expect(live.state.mode).toBe('idle');
    expect(live.state.resolved).toBeUndefined();
    // A goLive sent after End service still goes live.
    await live.submitQueued({ k: 'goLive', playlistId: 'later' }, { role: 'operate' });
    expect(live.state.resolved?.playlist.id).toBe('later');
    live.stop();
    db.close();
  });

  it('a goLive sent right after End service prepares afresh and goes live; the one before it is cancelled', async () => {
    const db = openLiveDb(join(tempDir(), 'live.db'));
    const link = new LibraryLink(db, pino({ level: 'silent' }), 'secret', slowLibrary('later', 600));
    link.setLibrary('http://library', 'up');
    const live = new LiveService(db, link, pino({ level: 'silent' }), { snapshotIntervalMs: 60_000 });
    await live.submitQueued({ k: 'goLive', playlistId: 'now' }, { role: 'operate' });
    const before = live.submitQueued({ k: 'goLive', playlistId: 'later' }, { role: 'operate' }).then(
      () => 'applied',
      (e: unknown) => (e as Error).message,
    );
    await sleep(200);
    const end = live.submitQueued({ k: 'endService', at: Date.now() + 33 }, { role: 'operate' });
    const after = live.submitQueued({ k: 'goLive', playlistId: 'later' }, { role: 'operate' });
    await end;
    expect(live.state.mode).toBe('idle');
    await after;
    expect(await before).toBe(GOLIVE_ENDED_REASON);
    expect(live.state.mode).toBe('live');
    expect(live.state.resolved?.playlist.id).toBe('later');
    expect(live.state.resolved?.degraded).toBeUndefined();
    live.stop();
    db.close();
  });
});
