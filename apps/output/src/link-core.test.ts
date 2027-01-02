import { HubConnection, joinState, OutputLink } from '@ordo/client';
import { type Font, type LiveState, type Media, expandCues, slideContent } from '@ordo/domain';
import { CONTENT_CASES } from '@ordo/domain/content.test-util.ts';
import { EMPTY_TELEMETRY, type FromAsset, findSlide, type ToAsset, type ToRender } from '@ordo/renderer';
import { initialState, reduce } from '@ordo/live-state';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { liveState, slideLive } from '../../../packages/renderer/src/fixtures.test-util.ts';
import type { OutputConfigRes } from '@ordo/protocol';
import type { HostStatus, LinkToMain, SlotStatus } from './host-protocol.ts';
import { LinkCore } from './link-core.ts';
import { FLIP_QUIET_MS } from './link/late-units.ts';
import { LATE_HOLD_MS } from './late.ts';
import { monoNow } from './picture-contract.ts';
import { MemoryStreamStore } from './opfs.ts';

// B2 perf round 2 (plan §6 "the liveDigest memo hit rate"): the link digests a composite's live objects with the
// domain's sha256Text; the spy calls through and counts those digests (their input starts `{"live":`).
const digests = vi.hoisted(() => ({ n: 0 }));
vi.mock('@ordo/domain', async (orig) => {
  const m = await orig<typeof import('@ordo/domain')>();
  return {
    ...m,
    sha256Text: (text: string) => {
      if (text.startsWith('{"live":')) digests.n++;
      return m.sha256Text(text);
    },
  };
});

/** A minimal output config: this output is (or is not) the audio master. */
const config = (audioMaster: boolean, name = 'Audience 1'): OutputConfigRes =>
  ({
    output: { id: 'o1', name, kind: 'output', hostIndex: 1, lookId: 'look-main', enabled: true, audioMaster },
    looks: [],
    audio: {},
    general: {},
    fonts: [],
  }) as unknown as OutputConfigRes;

/** The video cue of the fixture plan live and playing since `startedAt` (hub ms). */
function videoLive(startedAt: number, seq = 2): LiveState {
  const s = liveState();
  const i = s.cues.findIndex((c) => c.mediaId === 'vid');
  return {
    ...s,
    seq,
    live: i,
    layers: {
      ...s.layers,
      media: {
        content: {
          kind: 'media',
          cueIndex: i,
          mediaId: 'vid',
          mediaKind: 'video',
          loop: false,
          onEnd: 'advance',
          state: 'playing',
          startedAt,
          positionMs: 0,
        },
        at: startedAt,
        seq,
      },
    },
  };
}

const hostStatus = (slots: Partial<SlotStatus>[] = []): HostStatus => ({
  slots: slots.map((x, i) => ({ id: i, key: '', srcId: '0', dropped: 0, positionMs: 0, ...x })),
  longTasks: 0,
  workers: [],
  rafTicks: 1,
  visible: true,
  hold: false,
  log: [],
});

/** The link worker's core with a fake hub, in-memory stores and real MessageChannels to fake workers. */
function setup(deps: Partial<ConstructorParameters<typeof LinkCore>[0]> = {}) {
  const hub = new HubConnection({ role: 'output', appVersion: 't', url: 'ws://unused' });
  const sent: unknown[] = [];
  hub.start = () => undefined;
  hub.send = (m) => {
    sent.push(m);
    return true;
  };
  const link = new OutputLink({
    role: 'output',
    appVersion: 't',
    hub,
    fallback: null,
    outputId: 'o1',
    token: 't',
  });
  const posts: LinkToMain[] = [];
  const kv = new Map<string, unknown>();
  const core = new LinkCore({
    link,
    store: new MemoryStreamStore(),
    json: { get: async (k) => kv.get(k) as never, set: async (k, v) => void kv.set(k, v) },
    post: (m) => posts.push(m),
    width: 640,
    height: 360,
    testMode: true,
    fetchConfig: () => Promise.reject(new Error('offline')),
    fetchNetwork: () => Promise.reject(new Error('offline')),
    ...deps,
  });
  const render = new MessageChannel();
  const asset = new MessageChannel();
  const toRender: ToRender[] = [];
  const toAsset: ToAsset[] = [];
  render.port2.onmessage = (e) => toRender.push(e.data);
  asset.port2.onmessage = (e) => toAsset.push(e.data);
  core.onPorts(render.port1, asset.port1, { link: 0, render: 0, asset: 0 });
  const close = () => {
    render.port1.close();
    render.port2.close();
    asset.port1.close();
    asset.port2.close();
  };
  return { core, hub, link, sent, posts, toRender, toAsset, asset, render, close };
}

const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));
const stateMsg = (state: LiveState) => ({ t: 'live.state' as const, v: 1 as const, seq: state.seq, state });

describe('link worker core', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('resyncs on an invariant violation and reloads when the resync still violates', async () => {
    const t = setup();
    await t.core.start();
    t.hub.connected = true;
    t.hub.emit('status', { connected: true });
    t.hub.emit('state', stateMsg(slideLive(0)));
    expect(t.posts.some((p) => p.t === 'reload')).toBe(false);
    const bad = { ...slideLive(0), seq: 5, live: 99 };
    t.hub.emit('state', stateMsg(bad));
    expect(t.sent).toContainEqual({ t: 'live.resync' });
    expect(t.posts.some((p) => p.t === 'reload')).toBe(false);
    t.hub.emit('state', stateMsg({ ...bad, seq: 6 }));
    expect(t.posts.find((p) => p.t === 'reload')).toMatchObject({
      reason: expect.stringMatching(/invariants/),
    });
    t.close();
  });

  it('a malformed delta keeps the state and asks for a full one', async () => {
    const t = setup();
    await t.core.start();
    t.hub.connected = true;
    t.hub.emit('status', { connected: true });
    t.hub.emit('state', stateMsg(slideLive(0)));
    const before = t.core.state();
    t.core.injectDelta({
      t: 'live.delta',
      v: 1,
      seq: before.seq + 1,
      fromSeq: before.seq,
      event: { k: 'go', cueIndex: 'x' },
    });
    t.core.injectDelta({ nonsense: true });
    expect(t.core.state()).toBe(before);
    expect(t.sent.filter((m) => (m as { t: string }).t === 'live.resync').length).toBeGreaterThanOrEqual(1);
    t.close();
  });

  it('quarantines a slide that keeps failing to rasterize and stops flipping to it', async () => {
    const t = setup();
    await t.core.start();
    t.hub.emit('state', stateMsg(slideLive(0)));
    await tick();
    const job = t.toAsset.find((m) => m.t === 'job' && m.job.kind === 'slide' && m.job.cueIndex === 0);
    expect(job).toBeDefined();
    const key = job!.t === 'job' ? job!.job.key : '';
    for (let i = 0; i < 3; i++)
      t.asset.port2.postMessage({ t: 'error', layer: 1, key, error: 'boom' } satisfies FromAsset);
    await tick(30);
    const st = t.core.introspect() as { quarantined: string[] };
    expect(st.quarantined).toEqual([key]);
    expect(t.core.buildHealth().quarantined).toEqual({ count: 1, items: [key] });
    t.toRender.length = 0;
    t.core.sync();
    // A new flip of the slide layer never names the quarantined key.
    expect(t.toRender.some((m) => m.t === 'flip' && m.key === key)).toBe(false);
    // End service lifts the quarantine.
    t.hub.emit('state', stateMsg({ ...liveState(), mode: 'idle', cues: [], resolved: undefined, seq: 9 }));
    expect((t.core.introspect() as { quarantined: string[] }).quarantined).toEqual([]);
    t.close();
  });

  it('quarantines a slide whose drawing keeps restarting the asset worker', async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ['setInterval', 'Date'] });
    const t = setup();
    await t.core.start();
    t.hub.emit('state', stateMsg(slideLive(0)));
    await tick();
    const job = t.toAsset.find((m) => m.t === 'job' && m.job.kind === 'slide' && m.job.cueIndex === 0);
    const key = job?.t === 'job' ? job.job.key : '';
    expect(key).not.toBe('');
    const channels: MessageChannel[] = [];
    for (let gen = 1; gen <= 3; gen++) {
      // The worker missed its heartbeat while drawing the slide: the supervisor restarted it.
      const render = new MessageChannel();
      const asset = new MessageChannel();
      asset.port2.onmessage = (e) => t.toAsset.push(e.data);
      channels.push(render, asset);
      t.toAsset.length = 0;
      t.core.onPorts(render.port1, asset.port1, { link: 0, render: 0, asset: gen });
      vi.setSystemTime(Date.now() + 3100); // past the retry wait: the slide is armed again
      t.core.sync();
      await tick(20);
      if (gen < 3) expect(t.toAsset.some((m) => m.t === 'job' && m.job.key === key)).toBe(true);
    }
    expect((t.core.introspect() as { quarantined: string[] }).quarantined).toEqual([key]);
    expect(t.toAsset.some((m) => m.t === 'job' && m.job.key === key)).toBe(false);
    for (const c of channels) {
      c.port1.close();
      c.port2.close();
    }
    t.close();
  });

  it('measures main-thread stalls from the host ticks', async () => {
    const t = setup();
    t.core.onTick();
    await tick(120);
    t.core.onTick();
    expect(t.core.buildHealth().mainThreadStallMs).toBeGreaterThanOrEqual(100);
    t.close();
  });

  it('reports a clip that ended while no link worker was alive, from the host status (once)', async () => {
    const t = setup();
    await t.core.start();
    t.core.applyConfig(config(true));
    t.hub.connected = true;
    t.hub.emit('status', { connected: true });
    t.hub.emit('state', stateMsg(videoLive(Date.now() - 61_000)));
    const key = (t.core.introspect() as { keys: { live: { media: string } } }).keys.live.media;
    expect(key).toMatch(/^md\|/);
    const ended = () =>
      t.sent.filter((m) => (m as { event?: { k: string } }).event?.k === 'media.ended') as {
        event: { cueIndex: number };
      }[];
    t.core.onHost(hostStatus([{}, {}, { key, ended: true, ready: true, durationMs: 60_000 }]));
    expect(ended()).toHaveLength(1);
    expect(ended()[0]!.event.cueIndex).toBe(t.core.state().live);
    t.core.onHost(hostStatus([{}, {}, { key, ended: true, ready: true, durationMs: 60_000 }]));
    expect(ended()).toHaveLength(1);
    t.close();
  });

  it('has the next video of a running loop loaded while its slide is on, and says which start has ended', async () => {
    const t = setup();
    await t.core.start();
    t.core.applyConfig(config(true));
    t.hub.connected = true;
    t.hub.emit('status', { connected: true });
    const was = liveState().resolved!;
    const loop = {
      id: 'l',
      kind: 'loop' as const,
      defaultSlideMs: 8000,
      entries: [
        { id: 'e1', kind: 'presentation' as const, presentationId: 'talk', hiddenSlides: ['t2'] },
        { id: 'e2', kind: 'media' as const, mediaId: 'vid' },
      ],
    };
    const resolved = { ...was, plan: { ...was.plan, items: [loop, was.plan.items[0]!] } };
    let s = reduce(initialState(), { k: 'goLive', resolved });
    const now = Date.now();
    s = reduce(s, { k: 'go', cueIndex: 0, at: now - 100 });
    // The song after the loop is armed, so nothing but the loop itself asks for the video.
    expect(s.cues[s.armed!]!.presentationId).toBe('song');
    t.hub.emit('state', stateMsg({ ...s, seq: 2 }));
    await tick();
    const next = s.cues.findIndex((c) => c.mediaId === 'vid');
    s = reduce(s, { k: 'go', cueIndex: next, at: now - 60_500 });
    const startedAt = s.layers.media.content!.startedAt;
    const loads = JSON.stringify(t.posts.filter((m) => m.t === 'media'));
    expect(loads).toContain('d2');
    t.hub.emit('state', stateMsg({ ...s, seq: 3 }));
    const key = (t.core.introspect() as { keys: { live: { media: string } } }).keys.live.media;
    t.core.onHost(hostStatus([{}, {}, { key, ended: true, ready: true, durationMs: 60_000 }]));
    const ended = t.sent
      .map((m) => (m as { event?: { k: string } }).event)
      .filter((e) => e?.k === 'media.ended');
    expect(ended).toEqual([expect.objectContaining({ cueIndex: next, startedAt })]);
    t.close();
  });

  it('does not report an end from an element still ended from an earlier play, nor when not the master', async () => {
    const t = setup();
    await t.core.start();
    t.core.applyConfig(config(true));
    t.hub.connected = true;
    t.hub.emit('status', { connected: true });
    // Restarted a second ago: the element's "ended" is from the previous play.
    t.hub.emit('state', stateMsg(videoLive(Date.now() - 1000)));
    const key = (t.core.introspect() as { keys: { live: { media: string } } }).keys.live.media;
    t.core.onHost(hostStatus([{}, {}, { key, ended: true, durationMs: 60_000 }]));
    const isEnded = (m: unknown) => (m as { event?: { k: string } }).event?.k === 'media.ended';
    expect(t.sent.some(isEnded)).toBe(false);
    const u = setup();
    await u.core.start();
    u.core.applyConfig(config(false));
    u.hub.connected = true;
    u.hub.emit('status', { connected: true });
    u.hub.emit('state', stateMsg(videoLive(Date.now() - 61_000)));
    u.core.onHost(hostStatus([{}, {}, { key, ended: true, ready: true, durationMs: 60_000 }]));
    expect(u.sent.some(isEnded)).toBe(false);
    // An element not loaded yet (its `ended` is a previous file's), or holding another file than the key
    // names (the slot was re-used), never reports an end; a loaded element with the key's file does
    // (review F4).
    const v = setup();
    await v.core.start();
    v.core.applyConfig(config(true));
    v.hub.connected = true;
    v.hub.emit('status', { connected: true });
    v.hub.emit('state', stateMsg(videoLive(Date.now() - 61_000)));
    v.core.onHost(hostStatus([{}, {}, { key, ended: true, durationMs: 60_000 }]));
    expect(v.sent.some(isEnded)).toBe(false);
    v.core.onHost(hostStatus([{}, {}, { key, ended: true, ready: true, hash: 'other', durationMs: 60_000 }]));
    expect(v.sent.some(isEnded)).toBe(false);
    v.core.onHost(hostStatus([{}, {}, { key, ended: true, ready: true, hash: 'd2', durationMs: 60_000 }]));
    expect(v.sent.filter(isEnded)).toHaveLength(1);
    t.close();
    u.close();
    v.close();
  });

  it('acts on an ended event replayed by the host once the live state is known', async () => {
    const t = setup();
    await t.core.start();
    t.core.applyConfig(config(true));
    t.hub.connected = true;
    t.hub.emit('status', { connected: true });
    const st = videoLive(Date.now() - 61_000);
    // Replayed before any state: kept, not lost.
    const probe = setup();
    await probe.core.start();
    probe.hub.emit('state', stateMsg(st));
    const key = (probe.core.introspect() as { keys: { live: { media: string } } }).keys.live.media;
    probe.close();
    t.core.onMediaEvent({ k: 'ended', slot: 2, key }, true);
    const isEnded = (m: unknown) => (m as { event?: { k: string } }).event?.k === 'media.ended';
    expect(t.sent.some(isEnded)).toBe(false);
    t.hub.emit('state', stateMsg(st));
    expect(t.sent.filter(isEnded)).toHaveLength(1);
    t.close();
  });

  it('backs off a key whose file is unavailable and never quarantines it; a quarantined required key is not armed', async () => {
    const t = setup();
    await t.core.start();
    t.hub.emit('state', stateMsg(slideLive(0)));
    await tick();
    const job = t.toAsset.find((m) => m.t === 'job' && m.job.kind === 'slide' && m.job.cueIndex === 0);
    expect(job).toBeDefined();
    const key = job!.t === 'job' ? job!.job.key : '';
    for (let i = 0; i < 6; i++) {
      t.asset.port2.postMessage({
        t: 'error',
        layer: 1,
        key,
        error: 'file unavailable (HTTP 503)',
        cause: 'unavailable',
      } satisfies FromAsset);
      await tick(5);
    }
    expect((t.core.introspect() as { quarantined: string[] }).quarantined).toEqual([]);
    // Backing off: a sync now does not send the job again.
    t.toAsset.length = 0;
    t.core.sync();
    expect(t.toAsset.some((m) => m.t === 'job' && m.job.key === key)).toBe(false);
    // The same key failing deterministically is quarantined, and then it is not "armed".
    for (let i = 0; i < 3; i++)
      t.asset.port2.postMessage({ t: 'error', layer: 1, key, error: 'decode failed' } satisfies FromAsset);
    await tick(30);
    expect((t.core.introspect() as { quarantined: string[] }).quarantined).toEqual([key]);
    const h = t.core.buildHealth();
    expect(h.quarantined?.items).toEqual([key]);
    expect(h.armedOk).toBe(false);
    t.close();
  });

  it('a GPU rebuild in progress is not a stuck renderer; a second stall reloads with a render-restart fallback', async () => {
    const t = setup();
    await t.core.start();
    t.hub.emit('state', stateMsg(slideLive(0)));
    const c = t.core as unknown as {
      renderer: {
        renderStartedAt: number;
        presentedSeen: { at: number; rafAt: number; count: number };
      };
      compositor: string;
      checkRenderer(): void;
      onRender(m: unknown): void;
      host?: HostStatus;
    };
    c.host = hostStatus();
    c.compositor = '2d';
    const stuck = () => {
      c.renderer.renderStartedAt = Date.now() - 20_000;
      c.renderer.presentedSeen.at = Date.now() - 5000;
      c.renderer.presentedSeen.rafAt = Date.now();
      c.renderer.presentedSeen.count = 0;
    };
    c.onRender({ t: 'lost', reason: 'test' });
    stuck();
    c.checkRenderer();
    expect(t.posts.some((p) => p.t === 'restartWorker' || p.t === 'reload')).toBe(false);
    c.onRender({ t: 'restored', compositor: '2d' });
    stuck();
    c.checkRenderer();
    expect(t.posts.filter((p) => p.t === 'restartWorker')).toHaveLength(1);
    stuck();
    c.checkRenderer();
    expect(t.posts.find((p) => p.t === 'reload')).toMatchObject({ fallback: 'render' });
    t.close();
  });

  it('a render worker that died is left to its supervisor: no stall restart or reload while that restart is due', async () => {
    // The chaos e2e (chaos-output.spec.ts, a killed render worker, three kills within a minute) under load:
    // the host's supervisor restarts a render worker 3 s after its last heartbeat (host.ts deadAfterMs), and
    // this watchdog's 3 s without a presented frame came first, so a crash counted as a stall and the second
    // within two minutes reloaded the whole window. A worker that stopped talking (telemetry every 250 ms)
    // is waited for; one that talks but presents nothing is still a stuck renderer.
    const t = setup();
    await t.core.start();
    t.hub.emit('state', stateMsg(slideLive(0)));
    const c = t.core as unknown as {
      renderer: {
        renderStartedAt: number;
        presentedSeen: { at: number; rafAt: number; count: number };
      };
      compositor: string;
      checkRenderer(): void;
      onRender(m: unknown): void;
      host?: HostStatus;
    };
    c.host = hostStatus();
    c.compositor = '2d';
    const t0 = Date.now();
    const clock = vi.spyOn(Date, 'now');
    const at = (ms: number) => {
      clock.mockReturnValue(t0 + ms);
      c.renderer.presentedSeen.rafAt = t0 + ms; // the page keeps painting (the hold, the last frame)
    };
    const telemetry = (presented: number) =>
      c.onRender({ t: 'telemetry', tel: { ...EMPTY_TELEMETRY, presented, compositor: '2d' } });
    const acted = () => t.posts.filter((p) => p.t === 'restartWorker' || p.t === 'reload');
    try {
      // Started long ago, presenting and talking until t0, then killed: nothing more from it.
      c.renderer.renderStartedAt = t0 - 60_000;
      at(0);
      telemetry(500);
      c.checkRenderer();
      for (const ms of [1000, 2000, 3000, 3500, 4000, 5000]) {
        at(ms);
        c.checkRenderer();
      }
      expect(acted()).toEqual([]);
      // Killed again within two minutes after the supervisor's restart (a new renderer, its grace over).
      t.core.onPorts(new MessageChannel().port1, t.asset.port1, { link: 0, render: 1, asset: 0 });
      at(30_000);
      c.renderer.renderStartedAt = t0 + 15_000;
      telemetry(80);
      c.checkRenderer();
      for (const ms of [31_000, 32_000, 33_000, 33_500, 34_000, 35_000]) {
        at(ms);
        c.checkRenderer();
      }
      expect(acted()).toEqual([]);
      // A supervisor that never restarts it (it gave the worker up): the watchdog still acts, later.
      for (const ms of [36_000, 37_000, 38_000, 39_000, 40_000]) {
        at(ms);
        c.checkRenderer();
      }
      expect(acted().map((p) => p.t)).toEqual(['restartWorker', 'reload']);
      // A renderer that talks but presents nothing is stuck at once, as before (3 s).
      const u = setup();
      await u.core.start();
      u.hub.emit('state', stateMsg(slideLive(0)));
      const d = u.core as unknown as typeof c;
      d.host = hostStatus();
      d.compositor = '2d';
      d.renderer.renderStartedAt = t0 - 60_000;
      const atU = (ms: number) => {
        clock.mockReturnValue(t0 + ms);
        d.renderer.presentedSeen.rafAt = t0 + ms;
      };
      atU(0);
      d.onRender({ t: 'telemetry', tel: { ...EMPTY_TELEMETRY, presented: 7, compositor: '2d' } });
      d.checkRenderer();
      for (const ms of [1000, 2000, 3000]) {
        atU(ms);
        d.onRender({ t: 'telemetry', tel: { ...EMPTY_TELEMETRY, presented: 7, compositor: '2d' } });
        d.checkRenderer();
      }
      expect(u.posts.filter((p) => p.t === 'restartWorker')).toHaveLength(1);
      u.close();
    } finally {
      clock.mockRestore();
      t.close();
    }
  });

  it('Answers13 (arm M reload, never flipped): a pause of the whole page is not a stuck renderer; the check judges again from the resume', async () => {
    // Arm M, O43 batch 1 run 50: the machine paused for about 21.6 s (the test runner, the page and its workers)
    // 2 s after the reload step's GO. At the resume this check ran first: no frame presented and no render
    // telemetry for 21.6 s on the wall clock, the page painting again, so it took the silence for a supervisor
    // restart long overdue and restarted a healthy render worker (its new ring was empty: the GO 'never flipped').
    // The supervisor does not judge across its own thread's stall (isolation.ts check); this check does the same:
    // after a gap between its runs it judges again from the resume.
    const t = setup();
    await t.core.start();
    t.hub.emit('state', stateMsg(slideLive(0)));
    const c = t.core as unknown as {
      renderer: {
        renderStartedAt: number;
        presentedSeen: { at: number; rafAt: number; count: number };
      };
      compositor: string;
      checkRenderer(): void;
      onRender(m: unknown): void;
      host?: HostStatus;
    };
    c.host = hostStatus();
    c.compositor = '2d';
    const t0 = Date.now();
    const clock = vi.spyOn(Date, 'now');
    const at = (ms: number) => {
      clock.mockReturnValue(t0 + ms);
      c.renderer.presentedSeen.rafAt = t0 + ms; // the page paints (after the resume: its first rAF ticks)
    };
    let presented = 500;
    const telemetry = (more = true) =>
      c.onRender({
        t: 'telemetry',
        tel: { ...EMPTY_TELEMETRY, presented: more ? ++presented : presented, compositor: '2d' },
      });
    const acted = () => t.posts.filter((p) => p.t === 'restartWorker' || p.t === 'reload');
    try {
      c.renderer.renderStartedAt = t0 - 60_000;
      for (const ms of [0, 1000, 2000]) {
        at(ms);
        telemetry();
        c.checkRenderer();
      }
      // Paused from 2.0 s to 23.6 s: nothing ran. At the resume the check runs before any telemetry arrives.
      at(23_600);
      c.checkRenderer();
      expect(acted(), 'a restart of a healthy render worker at the resume').toEqual([]);
      // The render worker talks and presents again: nothing acts.
      for (const ms of [23_700, 24_600, 25_600, 26_600, 27_600]) {
        at(ms);
        telemetry();
        c.checkRenderer();
      }
      expect(acted()).toEqual([]);

      // Kept: after a pause, a render worker that talks but presents nothing is still stuck, 3 s after the resume.
      at(28_600);
      telemetry();
      c.checkRenderer();
      at(60_000); // a second pause
      c.checkRenderer();
      for (const ms of [61_000, 62_000]) {
        at(ms);
        telemetry(false);
        c.checkRenderer();
      }
      expect(acted(), 'stuck: not before 3 s after the resume').toEqual([]);
      at(63_000);
      telemetry(false);
      c.checkRenderer();
      expect(acted().map((p) => p.t)).toEqual(['restartWorker']);

      // Kept: after a pause, a render worker that never talks again is acted on once its supervisor's restart is
      // overdue, counted from the resume (the second stall within two minutes reloads, as before).
      at(64_000);
      telemetry();
      c.checkRenderer();
      at(90_000); // a third pause; from here the render worker is silent
      c.checkRenderer();
      for (const ms of [91_000, 92_000, 93_000, 94_000, 95_000]) {
        at(ms);
        c.checkRenderer();
      }
      expect(
        acted().map((p) => p.t),
        'silent: not before 6 s after the resume',
      ).toEqual(['restartWorker']);
      at(96_000);
      c.checkRenderer();
      expect(acted().map((p) => p.t)).toEqual(['restartWorker', 'reload']);
    } finally {
      clock.mockRestore();
      t.close();
    }
  });

  it('Answers13: after the page stopped painting, a renderer gets 3 s from the resume to present again', async () => {
    // The same pause reproduced with the browser's display processes stopped and the page's threads running
    // (e2e arm M with a 21 s SIGSTOP of the browser, a release-gate run): the link's checks ran every
    // second, the page painted nothing (no rAF), so the render worker presented nothing while it posted its
    // telemetry. At the first painted tick after the resume the check compared with the last frame before the
    // pause (21 s) and restarted a healthy render worker. While the page does not paint, nothing is judged; the
    // 3 s count starts when it paints again.
    const t = setup();
    await t.core.start();
    t.hub.emit('state', stateMsg(slideLive(0)));
    const c = t.core as unknown as {
      renderer: {
        renderStartedAt: number;
        presentedSeen: { at: number; rafAt: number; count: number };
      };
      compositor: string;
      checkRenderer(): void;
      onRender(m: unknown): void;
      host?: HostStatus;
    };
    c.host = hostStatus();
    c.compositor = '2d';
    const t0 = Date.now();
    const clock = vi.spyOn(Date, 'now');
    const now = (ms: number) => clock.mockReturnValue(t0 + ms);
    const paints = (ms: number) => {
      now(ms);
      c.renderer.presentedSeen.rafAt = t0 + ms;
    };
    let presented = 500;
    const telemetry = (more: boolean) =>
      c.onRender({
        t: 'telemetry',
        tel: { ...EMPTY_TELEMETRY, presented: more ? ++presented : presented, compositor: '2d' },
      });
    const acted = () => t.posts.filter((p) => p.t === 'restartWorker' || p.t === 'reload');
    try {
      c.renderer.renderStartedAt = t0 - 60_000;
      for (const ms of [0, 1000, 2000]) {
        paints(ms);
        telemetry(true);
        c.checkRenderer();
      }
      // From 2 s to 23 s the page paints nothing; the link and the render worker run (telemetry, no frames).
      for (let ms = 3000; ms <= 23_000; ms += 1000) {
        now(ms);
        telemetry(false);
        c.checkRenderer();
      }
      // It paints again; the render worker's first frame is not counted yet.
      paints(23_100);
      telemetry(false);
      paints(24_000);
      c.checkRenderer();
      expect(acted(), 'a restart at the first painted tick after the pause').toEqual([]);
      for (const ms of [25_000, 26_000]) {
        paints(ms);
        telemetry(true);
        c.checkRenderer();
      }
      expect(acted()).toEqual([]);

      // Kept: a renderer that presents nothing once the page paints again is stuck 3 s after the last check that
      // saw the page not painting.
      for (let ms = 27_000; ms <= 40_000; ms += 1000) {
        now(ms);
        telemetry(false);
        c.checkRenderer();
      }
      for (const ms of [41_000, 42_000]) {
        paints(ms);
        telemetry(false);
        c.checkRenderer();
      }
      expect(acted(), 'stuck: not before 3 s after the page painted again').toEqual([]);
      paints(43_000);
      telemetry(false);
      c.checkRenderer();
      expect(acted().map((p) => p.t)).toEqual(['restartWorker']);
    } finally {
      clock.mockRestore();
      t.close();
    }
  });

  it('refetches its config on every hub welcome and settings change; a stale answer never wins', async () => {
    const answers: ((c: OutputConfigRes) => void)[] = [];
    const t = setup({ fetchConfig: () => new Promise<OutputConfigRes>((r) => answers.push(r)) });
    await t.core.start();
    const n0 = answers.length;
    t.hub.emit('welcome', {} as never);
    t.link.emit('library', { changes: [{ kind: 'settings' }] } as never);
    expect(answers.length).toBe(n0 + 2);
    // The newer request answers first; the older (stale) one afterwards must not overwrite it.
    answers.at(-1)!(config(true, 'New name'));
    await tick();
    answers.at(-2)!(config(true, 'Old name'));
    await tick();
    expect(t.core.config?.output.name).toBe('New name');
    t.close();
  });

  it('a full disk backs off per file, gives up after a budget, and shows red; it never loops', async () => {
    const store = new MemoryStreamStore();
    store.putStream = async () => {
      throw Object.assign(new Error('quota'), { name: 'QuotaExceededError' });
    };
    let fetches = 0;
    const t = setup({
      store,
      fetchNetwork: async () => {
        fetches++;
        return new Blob([new Uint8Array(10)]);
      },
    });
    await t.core.start();
    const files = [{ hash: 'big', bytes: 10, mime: 'video/mp4' }];
    t.hub.emit('state', stateMsg(liveState({ seq: 3, resolved: { ...liveState().resolved!, files } })));
    const c = t.core as unknown as {
      cache: { manifestSig: string; fileFail: Map<string, { n: number; next: number; gaveUp: boolean }> };
      ensureFiles(): void;
    };
    await tick(30);
    expect(fetches).toBe(1);
    expect(t.core.buildHealth().error).toMatch(/storage full/);
    // A refill before the backoff is due fetches nothing.
    c.cache.manifestSig = '';
    c.ensureFiles();
    await tick(30);
    expect(fetches).toBe(1);
    // Due each time: after FILE_ATTEMPTS fills the file is given up on.
    for (let i = 0; i < 6; i++) {
      for (const f of c.cache.fileFail.values()) f.next = 0;
      c.cache.manifestSig = '';
      c.ensureFiles();
      await tick(30);
    }
    expect(fetches).toBe(4);
    expect(c.cache.fileFail.get('big')?.gaveUp).toBe(true);
    expect(t.core.buildHealth().error).toMatch(/storage full: 1 file not saved on this computer \(gave up\)/);
    t.close();
  });

  it('a screen that never showed a picture says so to the operator, in plain words', async () => {
    const t = setup();
    await t.core.start();
    expect(t.core.buildHealth().error).toBeUndefined();
    (t.core as unknown as { pictureDue: boolean }).pictureDue = true;
    expect(t.core.buildHealth().error).toBe('This screen shows nothing yet.');
    t.close();
  });

  it('a restarted link worker flips nothing until it has a live state (the renderer keeps the picture)', async () => {
    const t = setup({ restarted: true });
    // Ports arrive before the persisted state is read, and there is none: nothing is flipped.
    t.core.sync();
    await t.core.start();
    await tick();
    expect(t.toRender.some((m) => m.t === 'flip')).toBe(false);
    t.hub.emit('state', stateMsg(slideLive(0)));
    await tick();
    expect(t.toRender.some((m) => m.t === 'flip' && m.layer === 1 && m.key !== '')).toBe(true);
    t.close();
  });

  it('refetches its config on id-only font, media and settings changes (no rev)', async () => {
    let fetches = 0;
    const t = setup({
      fetchConfig: async () => {
        fetches++;
        return config(true);
      },
    });
    await t.core.start();
    const n0 = fetches;
    for (const change of [
      { kind: 'font', id: 'f1' },
      { kind: 'media', id: 'logo' },
      { kind: 'settings', id: 'general' },
    ])
      t.link.emit('library', { changes: [change] } as never);
    t.link.emit('library', { changes: [{ kind: 'presentation', id: 'p1', rev: 2 }] } as never);
    await tick();
    expect(fetches - n0).toBe(3);
    t.close();
  });
  it('a slide drawn without an image is drawn again, in place, once the file arrives (design/14)', async () => {
    let online = false;
    const t = setup({
      fetchNetwork: async () => {
        if (!online) throw Object.assign(new Error('HTTP 404'), { status: 404 });
        return new Blob([new Uint8Array(10)]);
      },
    });
    await t.core.start();
    const files = [{ hash: 'img1', bytes: 10, mime: 'image/png' }];
    t.hub.emit('state', stateMsg({ ...slideLive(0), resolved: { ...liveState().resolved!, files } }));
    await tick(30);
    const job = t.toAsset.find((m) => m.t === 'job' && m.job.kind === 'slide' && m.job.cueIndex === 0);
    expect(job).toBeDefined();
    const key = job!.t === 'job' ? job!.job.key : '';
    t.asset.port2.postMessage({
      t: 'done',
      layer: 1,
      key,
      ms: 1,
      missingImages: ['img1'],
    } satisfies FromAsset);
    await tick(20);
    expect((t.core.introspect() as { missingImages: unknown }).missingImages).toEqual({ [key]: ['img1'] });
    expect(t.core.buildHealth().error).toMatch(/1 slide is shown without an image/);
    // Still missing: the held slide is not drawn again on a sync.
    t.toAsset.length = 0;
    t.core.sync();
    await tick(20);
    expect(t.toAsset.some((m) => m.t === 'job' && m.job.key === key)).toBe(false);
    // The file arrives with the next fill: the same key is planned again as a refresh (no flip).
    online = true;
    const c = t.core as unknown as {
      cache: { manifestSig: string; fileFail: Map<string, { next: number }> };
      ensureFiles(): void;
    };
    for (const f of c.cache.fileFail.values()) f.next = 0;
    c.cache.manifestSig = '';
    c.ensureFiles();
    await tick(60);
    const again = t.toAsset.find((m) => m.t === 'job' && m.job.kind === 'slide' && m.job.key === key);
    expect(again).toBeDefined();
    expect(again!.t === 'job' && again!.job.kind === 'slide' ? again!.job.refresh : undefined).toBe(true);
    expect(t.toRender.filter((m) => m.t === 'flip' && m.key === key)).toHaveLength(1);
    t.asset.port2.postMessage({ t: 'done', layer: 1, key, ms: 1 } satisfies FromAsset);
    await tick(20);
    expect((t.core.introspect() as { missingImages: unknown }).missingImages).toEqual({});
    expect(t.core.buildHealth().error ?? '').not.toMatch(/shown without/);
    t.close();
  });

  it('a slide drawn in a fallback font is drawn again, in place, once the font is ready (design/27 §10)', async () => {
    const t = setup();
    await t.core.start();
    t.hub.emit('state', stateMsg(slideLive(0)));
    await tick(30);
    const job = t.toAsset.find((m) => m.t === 'job' && m.job.kind === 'slide' && m.job.cueIndex === 0);
    expect(job).toBeDefined();
    const key = job!.t === 'job' ? job!.job.key : '';
    t.asset.port2.postMessage({
      t: 'done',
      layer: 1,
      key,
      ms: 1,
      fontFallbacks: ['open sans'],
    } satisfies FromAsset);
    await tick(20);
    expect(t.core.buildHealth().fontFallbacks).toEqual(['open sans']);
    // Another family becoming ready changes nothing.
    t.toAsset.length = 0;
    t.asset.port2.postMessage({ t: 'fonts', loaded: 1, failed: [], ready: ['lato'] } satisfies FromAsset);
    await tick(20);
    expect(t.toAsset.some((m) => m.t === 'job' && m.job.key === key)).toBe(false);
    // The family it fell back for: the held slide is drawn again as a refresh (no flip).
    t.asset.port2.postMessage({
      t: 'fonts',
      loaded: 2,
      failed: [],
      ready: ['open sans'],
    } satisfies FromAsset);
    await tick(30);
    const again = t.toAsset.find((m) => m.t === 'job' && m.job.kind === 'slide' && m.job.key === key);
    expect(again!.t === 'job' && again!.job.kind === 'slide' ? again!.job.refresh : undefined).toBe(true);
    expect(t.toRender.filter((m) => m.t === 'flip' && m.key === key)).toHaveLength(1);
    expect(t.core.buildHealth().fontFallbacks).toBeUndefined();
    t.close();
  });

  it('reports slide raster times, characters without a face and the budgets in health (design/27 §13)', async () => {
    const t = setup();
    await t.core.start();
    t.hub.emit('state', stateMsg(slideLive(0)));
    await tick(30);
    const job = t.toAsset.find((m) => m.t === 'job' && m.job.kind === 'slide' && m.job.cueIndex === 0);
    const key = job!.t === 'job' ? job!.job.key : '';
    t.asset.port2.postMessage({
      t: 'done',
      layer: 1,
      key,
      ms: 80,
      rasterMs: 7.5,
      uncovered: '中☧',
    } satisfies FromAsset);
    t.asset.port2.postMessage({
      t: 'done',
      layer: 4,
      key: 'props|x',
      ms: 2,
      rasterMs: 1,
    } satisfies FromAsset);
    await tick(20);
    const h = t.core.buildHealth();
    expect(h.rasterMs).toEqual({ n: 1, p50: 7.5, p95: 7.5, max: 7.5 });
    expect(h.budgets).toEqual({ rasterP95Ms: 10, uploadMs: 4, gpuMB: 12 }); // the 640x360 test output
    expect(h.alarms).toBeUndefined();
    const symScript = h.fontCoverage?.scripts.includes('Zsye') ? 'Zsye' : 'Zyyy';
    expect(h.fontCoverage).toEqual({ chars: '☧中', count: 2, scripts: ['Hani', symScript] });
    expect(h.recentLog!.some((l) => /no font on this output has 2 character\(s\)/.test(l))).toBe(true);
    // A face that becomes available may have them: the held slide is drawn again in place.
    t.toAsset.length = 0;
    t.asset.port2.postMessage({
      t: 'fonts',
      loaded: 3,
      failed: [],
      ready: ['noto sans cjk sc'],
    } satisfies FromAsset);
    await tick(30);
    const again = t.toAsset.find((m) => m.t === 'job' && m.job.kind === 'slide' && m.job.key === key);
    expect(again!.t === 'job' && again!.job.kind === 'slide' ? again!.job.refresh : undefined).toBe(true);
    expect(t.core.buildHealth().fontCoverage).toBeUndefined();
    t.close();
  });

  it("raises the GPU memory alarm past the budget of the output's size and carries the upload time", async () => {
    const t = setup();
    await t.core.start();
    const tel = {
      presented: 1,
      missed: 0,
      lateFlips: 0,
      longTasks: 0,
      gpuLost: 0,
      fps: 60,
      frameMs: 1000 / 60,
      compositor: 'webgpu' as const,
      gpuMB: 30,
      uploadMs: 5,
      wholeUploads: { count: 1, maxMs: 9 },
    };
    t.render.port2.postMessage({ t: 'telemetry', tel });
    await tick(20);
    // 5 ms over the 4 ms budget; 30 MB over the 12 MB of 640x360 is shown, not an alarm.
    expect(t.core.buildHealth().alarms).toEqual(['upload']);
    expect(t.core.buildHealth().uploadMs).toBe(5);
    expect(t.core.buildHealth().wholeUploads).toEqual({ count: 1, maxMs: 9 });
    expect(t.core.buildHealth().gpuMB).toBe(30);
    t.close();
  });

  it('asks the asset worker to retry failed fonts after a complete cache fill', async () => {
    const t = setup({ fetchNetwork: async () => new Blob([new Uint8Array(10)]) });
    await t.core.start();
    const font = {
      id: 'f1',
      family: 'Open Sans',
      weight: 400,
      style: 'normal' as const,
      file: { hash: 'font1', bytes: 10, mime: 'font/ttf', path: 'fonts/font1.ttf' },
      source: 'upload' as const,
    };
    t.hub.emit('state', stateMsg({ ...slideLive(0), resolved: { ...liveState().resolved!, fonts: [font] } }));
    await tick(30);
    const fontsMsgs = () => t.toAsset.filter((m) => m.t === 'fonts').length;
    expect(fontsMsgs()).toBe(1);
    t.asset.port2.postMessage({
      t: 'fonts',
      loaded: 0,
      failed: ['Open Sans 400: file unavailable'],
    } satisfies FromAsset);
    await tick(20);
    const c = t.core as unknown as { cache: { manifestSig: string }; ensureFiles(): void };
    c.cache.manifestSig = '';
    c.ensureFiles();
    await tick(60);
    expect(fontsMsgs()).toBe(2);
    t.close();
  });

  it('a file the hub does not have (HTTP 404) is retried slowly, counted, and said once (review F1)', async () => {
    let fetches = 0;
    const t = setup({
      fetchNetwork: async () => {
        fetches++;
        throw Object.assign(new Error('HTTP 404'), { status: 404 });
      },
    });
    await t.core.start();
    const files = [{ hash: 'gone', bytes: 10, mime: 'video/mp4' }];
    t.hub.emit('state', stateMsg(liveState({ seq: 3, resolved: { ...liveState().resolved!, files } })));
    await tick(30);
    expect(fetches).toBe(1);
    const c = t.core as unknown as {
      cache: {
        manifestSig: string;
        fileFail: Map<string, { n: number; next: number; reason: string; gaveUp: boolean }>;
      };
      ensureFiles(): void;
    };
    expect(c.cache.fileFail.get('gone')).toMatchObject({ reason: 'missing', gaveUp: false });
    expect(c.cache.fileFail.get('gone')!.next - Date.now()).toBeGreaterThan(50_000);
    expect(t.core.buildHealth().error).toMatch(/1 file missing on the hub/);
    // Not fetched again before the backoff; once due, fetched again with a doubled backoff; one log line.
    c.cache.manifestSig = '';
    c.ensureFiles();
    await tick(30);
    expect(fetches).toBe(1);
    for (const f of c.cache.fileFail.values()) f.next = 0;
    c.cache.manifestSig = '';
    c.ensureFiles();
    await tick(30);
    expect(fetches).toBe(2);
    expect(c.cache.fileFail.get('gone')!.next - Date.now()).toBeGreaterThan(100_000);
    expect(t.core.buildHealth().recentLog!.filter((l) => /missing on the hub/.test(l))).toHaveLength(1);
    t.close();
  });

  it('a cue whose file is missing on the hub backs off for a minute, is said once, and no element streams it (review F1)', async () => {
    const t = setup();
    await t.core.start();
    t.hub.emit('state', stateMsg(slideLive(0)));
    await tick();
    const job = t.toAsset.find((m) => m.t === 'job' && m.job.kind === 'slide' && m.job.cueIndex === 0);
    const key = job!.t === 'job' ? job!.job.key : '';
    for (let i = 0; i < 2; i++) {
      t.asset.port2.postMessage({
        t: 'error',
        layer: 1,
        key,
        error: 'file abcd1234 missing on the hub (HTTP 404)',
        cause: 'missing',
      } satisfies FromAsset);
      await tick(5);
    }
    const c = t.core as unknown as { failures: { errors: Map<string, { until: number }> } };
    expect(c.failures.errors.get(key)!.until - Date.now()).toBeGreaterThan(59_000);
    expect((t.core.introspect() as { quarantined: string[] }).quarantined).toEqual([]);
    expect(t.core.buildHealth().recentLog!.filter((l) => /missing on the hub/.test(l))).toHaveLength(1);
    // A video the fill found missing is not loaded into a media element (no format-error flood).
    const u = setup();
    await u.core.start();
    const cu = u.core as unknown as {
      failures: { errors: Map<string, { error: string }> };
      cache: { fileFail: Map<string, { n: number; next: number; reason: string; gaveUp: boolean }> };
    };
    cu.cache.fileFail.set('d2', { n: 1, next: Date.now() + 60_000, reason: 'missing', gaveUp: false });
    u.hub.emit('state', stateMsg(videoLive(Date.now())));
    await tick(20);
    expect(u.posts.some((p) => p.t === 'media' && p.cmd.k === 'load')).toBe(false);
    const mdKey = (u.core.introspect() as { keys: { live: { media: string } } }).keys.live.media;
    expect(cu.failures.errors.get(mdKey)?.error).toMatch(/missing on the hub/);
    t.close();
    u.close();
  });

  it('a download that arrives empty every time is counted and given up on, not retried for ever (review F10)', async () => {
    const t = setup();
    await t.core.start();
    const files = [{ hash: 'empty', bytes: 10, mime: 'video/mp4' }];
    t.hub.emit('state', stateMsg(liveState({ seq: 3, resolved: { ...liveState().resolved!, files } })));
    await tick(30);
    const c = t.core as unknown as {
      cache: {
        noteFillOutcome(
          tried: unknown[],
          failures: Record<string, string>,
          mismatched: Record<string, number>,
        ): void;
        fileFail: Map<string, { n: number; next: number; reason: string; gaveUp: boolean }>;
      };
    };
    c.cache.noteFillOutcome(files, { empty: 'size' }, {});
    expect(c.cache.fileFail.get('empty')).toMatchObject({ reason: 'size', n: 1, gaveUp: false });
    expect(c.cache.fileFail.get('empty')!.next - Date.now()).toBeGreaterThan(5000);
    expect(t.core.buildHealth().error).toMatch(/1 file empty on the hub/);
    for (let i = 0; i < 3; i++) c.cache.noteFillOutcome(files, { empty: 'size' }, {});
    expect(c.cache.fileFail.get('empty')!.gaveUp).toBe(true);
    expect(t.core.buildHealth().error).toMatch(/empty on the hub/);
    t.close();
  });
  it('re-arms a restarted render worker with cuts, never a crossfade seen half-done under the hold', async () => {
    const t = setup();
    await t.core.start();
    const live = slideLive(0);
    live.layers.slide.transition = { kind: 'crossfade', ms: 500 };
    t.hub.emit('state', stateMsg(live));
    await tick();
    const first = t.toRender.find((m) => m.t === 'flip' && m.layer === 1 && m.key !== '');
    expect(first && first.t === 'flip' ? first.fadeMs : -1).toBeGreaterThan(0);
    // A new render worker generation: the same flips go out as cuts while the hold covers the screen.
    t.toRender.length = 0;
    const render = new MessageChannel();
    const asset = new MessageChannel();
    const flips: { key: string; fadeMs: number }[] = [];
    render.port2.onmessage = (e) => {
      if (e.data.t === 'flip') flips.push({ key: e.data.key, fadeMs: e.data.fadeMs });
    };
    t.core.onPorts(render.port1, asset.port1, { link: 0, render: 1, asset: 0 });
    await tick(20);
    const slide = flips.find((f) => f.key.startsWith('sl|'));
    expect(slide).toBeDefined();
    expect(slide!.fadeMs).toBe(0);
    render.port1.close();
    render.port2.close();
    asset.port1.close();
    asset.port2.close();
    t.close();
  });

  it('an image object whose media is a video draws its poster, which the manifest ships (design/27 §8)', async () => {
    const t = setup();
    await t.core.start();
    const s0 = liveState();
    const r = s0.resolved!;
    const poster = { hash: 'poster1', bytes: 10, mime: 'image/jpeg', path: 'files/poster1' };
    const talk = r.presentations.talk!;
    const sec = talk.sections[0]!;
    const still = {
      id: 'im',
      type: 'image',
      box: { x: 0, y: 0, w: 960, h: 540, rotation: 0 },
      mediaId: 'vid',
      fit: 'contain',
      opacity: 1,
      radius: 0,
    } as const;
    const resolved = {
      ...r,
      media: { ...r.media, vid: { ...r.media.vid!, poster } },
      presentations: {
        ...r.presentations,
        talk: { ...talk, sections: [{ ...sec, slides: [sec.slides[0]!, { id: 't2', objects: [still] }] }] },
      },
    };
    const i = s0.cues.findIndex((c) => c.slideId === 't2');
    t.hub.emit('state', stateMsg({ ...slideLive(i), resolved }));
    await tick(30);
    const job = t.toAsset.find((m) => m.t === 'job' && m.job.kind === 'slide' && m.job.cueIndex === i);
    expect(job?.t === 'job' && job.job.kind === 'slide' ? job.job.images : undefined).toEqual({
      vid: 'poster1',
    });
    t.close();
  });

  it('a slide job gets exactly the pictures its slide draws, by slideContent (design/27 §5)', async () => {
    const t = setup();
    await t.core.start();
    const s0 = liveState();
    const r = s0.resolved!;
    const picture = (id: string): Media => ({
      id,
      rev: 1,
      name: id,
      tags: [],
      kind: 'image',
      original: { hash: `${id}-file`, bytes: 10, mime: 'image/png', path: `files/${id}-file` },
      state: 'ready',
      loop: false,
      isBackground: false,
    });
    const all = ['page', 'ref', 'art', 'photo', 'photo2', 'mine'];
    const talk = r.presentations.talk!;
    const sec = talk.sections[0]!;
    const resolved = {
      ...r,
      media: { ...r.media, ...Object.fromEntries(all.map((id) => [id, picture(id)])) },
      presentations: {
        ...r.presentations,
        talk: { ...talk, sections: [{ ...sec, slides: CONTENT_CASES.map((c) => c.slide) }] },
      },
    };
    const cues = expandCues(resolved);
    for (const c of CONTENT_CASES) {
      const i = cues.findIndex((x) => x.slideId === c.slide.id);
      t.toAsset.length = 0;
      const live = slideLive(0);
      const cue = cues[i]!;
      t.hub.emit(
        'state',
        stateMsg({
          ...live,
          seq: 10 + i,
          cues,
          live: i,
          armed: undefined,
          resolved,
          layers: {
            ...live.layers,
            slide: {
              content: { kind: 'slide', cueIndex: i, presentationId: 'talk', slideId: cue.slideId! },
              at: 1000,
              seq: 10 + i,
            },
          },
        }),
      );
      await tick(30);
      const job = t.toAsset.find((m) => m.t === 'job' && m.job.kind === 'slide' && m.job.cueIndex === i);
      const images = job?.t === 'job' && job.job.kind === 'slide' ? job.job.images : undefined;
      // A slide that draws nothing (a compact slide waiting for LibreOffice) gets no slide job at all.
      const draws = !!c.picture || slideContent(c.slide).objects.length > 0;
      expect(images, c.name).toEqual(
        draws ? Object.fromEntries(c.pictures.map((id) => [id, `${id}-file`])) : undefined,
      );
    }
    t.close();
  });

  describe('raster lanes (design/27 §7.5): roles, warm work, superseded jobs, timing', () => {
    /** A talk of four picture slides, live at its first, armed at its second. */
    function pictureDeck() {
      const s0 = liveState();
      const r = s0.resolved!;
      const picture = (id: string): Media => ({
        id,
        rev: 1,
        name: id,
        tags: [],
        kind: 'image',
        original: { hash: `${id}-file`, bytes: 10, mime: 'image/jpeg', path: `files/${id}-file` },
        state: 'ready',
        loop: false,
        isBackground: false,
      });
      const ids = ['p0', 'p1', 'p2', 'p3'];
      const talk = r.presentations.talk!;
      const slides = ids.map((id) => ({
        id: `slide-${id}`,
        objects: [
          {
            id: `img-${id}`,
            type: 'image' as const,
            box: { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 },
            mediaId: id,
            fit: 'cover' as const,
            opacity: 1,
            radius: 0,
          },
        ],
      }));
      const resolved = {
        ...r,
        media: { ...r.media, ...Object.fromEntries(ids.map((id) => [id, picture(id)])) },
        presentations: {
          ...r.presentations,
          talk: { ...talk, sections: [{ ...talk.sections[0]!, slides }] },
        },
      };
      const cues = expandCues(resolved);
      const first = cues.findIndex((c) => c.slideId === 'slide-p0');
      const at = (live: number, armed: number | undefined, seq: number): LiveState => {
        const base = slideLive(0);
        return {
          ...base,
          seq,
          cues,
          live,
          armed,
          resolved,
          layers: {
            ...base.layers,
            background: { content: null, at: 0, seq: 0 },
            slide: {
              content: {
                kind: 'slide',
                cueIndex: live,
                presentationId: 'talk',
                slideId: cues[live]!.slideId!,
              },
              at: 1000,
              seq,
            },
          },
        };
      };
      return { cues, first, at };
    }
    const jobs = (t: ReturnType<typeof setup>) =>
      t.toAsset.flatMap((m) => (m.t === 'job' && m.job.kind === 'slide' ? [{ ...m.job, role: m.role }] : []));

    it('sends the live cue’s layers as live and the armed cue’s as armed, and warms the cue after', async () => {
      const t = setup();
      await t.core.start();
      const d = pictureDeck();
      t.hub.emit('state', stateMsg(d.at(d.first, d.first + 1, 20)));
      await tick(30);
      const sl = jobs(t);
      expect(sl.find((j) => j.cueIndex === d.first)?.role).toBe('live');
      expect(sl.find((j) => j.cueIndex === d.first + 1)?.role).toBe('armed');
      const warms = t.toAsset.flatMap((m) => (m.t === 'warm' ? [m.warm] : []));
      expect(warms).toHaveLength(1);
      expect(warms[0]!.key).toMatch(/^wm\|/);
      expect(warms[0]!.slide?.id).toBe('slide-p2');
      expect(warms[0]!.images).toEqual({ p2: 'p2-file' });
      // Answered: not sent again by the next sync; GO moves it on to the next cue, nothing to cancel.
      t.asset.port2.postMessage({
        t: 'warmed',
        key: warms[0]!.key,
        ms: 40,
        waitMs: 2,
        busyMs: 12,
        longestMs: 9,
        decodes: 1,
      } satisfies FromAsset);
      await tick(10);
      t.core.sync();
      expect(t.toAsset.filter((m) => m.t === 'warm')).toHaveLength(1);
      t.toAsset.length = 0;
      t.hub.emit('state', stateMsg(d.at(d.first + 1, d.first + 2, 21)));
      await tick(30);
      const next = t.toAsset.flatMap((m) => (m.t === 'warm' ? [m.warm] : []));
      expect(next.map((w) => w.slide?.id)).toEqual(['slide-p3']);
      const cancels = t.toAsset.flatMap((m) => (m.t === 'cancel' ? m.keys : []));
      expect(cancels.some((k) => k.startsWith('wm|'))).toBe(false);
      expect((t.core.telemetry() as { lanes: { bulk: { jobs: number } } }).lanes.bulk.jobs).toBe(1);
      t.close();
    });

    it('a GO to the warmed cue hurries its warm job, under a background too (r2b units-live)', async () => {
      const t = setup();
      await t.core.start();
      const d = pictureDeck();
      // A picture background: its key ('bg|<media>|<file>') sits in the warm key after the slide's.
      const withBg = (s: LiveState): LiveState => ({
        ...s,
        layers: {
          ...s.layers,
          background: { content: { kind: 'background', mediaId: 'p0' }, at: 0, seq: 0 },
        },
      });
      t.hub.emit('state', stateMsg(withBg(d.at(d.first, d.first + 1, 40))));
      await tick(30);
      const warm = t.toAsset.flatMap((m) => (m.t === 'warm' ? [m.warm] : []))[0]!;
      expect(warm.key).toContain('|bg|p0|');
      // A jump to the warmed cue while its warm job runs: that job stops waiting for its units.
      t.toAsset.length = 0;
      t.hub.emit('state', stateMsg(withBg(d.at(d.first + 2, d.first + 3, 41))));
      await tick(30);
      expect(t.toAsset).toContainEqual({ t: 'hurry', keys: [warm.key] });
      t.core.sync();
      expect(t.toAsset.filter((m) => m.t === 'hurry')).toHaveLength(1);
      t.close();
    });

    it('cancels the jobs no plan needs any more, and sends a key needed again anew', async () => {
      const t = setup();
      await t.core.start();
      const d = pictureDeck();
      t.hub.emit('state', stateMsg(d.at(d.first, d.first + 1, 30)));
      await tick(30);
      const armedKey = jobs(t).find((j) => j.cueIndex === d.first + 1)!.key;
      const liveKey = jobs(t).find((j) => j.cueIndex === d.first)!.key;
      const warmKey = t.toAsset.flatMap((m) => (m.t === 'warm' ? [m.warm.key] : []))[0]!;
      t.toAsset.length = 0;
      // The operator arms another cue before the armed job was answered.
      t.hub.emit('state', stateMsg(d.at(d.first, d.first + 3, 31)));
      await tick(30);
      const cancels = t.toAsset.flatMap((m) => (m.t === 'cancel' ? m.keys : []));
      expect(cancels).toContain(armedKey);
      expect(cancels).toContain(warmKey); // the cue after the armed one moved too
      expect(cancels).not.toContain(liveKey);
      expect(cancels.some((k) => k.startsWith('pr|'))).toBe(false);
      expect(jobs(t).map((j) => j.cueIndex)).toContain(d.first + 3);
      expect((t.core.introspect() as { inflight: string[] }).inflight).not.toContain(armedKey);
      // Back to the first armed cue: its job is sent again, not taken for in flight.
      t.toAsset.length = 0;
      t.hub.emit('state', stateMsg(d.at(d.first, d.first + 1, 32)));
      await tick(30);
      expect(jobs(t).map((j) => j.key)).toContain(armedKey);
      expect((t.core.telemetry() as { lanes: { cancelled: number } }).lanes.cancelled).toBeGreaterThanOrEqual(
        3,
      );
      t.close();
    });

    it('GateFix17: a GO sends its slide flip to the render worker before the armed cue’s job of that layer', async () => {
      // The asset worker posts a drawn job straight to the render worker: the armed cue's content must not be able
      // to reach it before the GO's flip, or it takes the armed stack from the GO's slide (gate epoch 17, arm J off).
      const t = setup();
      const order: { to: 'render' | 'asset'; m: ToRender | ToAsset }[] = [];
      for (const [to, port] of [
        ['render', t.render.port1],
        ['asset', t.asset.port1],
      ] as const) {
        const post = port.postMessage.bind(port);
        port.postMessage = ((m: ToRender | ToAsset, tr?: Transferable[]) => {
          order.push({ to, m });
          post(m, tr ?? []);
        }) as typeof port.postMessage;
      }
      await t.core.start();
      const d = pictureDeck();
      for (const [i, [live, armed]] of [
        [d.first, d.first + 1],
        [d.first + 2, d.first + 3],
      ].entries()) {
        order.length = 0;
        t.hub.emit('state', stateMsg(d.at(live!, armed, 50 + i)));
        await tick(30);
        const liveJob = order.findIndex(
          (x) => x.m.t === 'job' && x.m.role === 'live' && x.m.job.kind === 'slide',
        );
        const liveMsg = order[liveJob]?.m;
        const liveKey = liveMsg?.t === 'job' ? liveMsg.job.key : '';
        const flip = order.findIndex(
          (x) => x.to === 'render' && x.m.t === 'flip' && x.m.layer === 1 && x.m.key === liveKey,
        );
        const armedJob = order.findIndex(
          (x) => x.m.t === 'job' && x.m.role === 'armed' && x.m.job.kind === 'slide' && x.m.job.layer === 1,
        );
        expect(liveJob, `GO ${i}: the live slide job`).toBeGreaterThanOrEqual(0);
        expect(armedJob, `GO ${i}: the armed slide job`).toBeGreaterThanOrEqual(0);
        expect(flip, `GO ${i}: the flip, before the armed job`).toBeGreaterThan(liveJob);
        expect(flip, `GO ${i}: the flip, before the armed job`).toBeLessThan(armedJob);
        // Answered and held, as the render worker reports it: the next GO's slide is not held.
        const keys = order.flatMap((x) => (x.m.t === 'job' && x.m.job.kind === 'slide' ? [x.m.job.key] : []));
        for (const key of keys)
          t.asset.port2.postMessage({ t: 'done', layer: 1, key, ms: 1 } satisfies FromAsset);
        t.render.port2.postMessage({
          t: 'held',
          layers: [0, 1, 2, 3, 4].map((l) => ({
            live: l === 1 ? keys[0]! : '',
            armed: l === 1 ? keys[1]! : '',
            queued: '',
          })),
        });
        await tick(10);
      }
      t.close();
    });

    it('GateFix17: a GO’s slide the render worker let go right after its delivery is armed again within DELIVERED_REPORT_MS', async () => {
      // The held report that follows the delivery does not show the slide (the next cue's content took its stack):
      // the link looks again once a report would show it (250 ms) and arms it again, not at the 2 s sync.
      const t = setup();
      await t.core.start();
      const d = pictureDeck();
      t.hub.emit('state', stateMsg(d.at(d.first, d.first + 1, 60)));
      await tick(30);
      const live = jobs(t).find((j) => j.cueIndex === d.first)!.key;
      const armed = jobs(t).find((j) => j.cueIndex === d.first + 1)!.key;
      const sent = () => jobs(t).filter((j) => j.key === live).length;
      expect(sent()).toBe(1);
      for (const key of [live, armed])
        t.asset.port2.postMessage({ t: 'done', layer: 1, key, ms: 1 } satisfies FromAsset);
      await tick(5);
      t.render.port2.postMessage({
        t: 'held',
        layers: [0, 1, 2, 3, 4].map((l) => ({ live: '', armed: l === 1 ? armed : '', queued: '' })),
      });
      await tick(20);
      // Young: not taken for let go yet (the report may predate its arrival), so not sent again at once.
      t.core.sync();
      expect(sent()).toBe(1);
      await tick(400);
      expect(sent(), 'the let-go slide armed again within 250 ms of its delivery (+ a timer turn)').toBe(2);
      // A delivered slide the report shows is never sent again.
      expect(jobs(t).filter((j) => j.key === armed)).toHaveLength(1);
      t.close();
    });

    it('keeps the lane timing the asset worker reports, by lane', async () => {
      const t = setup();
      await t.core.start();
      for (let i = 0; i < 20; i++)
        t.asset.port2.postMessage({
          t: 'done',
          layer: 4,
          key: `pr|${i}`,
          ms: 5,
          lane: 'interactive',
          waitMs: i,
          busyMs: 2,
          longestMs: i % 5,
        } satisfies FromAsset);
      await tick(20);
      const lanes = (t.core.telemetry() as { lanes: Record<string, Record<string, number>> }).lanes;
      expect(lanes.interactive).toMatchObject({
        jobs: 20,
        waitP50: 9,
        waitP95: 18,
        busyP95: 2,
        longestMs: 4,
      });
      expect(lanes.bulk!.jobs).toBe(0);
      expect(
        String((t.core as unknown as { diagnostics(): Record<string, unknown> }).diagnostics().rasterLanes),
      ).toMatch(/interactive 20 jobs, wait p95 18 ms/);
      t.close();
    });
  });
});

describe('link worker core: a GO never waits for drawing (r2b units-live, design/14 "Late units")', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  type JobMsg = Extract<ToAsset, { t: 'job' }>;
  const slideJobs = (msgs: ToAsset[]) =>
    msgs.filter((m): m is JobMsg => m.t === 'job' && m.job.kind === 'slide');
  const jobOf = (msgs: ToAsset[], cue: number) =>
    slideJobs(msgs).find((m) => m.job.kind === 'slide' && m.job.cueIndex === cue);
  /** Answer a job as the asset worker does. */
  const done = (
    t: ReturnType<typeof setup>,
    key: string,
    extra: Partial<Extract<FromAsset, { t: 'done' }>> = {},
  ) => t.asset.port2.postMessage({ t: 'done', layer: 1, key, ms: 1, ...extra } satisfies FromAsset);
  const ready = (t: ReturnType<typeof setup>, slideKey: string, left = 0) =>
    t.asset.port2.postMessage({ t: 'unitsReady', layer: 1, slideKey, keys: ['u'], left } satisfies FromAsset);
  /** The last report of a late job (`ended`): `keys` drawn differently now, `left` it did not make. */
  const ended = (t: { asset: MessageChannel }, slideKey: string, keys: string[] = [], left = 0) =>
    t.asset.port2.postMessage({
      t: 'unitsReady',
      layer: 1,
      slideKey,
      keys,
      left,
      ended: true,
    } satisfies FromAsset);
  /** A new asset worker (its generation `gen`): the channel ends the link gets, and what it sends there. */
  const restartAsset = (t: ReturnType<typeof setup>, gen = 1) => {
    const render = new MessageChannel();
    const asset = new MessageChannel();
    const after: ToAsset[] = [];
    asset.port2.onmessage = (e) => after.push(e.data as ToAsset);
    t.core.onPorts(render.port1, asset.port1, { link: 0, render: 0, asset: gen });
    t.core.sync();
    const close = () => {
      for (const c of [render, asset]) {
        c.port1.close();
        c.port2.close();
      }
    };
    return { asset, after, close };
  };
  type UnitsIntro = { units: { refresh: string[]; lateParts: string[] } };

  it('unitsReady while on screen re-renders with a 300 ms fade, below the live and armed cues; armed swaps silently', async () => {
    const t = setup();
    await t.core.start();
    t.hub.emit('state', stateMsg(slideLive(0)));
    await tick(30);
    const live = jobOf(t.toAsset, 0)!;
    const armed = jobOf(t.toAsset, 1)!;
    expect(live.role).toBe('live');
    expect(armed.role).toBe('armed');
    done(t, live.job.key, { unitsLeft: 2 });
    done(t, armed.job.key);
    await tick(20);
    t.toAsset.length = 0;
    ready(t, live.job.key);
    await tick(30);
    const again = slideJobs(t.toAsset).filter((m) => m.job.key === live.job.key);
    expect(again).toHaveLength(1);
    expect(again[0]!.role).toBe('late');
    expect(again[0]!.job).toMatchObject({ refresh: true, refreshFadeMs: 300 });
    // No flip: the copy is replaced in place.
    expect(t.toRender.filter((m) => m.t === 'flip' && m.key === live.job.key)).toHaveLength(1);
    // The armed cue's late parts: drawn again silently (no fade), as late work too.
    t.toAsset.length = 0;
    ready(t, armed.job.key);
    await tick(30);
    const swap = slideJobs(t.toAsset).find((m) => m.job.key === armed.job.key)!;
    expect(swap.role).toBe('late');
    expect(swap.job.kind === 'slide' && swap.job.refresh).toBe(true);
    expect(swap.job.kind === 'slide' && swap.job.refreshFadeMs).toBeUndefined();
    t.close();
  });

  for (const armStandin of [true, false])
    it(`track G ${armStandin ? 'on' : 'off (?arm=wait)'}: late parts of the GOed slide reported before its flip time ${armStandin ? 'are drawn in only after its flip time plus FLIP_QUIET_MS' : 'are drawn in at once, as in 0.14.0'}`, async () => {
      const t = setup(armStandin ? {} : { armStandin: false });
      await t.core.start();
      // The GO's flip is 200 ms ahead (hub time: this test's clock offset is none).
      const at = Date.now() + 200;
      t.hub.emit('state', stateMsg(slideLive(0, at)));
      await tick(30);
      const live = jobOf(t.toAsset, 0)!;
      done(t, live.job.key, { unitsLeft: 2 });
      done(t, jobOf(t.toAsset, 1)!.job.key);
      await tick(20);
      t.toAsset.length = 0;
      ready(t, live.job.key);
      await tick(30);
      const sent = () => slideJobs(t.toAsset).filter((m) => m.job.key === live.job.key);
      if (!armStandin) {
        expect(sent()).toHaveLength(1);
        expect(Date.now()).toBeLessThan(at);
      } else {
        // Nothing of the GOed slide is drawn again inside its flip window (it would take the CPU from the flip).
        expect(sent()).toHaveLength(0);
        t.core.sync();
        expect(sent()).toHaveLength(0);
        await vi.waitFor(() => expect(sent()).toHaveLength(1), { timeout: 1000, interval: 5 });
        expect(Date.now()).toBeGreaterThanOrEqual(at + FLIP_QUIET_MS);
      }
      expect(sent()[0]!.role).toBe('late');
      expect(sent()[0]!.job).toMatchObject({ refresh: true, refreshFadeMs: 300 });
      t.close();
    });

  it('track G: the FLIP_QUIET_MS hold is bounded: a flip time far ahead holds the late parts at most LATE_HOLD_MS', async () => {
    const t = setup();
    await t.core.start();
    t.hub.emit('state', stateMsg(slideLive(0, Date.now() + 1e12)));
    await tick(30);
    const live = jobOf(t.toAsset, 0)!;
    done(t, live.job.key, { unitsLeft: 1 });
    done(t, jobOf(t.toAsset, 1)!.job.key);
    await tick(20);
    t.toAsset.length = 0;
    const from = Date.now();
    ready(t, live.job.key);
    const sent = () => slideJobs(t.toAsset).filter((m) => m.job.key === live.job.key);
    await vi.waitFor(() => expect(sent()).toHaveLength(1), { timeout: 2500, interval: 10 });
    expect(Date.now() - from).toBeGreaterThanOrEqual(LATE_HOLD_MS - 20);
    expect(Date.now() - from).toBeLessThan(LATE_HOLD_MS + 600);
    // Sent once: no sync loop after it.
    await tick(100);
    expect(sent()).toHaveLength(1);
    t.close();
  });

  it('a slide shown by a draw past the task still fades its late parts in: that draw made it cold, a re-draw copies its units', async () => {
    const t = setup();
    await t.core.start();
    t.hub.emit('state', stateMsg(slideLive(0)));
    await tick(30);
    const live = jobOf(t.toAsset, 0)!;
    // A cold jump at 3840 (the leaf template's slide 1 in the integration: 73-100 ms), one part left.
    done(t, live.job.key, { unitsLeft: 1, rasterMs: 90 });
    done(t, jobOf(t.toAsset, 1)!.job.key, { rasterMs: 120 });
    await tick(20);
    t.toAsset.length = 0;
    ready(t, live.job.key);
    await tick(30);
    const fade = slideJobs(t.toAsset).filter((m) => m.job.key === live.job.key);
    expect(fade).toHaveLength(1);
    expect(fade[0]!.role).toBe('late');
    expect(fade[0]!.job).toMatchObject({ refresh: true, refreshFadeMs: 300 });
    t.close();
  });

  it('a slide whose re-draw passed the task is drawn again on screen once more, when its last late part is made; armed, it swaps them in', async () => {
    const t = setup();
    await t.core.start();
    t.hub.emit('state', stateMsg(slideLive(0)));
    await tick(30);
    const live = jobOf(t.toAsset, 0)!;
    const armed = jobOf(t.toAsset, 1)!;
    done(t, live.job.key, { unitsLeft: 3, rasterMs: 120 });
    done(t, armed.job.key, { unitsLeft: 1, rasterMs: 120 });
    await tick(20);
    t.toAsset.length = 0;
    // The first part: faded in (nothing yet says what a re-draw of this slide costs).
    ready(t, live.job.key, 2);
    await tick(30);
    const first = slideJobs(t.toAsset).filter((m) => m.job.key === live.job.key);
    expect(first).toHaveLength(1);
    expect(first[0]!.job).toMatchObject({ refresh: true, refreshFadeMs: 300 });
    // That re-draw takes 80 ms, more than one task: the part made meanwhile, and the next, wait (a jump would
    // wait behind every such re-draw) ...
    ready(t, live.job.key, 1);
    await tick(10);
    done(t, live.job.key, { unitsLeft: 1, rasterMs: 80 });
    await tick(20);
    t.toAsset.length = 0;
    await tick(400);
    expect(slideJobs(t.toAsset).filter((m) => m.job.key === live.job.key)).toHaveLength(0);
    expect((t.core.introspect() as { units: { redrawMs: Record<string, number> } }).units.redrawMs).toEqual({
      [live.job.key]: 80,
    });
    // ... until the last is made: one re-draw fades in every part left.
    ready(t, live.job.key, 0);
    await tick(30);
    const last = slideJobs(t.toAsset).filter((m) => m.job.key === live.job.key);
    expect(last).toHaveLength(1);
    expect(last[0]!.role).toBe('late');
    expect(last[0]!.job).toMatchObject({ refresh: true, refreshFadeMs: 300 });
    // The armed cue's parts are drawn in silently while it waits (an armed job, as before).
    t.toAsset.length = 0;
    ready(t, armed.job.key);
    await tick(30);
    const swap = slideJobs(t.toAsset).filter((m) => m.job.key === armed.job.key);
    expect(swap).toHaveLength(1);
    expect(swap[0]!.role).toBe('late');
    expect(swap[0]!.job.kind === 'slide' && swap[0]!.job.refreshFadeMs).toBeUndefined();
    t.close();
  });

  it('a slide whose re-draw is within the task fades each late part in as it is made, one made during a re-draw after it', async () => {
    const t = setup();
    await t.core.start();
    t.hub.emit('state', stateMsg(slideLive(0)));
    await tick(30);
    const live = jobOf(t.toAsset, 0)!;
    done(t, live.job.key, { unitsLeft: 2, rasterMs: 120 });
    done(t, jobOf(t.toAsset, 1)!.job.key);
    await tick(20);
    t.toAsset.length = 0;
    ready(t, live.job.key, 1);
    await tick(30);
    expect(slideJobs(t.toAsset).filter((m) => m.job.key === live.job.key)).toHaveLength(1);
    // The second part is made while the re-draw runs; that re-draw took 30 ms. The second is drawn in after it,
    // once REFRESH_FADE_MS has passed since the first (not at the link's 2 s retry).
    ready(t, live.job.key, 0);
    await tick(10);
    done(t, live.job.key, { rasterMs: 30 });
    t.toAsset.length = 0;
    await tick(400);
    const fade = slideJobs(t.toAsset).filter((m) => m.job.key === live.job.key);
    expect(fade).toHaveLength(1);
    expect(fade[0]!.job).toMatchObject({ refresh: true, refreshFadeMs: 300 });
    t.close();
  });

  it('a slow slide shown again whose late job was dropped is drawn again, which makes its parts late again', async () => {
    const t = setup();
    await t.core.start();
    t.hub.emit('state', stateMsg(slideLive(0)));
    await tick(30);
    const live = jobOf(t.toAsset, 0)!;
    done(t, live.job.key, { unitsLeft: 2, rasterMs: 120 });
    done(t, jobOf(t.toAsset, 1)!.job.key);
    await tick(20);
    ready(t, live.job.key, 1);
    await tick(30);
    done(t, live.job.key, { unitsLeft: 1, rasterMs: 80 });
    await tick(20);
    // A GO to cue 1 drops the slide's late job (one part never came); a GO back to cue 0 shows it again.
    t.hub.emit('state', stateMsg({ ...slideLive(1, 3000), seq: 3 }));
    await tick(30);
    done(t, jobOf(t.toAsset, 2)!.job.key);
    await tick(20);
    t.toAsset.length = 0;
    t.hub.emit('state', stateMsg({ ...slideLive(0, 5000), seq: 4 }));
    await tick(400);
    const again = slideJobs(t.toAsset).filter((m) => m.job.key === live.job.key);
    expect(again).toHaveLength(1);
    expect(again[0]!.job).toMatchObject({ refresh: true, refreshFadeMs: 300 });
    t.close();
  });

  it('a slow slide waiting for its last late part is drawn again on screen when the asset worker restarts (its late job is lost)', async () => {
    const t = setup();
    await t.core.start();
    t.hub.emit('state', stateMsg(slideLive(0)));
    await tick(30);
    const live = jobOf(t.toAsset, 0)!;
    done(t, live.job.key, { unitsLeft: 3, rasterMs: 120 });
    done(t, jobOf(t.toAsset, 1)!.job.key);
    await tick(20);
    t.toAsset.length = 0;
    ready(t, live.job.key, 2);
    await tick(30);
    done(t, live.job.key, { unitsLeft: 2, rasterMs: 80 });
    await tick(20);
    // One more part made: it waits for the last (the re-draw passed the task) ...
    ready(t, live.job.key, 1);
    await tick(400);
    expect(slideJobs(t.toAsset).filter((m) => m.job.key === live.job.key)).toHaveLength(1);
    // ... then the asset worker restarts, and its late job with it, and the parts it made: the new worker makes
    // them again (repair 3: a re-draw by it now would draw the parts made before as their stand-ins) ...
    const n = restartAsset(t);
    await tick(30);
    expect(n.after.filter((m) => m.t === 'units' && m.job.key === live.job.key)).toHaveLength(1);
    expect(slideJobs(n.after).filter((m) => m.job.key === live.job.key)).toHaveLength(0);
    // ... and once it reports them the slide is drawn again on screen, every part fading in.
    ended(n, live.job.key, ['u', 'v', 'w'], 0);
    await tick(30);
    const again = slideJobs(n.after).filter((m) => m.job.key === live.job.key);
    expect(again).toHaveLength(1);
    expect(again[0]!.job).toMatchObject({ refresh: true, refreshFadeMs: 300 });
    n.close();
    t.close();
  });

  it('a slow slide whose late job stops reporting with a part left is drawn again within LATE_HOLD_MS: a part made after its first re-draw never stays off the screen (repair 3, the re-review repro)', async () => {
    const t = setup();
    await t.core.start();
    t.hub.emit('state', stateMsg(slideLive(0)));
    await tick(30);
    const live = jobOf(t.toAsset, 0)!;
    done(t, live.job.key, { unitsLeft: 3, rasterMs: 120 });
    done(t, jobOf(t.toAsset, 1)!.job.key);
    await tick(20);
    t.toAsset.length = 0;
    ready(t, live.job.key, 2); // first part: re-draw sent
    await tick(30);
    expect(slideJobs(t.toAsset).filter((m) => m.job.key === live.job.key)).toHaveLength(1);
    done(t, live.job.key, { unitsLeft: 2, rasterMs: 80 }); // that re-draw took 80 ms
    await tick(20);
    t.toAsset.length = 0;
    // The second part is made; then nothing more comes (the late job was lost, or ended without a word).
    ready(t, live.job.key, 1);
    await tick(2600);
    const after = slideJobs(t.toAsset).filter((m) => m.job.key === live.job.key);
    expect(after, 'the second part is drawn on screen').toHaveLength(1);
    expect(after[0]!.role).toBe('late');
    expect(after[0]!.job).toMatchObject({ refresh: true, refreshFadeMs: 300 });
    t.close();
  });

  it('a slow slide whose late job ends with a part left lets its held re-draw go at once, and nothing loops (repair 3)', async () => {
    const t = setup();
    await t.core.start();
    t.hub.emit('state', stateMsg(slideLive(0)));
    await tick(30);
    const live = jobOf(t.toAsset, 0)!;
    const key = live.job.key;
    done(t, key, { unitsLeft: 3, rasterMs: 120 });
    done(t, jobOf(t.toAsset, 1)!.job.key);
    await tick(20);
    ready(t, key, 2);
    await tick(30);
    done(t, key, { unitsLeft: 2, rasterMs: 80 });
    await tick(20);
    t.toAsset.length = 0;
    ready(t, key, 1);
    await tick(400);
    expect(slideJobs(t.toAsset).filter((m) => m.job.key === key)).toHaveLength(0);
    // The late job ends: the last part could not be made. The part made meanwhile is drawn in now.
    ended(t, key, [], 1);
    await tick(30);
    const go = slideJobs(t.toAsset).filter((m) => m.job.key === key);
    expect(go).toHaveLength(1);
    expect(go[0]!.role).toBe('late');
    expect(go[0]!.job).toMatchObject({ refresh: true, refreshFadeMs: 300 });
    // That re-draw leaves the part again, and the late job it queues ends without it: nothing more is drawn.
    done(t, key, { unitsLeft: 1, rasterMs: 80 });
    ended(t, key, [], 1);
    t.toAsset.length = 0;
    await tick(1500);
    expect(slideJobs(t.toAsset).filter((m) => m.job.key === key)).toHaveLength(0);
    expect((t.core.introspect() as UnitsIntro).units.refresh).toEqual([]);
    t.close();
  });

  it('an end that names nothing new draws nothing: a part its late job cannot make is not drawn again and again (repair 3)', async () => {
    const t = setup();
    await t.core.start();
    t.hub.emit('state', stateMsg(slideLive(0)));
    await tick(30);
    const live = jobOf(t.toAsset, 0)!;
    const key = live.job.key;
    done(t, key, { unitsLeft: 2, rasterMs: 120 });
    done(t, jobOf(t.toAsset, 1)!.job.key);
    await tick(20);
    // The asset worker answers each re-draw at once (within the task), the part it cannot make left again, and
    // the late job that re-draw queues ends without making it.
    let redraws = 0;
    t.asset.port2.onmessage = (e) => {
      const m = e.data as ToAsset;
      t.toAsset.push(m);
      if (m.t === 'job' && m.job.key === key && m.role === 'late') {
        redraws++;
        done(t, key, { unitsLeft: 1, rasterMs: 30 });
        ended(t, key, [], 1);
      }
    };
    ready(t, key, 1);
    await tick(2000);
    expect(redraws).toBe(1);
    t.close();
  });

  it('an asset worker restart with no refresh pending: the new worker makes the live slide’s parts again, then it is drawn in (repair 3)', async () => {
    const t = setup();
    await t.core.start();
    t.hub.emit('state', stateMsg(slideLive(0)));
    await tick(30);
    const live = jobOf(t.toAsset, 0)!;
    const key = live.job.key;
    done(t, key, { unitsLeft: 2, rasterMs: 120 });
    done(t, jobOf(t.toAsset, 1)!.job.key);
    await tick(20);
    // Its late job had reported nothing when the asset worker restarted.
    const n = restartAsset(t);
    await tick(30);
    const units = n.after.filter((m): m is Extract<ToAsset, { t: 'units' }> => m.t === 'units');
    expect(units).toHaveLength(1);
    expect(units[0]).toMatchObject({ role: 'live', job: { kind: 'slide', key } });
    // No re-draw by a worker that holds none of its units (its parts would be drawn as their stand-ins).
    expect(slideJobs(n.after).filter((m) => m.job.key === key)).toHaveLength(0);
    // The new worker reports them: the slide is drawn in with the fade.
    ended(n, key, ['u', 'v'], 0);
    await tick(30);
    const again = slideJobs(n.after).filter((m) => m.job.key === key);
    expect(again).toHaveLength(1);
    expect(again[0]!.role).toBe('late');
    expect(again[0]!.job).toMatchObject({ refresh: true, refreshFadeMs: 300 });
    n.close();
    t.close();
  });

  it('a slow slide switched away while it waits, its late job ending meanwhile, is drawn with its parts when shown again (repair 3)', async () => {
    const t = setup();
    await t.core.start();
    t.hub.emit('state', stateMsg(slideLive(0)));
    await tick(30);
    const live = jobOf(t.toAsset, 0)!;
    const key = live.job.key;
    done(t, key, { unitsLeft: 3, rasterMs: 120 });
    done(t, jobOf(t.toAsset, 1)!.job.key);
    await tick(20);
    ready(t, key, 2);
    await tick(30);
    done(t, key, { unitsLeft: 2, rasterMs: 80 });
    await tick(20);
    ready(t, key, 1);
    await tick(30);
    // A GO to the armed cue (drawn already: no live job, the late job goes on), and the late job ends.
    t.hub.emit('state', stateMsg({ ...slideLive(1, 3000), seq: 3 }));
    await tick(30);
    const next = jobOf(t.toAsset, 2);
    if (next) done(t, next.job.key);
    t.toAsset.length = 0;
    ended(t, key, ['w'], 0);
    await tick(400);
    expect(slideJobs(t.toAsset).filter((m) => m.job.key === key)).toHaveLength(0);
    // Shown again: drawn with its parts, fading in.
    t.hub.emit('state', stateMsg({ ...slideLive(0, 5000), seq: 4 }));
    await tick(400);
    const again = slideJobs(t.toAsset).filter((m) => m.job.key === key);
    expect(again).toHaveLength(1);
    expect(again[0]!.job).toMatchObject({ refresh: true, refreshFadeMs: 300 });
    t.close();
  });

  it('a slide on screen whose late job stopped with parts left (another slide’s draw took the live units) is drawn again, which makes them; at most twice a showing, never off screen (repair 4)', async () => {
    const t = setup();
    await t.core.start();
    t.hub.emit('state', stateMsg(slideLive(0)));
    await tick(30);
    const key = jobOf(t.toAsset, 0)!.job.key;
    done(t, key, { unitsLeft: 3, rasterMs: 30 });
    done(t, jobOf(t.toAsset, 1)!.job.key);
    await tick(20);
    /** The late job's last report when it stopped: `left` parts not made. */
    const stopped = (left: number, keys: string[] = []) =>
      t.asset.port2.postMessage({
        t: 'unitsReady',
        layer: 1,
        slideKey: key,
        keys,
        left,
        ended: true,
        stopped: true,
      } satisfies FromAsset);
    const redraws = () => slideJobs(t.toAsset).filter((m) => m.job.key === key);
    // On screen all the same (a late re-draw of the slide before it ran after the GO): drawn again with a fade.
    t.toAsset.length = 0;
    stopped(3);
    await tick(400);
    expect(redraws()).toHaveLength(1);
    expect(redraws()[0]!.role).toBe('late');
    expect(redraws()[0]!.job).toMatchObject({ refresh: true, refreshFadeMs: 300 });
    done(t, key, { unitsLeft: 3, rasterMs: 30 });
    // Stopped again: once more, then no more this showing (nothing loops).
    for (const expected of [1, 0]) {
      t.toAsset.length = 0;
      stopped(2);
      await tick(400);
      expect(redraws()).toHaveLength(expected);
      if (expected) done(t, key, { unitsLeft: 2, rasterMs: 30 });
    }
    // A GO away: a stop reported then draws nothing (the slide is not on screen).
    t.hub.emit('state', stateMsg({ ...slideLive(1, 3000), seq: 3 }));
    await tick(30);
    const next = jobOf(t.toAsset, 2);
    if (next) done(t, next.job.key);
    t.toAsset.length = 0;
    stopped(2);
    await tick(400);
    expect(redraws()).toHaveLength(0);
    // Shown again: drawn with its parts (its late parts), and a stop is answered again.
    t.hub.emit('state', stateMsg({ ...slideLive(0, 5000), seq: 4 }));
    await tick(400);
    expect(redraws()).toHaveLength(1);
    done(t, key, { unitsLeft: 2, rasterMs: 30 });
    t.toAsset.length = 0;
    stopped(2);
    await tick(400);
    expect(redraws()).toHaveLength(1);
    t.close();
  });

  it('20 units ready one after another give at most one refresh per 300 ms and none ahead of a GO’s raster', async () => {
    const t = setup();
    await t.core.start();
    t.hub.emit('state', stateMsg(slideLive(0)));
    await tick(30);
    const live = jobOf(t.toAsset, 0)!;
    done(t, live.job.key, { unitsLeft: 20 });
    done(t, jobOf(t.toAsset, 1)!.job.key);
    await tick(20);
    // The asset worker answers each refresh at once; the units are reported one by one, 20 ms apart.
    const sentAt: number[] = [];
    t.asset.port2.onmessage = (e) => {
      const m = e.data as ToAsset;
      t.toAsset.push(m);
      if (m.t === 'job' && m.job.key === live.job.key) {
        sentAt.push(Date.now());
        done(t, m.job.key);
      }
    };
    const t0 = Date.now();
    for (let i = 0; i < 20; i++) {
      ready(t, live.job.key, 19 - i);
      await tick(20);
    }
    await tick(350);
    const span = Date.now() - t0;
    expect(sentAt.length).toBeGreaterThanOrEqual(1);
    expect(sentAt.length).toBeLessThanOrEqual(Math.ceil(span / 300) + 1);
    for (let i = 1; i < sentAt.length; i++) expect(sentAt[i]! - sentAt[i - 1]!).toBeGreaterThanOrEqual(295);
    // A GO jumps to cue 2: its live job is in flight. Late parts of the slide that left are not drawn again,
    // and the new slide's are drawn only after its GO's raster.
    t.toAsset.length = 0;
    t.hub.emit('state', stateMsg({ ...slideLive(2, 5000), seq: 3 }));
    await tick(30);
    const go = jobOf(t.toAsset, 2)!;
    expect(go.role).toBe('live');
    ready(t, live.job.key);
    ready(t, go.job.key);
    await tick(400);
    expect(slideJobs(t.toAsset).filter((m) => m.job.key === live.job.key)).toHaveLength(0);
    expect(slideJobs(t.toAsset).filter((m) => m.job.key === go.job.key)).toHaveLength(1);
    done(t, go.job.key);
    await tick(40);
    const late = slideJobs(t.toAsset).filter((m) => m.job.key === go.job.key);
    expect(late).toHaveLength(2);
    expect(late[1]!.role).toBe('late');
    expect(late[1]!.job).toMatchObject({ refresh: true, refreshFadeMs: 300 });
    t.close();
  });

  it('a GO to a cue whose armed job is still running hurries it instead of waiting for it', async () => {
    const t = setup();
    await t.core.start();
    t.hub.emit('state', stateMsg(slideLive(0)));
    await tick(30);
    const armed = jobOf(t.toAsset, 1)!;
    expect(armed.role).toBe('armed');
    done(t, jobOf(t.toAsset, 0)!.job.key);
    await tick(20);
    // GO 20 ms after the arm, its job still in flight.
    t.toAsset.length = 0;
    t.hub.emit('state', stateMsg({ ...slideLive(1, 3000), seq: 3 }));
    await tick(30);
    expect(t.toAsset).toContainEqual({ t: 'hurry', keys: [armed.job.key] });
    expect(slideJobs(t.toAsset).filter((m) => m.job.key === armed.job.key)).toHaveLength(0);
    // Once, however often the link plans.
    t.core.sync();
    t.core.sync();
    expect(t.toAsset.filter((m) => m.t === 'hurry')).toHaveLength(1);
    // Shown with parts left: counted once as a slide with late parts (W49).
    done(t, armed.job.key, { unitsLeft: 3, unitsMade: 7, unitCacheBytes: 1234 });
    await tick(20);
    const h = t.core.buildHealth();
    expect(h).toMatchObject({ unitsMade: 7, unitsLate: 1, unitCacheBytes: 1234 });
    t.close();
  });

  it.each([true, false])(
    'd/svc 7 (W46): a frame dropped past its budget is in the health with its cue only when the switch is on (%s)',
    async (on) => {
      const t = setup({ framesOverNotice: on });
      await t.core.start();
      t.hub.emit('state', stateMsg(slideLive(0)));
      await tick(30);
      const job = jobOf(t.toAsset, 0)!;
      done(t, job.job.key, { frames: { made: 1, over: 1, workBytes: 0 } });
      await tick(20);
      const h = t.core.buildHealth();
      if (on) expect(h).toMatchObject({ framesOver: 1, framesOverCue: 0 });
      else {
        expect(h.framesOver).toBeUndefined();
        expect(h.framesOverCue).toBeUndefined();
      }
      t.close();
    },
  );

  it('review live-5 (W46): a frame dropped by the armed job names that cue once it is live, never the live one', async () => {
    const t = setup({ framesOverNotice: true });
    await t.core.start();
    t.hub.emit('state', stateMsg(slideLive(0)));
    await tick(30);
    done(t, jobOf(t.toAsset, 0)!.job.key, { frames: { made: 1, over: 0, workBytes: 0 } });
    const armed = jobOf(t.toAsset, 1)!;
    expect(armed.role).toBe('armed');
    done(t, armed.job.key, { frames: { made: 2, over: 1, workBytes: 0 } });
    await tick(20);
    let h = t.core.buildHealth();
    expect(h.framesOver).toBe(1);
    expect(h.framesOverCue).toBeUndefined();
    t.hub.emit('state', stateMsg({ ...slideLive(1, 3000), seq: 3 }));
    await tick(30);
    h = t.core.buildHealth();
    expect(h.framesOverCue).toBe(1);
    t.close();
  });

  it('review live-6 (W46): End service forgets the dropped frame; a later service never shows it', async () => {
    const t = setup({ framesOverNotice: true });
    await t.core.start();
    t.hub.emit('state', stateMsg(slideLive(0)));
    await tick(30);
    done(t, jobOf(t.toAsset, 0)!.job.key, { frames: { made: 1, over: 1, workBytes: 0 } });
    await tick(20);
    expect(t.core.buildHealth().framesOverCue).toBe(0);
    t.hub.emit('state', stateMsg(liveState({ mode: 'idle', seq: 4 })));
    await tick(30);
    // The next service, the same plan copy (same slide keys) and its cue 0 live again: no notice.
    t.hub.emit('state', stateMsg({ ...slideLive(0, 9000), seq: 5 }));
    await tick(30);
    const h = t.core.buildHealth();
    expect(h.framesOver).toBe(1);
    expect(h.framesOverCue).toBeUndefined();
    t.close();
  });

  it('End service: the asset worker lets go of the decoded pictures of the service, not during it', async () => {
    const t = setup({ fetchNetwork: async () => new Blob([new Uint8Array(10)]) });
    await t.core.start();
    const font = {
      id: 'f1',
      family: 'Open Sans',
      weight: 400,
      style: 'normal' as const,
      file: { hash: 'font1', bytes: 10, mime: 'font/ttf', path: 'fonts/font1.ttf' },
      source: 'upload' as const,
    };
    const pruned = () => t.toAsset.flatMap((m) => (m.t === 'prune' ? [m.keep] : []));
    t.hub.emit('state', stateMsg({ ...slideLive(0), resolved: { ...liveState().resolved!, fonts: [font] } }));
    await vi.waitFor(() => expect(pruned()).toHaveLength(1));
    const during = pruned()[0]!;
    expect(during).toContain('font1');
    t.hub.emit('state', stateMsg(liveState({ mode: 'idle', cues: [], resolved: undefined, seq: 4 })));
    await vi.waitFor(() => expect(pruned()).toHaveLength(2));
    expect(pruned()[1]).toEqual([]);
    t.close();
  });

  it('warms the live plan’s authored slides in cue order from the live cue, once per plan', async () => {
    const t = setup();
    await t.core.start();
    t.hub.emit('state', stateMsg(slideLive(0)));
    await tick(30);
    const warm = t.toAsset.filter((m) => m.t === 'warmUnits');
    expect(warm).toHaveLength(1);
    const w = warm[0]!.t === 'warmUnits' ? warm[0]!.warm : undefined;
    // From the live cue (0): the cues after it, then the live one; the video cue (4) has no slide.
    expect(w!.slides.map((s) => s.cueIndex)).toEqual([1, 2, 3, 0]);
    expect(w!.slides.map((s) => s.slide.id)).toEqual(['s2', 't1', 't2', 's1']);
    // A GO is not a plan change.
    t.hub.emit('state', stateMsg({ ...slideLive(1, 3000), seq: 3 }));
    await tick(30);
    expect(t.toAsset.filter((m) => m.t === 'warmUnits')).toHaveLength(1);
    // What the worker warmed shows in __ordo.state().
    t.asset.port2.postMessage({
      t: 'unitsWarmed',
      key: w!.key,
      cueIndex: 2,
      units: 2,
      ready: 2,
      unitCacheBytes: 99,
    } satisfies FromAsset);
    await tick(20);
    expect((t.core.introspect() as { units: { warmed: number[] } }).units.warmed).toEqual([2]);
    t.close();
  });

  it('counts the units the worker made ahead for its warm-up, with no slide job finished since (unitsMade)', async () => {
    const t = setup();
    await t.core.start();
    t.hub.emit('state', stateMsg(slideLive(0)));
    await tick(30);
    const w = t.toAsset.find((m) => m.t === 'warmUnits');
    const key = w!.t === 'warmUnits' ? w!.warm.key : '';
    // A slide job's last report said 2 made; the warm-up then made two more and says so.
    done(t, jobOf(t.toAsset, 0)!.job.key, { unitsMade: 2 });
    await tick(20);
    expect(t.core.buildHealth()).toMatchObject({ unitsMade: 2 });
    for (const [cueIndex, unitsMade] of [
      [1, 3],
      [2, 4],
    ] as const)
      t.asset.port2.postMessage({
        t: 'unitsWarmed',
        key,
        cueIndex,
        units: 1,
        ready: 1,
        unitsMade,
        unitCacheBytes: 99,
      } satisfies FromAsset);
    await tick(20);
    const state = t.core.introspect() as { units: { warmed: number[]; made: number } };
    expect(state.units).toMatchObject({ warmed: [1, 2], made: 4 });
    expect(t.core.buildHealth()).toMatchObject({ unitsMade: 4 });
    t.close();
  });
});

// ---- the service by reference: a small record per GO, the copy once in pieces (live-by-ref) ----

type Set = { key: string; bytes: number };
function recordingKv() {
  const map = new Map<string, unknown>();
  const sets: Set[] = [];
  let failAt: number | undefined;
  let copyPuts = 0;
  let slowMs = 0;
  const kv = {
    get: async (k: string) => structuredClone(map.get(k)) as never,
    set: async (k: string, v: unknown) => {
      if (k.startsWith('copy:') && slowMs) await new Promise((r) => setTimeout(r, slowMs));
      if (k.startsWith('copy:') && failAt !== undefined && ++copyPuts === failAt) throw new Error('quota');
      sets.push({ key: k, bytes: JSON.stringify(v ?? null).length });
      map.set(k, structuredClone(v));
    },
  };
  return {
    map,
    sets,
    kv,
    failCopyPutAt: (n: number) => (failAt = n),
    slowCopyPuts: (ms: number) => (slowMs = ms),
  };
}

/** The fixture service padded to about `mib` MiB with unreferenced presentations of `kb` KB each. */
function padded(mib: number, kb = 100, extra: Record<string, number> = {}): LiveState {
  const base = liveState();
  const presentations = { ...base.resolved!.presentations };
  const add = (id: string, size: number) => {
    presentations[id] = {
      id,
      rev: 1,
      title: id,
      kind: 'song',
      meta: { tags: [] },
      sections: [],
      arrangements: [],
      archived: false,
      pad: 'x'.repeat(size),
    } as never;
  };
  for (let i = 0; i < Math.ceil((mib * 1024) / kb); i++) add(`pad${i}`, kb * 1024);
  for (const [id, bytes] of Object.entries(extra)) add(id, bytes);
  return { ...base, resolved: { ...base.resolved!, presentations } };
}

const ID = 'a'.repeat(64);
async function started(kv = recordingKv(), state?: LiveState) {
  const t = setup({ json: kv.kv });
  await t.core.start();
  t.hub.connected = true;
  t.hub.emit('status', { connected: true });
  const c = t.core as unknown as { onRender(m: unknown): void; cachedState?: LiveState };
  if (state) {
    t.hub.copies.hold(ID, state.resolved!);
    t.hub.emit('state', stateMsg(state));
  }
  const present = (n: number) =>
    c.onRender({ t: 'telemetry', tel: { ...EMPTY_TELEMETRY, presented: n, compositor: '2d' } });
  const ticks = async (n: number) => {
    for (let i = 0; i < n; i++) {
      vi.advanceTimersByTime(250);
      await tick(1);
    }
  };
  /** Until the copy's marker is written (the pieces are saved a task at a time: under load, a few real milliseconds). */
  const saved = async () => {
    for (let i = 0; i < 200 && !kv.map.has('copy:o1'); i++) {
      vi.advanceTimersByTime(250);
      await tick(10);
    }
  };
  return { t, c, kv, present, ticks, saved };
}
const records = (kv: ReturnType<typeof recordingKv>) => kv.sets.filter((x) => x.key === 'state:o1');
const copySets = (kv: ReturnType<typeof recordingKv>) => kv.sets.filter((x) => x.key.startsWith('copy:'));

describe('the saved record of a window (live-by-ref)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('a GO writes a small record that is the same at 1.5, 4 and 13 MiB', async () => {
    const sizes: number[] = [];
    for (const mib of [1.5, 4, 13]) {
      const kv = recordingKv();
      const s = padded(mib);
      const { t } = await started(kv, s);
      t.hub.emit('state', stateMsg({ ...s, seq: s.seq + 1 }));
      await tick(20);
      const rec = records(kv).at(-1)!;
      sizes.push(rec.bytes);
      expect(rec.bytes).toBeLessThan(30_000);
      const stored = kv.map.get('state:o1') as { state: LiveState; copy?: string };
      expect(stored.copy).toBe(ID);
      expect(stored.state.resolved).toBeUndefined();
      expect(stored.state.cues).toBeUndefined();
      t.close();
    }
    expect(Math.max(...sizes)).toBeLessThanOrEqual(1.1 * Math.min(...sizes));
  });

  it('across 10 GOs the copy is written once (parts, cue list, head, marker) and later GOs write only the small record', async () => {
    const kv = recordingKv();
    const s = padded(2);
    const { t, present, ticks, saved } = await started(kv, s);
    for (let i = 1; i <= 10; i++) {
      t.hub.emit('state', stateMsg({ ...s, seq: s.seq + i }));
      present(i);
      await ticks(2);
    }
    await saved();
    await ticks(4);
    const n = Object.keys(s.resolved!.presentations).length;
    expect(copySets(kv).length).toBe(n + 3);
    expect(copySets(kv).at(-1)!.key).toBe('copy:o1');
    expect(records(kv).length).toBeGreaterThanOrEqual(10);
    for (const r of records(kv)) expect(r.bytes).toBeLessThan(30_000);
    t.close();
  });

  it('a GO while the copy is still being saved does not restart that save', async () => {
    // a slow store (each piece a few real milliseconds): the 10 GOs below all arrive while the save is under way
    const kv = recordingKv();
    kv.slowCopyPuts(4);
    const s = padded(1);
    const { t, present, ticks, saved } = await started(kv, s);
    present(1);
    await ticks(2);
    for (let i = 1; i <= 10; i++) {
      t.hub.emit('state', stateMsg({ ...s, seq: s.seq + i }));
      await ticks(1);
    }
    await saved();
    await ticks(4);
    const n = Object.keys(s.resolved!.presentations).length;
    expect(copySets(kv).length).toBe(n + 3);
    t.close();
  });

  it('no single put is larger than the biggest presentation plus the head', async () => {
    const kv = recordingKv();
    const s = padded(1, 100, { huge: 1024 * 1024 });
    const { t, present, ticks, saved } = await started(kv, s);
    present(1);
    await ticks(2);
    await saved();
    expect(copySets(kv).length).toBeGreaterThan(5);
    expect(Math.max(...copySets(kv).map((x) => x.bytes))).toBeLessThan(1.1 * 1024 * 1024);
    t.close();
  });

  it('the copy is written after the first frame presented, and at the latest 5 s after it arrived', async () => {
    const kv = recordingKv();
    const s = padded(1);
    const t0 = Date.now();
    const now = vi.spyOn(Date, 'now');
    now.mockReturnValue(t0);
    try {
      const { t, present, ticks } = await started(kv, s);
      await ticks(8);
      expect(copySets(kv).length).toBe(0); // nothing presented, under 5 s
      present(1);
      await ticks(3);
      expect(copySets(kv).length).toBeGreaterThan(0);
      t.close();
      // a window that never presents still saves it 5 s after
      const kv2 = recordingKv();
      const b = await started(kv2, padded(1));
      await b.ticks(4);
      expect(copySets(kv2).length).toBe(0);
      now.mockReturnValue(t0 + 5100);
      await b.ticks(3);
      expect(copySets(kv2).length).toBeGreaterThan(0);
      b.t.close();
    } finally {
      now.mockRestore();
    }
  });

  it('a restart over the same store paints the joined state, seeds the copy, and a by-name state keeps that object', async () => {
    const kv = recordingKv();
    const s = padded(1);
    const first = await started(kv, s);
    first.present(1);
    await first.ticks(4);
    first.t.close();
    const second = await started(kv);
    const held = second.t.hub.copies;
    expect(held.id).toBe(ID);
    expect(held.value).toEqual(s.resolved);
    expect(second.c.cachedState?.cues).toEqual(s.cues);
    expect(second.c.cachedState?.resolved).toBe(held.value);
    // the hub then sends the state by name: the join keeps the object
    const byName = {
      t: 'live.state' as const,
      v: 1 as const,
      seq: s.seq + 5,
      resolvedId: ID,
      state: { ...s, seq: s.seq + 5, resolved: undefined },
    };
    const joined = joinState(byName as never, held);
    expect(joined).not.toBe('need');
    second.t.hub.emit('state', { ...byName, state: (joined as { state: LiveState }).state });
    expect(second.t.link.mirror.state.resolved).toBe(held.value);
    second.t.close();
  });

  it('a marker with a missing part, a marker of another id, and a store that fails on the 3rd put paint nothing and throw nothing', async () => {
    const kv = recordingKv();
    const s = padded(1);
    const first = await started(kv, s);
    first.present(1);
    await first.ticks(4);
    first.t.close();
    const keys = [...kv.map.keys()];
    // a missing part
    const part = keys.find((k) => k.includes(':p:'))!;
    const saved = kv.map.get(part);
    kv.map.delete(part);
    const a = await started(kv);
    expect(a.c.cachedState).toBeUndefined();
    expect(a.t.hub.copies.id).toBeUndefined();
    a.t.close();
    kv.map.set(part, saved);
    // a marker whose id differs from the small record's
    const rec = kv.map.get('state:o1') as { copy: string };
    kv.map.set('state:o1', { ...rec, copy: 'b'.repeat(64) });
    const b = await started(kv);
    expect(b.c.cachedState).toBeUndefined();
    b.t.close();
    // a store that fails on the 3rd copy put: no marker, nothing painted after a restart
    const bad = recordingKv();
    bad.failCopyPutAt(3);
    const c = await started(bad, padded(1));
    c.present(1);
    await c.ticks(4);
    expect(bad.map.has('copy:o1')).toBe(false);
    c.t.close();
    const d = await started(bad);
    expect(d.c.cachedState).toBeUndefined();
    d.t.close();
  });

  it('a record in the older whole form is still painted', async () => {
    const kv = recordingKv();
    const s = liveState();
    kv.map.set('state:o1', { state: s, savedAt: Date.now() });
    const { c, t } = await started(kv);
    expect(c.cachedState?.resolved).toEqual(s.resolved);
    t.close();
  });

  it("a copy that is not the hub's (the fallback bus's, an offline resolve) is saved whole as before and writes no pieces", async () => {
    const kv = recordingKv();
    const s = padded(1);
    const t = setup({ json: kv.kv });
    await t.core.start();
    t.hub.emit('state', stateMsg(s)); // nothing held: it did not come from the hub
    await tick(20);
    const stored = kv.map.get('state:o1') as { state: LiveState; copy?: string };
    expect(stored.copy).toBeUndefined();
    expect(stored.state.resolved).toBeTruthy();
    expect(copySets(kv).length).toBe(0);
    t.close();
  });
});

/**
 * B1 (design/29 b1:chain): the fixture service with every slide pre-rendered (no live set) and a 1920 picture row
 * per slide in `resolved.prerenders`; synthetic hashes.
 */
function pictured(
  s: LiveState,
  o: { live?: (slide: { objects: { id: string }[] }) => string[] } = {},
): LiveState {
  const r = structuredClone(s.resolved!);
  const rows: NonNullable<typeof r.prerenders> = [];
  let n = 0;
  for (const c of s.cues) {
    if (!c.presentationId || !c.slideId) continue;
    const find = (o: unknown): object | undefined => {
      if (!o || typeof o !== 'object') return undefined;
      const x = o as { id?: unknown; objects?: unknown };
      if (x.id === c.slideId && Array.isArray(x.objects)) return x;
      for (const v of Object.values(o)) {
        const f = find(v);
        if (f) return f;
      }
      return undefined;
    };
    const sl = find(r.presentations[c.presentationId]);
    if (!sl) continue;
    (sl as { prerender?: unknown }).prerender = {
      why: [],
      live: o.live ? o.live(sl as { objects: { id: string }[] }) : [],
    };
    const h = (n++).toString(16).padStart(64, '0');
    rows.push({ presentationId: c.presentationId, slideId: c.slideId, key: h, size: 1920, file: h });
  }
  r.prerenders = rows;
  return { ...s, resolved: r };
}

describe('link worker core: B1 pictures (C1)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** One run: a pictured service live on cue 0, then cue 1; the streams to render and asset. */
  async function run(deps: Partial<ConstructorParameters<typeof LinkCore>[0]>, plain = false) {
    const t = setup(deps);
    await t.core.start();
    t.hub.connected = true;
    t.hub.emit('status', { connected: true });
    await tick(5);
    const s0 = slideLive(0);
    const s1 = { ...slideLive(1), seq: 2 };
    t.hub.emit('state', stateMsg(plain ? s0 : pictured(s0)));
    await tick(20);
    t.hub.emit('state', stateMsg(plain ? s1 : pictured(s1)));
    await tick(20);
    t.close();
    // the hub clock offset is measured (resent on a 0.5 ms change), not part of the stream
    const toRender = t.toRender.filter((m) => m.t !== 'clock');
    // posts to main: the measured clock and the periodic view are not part of the stream
    const posts = t.posts.filter((p) => p.t !== 'clock' && p.t !== 'view');
    return { toRender, toAsset: t.toAsset, posts, core: t.core };
  }
  const PICTURE_T = new Set([
    'flipCue',
    'expectFlip',
    'picture',
    'standIn',
    'watch',
    'rerank',
    'admit',
    'ring',
  ]);
  const pictureMsgs = (r: { toRender: { t: string }[]; toAsset: { t: string }[] }) =>
    [...r.toRender, ...r.toAsset].filter((m) => PICTURE_T.has(m.t) || 'fallback' in m);

  for (const picture of ['on', 'off'] as const)
    it(`pictures ${picture}: a GO's trace record says how far its \`at\` was ahead of the hub clock (its flip waits for it) and the clock's round trip`, async () => {
      const t = setup({ picture, fetchHealth: () => Promise.resolve({ prerender: 'on' }) });
      await t.core.start();
      t.hub.connected = true;
      t.hub.emit('status', { connected: true });
      await tick(5);
      t.hub.emit('state', stateMsg(pictured(slideLive(0))));
      await tick(20);
      for (const [cue, ahead] of [
        [1, 300],
        [2, -50],
      ] as const) {
        const st = t.core.state();
        t.core.injectDelta({
          t: 'live.delta',
          v: 1,
          seq: st.seq + 1,
          fromSeq: st.seq,
          event: { k: 'go', cueIndex: cue, at: Date.now() + ahead },
        });
        await tick(10);
      }
      t.close();
      const gos = t.core.traceSnapshot().records.filter((r) => r.kind === 'go' && !r.dup && r.cue > 0);
      expect(gos.map((r) => r.cue)).toEqual([1, 2]);
      expect(gos[0]!.schedMs).toBeGreaterThan(250);
      expect(gos[0]!.schedMs).toBeLessThanOrEqual(300);
      expect(gos[1]!.schedMs).toBe(0);
      expect(gos.every((r) => typeof r.rttMs === 'number')).toBe(true);
    });

  it('B2: a slide with a live set is pictured as a composite: the picture job draws the live set over the picture file', async () => {
    const t = setup({ fetchHealth: () => Promise.resolve({ prerender: 'on' }) });
    await t.core.start();
    t.hub.connected = true;
    t.hub.emit('status', { connected: true });
    await tick(5);
    const firstId = (sl: { objects: { id: string }[] }) => (sl.objects[0] ? [sl.objects[0].id] : []);
    const state = pictured(slideLive(0), { live: firstId });
    t.hub.emit('state', stateMsg(state));
    await tick(20);
    t.close();
    const jobs = t.toAsset.flatMap((m) => (m.t === 'picture' ? [m.job] : []));
    const live = jobs.find((j) => j.role === 'live');
    expect(live, "the live cue's picture is sent").toBeDefined();
    const row = state.resolved!.prerenders!.find((r) => r.slideId === state.cues[0]!.slideId)!;
    // The key is the B1 key plus what the composite draws: never B1's bare `pic|file|size`.
    expect(live!.key.startsWith(`pic|${row.file}|${row.size}|`)).toBe(true);
    expect(live!.draw).toBeDefined();
    const draw = live!.draw!;
    expect(draw.key).toBe(live!.key);
    expect(draw.slide.imported?.imageMediaId).toBe(`pic:${row.file}`);
    expect(draw.images[`pic:${row.file}`]).toBe(row.file);
    expect(draw.slide.prerender).toBeUndefined();
    const stored = findSlide(
      state.resolved!.presentations,
      state.cues[0]!.presentationId!,
      state.cues[0]!.slideId!,
    )!.slide;
    expect(draw.slide.objects.map((o) => o.id)).toEqual(firstId(stored as never));
  });

  // perf-2 (deepen round 2 review): slides whose pictures name one file (a split reveal's steps, a song over one
  // still part) send composites marked `pictureShared`, so the asset worker decodes that file once for all of them;
  // a composite whose file no other slide's picture names is not marked (its decode is let go once drawn).
  it('B2: a composite whose picture file another slide shares is marked pictureShared; one of its own file is not', async () => {
    const t = setup({ fetchHealth: () => Promise.resolve({ prerender: 'on' }) });
    await t.core.start();
    t.hub.connected = true;
    t.hub.emit('status', { connected: true });
    await tick(5);
    const firstId = (sl: { objects: { id: string }[] }) => (sl.objects[0] ? [sl.objects[0].id] : []);
    const state = pictured(slideLive(0), { live: firstId });
    const rows = state.resolved!.prerenders!;
    // Cues 0 and 1 share cue 0's file; every other cue keeps its own.
    rows[1] = { ...rows[1]!, file: rows[0]!.file };
    t.hub.emit('state', stateMsg(state));
    await tick(20);
    // A GO to cue 2, whose file is its own.
    const st = t.core.state();
    t.core.injectDelta({
      t: 'live.delta',
      v: 1,
      seq: st.seq + 1,
      fromSeq: st.seq,
      event: { k: 'go', cueIndex: 2, at: Date.now() },
    });
    await tick(20);
    t.close();
    const jobs = t.toAsset.flatMap((m) => (m.t === 'picture' ? [m.job] : [])).filter((j) => j.draw);
    const byCue = (c: number) => jobs.find((j) => j.cue === c);
    expect(byCue(0)?.draw?.pictureShared).toBe(true);
    expect(byCue(2)?.draw).toBeDefined();
    expect(byCue(2)?.draw?.pictureShared).toBeUndefined();
  });

  // B2 perf round 2 (plan §6 "the liveDigest memo hit rate"): a composite's key digests its live objects once per
  // stored slide object (live-state replaces a slide only when it changes): GOs back and forth between two composite
  // cues, by deltas, digest each stored slide once, however often the cue is planned, armed or taken.
  it('B2: GOs back and forth between two composite cues digest each stored slide once (the liveDigest memo)', async () => {
    const t = setup({ fetchHealth: () => Promise.resolve({ prerender: 'on' }) });
    await t.core.start();
    t.hub.connected = true;
    t.hub.emit('status', { connected: true });
    await tick(5);
    const firstId = (sl: { objects: { id: string }[] }) => (sl.objects[0] ? [sl.objects[0].id] : []);
    const before = digests.n;
    t.hub.emit('state', stateMsg(pictured(slideLive(0), { live: firstId })));
    await tick(20);
    const gos = 12;
    for (let k = 1; k <= gos; k++) {
      const st = t.core.state();
      t.core.injectDelta({
        t: 'live.delta',
        v: 1,
        seq: st.seq + 1,
        fromSeq: st.seq,
        event: { k: 'go', cueIndex: k % 2, at: Date.now() },
      });
      await tick(10);
    }
    t.close();
    const pics = t.toAsset.flatMap((m) => (m.t === 'picture' ? [m.job] : [])).filter((j) => j.draw);
    expect(pics.length, 'the cues were composited').toBeGreaterThan(0);
    // Cues 0 and 1 taken, 1 and 2 armed: three stored slides, three digests for the whole run (12 GOs, two
    // pictureFor calls per apply, each a memo hit after its slide's first).
    expect(digests.n - before).toBe(3);
  });

  // B2 deepen (plan §6 "d.full against the clamp"): the composite is built from the slide the plan drew UNCLAMPED
  // (`d.full` when the live clamp cut it), so a live object past the live clamp's first 200 is still drawn over the
  // picture; the pictured form is then clamped as any live slide, and a live list the clamp would cut (a hostile
  // one of 250 ids: the planner never writes more than 200) is not composited at all (the slide is drawn live), so
  // no live object is ever in neither the picture nor the live draw.
  for (const n of [1, 250] as const)
    it(`B2: a crowded slide's composite ${n === 1 ? 'draws its live object past the first 200' : 'is not made for 250 live objects'} (d.full, then the live clamp)`, async () => {
      const t = setup({ fetchHealth: () => Promise.resolve({ prerender: 'on' }) });
      await t.core.start();
      t.hub.connected = true;
      t.hub.emit('status', { connected: true });
      await tick(5);
      const base = slideLive(0);
      const r = structuredClone(base.resolved!);
      const c = base.cues[0]!;
      const sl = findSlide(r.presentations, c.presentationId!, c.slideId!)!.slide as {
        objects: { id: string }[];
      };
      const proto = sl.objects.find((o) => (o as { type?: string }).type === 'text') ?? sl.objects[0]!;
      sl.objects = Array.from({ length: 250 }, (_, i) => ({ ...structuredClone(proto), id: `o${i}` }));
      const ids = sl.objects.map((o) => o.id);
      const live = n === 1 ? ['o249'] : ids;
      const state = pictured({ ...base, resolved: r }, { live: () => live });
      t.hub.emit('state', stateMsg(state));
      await tick(20);
      t.close();
      const job = t.toAsset.flatMap((m) => (m.t === 'picture' ? [m.job] : [])).find((j) => j.role === 'live');
      if (n === 250) {
        expect(job, 'no composite: the clamp would cut live objects').toBeUndefined();
        return;
      }
      expect(job?.draw, 'the composite is sent').toBeDefined();
      expect(job!.draw!.slide.objects.map((o) => o.id)).toEqual(['o249']);
    });

  // B2 deepen: a live object the slide the screen has does not hold (a slide file's stand-in keeps its live objects
  // only while they fit its cap; a record out of step with its slide) would be in neither the picture nor the live
  // draw: such a slide is drawn live, never composited with a moving part missing.
  it('B2: a live set naming an object the slide does not hold is not composited (the slide is drawn live)', async () => {
    const t = setup({ fetchHealth: () => Promise.resolve({ prerender: 'on' }) });
    await t.core.start();
    t.hub.connected = true;
    t.hub.emit('status', { connected: true });
    await tick(5);
    const state = pictured(slideLive(0), {
      live: (sl) => [...(sl.objects[0] ? [sl.objects[0].id] : []), 'not-on-the-slide'],
    });
    t.hub.emit('state', stateMsg(state));
    await tick(20);
    t.close();
    expect(t.toAsset.filter((m) => m.t === 'picture' && m.job.cue === 0)).toEqual([]);
    expect(
      t.toAsset.some((m) => m.t === 'job' && m.job.kind === 'slide' && m.job.cueIndex === 0),
      "the slide's live draw",
    ).toBe(true);
  });

  it('B2: a slide with no live set keeps the B1 picture exactly (no draw, the same key)', async () => {
    const t = setup({ fetchHealth: () => Promise.resolve({ prerender: 'on' }) });
    await t.core.start();
    t.hub.connected = true;
    t.hub.emit('status', { connected: true });
    await tick(5);
    const state = pictured(slideLive(0));
    t.hub.emit('state', stateMsg(state));
    await tick(20);
    t.close();
    const live = t.toAsset.flatMap((m) => (m.t === 'picture' ? [m.job] : [])).find((j) => j.role === 'live')!;
    const row = state.resolved!.prerenders!.find((r) => r.slideId === state.cues[0]!.slideId)!;
    expect(live.key).toBe(`pic|${row.file}|${row.size}`);
    expect(live).not.toHaveProperty('draw');
  });

  it("GateFix3: a GO that moved the live cue tells the render worker at its receipt (goSeen, before the GO's plan); a GO the state ignored does not", async () => {
    const t = setup({ fetchHealth: () => Promise.resolve({ prerender: 'on' }) });
    await t.core.start();
    t.hub.connected = true;
    t.hub.emit('status', { connected: true });
    await tick(5);
    t.hub.emit('state', stateMsg(pictured(slideLive(0))));
    await tick(20);
    const go = async (cue: number) => {
      const st = t.core.state();
      const mark = t.toRender.length;
      t.core.injectDelta({
        t: 'live.delta',
        v: 1,
        seq: st.seq + 1,
        fromSeq: st.seq,
        event: { k: 'go', cueIndex: cue, at: Date.now() },
      });
      await tick(10);
      return t.toRender.slice(mark).filter((m) => m.t !== 'clock');
    };
    const moved = await go(1);
    expect(moved[0]).toMatchObject({ t: 'goSeen', cue: 1 });
    expect(moved.filter((m) => m.t === 'goSeen')).toHaveLength(1);
    // a GO to a cue the service does not have: the state stays on cue 1, so nothing on screen is dropped
    const ignored = await go(99);
    expect(ignored.filter((m) => m.t === 'goSeen')).toEqual([]);
    t.close();
  });

  it('Q143: the watchdog judges a 3840x2160 window SILENT at 400 ms (a 250 ms silence is healthy), a 1920x1080 window at 160 (Q144)', async () => {
    const at = async (width: number, height: number) => {
      const t = setup({ width, height, fetchHealth: () => Promise.resolve({ prerender: 'on' }) });
      await t.core.start();
      t.hub.connected = true;
      t.hub.emit('status', { connected: true });
      await tick(5);
      t.hub.emit('state', stateMsg(pictured(slideLive(0))));
      await tick(20);
      const watch = t.toAsset.find((m) => m.t === 'watch');
      expect(watch, 'the asset worker is watched').toBeDefined();
      const gen = watch!.t === 'watch' ? watch!.gen : -1;
      const job = t.toAsset.find((m) => m.t === 'picture');
      expect(job, "the live cue's picture is sent").toBeDefined();
      const pj = job!.t === 'picture' ? job!.job : undefined;
      // the generation beats, starts the live picture and ends another job (warm, Q139), then goes silent
      const beat = () =>
        t.asset.port2.postMessage({
          t: 'beat',
          gen,
          at: monoNow(),
          why: 'timer',
          work: 0,
          liveWork: 0,
          liveOpen: 1,
        } satisfies FromAsset);
      const span = (phase: 'start' | 'end', key: string, job: number, role: 'live' | 'none') =>
        t.asset.port2.postMessage({
          t: 'span',
          phase,
          key,
          job,
          kind: role === 'live' ? 'picture' : 'slide',
          role,
          lane: 'l',
          pool: role === 'live' ? 'picture' : 'general',
          gen,
          at: monoNow(),
        } satisfies FromAsset);
      beat();
      span('start', 'warm', 0, 'none');
      span('end', 'warm', 0, 'none');
      span('start', pj!.key, pj!.job, 'live');
      beat();
      // Q146: a verdict pings and waits PING_CONFIRM_MS (400) before the restart: 250 ms of silence + 400
      await tick(650);
      t.close();
      return t.posts.filter((p) => p.t === 'restartWorker');
    };
    expect(await at(3840, 2160)).toEqual([]);
    expect(await at(1920, 1080)).toEqual([
      expect.objectContaining({ t: 'restartWorker', name: 'asset', reason: expect.stringMatching(/silent/) }),
    ]);
  });

  it('Q146: a SILENT verdict pings the asset port; a pong of the current generation cancels it (no restart, the ping traced with its outcome)', async () => {
    const at = async (answer: boolean) => {
      const t = setup({ fetchHealth: () => Promise.resolve({ prerender: 'on' }) });
      await t.core.start();
      t.hub.connected = true;
      t.hub.emit('status', { connected: true });
      await tick(5);
      t.hub.emit('state', stateMsg(pictured(slideLive(0))));
      await tick(20);
      const watch = t.toAsset.find((m) => m.t === 'watch');
      const gen = watch!.t === 'watch' ? watch!.gen : -1;
      const pj = t.toAsset.find((m) => m.t === 'picture');
      const p = pj!.t === 'picture' ? pj!.job : undefined;
      t.asset.port2.postMessage({
        t: 'beat',
        gen,
        at: monoNow(),
        why: 'timer',
        work: 0,
        liveWork: 0,
        liveOpen: 1,
      } satisfies FromAsset);
      for (const phase of ['start', 'end'] as const)
        t.asset.port2.postMessage({
          t: 'span',
          phase,
          key: 'warm',
          job: 0,
          kind: 'slide',
          role: 'none',
          lane: 'l',
          pool: 'general',
          gen,
          at: monoNow(),
        } satisfies FromAsset);
      // the worker answers the ping (when it comes) with a pong, as a worker that turns does
      for (let i = 0; i < 80; i++) {
        await tick(10);
        const ping = t.toAsset.find((m) => m.t === 'ping');
        if (ping && ping.t === 'ping') {
          if (answer)
            t.asset.port2.postMessage({
              t: 'pong',
              gen: ping.gen,
              seq: ping.seq,
              at: monoNow(),
              running: [{ key: p!.key, job: p!.job, role: 'live', lastWorkAt: monoNow() }],
            } satisfies FromAsset);
          break;
        }
      }
      await tick(500);
      t.close();
      return {
        restarts: t.posts.filter((m) => m.t === 'restartWorker'),
        pings: t.core.traceSnapshot().records.filter((r) => r.kind === 'ping'),
      };
    };
    const answered = await at(true);
    expect(answered.restarts).toEqual([]);
    expect(answered.pings).toEqual([
      expect.objectContaining({ why: 'silent', outcome: 'cancelled', by: 'pong' }),
    ]);
    const silent = await at(false);
    expect(silent.restarts).toEqual([
      expect.objectContaining({ t: 'restartWorker', name: 'asset', reason: expect.stringMatching(/silent/) }),
    ]);
    expect(silent.pings).toEqual([expect.objectContaining({ why: 'silent', outcome: 'confirmed' })]);
  });

  it('Q145: the watchdog gives a FRESH 3840x2160 generation 1600 ms (a 700 ms silence is healthy), a fresh 1920x1080 one 400', async () => {
    const at = async (width: number, height: number) => {
      const t = setup({ width, height, fetchHealth: () => Promise.resolve({ prerender: 'on' }) });
      await t.core.start();
      t.hub.connected = true;
      t.hub.emit('status', { connected: true });
      await tick(5);
      t.hub.emit('state', stateMsg(pictured(slideLive(0))));
      await tick(20);
      const watch = t.toAsset.find((m) => m.t === 'watch');
      expect(watch, 'the asset worker is watched').toBeDefined();
      const gen = watch!.t === 'watch' ? watch!.gen : -1;
      expect(
        t.toAsset.some((m) => m.t === 'picture'),
        "the live cue's picture is sent",
      ).toBe(true);
      // the generation beats once and goes silent with no job of it ended (fresh, Q139) and none started (no HUNG, O15)
      t.asset.port2.postMessage({
        t: 'beat',
        gen,
        at: monoNow(),
        why: 'timer',
        work: 0,
        liveWork: 0,
        liveOpen: 1,
      } satisfies FromAsset);
      // Q146: 700 ms of silence + the 400 ms ping wait
      await tick(1100);
      t.close();
      return t.posts.filter((p) => p.t === 'restartWorker');
    };
    expect(await at(3840, 2160)).toEqual([]);
    expect(await at(1920, 1080)).toEqual([
      expect.objectContaining({ t: 'restartWorker', name: 'asset', reason: expect.stringMatching(/silent/) }),
    ]);
  });

  it('O12 (F3): the live picture fails, then its fallback draw: the cue stays in the race (no base flip of its undrawn slide key, the fallback not cancelled), the failed draw counted and logged', async () => {
    const t = setup({ fetchHealth: () => Promise.resolve({ prerender: 'on' }) });
    await t.core.start();
    t.hub.connected = true;
    t.hub.emit('status', { connected: true });
    await tick(5);
    t.hub.emit('state', stateMsg(pictured(slideLive(0))));
    await tick(20);
    const pj = t.toAsset.find((m) => m.t === 'picture');
    const fj = t.toAsset.find((m) => m.t === 'job' && 'fallback' in m && !!m.fallback);
    expect(pj && fj, 'the live picture and its fallback are sent').toBeTruthy();
    const p = pj!.t === 'picture' ? pj!.job : undefined;
    const f = fj!.t === 'job' ? fj! : undefined;
    const before = t.toRender.length;
    const cancelsBefore = t.toAsset.length;
    t.asset.port2.postMessage({
      t: 'picture',
      layer: p!.layer,
      key: p!.key,
      gen: p!.gen,
      job: p!.job,
      outcome: 'error',
      error: 'corrupt',
      cause: 'invalid',
    } satisfies FromAsset);
    await tick(30);
    t.asset.port2.postMessage({
      t: 'error',
      layer: 1,
      key: f!.job.key,
      error: 'chaos: fallback failed',
      gen: f!.fallback!.gen,
      job: f!.fallback!.job,
    } satisfies FromAsset);
    await tick(30);
    t.core.sync();
    await tick(10);
    t.close();
    const later = t.toRender.slice(before);
    expect(
      later.filter((m) => m.t === 'flip' && m.layer === 1 && m.key !== ''),
      'a base flip of the slide layer',
    ).toEqual([]);
    const cancelled = t.toAsset.slice(cancelsBefore).flatMap((m) => (m.t === 'cancel' ? m.keys : []));
    expect(cancelled, 'the fallback cancelled').not.toContain(f!.job.key);
    const st = t.core.introspect() as { log: string[]; pictures?: { fallbackFailed: number } };
    expect(st.log.join('\n')).toMatch(/its fallback draw failed \(chaos: fallback failed\)/);
    expect(st.pictures?.fallbackFailed).toBe(1);
  });

  it('pictures off: the trace (test mode) still marks each GO received, numbered, and its base slide flip sent (arm H off windows)', async () => {
    const t = setup({ picture: 'off', fetchHealth: () => Promise.resolve({ prerender: 'on' }) });
    await t.core.start();
    t.hub.connected = true;
    t.hub.emit('status', { connected: true });
    await tick(5);
    t.hub.emit('state', stateMsg(pictured(slideLive(0))));
    await tick(20);
    for (const cue of [1, 2]) {
      const st = t.core.state();
      t.core.injectDelta({
        t: 'live.delta',
        v: 1,
        seq: st.seq + 1,
        fromSeq: st.seq,
        event: { k: 'go', cueIndex: cue, at: Date.now() },
      });
      await tick(10);
    }
    t.close();
    const recs = t.core.traceSnapshot().records;
    expect(recs.filter((r) => r.kind === 'go').map((r) => [r.kind, r.cue, r.go])).toEqual([
      ['go', 1, 1],
      ['go', 2, 2],
    ]);
    // the base path's slide flips are traced at their send (go 0, what 'other'): each GO's after its 'go'
    const kinds = recs.map((r) => `${r.kind}${r.cue}`);
    expect(kinds.indexOf('flip1')).toBeGreaterThan(kinds.indexOf('go1'));
    expect(kinds.indexOf('flip2')).toBeGreaterThan(kinds.indexOf('go2'));
    expect(recs.filter((r) => r.kind === 'flip').every((r) => r.go === 0 && r.what === 'other')).toBe(true);
    expect(recs.every((r) => r.kind === 'go' || r.kind === 'flip')).toBe(true);
  });

  it('pictures off, unknown, or off at the hub: the message streams are the base path (C11)', async () => {
    const on = () => Promise.resolve({ prerender: 'on' });
    const base = await run({ fetchHealth: () => Promise.resolve({ prerender: 'off' }) });
    const variants = [
      await run({ picture: 'off', fetchHealth: on }),
      await run({ picture: 'on', fetchHealth: () => Promise.reject(new Error('offline')) }),
      await run({ picture: 'on', fetchHealth: () => Promise.resolve({}) }),
    ];
    for (const v of variants) {
      expect(v.toRender).toEqual(base.toRender);
      expect(v.toAsset).toEqual(base.toAsset);
      expect(v.posts).toEqual(base.posts);
      expect(pictureMsgs(v)).toEqual([]);
    }
    // a plain service (no picture rows) with the hub on is the base path too
    const plainOff = await run({ fetchHealth: () => Promise.resolve({ prerender: 'off' }) }, true);
    const plainOn = await run({ fetchHealth: on }, true);
    expect(pictureMsgs(plainOn).filter((m) => m.t !== 'watch')).toEqual([]);
    expect(plainOn.toRender).toEqual(plainOff.toRender);
    expect(plainOn.toAsset.filter((m) => m.t !== 'watch')).toEqual(plainOff.toAsset);
    // the guard can fail: pictures on at the hub with rows takes the picture path
    const pics = await run({ fetchHealth: on });
    expect(pics.toAsset.some((m) => m.t === 'picture')).toBe(true);
    expect(pics.toAsset.some((m) => m.t === 'job' && 'fallback' in m)).toBe(true);
    expect(pics.toRender.some((m) => m.t === 'flip' && m.layer === 1 && m.key !== '')).toBe(false);
  });

  it('Q152: a slide whose picture rows are stale (its text fixed live) is the base path: its new words, no picture', async () => {
    /** `pictured`, with cue `fixed`'s picture row listed in `stalePictures` (the reducer's record of a live fix). */
    const fixed = (st: LiveState, cue: number): LiveState => {
      const p = pictured(st);
      const c = st.cues[cue]!;
      const row = (p.resolved!.prerenders ?? []).find((x) => x.slideId === c.slideId)!;
      return {
        ...p,
        stalePictures: [{ presentationId: row.presentationId, slideId: row.slideId, key: row.key }],
      };
    };
    const t = setup({ fetchHealth: () => Promise.resolve({ prerender: 'on' }) });
    await t.core.start();
    t.hub.connected = true;
    t.hub.emit('status', { connected: true });
    await tick(5);
    t.hub.emit('state', stateMsg(fixed(slideLive(0), 1)));
    await tick(30);
    const r0 = t.toRender.length;
    const a0 = t.toAsset.length;
    t.hub.emit('state', stateMsg({ ...fixed(slideLive(1), 1), seq: 2 }));
    await tick(30);
    const toRender = t.toRender.slice(r0);
    const toAsset = t.toAsset.slice(a0);
    const flip = toRender.find((m) => m.t === 'flip' && m.layer === 1 && m.key !== '');
    expect(flip, "the base path's flip of cue 1 (its slide drawn live)").toBeDefined();
    expect(
      toRender.filter((m) => (m.t === 'flipCue' || (m.t === 'expectFlip' && m.go > 0)) && m.cue === 1),
    ).toEqual([]);
    expect(t.toAsset.filter((m) => m.t === 'picture' && m.job.cue === 1)).toEqual([]);
    expect(toAsset.filter((m) => m.t === 'standIn' && m.meta.cue === 1)).toEqual([]);
    t.close();
  });

  // B2 deepen (plan §6 "Q152 with a live object"): the picture key covers the still part only, so a live text fix
  // on an object of the live set leaves the key unchanged. The owner rule stands (any live text fix makes the
  // slide's rows stale): the slide is drawn live with its fixed words, never composited over a row of that key.
  it('Q152 x B2: a live text fix on an object of the live set makes the rows stale: the slide is drawn live with the fixed words, no composite', async () => {
    const textIds = (sl: { objects: { id: string }[] }) =>
      sl.objects.filter((o) => (o as { type?: string }).type === 'text').map((o) => o.id);
    let st = pictured(slideLive(0), { live: (sl) => textIds(sl).slice(0, 1) });
    const c = st.cues[1]!;
    const stored = findSlide(st.resolved!.presentations, c.presentationId!, c.slideId!)!.slide;
    const objectId = textIds(stored as never)[0]!;
    expect(objectId, 'cue 1 has a text object in its live set').toBeDefined();
    expect((stored as { prerender?: { live: string[] } }).prerender?.live).toEqual([objectId]);
    st = reduce(st, {
      k: 'slide.editText',
      presentationId: c.presentationId!,
      slideId: c.slideId!,
      objectId,
      text: 'Fixed live words',
    });
    expect(st.stalePictures?.map((x) => x.slideId)).toEqual([c.slideId]);
    const t = setup({ fetchHealth: () => Promise.resolve({ prerender: 'on' }) });
    await t.core.start();
    t.hub.connected = true;
    t.hub.emit('status', { connected: true });
    await tick(5);
    t.hub.emit('state', stateMsg(st));
    await tick(30);
    const a0 = t.toAsset.length;
    const r0 = t.toRender.length;
    st = reduce(st, { k: 'go', cueIndex: 1, at: Date.now() });
    t.hub.emit('state', stateMsg({ ...st, seq: st.seq + 1 }));
    await tick(30);
    t.close();
    expect(t.toAsset.filter((m) => m.t === 'picture' && m.job.cue === 1)).toEqual([]);
    expect(t.toRender.slice(r0).filter((m) => m.t === 'flipCue' && m.cue === 1)).toEqual([]);
    // Cue 1 was armed (drawn live ahead) and the GO hurried that job: the base path's draw of it.
    expect(t.toAsset.slice(a0).some((m) => m.t === 'hurry')).toBe(true);
    const job = t.toAsset.flatMap((m) =>
      m.t === 'job' && m.job.kind === 'slide' && m.job.cueIndex === 1 && !('fallback' in m && m.fallback)
        ? [m.job]
        : [],
    )[0];
    expect(job, "cue 1's slide, drawn live by the base path").toBeDefined();
    const fixed = job!.slide.objects.find((o) => o.id === objectId);
    expect(fixed?.type === 'text' && fixed.text).toBe('Fixed live words');
  });

  it('a plain GO in a pictured service is the base path: no race, no picture message of its own (m13, review test-honesty-2)', async () => {
    /** `pictured`, but cue `plain`'s slide has no picture row and no pre-render record. */
    const mixed = (st: LiveState, plain: number): LiveState => {
      const p = pictured(st);
      const id = st.cues[plain]!.slideId;
      const r = structuredClone(p.resolved!);
      r.prerenders = (r.prerenders ?? []).filter((x) => x.slideId !== id);
      const clear = (o: unknown): void => {
        if (!o || typeof o !== 'object') return;
        const x = o as { id?: unknown; objects?: unknown; prerender?: unknown };
        if (x.id === id && Array.isArray(x.objects)) delete x.prerender;
        for (const v of Object.values(o)) clear(v);
      };
      clear(r.presentations);
      return { ...p, resolved: r };
    };
    const t = setup({ fetchHealth: () => Promise.resolve({ prerender: 'on' }) });
    await t.core.start();
    t.hub.connected = true;
    t.hub.emit('status', { connected: true });
    await tick(5);
    t.hub.emit('state', stateMsg(mixed(slideLive(0), 1)));
    await tick(30);
    const r0 = t.toRender.length;
    const a0 = t.toAsset.length;
    t.hub.emit('state', stateMsg({ ...mixed(slideLive(1), 1), seq: 2 }));
    await tick(30);
    const toRender = t.toRender.slice(r0);
    const toAsset = t.toAsset.slice(a0);
    // the base path's flip of the slide layer to cue 1, as on main
    const flip = toRender.find((m) => m.t === 'flip' && m.layer === 1 && m.key !== '') as
      | Extract<(typeof toRender)[number], { t: 'flip' }>
      | undefined;
    expect(flip, "the base path's flip of cue 1").toBeDefined();
    const key = flip!.key;
    // no race for cue 1: no GO expectFlip or flipCue of it, no live fallback, picture or stand-in job of it
    expect(
      toRender.filter((m) => (m.t === 'flipCue' || (m.t === 'expectFlip' && m.go > 0)) && m.cue === 1),
    ).toEqual([]);
    expect(toAsset.filter((m) => m.t === 'job' && 'fallback' in m && m.job.key === key)).toEqual([]);
    expect(toAsset.filter((m) => m.t === 'picture' && m.job.cue === 1)).toEqual([]);
    expect(toAsset.filter((m) => m.t === 'standIn' && m.meta.cue === 1)).toEqual([]);
    expect(t.core.traceSnapshot().records.filter((r) => r.kind === 'giveup' && r.cue === 1)).toEqual([]);
    t.close();
  });

  it('O14 (F4): with the picture capability off or unknown the fill requests no picture file (manifest rows nor baked ones); on, it does', async () => {
    const pic = '5'.repeat(64);
    const baked = '6'.repeat(64);
    const media = '7'.repeat(64);
    const run = async (fetchHealth: () => Promise<{ prerender?: unknown }>, picture?: 'off') => {
      const asked: string[] = [];
      const t = setup({
        fetchHealth,
        ...(picture ? { picture } : {}),
        fetchNetwork: async (h) => {
          asked.push(h);
          return new Blob([new Uint8Array(10)]);
        },
      });
      await t.core.start();
      await tick(5);
      const r = liveState().resolved!;
      const files = [pic, media].map((hash) => ({ hash, bytes: 10, mime: 'image/webp' }));
      const prerenders = [
        { presentationId: 'song', slideId: 's1', key: pic, size: 1920 as const, file: pic },
      ];
      const prerendered = [
        { presentationId: 'song', slideId: 's2', key: baked, size: 1920 as const, file: baked },
      ];
      t.hub.emit(
        'state',
        stateMsg(liveState({ seq: 3, resolved: { ...r, files, prerenders }, prerendered })),
      );
      await tick(40);
      t.close();
      return asked.sort();
    };
    const on = () => Promise.resolve({ prerender: 'on' });
    expect(await run(() => Promise.resolve({ prerender: 'off' })), 'hub off').toEqual([media]);
    expect(await run(() => Promise.resolve({})), 'hub answer unknown').toEqual([media]);
    expect(await run(() => Promise.reject(new Error('offline'))), 'no answer').toEqual([media]);
    expect(await run(on, 'off'), '?picture=off').toEqual([media]);
    expect(await run(on), 'on').toEqual([pic, baked, media].sort());
    // on, but the hub's answer comes after the state: the picture files follow it
    let answer!: (v: { prerender?: unknown }) => void;
    const late = new Promise<{ prerender?: unknown }>((r) => (answer = r));
    setTimeout(() => answer({ prerender: 'on' }), 25);
    expect(await run(() => late), 'on, answered late').toEqual([pic, baked, media].sort());
  });

  it('the fill never fetches a file only a 3840 picture row names (screenFiles)', async () => {
    const asked: string[] = [];
    const t = setup({
      // pictures on at the hub (O14: off or unknown, no picture file is fetched at all)
      fetchHealth: () => Promise.resolve({ prerender: 'on' }),
      fetchNetwork: async (h) => {
        asked.push(h);
        return new Blob([new Uint8Array(10)]);
      },
    });
    await t.core.start();
    const hd = '1'.repeat(64);
    const uhd = '2'.repeat(64);
    const shared = '3'.repeat(64);
    const r = liveState().resolved!;
    const files = [hd, uhd, shared].map((hash) => ({ hash, bytes: 10, mime: 'image/webp' }));
    const row = (size: 1920 | 3840, file: string, slideId: string) => ({
      presentationId: 'song',
      slideId,
      key: file,
      size,
      file,
    });
    const prerenders = [
      row(1920, hd, 's1'),
      row(3840, uhd, 's1'),
      row(1920, shared, 's2'),
      row(3840, shared, 's2'),
    ];
    t.hub.emit('state', stateMsg(liveState({ seq: 3, resolved: { ...r, files, prerenders } })));
    await tick(40);
    expect(asked.sort()).toEqual([hd, shared].sort());
    t.close();
  });

  it('want: a file the fill downloads is answered once stored; an unknown one at once, not stored', async () => {
    const asked: string[] = [];
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const slow = '7'.repeat(64);
    const t = setup({
      fetchNetwork: async (h) => {
        asked.push(h);
        if (h === slow) await held;
        return new Blob([new Uint8Array(10)]);
      },
    });
    await t.core.start();
    const r = liveState().resolved!;
    const files = [{ hash: slow, bytes: 10, mime: 'image/png' }];
    t.hub.emit('state', stateMsg(liveState({ seq: 3, resolved: { ...r, files } })));
    await tick(30);
    expect(asked).toEqual([slow]);
    const wanted = () => t.toAsset.filter((m) => m.t === 'wanted');
    // unknown hash: answered at once, not stored
    t.asset.port2.postMessage({ t: 'want', hash: '8'.repeat(64), n: 1 } satisfies FromAsset);
    await tick(10);
    expect(wanted()).toEqual([{ t: 'wanted', n: 1, hash: '8'.repeat(64), stored: false }]);
    // in flight: no answer until it is stored, then stored
    t.asset.port2.postMessage({ t: 'want', hash: slow, n: 2 } satisfies FromAsset);
    await tick(20);
    expect(wanted()).toHaveLength(1);
    release();
    await tick(20);
    expect(wanted()[1]).toEqual({ t: 'wanted', n: 2, hash: slow, stored: true });
    // the join started no second GET
    expect(asked).toEqual([slow]);
    t.close();
  });

  it('the fill takes pictures after the media they have no fallback for, nearest cue first; a GO fetches nothing again', async () => {
    const asked: string[] = [];
    const t = setup({
      fetchHealth: () => Promise.resolve({ prerender: 'on' }), // O14: pictures on at the hub
      fetchNetwork: async (h) => {
        asked.push(h);
        return new Blob([new Uint8Array(10)]);
      },
    });
    await t.core.start();
    const [picS2, picS1, vid, img] = ['a', 'b', 'c', 'd'].map((c) => c.repeat(64));
    const r = liveState().resolved!;
    const files = [
      { hash: picS2!, bytes: 10, mime: 'image/webp' },
      { hash: picS1!, bytes: 10, mime: 'image/webp' },
      { hash: vid!, bytes: 10, mime: 'video/mp4' },
      { hash: img!, bytes: 10, mime: 'image/png' },
    ];
    const row = (file: string, slideId: string) => ({
      presentationId: 'song',
      slideId,
      key: file,
      size: 1920 as const,
      file,
    });
    const prerenders = [row(picS2!, 's2'), row(picS1!, 's1')];
    // no cue live yet: pictures by plan order, all after the media
    t.hub.emit('state', stateMsg(liveState({ seq: 3, resolved: { ...r, files, prerenders } })));
    await tick(40);
    expect(asked).toEqual([img, vid, picS1, picS2]);
    // a GO changes no file: nothing is fetched again
    t.hub.emit('state', stateMsg({ ...slideLive(1), seq: 4, resolved: { ...r, files, prerenders } }));
    await tick(40);
    expect(asked).toEqual([img, vid, picS1, picS2]);
    t.close();
  });

  it('the fill fetches the pictures baked during the service no wider than a screen decodes (T1b)', async () => {
    const asked: string[] = [];
    const t = setup({
      fetchHealth: () => Promise.resolve({ prerender: 'on' }), // O14: pictures on at the hub
      fetchNetwork: async (h) => {
        asked.push(h);
        return new Blob([new Uint8Array(10)]);
      },
    });
    await t.core.start();
    const [q1080, q4k, q1080b] = ['e', 'f', '9'].map((c) => c.repeat(64));
    const r = liveState().resolved!;
    const row = (size: 1920 | 3840, file: string, slideId: string) => ({
      presentationId: 'song',
      slideId,
      key: file,
      size,
      file,
    });
    t.hub.emit(
      'state',
      stateMsg(liveState({ seq: 3, prerendered: [row(1920, q1080!, 's1'), row(3840, q4k!, 's1')] })),
    );
    await tick(40);
    expect(asked).toEqual([q1080]);
    // a picture baked mid-service: fetched once, the first one not again
    t.hub.emit(
      'state',
      stateMsg(
        liveState({
          seq: 4,
          prerendered: [row(1920, q1080!, 's1'), row(3840, q4k!, 's1'), row(1920, q1080b!, 's2')],
        }),
      ),
    );
    await tick(40);
    expect(asked).toEqual([q1080, q1080b]);
    expect(r.files).toEqual([]);
    t.close();
  });

  it('a far picture download waits while a live job draws; media do not', async () => {
    const asked: string[] = [];
    const t = setup({
      fetchHealth: () => Promise.resolve({ prerender: 'on' }), // O14: pictures on at the hub
      fetchNetwork: async (h) => {
        asked.push(h);
        return new Blob([new Uint8Array(10)]);
      },
    });
    await t.core.start();
    t.hub.connected = true;
    t.hub.emit('status', { connected: true });
    const [far, img] = ['5', '6'].map((c) => c.repeat(64));
    const r = liveState().resolved!;
    const files = [
      { hash: far!, bytes: 10, mime: 'image/webp' },
      { hash: img!, bytes: 10, mime: 'image/png' },
    ];
    // cue 1 live: the picture of cue 0's slide is 4 cues ahead (wrapping), far
    const prerenders = [
      { presentationId: 'song', slideId: 's1', key: far!, size: 1920 as const, file: far! },
    ];
    t.hub.emit('state', stateMsg({ ...slideLive(1), seq: 3, resolved: { ...r, files, prerenders } }));
    await tick(60);
    const live = t.toAsset.find((m) => m.t === 'job' && m.role === 'live') as Extract<ToAsset, { t: 'job' }>;
    expect(live).toBeDefined();
    expect(asked).toEqual([img]);
    t.asset.port2.postMessage({ t: 'done', layer: 1, key: live.job.key, ms: 1 } satisfies FromAsset);
    await tick(60);
    expect(asked).toEqual([img, far]);
    t.close();
  });

  /** A pictured service live on cue 0 (cue 1 armed), the hub's pictures on; nothing answered by the fakes. */
  async function pictured0() {
    const t = setup({ fetchHealth: () => Promise.resolve({ prerender: 'on' }) });
    await t.core.start();
    t.hub.connected = true;
    t.hub.emit('status', { connected: true });
    await tick(5);
    t.hub.emit('state', stateMsg(pictured(slideLive(0))));
    await tick(30);
    return t;
  }
  /** Every key a message to the asset worker sends work for (a job, a picture, a stand-in). */
  const sentKeys = (ms: ToAsset[]) =>
    ms.flatMap((m) =>
      m.t === 'job' ? [m.job.key] : m.t === 'picture' ? [m.job.key] : m.t === 'standIn' ? [m.meta.key] : [],
    );

  it("Q148: the next cue's live-drawn slide is armed until its picture is held, then released", async () => {
    const t = await pictured0();
    // the live cue's fallback is held and its flip acked: the next cue (1) is armed
    const fb = t.toAsset.find((m) => m.t === 'job' && 'fallback' in m) as Extract<ToAsset, { t: 'job' }>;
    t.render.port2.postMessage({
      t: 'pictureHeld',
      layer: 1,
      key: fb.job.key,
      at: 0,
      seq: 1,
      slot: 'stack',
      cue: 0,
      job: fb.fallback!.job,
      what: 'fallback',
    });
    await tick(30);
    const f = t.toRender.findLast((m) => m.t === 'flipCue') as Extract<ToRender, { t: 'flipCue' }>;
    t.render.port2.postMessage({ t: 'flipAck', seq: f.seq, cue: 0, outcome: 'ok' });
    await tick(30);
    t.hub.emit('state', stateMsg({ ...pictured(slideLive(0)), seq: 2 }));
    await tick(30);
    const pic1 = t.toAsset.find((m) => m.t === 'picture' && m.job.cue === 1) as
      | Extract<ToAsset, { t: 'picture' }>
      | undefined;
    expect(pic1, "the next cue's picture is armed").toBeDefined();
    /** The next cue's live-drawn slide: a plain job of cue 1's slide, armed (not a race fallback). */
    const armedSlide = (ms: ToAsset[]) =>
      ms.filter(
        (m) =>
          m.t === 'job' &&
          !('fallback' in m && m.fallback) &&
          m.role === 'armed' &&
          (m.job as { kind?: string; cueIndex?: number }).kind === 'slide' &&
          (m.job as { cueIndex?: number }).cueIndex === 1,
      );
    expect(
      armedSlide(t.toAsset),
      "the next cue's live-drawn slide is armed while its picture is not held",
    ).toHaveLength(1);
    // the picture is held: a later sync arms the slide no more and releases it (cancel of its key)
    const slideKey = (armedSlide(t.toAsset)[0] as Extract<ToAsset, { t: 'job' }>).job.key;
    t.render.port2.postMessage({
      t: 'pictureHeld',
      layer: 1,
      key: pic1!.job.key,
      at: 0,
      seq: 2,
      slot: 'stack',
      cue: 1,
      job: pic1!.job.job,
      what: 'picture',
    });
    await tick(30);
    const mark = t.toAsset.length;
    t.hub.emit('state', stateMsg({ ...pictured(slideLive(0)), seq: 3 }));
    await tick(30);
    expect(armedSlide(t.toAsset.slice(mark))).toEqual([]);
    expect(t.toAsset.slice(mark).flatMap((m) => (m.t === 'cancel' ? m.keys : []))).toContain(slideKey);
    t.close();
  });

  it('keeps the picture, fallback and stand-in jobs of the live and armed cues across syncs', async () => {
    const t = await pictured0();
    // the armed cue is armed only after the live flip's ack: the live cue's three jobs are out
    const first = sentKeys(t.toAsset);
    expect(t.toAsset.some((m) => m.t === 'picture')).toBe(true);
    expect(t.toAsset.some((m) => m.t === 'standIn')).toBe(true);
    // the same state three times (rising seq), nothing answered: no cancel, nothing sent again
    for (const seq of [2, 3, 4]) {
      t.hub.emit('state', stateMsg({ ...pictured(slideLive(0)), seq }));
      await tick(30);
    }
    expect(t.toAsset.filter((m) => m.t === 'cancel')).toEqual([]);
    const all = sentKeys(t.toAsset);
    expect(all).toEqual(first);
    expect(new Set(all).size).toBe(all.length);
    expect(
      t.core.traceSnapshot().records.filter((r) => r.kind === 'fbcancel' || r.kind === 'pcancel'),
    ).toEqual([]);
    t.close();
  });

  it("a GO cancels the older cue's race before the new live cue's first job", async () => {
    const t = await pictured0();
    const oldKeys = new Set(sentKeys(t.toAsset));
    const mark = t.toAsset.length;
    t.hub.emit('state', stateMsg({ ...pictured(slideLive(1)), seq: 2 }));
    await tick(30);
    const after = t.toAsset.slice(mark);
    const isCancel = (m: ToAsset) => m.t === 'cancel';
    const cancelled = after.flatMap((m) => (m.t === 'cancel' ? m.keys : []));
    // the old cue's picture, stand-in and fallback (a slide key: the need-set's cancel) all go before any new job
    const oldPic = [...oldKeys].find((k) => k.startsWith('pic|'))!;
    const oldSi = [...oldKeys].find((k) => k.startsWith('si:'))!;
    const oldFb = [...oldKeys].find((k) => k.startsWith('sl|'))!;
    expect(cancelled).toEqual(expect.arrayContaining([oldPic, oldSi, oldFb]));
    const firstNewJob = after.findIndex(
      (m) => (m.t === 'job' && 'fallback' in m) || m.t === 'picture' || m.t === 'standIn',
    );
    expect(firstNewJob).toBeGreaterThan(-1);
    const lastCancel = after.reduce((i, m, j) => (isCancel(m) ? j : i), -1);
    expect(lastCancel).toBeGreaterThan(-1);
    expect(lastCancel).toBeLessThan(firstNewJob);
    // no cancel names a key of the new cue
    const newKeys = new Set(sentKeys(after));
    expect(cancelled.filter((k) => newKeys.has(k))).toEqual([]);
    t.close();
  });

  // Since 56f4a4b PictureLink.supersede releases the older live cue's fallback itself, so the case above holds without
  // LinkCore's early need-set cancel. A jump GO still needs it: the older ARMED cue's slide job is LinkCore's alone.
  it("a jump GO cancels the older armed cue's slide job before the new live cue's first job", async () => {
    const t = await pictured0();
    // cue 0 live, cue 1 armed: its slide job (role 'armed') is out
    const armedJob = t.toAsset.find((m) => m.t === 'job' && m.role === 'armed') as Extract<
      ToAsset,
      { t: 'job' }
    >;
    expect(armedJob).toBeDefined();
    const oldArmed = armedJob.job.key;
    const mark = t.toAsset.length;
    // GO to cue 2 (a jump): no plan names cue 1's slide any more
    t.hub.emit('state', stateMsg({ ...pictured(slideLive(2)), seq: 2 }));
    await tick(30);
    const after = t.toAsset.slice(mark);
    const cancelAt = after.findIndex((m) => m.t === 'cancel' && m.keys.includes(oldArmed));
    const firstNewJob = after.findIndex(
      (m) => (m.t === 'job' && 'fallback' in m) || m.t === 'picture' || m.t === 'standIn',
    );
    expect(firstNewJob).toBeGreaterThan(-1);
    expect(cancelAt).toBeGreaterThan(-1);
    expect(cancelAt).toBeLessThan(firstNewJob);
    const newKeys = new Set(sentKeys(after));
    expect(newKeys.has(oldArmed)).toBe(false);
    t.close();
  });

  it("a GO BACK cancels the older cue's live fallback too, before the new cue's first job (review ordering-1)", async () => {
    const t = setup({ fetchHealth: () => Promise.resolve({ prerender: 'on' }) });
    await t.core.start();
    t.hub.connected = true;
    t.hub.emit('status', { connected: true });
    await tick(5);
    // cue 1 live (pictured, nothing held): its live fallback is out at R0
    t.hub.emit('state', stateMsg(pictured(slideLive(1))));
    await tick(30);
    const oldFb = (
      t.toAsset.findLast((m) => m.t === 'job' && 'fallback' in m) as Extract<ToAsset, { t: 'job' }>
    ).job.key;
    const mark = t.toAsset.length;
    // GO BACK to cue 0: cue 1 becomes the armed cue, its slide key is the armed plan's
    t.hub.emit('state', stateMsg({ ...pictured(slideLive(0)), seq: 2 }));
    await tick(30);
    const after = t.toAsset.slice(mark);
    const cancelAt = after.findIndex((m) => m.t === 'cancel' && m.keys.includes(oldFb));
    const firstNewJob = after.findIndex((m) => m.t === 'job' && 'fallback' in m);
    expect(firstNewJob).toBeGreaterThan(-1);
    expect(cancelAt).toBeGreaterThan(-1);
    expect(cancelAt).toBeLessThan(firstNewJob);
    // no R0 job of cue 1 is left: the only live fallback after the GO is cue 0's
    const fbs = after.filter((m) => m.t === 'job' && 'fallback' in m) as Extract<ToAsset, { t: 'job' }>[];
    expect(fbs.map((m) => m.job.key)).not.toContain(oldFb);
    t.close();
  });

  it("rule g: a pictured cue's other layers ride its first flipCue, never a flip of their own before it", async () => {
    const t = setup({ fetchHealth: () => Promise.resolve({ prerender: 'on' }) });
    await t.core.start();
    t.hub.connected = true;
    t.hub.emit('status', { connected: true });
    await tick(5);
    let heldSeq = 0;
    /** The renderer holds the cue's fallback (the slide job sent last); `ack` answers the flipCue that follows. */
    const holdFallback = async (cue: number, ack: 'ok' | 'missing' | undefined) => {
      const fb = t.toAsset.findLast((m) => m.t === 'job' && 'fallback' in m) as Extract<
        ToAsset,
        { t: 'job' }
      >;
      t.render.port2.postMessage({
        t: 'pictureHeld',
        layer: 1,
        key: fb.job.key,
        at: 0,
        seq: ++heldSeq,
        slot: 'stack',
        cue,
        job: fb.fallback!.job,
        what: 'fallback',
      });
      await tick(30);
      const f = t.toRender.findLast((m) => m.t === 'flipCue') as Extract<ToRender, { t: 'flipCue' }>;
      if (ack) {
        t.render.port2.postMessage({
          t: 'flipAck',
          seq: f.seq,
          cue,
          outcome: ack,
          ...(ack === 'missing' ? { missing: [fb.job.key] } : {}),
        });
        await tick(30);
      }
      return fb.job.key;
    };
    // cue 1: a song slide over its background video; cue 2: a talk slide with no background
    t.hub.emit('state', stateMsg(pictured(slideLive(1))));
    await tick(30);
    await holdFallback(1, 'ok');
    const mark = t.toRender.length;
    t.hub.emit('state', stateMsg({ ...pictured(slideLive(2)), seq: 2 }));
    await tick(30);
    // the background is not flipped by itself while the slide's race runs; the expectFlip protects it
    const goTurn = t.toRender.slice(mark);
    expect(goTurn.filter((m) => m.t === 'flip' && m.layer === 0)).toEqual([]);
    const ex = goTurn.find((m) => m.t === 'expectFlip') as Extract<ToRender, { t: 'expectFlip' }>;
    // the slide layer names both of its GO targets, the fallback and the picture (C1-int R1), then the background
    expect(ex.layers.map((l) => l.layer)).toEqual([1, 1, 0]);
    expect(ex.layers[1]!.key.startsWith('pic|')).toBe(true);
    // the slide's fallback is held: ONE flipCue moves the slide and the background together, nothing else
    const fbKey = await holdFallback(2, 'missing');
    const flips = t.toRender.slice(mark).filter((m) => m.t === 'flipCue') as Extract<
      ToRender,
      { t: 'flipCue' }
    >[];
    expect(flips).toHaveLength(1);
    expect(flips[0]!.layers).toEqual([
      { layer: 1, key: fbKey },
      { layer: 0, key: '' },
    ]);
    expect(t.toRender.slice(mark).filter((m) => m.t === 'flip' && m.layer === 0)).toEqual([]);
    // the ack said 'missing' (no layer flipped): the background rides the next flip again
    await holdFallback(2, 'ok');
    const again = t.toRender.slice(mark).filter((m) => m.t === 'flipCue') as Extract<
      ToRender,
      { t: 'flipCue' }
    >[];
    expect(again).toHaveLength(2);
    expect(again[1]!.layers).toEqual([
      { layer: 1, key: fbKey },
      { layer: 0, key: '' },
    ]);
    expect(t.toRender.slice(mark).filter((m) => m.t === 'flip' && m.layer === 0)).toEqual([]);
    t.close();
  });

  it('a pictured live cue: watch, then fallback, picture, stand-in in the GO turn; trace records complete', async () => {
    const pics = await run({ fetchHealth: () => Promise.resolve({ prerender: 'on' }) });
    const kinds = pics.toAsset.map((m) => m.t);
    expect(kinds[0]).toBe('watch');
    const job = pics.toAsset.find((m) => m.t === 'job' && 'fallback' in m) as Extract<ToAsset, { t: 'job' }>;
    expect(job.fallback).toMatchObject({ rank: 0, go: expect.any(Number) });
    expect(job.job.key.startsWith('sl|')).toBe(true);
    const p = pics.toAsset.find((m) => m.t === 'picture') as Extract<ToAsset, { t: 'picture' }>;
    expect(p.job).toMatchObject({ role: 'live', rank: 1, w: 1920, h: 1080 });
    expect(p.job.key).toBe(`pic|${p.job.hash}|1920`);
    const snap = pics.core.traceSnapshot();
    expect(snap.dropped).toBe(0);
    expect(snap.records.map((r) => r.kind)).toEqual(expect.arrayContaining(['go', 'send', 'fbstart']));
  });
});

describe('link worker core: B1 asset restart keeps the render channel', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('ports without a render port: the flipCue in flight is acked on the kept port, the old asset port closes', async () => {
    const t = setup({ fetchHealth: () => Promise.resolve({ prerender: 'on' }) });
    await t.core.start();
    t.hub.connected = true;
    t.hub.emit('status', { connected: true });
    await tick(5);
    t.hub.emit('state', stateMsg(pictured(slideLive(0))));
    await tick(20);
    const fb = t.toAsset.find((m) => m.t === 'job' && 'fallback' in m) as Extract<ToAsset, { t: 'job' }>;
    expect(fb).toBeDefined();
    const cue = (fb.job as { cueIndex: number }).cueIndex;
    // the renderer holds the fallback: the link flips the cue
    t.render.port2.postMessage({
      t: 'pictureHeld',
      layer: 1,
      key: fb.job.key,
      at: 0,
      seq: 1,
      slot: 'stack',
      cue,
      job: fb.fallback!.job,
      what: 'fallback',
    });
    await tick(5);
    const flip = t.toRender.find((m) => m.t === 'flipCue') as Extract<ToRender, { t: 'flipCue' }>;
    expect(flip).toBeDefined();
    // the asset worker restarts before the ack: only the asset channel is new
    const a2 = new MessageChannel();
    const toAsset2: ToAsset[] = [];
    a2.port2.onmessage = (e) => toAsset2.push(e.data);
    const before = t.toRender.length;
    t.core.onPorts(undefined, a2.port1, { link: 0, render: 0, asset: 1 });
    t.render.port2.postMessage({ t: 'flipAck', seq: flip.seq, cue: flip.cue, outcome: 'ok' });
    await tick(5);
    const flips = t.core.traceSnapshot().records.filter((r) => r.kind === 'flip');
    expect(flips).toHaveLength(1);
    expect(flips[0]).toMatchObject({ cue: flip.cue, flipSeq: flip.seq });
    // the kept render port still carries the link's messages; the new asset worker is watched first
    expect(t.toRender.length).toBeGreaterThan(before);
    expect(toAsset2[0]).toMatchObject({ t: 'watch', gen: 1 });
    // the old asset port is closed: what the dead worker posts on it is never applied
    const fromOld = t.core.traceSnapshot().records.length;
    t.asset.port2.postMessage({
      t: 'pictureReport',
      key: 'pic|x|1920',
      gen: 0,
      job: 1,
      outcome: 'delivered',
    });
    await tick(5);
    expect(t.core.traceSnapshot().records.length).toBe(fromOld);
    a2.port1.close();
    a2.port2.close();
    t.close();
  });
});

describe('link worker core: B1 test-mode probes', () => {
  const ring = { records: [], seq: 3, dropped: 0, capacity: 65_536 };
  it('answers the trace at once and the ring through the render port, in order; never outside test mode', async () => {
    const t = setup();
    t.core.probe('trace', 1);
    expect(t.posts.at(-1)).toMatchObject({
      t: 'probe',
      id: 1,
      trace: { seq: expect.any(Number), dropped: 0 },
    });
    t.core.probe('ring', 2);
    t.core.probe('ring', 3);
    await tick(5);
    expect(t.toRender.filter((m) => m.t === 'ring')).toHaveLength(2);
    t.render.port2.postMessage({ t: 'ring', ring: { ...ring, seq: 7 } });
    t.render.port2.postMessage({ t: 'ring', ring: { ...ring, seq: 8 } });
    await tick(5);
    const probes = t.posts.filter((p) => p.t === 'probe' && 'ring' in p);
    expect(probes.map((p) => [p.t === 'probe' && p.id, p.t === 'probe' && p.ring?.seq])).toEqual([
      [2, 7],
      [3, 8],
    ]);
    t.close();
    const u = setup({ testMode: false });
    u.core.probe('trace', 1);
    u.core.probe('ring', 2);
    await tick(5);
    expect(u.posts.filter((p) => p.t === 'probe')).toEqual([]);
    expect(u.toRender.filter((m) => m.t === 'ring')).toEqual([]);
    u.close();
  });

  it('a render restart fails the waiting ring ask; a stray ring answers nothing', async () => {
    const t = setup();
    t.core.probe('ring', 5);
    const r2 = new MessageChannel();
    t.core.onPorts(r2.port1, t.asset.port1, { link: 0, render: 1, asset: 0 });
    expect(t.posts.filter((p) => p.t === 'probe')).toEqual([
      { t: 'probe', id: 5, error: 'render worker restarted' },
    ]);
    r2.port2.postMessage({ t: 'ring', ring });
    await tick(5);
    expect(t.posts.filter((p) => p.t === 'probe')).toHaveLength(1);
    r2.port1.close();
    r2.port2.close();
    t.close();
  });
});

describe('deck-embedded faces on an output (B3 embedded fonts)', () => {
  const face = (id: string, scope?: string) => ({
    id,
    family: 'Ordo Embedded Test',
    weight: 400,
    style: 'normal' as const,
    file: { hash: `font-${id}`, bytes: 10, mime: 'font/ttf', path: `fonts/font-${id}.ttf` },
    source: 'upload' as const,
    ...(scope ? { scope } : {}),
  });
  const slideJobs = (t: ReturnType<typeof setup>) =>
    t.toAsset.flatMap((m) => (m.t === 'job' && m.job.kind === 'slide' ? [m.job] : []));

  it('a slide of a presentation with a scoped face is drawn in its scope; the face is listed with it', async () => {
    const t = setup({ fetchNetwork: async () => new Blob([new Uint8Array(10)]) });
    await t.core.start();
    const s = slideLive(0);
    const pid = s.cues[0]!.presentationId!;
    t.hub.emit('state', stateMsg({ ...s, resolved: { ...s.resolved!, fonts: [face('a', pid), face('b')] } }));
    await tick(40);
    const msg = t.toAsset.find((m) => m.t === 'fonts');
    expect(msg?.t === 'fonts' ? msg.fonts.find((f) => f.hash === 'font-a')?.scope : undefined).toBe(pid);
    const jobs = slideJobs(t);
    expect(jobs.length).toBeGreaterThan(0);
    for (const j of jobs) if (j.cueIndex === 0) expect(j.fontScope).toBe(pid);
    // The warm-up names the scope too, so the frame it makes ahead is the one the slide's job asks for (fix 5).
    const warm = t.toAsset.flatMap((m) => (m.t === 'warmUnits' ? m.warm.slides : []));
    expect(warm.length).toBeGreaterThan(0);
    expect(warm.some((w) => s.cues[w.cueIndex]!.presentationId === pid)).toBe(true);
    for (const w of warm)
      if (s.cues[w.cueIndex]!.presentationId === pid) expect(w.fontScope).toBe(pid);
      else expect(w).not.toHaveProperty('fontScope');
    t.close();
  });

  it('no scoped face of the presentation: no fontScope (the library faces only, as before)', async () => {
    const t = setup({ fetchNetwork: async () => new Blob([new Uint8Array(10)]) });
    await t.core.start();
    const s = slideLive(0);
    t.hub.emit(
      'state',
      stateMsg({ ...s, resolved: { ...s.resolved!, fonts: [face('a', 'another'), face('b')] } }),
    );
    await tick(40);
    const jobs = slideJobs(t);
    expect(jobs.length).toBeGreaterThan(0);
    for (const j of jobs) expect(j).not.toHaveProperty('fontScope');
    t.close();
  });

  // Plan §4.2 fix 5 (B2 composite x B3 embedded fonts): the composite job of a moving slide (`PicturedSlide.draw`) draws
  // its live set over a picture baked in the deck's scope, so it carries the same `fontScope` as the slide's fallback
  // job; the asset worker runs a composite through the slide path (`compositeOf`), whose draw turn is inside
  // `withFontScope(job.fontScope)`. Its key names the scope, so a composite drawn with the library faces is never
  // shown for one drawn with the deck's (no stale picture).
  it('B2 composite: a moving slide of a presentation with a scoped face draws its live set in the scope', async () => {
    const run = async (scoped: boolean) => {
      const t = setup({
        fetchNetwork: async () => new Blob([new Uint8Array(10)]),
        fetchHealth: () => Promise.resolve({ prerender: 'on' }),
      });
      await t.core.start();
      t.hub.connected = true;
      t.hub.emit('status', { connected: true });
      await tick(5);
      const firstId = (sl: { objects: { id: string }[] }) => (sl.objects[0] ? [sl.objects[0].id] : []);
      const s = pictured(slideLive(0), { live: firstId });
      const pid = s.cues[0]!.presentationId!;
      const fonts = scoped ? [face('a', pid), face('b')] : [face('a', 'another'), face('b')];
      t.hub.emit('state', stateMsg({ ...s, resolved: { ...s.resolved!, fonts } }));
      await tick(40);
      t.close();
      const live = t.toAsset
        .flatMap((m) => (m.t === 'picture' ? [m.job] : []))
        .find((j) => j.role === 'live');
      return { pid, live };
    };
    const on = await run(true);
    expect(on.live?.draw, "the live cue's composite is sent").toBeDefined();
    expect(on.live!.draw!.fontScope).toBe(on.pid);
    expect(on.live!.draw!.key).toBe(on.live!.key);
    const off = await run(false);
    expect(off.live?.draw).toBeDefined();
    expect(off.live!.draw).not.toHaveProperty('fontScope');
    expect(on.live!.key).not.toBe(off.live!.key);
  });

  // The job builder the composite and the fallback share.
  it('B2 composite hook: the shared slide-job builder gives a pictured slide’s fallback job the scope too', async () => {
    const t = setup({ fetchNetwork: async () => new Blob([new Uint8Array(10)]) });
    await t.core.start();
    const s = slideLive(0);
    const pid = s.cues[0]!.presentationId!;
    t.hub.emit('state', stateMsg({ ...s, resolved: { ...s.resolved!, fonts: [face('a', pid)] } }));
    await tick(40);
    const c = t.core as unknown as { slideFontScope(presentationId: string): { fontScope?: string } };
    expect(c.slideFontScope(pid)).toEqual({ fontScope: pid });
    expect(c.slideFontScope('other')).toEqual({});
    t.close();
  });

  // Two decks that embed the same face (a duplicated deck shares its source's files; one face decodes to one file)
  // list two rows on one file: each keeps its own scope, and a scope change alone posts the fonts again.
  it('scoped faces of two presentations on one file: both scopes are kept and posted', async () => {
    const t = setup({ fetchNetwork: async () => new Blob([new Uint8Array(10)]) });
    await t.core.start();
    const s = slideLive(0);
    const pid = s.cues[0]!.presentationId!;
    const shared = (id: string, scope: string) => ({
      ...face(id, scope),
      file: { hash: 'font-shared', bytes: 10, mime: 'font/ttf', path: 'fonts/font-shared.ttf' },
    });
    const c = t.core as unknown as { slideFontScope(presentationId: string): { fontScope?: string } };
    const posted = () =>
      t.toAsset.flatMap((m) =>
        m.t === 'fonts' ? [m.fonts.filter((f) => f.hash === 'font-shared').map((f) => f.scope)] : [],
      );
    t.hub.emit(
      'state',
      stateMsg({ ...s, resolved: { ...s.resolved!, fonts: [shared('a', pid), shared('b', 'copy')] } }),
    );
    await tick(40);
    expect(c.slideFontScope(pid)).toEqual({ fontScope: pid });
    expect(c.slideFontScope('copy')).toEqual({ fontScope: 'copy' });
    expect(posted().at(-1)?.sort()).toEqual(['copy', pid].sort());
    // The same file, now only another deck's: posted again with that scope, and pid's slides lose it.
    t.hub.emit('state', stateMsg({ ...s, resolved: { ...s.resolved!, fonts: [shared('c', 'third')] } }));
    await tick(40);
    expect(posted().at(-1)).toEqual(['third']);
    expect(c.slideFontScope(pid)).toEqual({});
    t.close();
  });
});

/*
 * Font matches (`Font.standIn`): a Google font's file registered under a missing family's name. One file can draw for
 * two families and be a library font too, and a match draws only while its family has no real face.
 */
describe('font matches on an output', () => {
  const file = (hash: string) => ({ hash, bytes: 10, mime: 'font/woff2', path: `fonts/${hash}.woff2` });
  const font = (family: string, hash: string, weight = 400, extra: Partial<Font> = {}): Font => ({
    id: `${family}-${weight}-${hash}`,
    family,
    weight,
    style: 'normal',
    file: file(hash),
    source: 'google',
    ...extra,
  });
  const match = (family: string, hash: string, weight: number, as: string, asWeight: number): Font =>
    font(family, hash, weight, { standIn: { family: as, weight: asWeight }, unicodeRange: 'U+0-FF' });
  const AVENIR = [
    match('Avenir', 'geom300', 400, 'Geom', 300),
    match('Avenir', 'nunito800', 900, 'Nunito Sans', 800),
  ];
  const lists = (t: ReturnType<typeof setup>) => t.toAsset.flatMap((m) => (m.t === 'fonts' ? [m.fonts] : []));
  const names = (l: { family: string; weight: number; hash: string }[] | undefined) =>
    l?.map((f) => `${f.family} ${f.weight} ${f.hash}`).sort();
  const net = { fetchNetwork: async () => new Blob([new Uint8Array(10)]) };
  const withFonts = (fonts: Font[], cue = 0) => {
    const s = slideLive(cue);
    return stateMsg({ ...s, resolved: { ...s.resolved!, fonts } });
  };

  it('two families, two weights and a library font on one file all reach the asset worker', async () => {
    const t = setup(net);
    await t.core.start();
    const rows = [
      font('Geom', 'geom300', 300),
      ...AVENIR,
      match('Avenir Next', 'geom300', 400, 'Geom', 300),
      match('Avenir Next', 'geom300', 500, 'Geom', 300),
      match('Georgia', 'gelasio', 400, 'Gelasio', 400),
    ];
    t.hub.emit('state', withFonts(rows));
    await tick(40);
    const l = lists(t).at(-1);
    expect(names(l)).toEqual([
      'Avenir 400 geom300',
      'Avenir 900 nunito800',
      'Avenir Next 400 geom300',
      'Avenir Next 500 geom300',
      'Geom 300 geom300',
      'Georgia 400 gelasio',
    ]);
    expect(l!.find((f) => f.family === 'Avenir')).toEqual({
      family: 'Avenir',
      weight: 400,
      style: 'normal',
      hash: 'geom300',
      unicodeRange: 'U+0-FF',
      standIn: true,
      substitute: true,
    });
    // Gelasio has Georgia's widths: the stored fit of its boxes still counts.
    expect(l!.find((f) => f.family === 'Georgia')).not.toHaveProperty('substitute');
    // The same rows again: nothing is posted. One family fewer on the shared file: posted.
    t.hub.emit('state', withFonts([...rows]));
    await tick(20);
    expect(lists(t)).toHaveLength(1);
    t.hub.emit('state', withFonts(rows.filter((f) => f.family !== 'Avenir Next')));
    await tick(20);
    expect(names(lists(t).at(-1))).not.toContain('Avenir Next 400 geom300');
    expect(lists(t)).toHaveLength(2);
    t.close();
  });

  it('a font uploaded during the service beats the matches its frozen list names; the slide on screen stays', async () => {
    let fonts: Font[] = [];
    const t = setup({ ...net, fetchConfig: async () => ({ ...config(false), fonts }) });
    await t.core.start();
    t.hub.emit('state', withFonts(AVENIR));
    await tick(40);
    expect(names(lists(t).at(-1))).toEqual(['Avenir 400 geom300', 'Avenir 900 nunito800']);
    const job = t.toAsset.find((m) => m.t === 'job' && m.job.kind === 'slide' && m.job.cueIndex === 0);
    const key = job!.t === 'job' ? job!.job.key : '';
    t.asset.port2.postMessage({ t: 'done', layer: 1, key, ms: 1 } satisfies FromAsset);
    await tick(20);
    fonts = [font('avenir', 'real-avenir', 400, { source: 'upload' })];
    await (t.core as unknown as { loadConfig(): Promise<void> }).loadConfig();
    await tick(20);
    expect(names(lists(t).at(-1))).toEqual(['avenir 400 real-avenir']);
    t.toAsset.length = 0;
    t.asset.port2.postMessage({ t: 'fonts', loaded: 1, failed: [], ready: ['avenir'] } satisfies FromAsset);
    await tick(30);
    expect(t.toAsset.some((m) => m.t === 'job' && m.job.key === key)).toBe(false);
    t.close();
  });

  it('a removed match leaves the list, and the preview an idle screen shows is drawn again without it', async () => {
    let fonts: Font[] = AVENIR;
    const t = setup({ ...net, fetchConfig: async () => ({ ...config(false), fonts }) });
    await t.core.start();
    await (t.core as unknown as { loadConfig(): Promise<void> }).loadConfig();
    const s = slideLive(0);
    const p = s.resolved!.presentations[s.cues[0]!.presentationId!]!;
    t.core.onPreview({ presentation: p, slideId: s.cues[0]!.slideId });
    await tick(40);
    expect(names(lists(t).at(-1))).toEqual(['Avenir 400 geom300', 'Avenir 900 nunito800']);
    const job = t.toAsset.find((m) => m.t === 'job' && m.job.kind === 'slide');
    const key = job!.t === 'job' ? job!.job.key : '';
    t.asset.port2.postMessage({ t: 'done', layer: 1, key, ms: 1 } satisfies FromAsset);
    await tick(20);
    fonts = [];
    await (t.core as unknown as { loadConfig(): Promise<void> }).loadConfig();
    await tick(20);
    expect(lists(t).at(-1)).toEqual([]);
    t.toAsset.length = 0;
    t.asset.port2.postMessage({ t: 'fonts', loaded: 0, failed: [], ready: ['avenir'] } satisfies FromAsset);
    await tick(30);
    const again = t.toAsset.find((m) => m.t === 'job' && m.job.kind === 'slide' && m.job.key === key);
    expect(again!.t === 'job' && again!.job.kind === 'slide' ? again!.job.refresh : undefined).toBe(true);
    // Once: a later report of the family draws nothing again.
    t.asset.port2.postMessage({ t: 'done', layer: 1, key, ms: 1 } satisfies FromAsset);
    await tick(20);
    t.toAsset.length = 0;
    t.asset.port2.postMessage({ t: 'fonts', loaded: 0, failed: [], ready: ['avenir'] } satisfies FromAsset);
    await tick(30);
    expect(t.toAsset.some((m) => m.t === 'job' && m.job.key === key)).toBe(false);
    t.close();
  });

  it('an added match: the preview an idle screen shows is drawn again with it; an ordinary font, or a service, changes nothing', async () => {
    for (const [fonts, live, again] of [
      [AVENIR, false, true],
      [[font('Avenir', 'real-avenir')], false, false],
      [AVENIR, true, false],
    ] as const) {
      let listed: Font[] = [];
      const t = setup({ ...net, fetchConfig: async () => ({ ...config(false), fonts: listed }) });
      await t.core.start();
      await (t.core as unknown as { loadConfig(): Promise<void> }).loadConfig();
      const s = slideLive(0);
      const p = s.resolved!.presentations[s.cues[0]!.presentationId!]!;
      t.core.onPreview({ presentation: p, slideId: s.cues[0]!.slideId });
      await tick(40);
      const job = t.toAsset.find((m) => m.t === 'job' && m.job.kind === 'slide');
      const key = job!.t === 'job' ? job!.job.key : '';
      expect(key).toMatch(/^pv\|/);
      const drawn = { t: 'done', layer: 1, key, ms: 1, fontFallbacks: ['avenir'] } satisfies FromAsset;
      t.asset.port2.postMessage(drawn);
      await tick(20);
      listed = [...fonts];
      if (live) t.hub.emit('state', withFonts(listed));
      else await (t.core as unknown as { loadConfig(): Promise<void> }).loadConfig();
      await tick(40);
      expect(names(lists(t).at(-1))).toEqual(fonts.map((f) => `Avenir ${f.weight} ${f.file.hash}`));
      t.toAsset.length = 0;
      t.asset.port2.postMessage({ t: 'fonts', loaded: 1, failed: [], ready: ['avenir'] } satisfies FromAsset);
      await tick(30);
      const redrawn = t.toAsset.some(
        (m) => m.t === 'job' && m.job.kind === 'slide' && m.job.key === key && m.job.refresh === true,
      );
      expect(redrawn).toBe(again);
      t.close();
    }
  });

  it('a face listed under another weight on the same file is sent again', async () => {
    const t = setup(net);
    await t.core.start();
    t.hub.emit('state', withFonts([font('Bebas Neue', 'bebas', 400)]));
    await tick(40);
    t.hub.emit('state', withFonts([font('Bebas Neue', 'bebas', 700)]));
    await tick(40);
    expect(lists(t).map(names)).toEqual([['Bebas Neue 400 bebas'], ['Bebas Neue 700 bebas']]);
  });

  it('without a match the message is what it was: one row per file and family, no new field', async () => {
    const t = setup(net);
    await t.core.start();
    t.hub.emit(
      'state',
      withFonts([
        font('Lato', 'lato', 400),
        font('Noto Sans KR', 'noto-1', 400, { unicodeRange: 'U+AC00-D7A3' }),
        font('Deck Face', 'lato', 400, { scope: 'p1' }),
        font('Lato Again', 'lato', 400),
      ]),
    );
    await tick(40);
    expect(JSON.stringify(lists(t))).toBe(
      JSON.stringify([
        [
          { family: 'Lato', weight: 400, style: 'normal', hash: 'lato' },
          {
            family: 'Noto Sans KR',
            weight: 400,
            style: 'normal',
            hash: 'noto-1',
            unicodeRange: 'U+AC00-D7A3',
          },
          { family: 'Deck Face', weight: 400, style: 'normal', hash: 'lato', scope: 'p1' },
          { family: 'Lato Again', weight: 400, style: 'normal', hash: 'lato' },
        ],
      ]),
    );
    t.close();
  });
});

/** A store that `opens()` or not, and is an ordinary one once it does. */
function doorStore(opens: () => boolean): MemoryStreamStore & { tries: number } {
  const s = Object.assign(new MemoryStreamStore(), { tries: 0 });
  const put = s.putStream.bind(s);
  const check = () => {
    if (!opens()) throw new Error('no storage');
  };
  s.probe = async () => {
    s.tries++;
    check();
  };
  s.putStream = async (...a) => {
    check();
    return put(...a);
  };
  return s;
}

describe('a store that does not open', () => {
  const files = ['a', 'b', 'c'].map((hash) => ({ hash, bytes: 3, mime: 'image/png' }));
  const service = (seq: number) => liveState({ seq, resolved: { ...liveState().resolved!, files } });
  const part = (t: ReturnType<typeof setup>) =>
    t.core as unknown as {
      storeError(e: unknown): void;
      fonts: { fontsFailed: boolean; resend(): void };
      images: { missingImages: Map<string, string[]>; refreshKeys: ReadonlySet<string> };
    };

  it('never reloads the window: nothing is downloaded for it, health says so, and the files are read from the hub', async () => {
    let fetches = 0;
    const store = doorStore(() => false);
    const t = setup({
      store,
      fetchNetwork: async () => {
        fetches++;
        return new Blob(['abc']);
      },
    });
    await t.core.start();
    await tick(20);
    t.hub.emit('state', stateMsg(service(3)));
    await tick(1300);
    expect(store.tries).toBe(3);
    // However often it fails: a store that never opened gives a reload nothing to mend.
    for (let i = 0; i < 10; i++) part(t).storeError(new Error('no storage'));
    expect(t.posts.filter((p) => p.t === 'reload')).toEqual([]);
    expect(fetches).toBe(0);
    const h = t.core.buildHealth();
    expect(h.cache.ready).toBe(0);
    expect(h.cache.total).toBeGreaterThanOrEqual(3);
    expect(h.error).toContain('no files can be saved on this computer');
    expect(h.recentLog?.join()).toContain('OPFS unavailable: no storage');
    t.close();
  });

  it('a slide drawn without its image, and fonts that did not load, are read again all the same', async () => {
    const t = setup({ store: doorStore(() => false) });
    await t.core.start();
    part(t).images.missingImages.set('sl|x', ['a']);
    part(t).fonts.fontsFailed = true;
    const resend = vi.spyOn(part(t).fonts, 'resend');
    await tick(300);
    expect(part(t).images.refreshKeys.has('sl|x')).toBe(true);
    expect(resend).toHaveBeenCalled();
    t.close();
  });

  it('one that opens a moment later is filled, without a reload', async () => {
    let open = false;
    const store = doorStore(() => open);
    const t = setup({ store, fetchNetwork: async () => new Blob(['abc']) });
    await t.core.start();
    t.hub.emit('state', stateMsg(service(3)));
    await tick(50);
    expect(t.core.buildHealth().error).toContain('no files can be saved');
    open = true;
    await tick(400);
    expect([...store.map.keys()]).toEqual(expect.arrayContaining(['a', 'b', 'c']));
    expect(t.core.buildHealth().error).toBeUndefined();
    expect(t.posts.filter((p) => p.t === 'reload')).toEqual([]);
    t.close();
  });

  it('one that opened and fails again and again later still reloads the window', async () => {
    const t = setup();
    await t.core.start();
    await tick(10);
    for (let i = 0; i < 5; i++) part(t).storeError(new Error('broken'));
    expect(t.posts.filter((p) => p.t === 'reload')).toEqual([]);
    part(t).storeError(new Error('broken'));
    expect(t.posts.find((p) => p.t === 'reload')).toMatchObject({
      reason: 'OPFS error: the service cache is unusable',
    });
    t.close();
  });
});
