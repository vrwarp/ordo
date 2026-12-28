import { HubConnection, OutputLink } from '@ordo/client';
import type { GeneratedSpec, LiveState, Media } from '@ordo/domain';
import type { OutputConfigRes } from '@ordo/protocol';
import type { AssetJob, FromAsset, ToAsset, ToRender } from '@ordo/renderer';
import { MOTION_SLOT_FIRST, MOTION_SLOTS } from '@ordo/renderer/compositor.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { liveState } from '../../../packages/renderer/src/fixtures.test-util.ts';
import type { HostStatus, LinkToMain } from './host-protocol.ts';
import { LinkCore } from './link-core.ts';
import { MemoryStreamStore } from './opfs.ts';

/**
 * The link's half of a generated background (design/32 "Screens"): its still is an ordinary picture job that names
 * the motion slot, the host is told what moves and since when, and nothing at all changes while the feature is off.
 */

const spec = (seed: number): GeneratedSpec => ({
  v: 1,
  field: 'haze',
  colors: ['#101820', '#203040', '#ffffff'],
  energy: 0.5,
  sun: 0.5,
  x: 0,
  seed,
});
const picture = (id: string, generated?: GeneratedSpec): Media =>
  ({
    id,
    rev: 1,
    name: id,
    tags: [],
    kind: 'image',
    original: { hash: `h-${id}`, bytes: 10, mime: 'image/png', path: `files/h-${id}` },
    state: 'ready',
    loop: false,
    isBackground: true,
    ...(generated ? { generated } : {}),
  }) as Media;

const config = (motion?: { enabled: boolean; moving: boolean }): OutputConfigRes =>
  ({
    output: { id: 'o1', name: 'Hall', kind: 'output', hostIndex: 1, lookId: 'look-main', enabled: true },
    looks: [],
    audio: {},
    general: {},
    fonts: [],
    ...(motion ? { motion } : {}),
  }) as unknown as OutputConfigRes;

/** Cue `live` with background `bg` since `at`, cue `live` + 1 armed with background `next`. */
let seq = 10;
function showing(bg: string | undefined, at: number, next?: string, fade = 0): LiveState {
  const s = structuredClone(liveState());
  s.resolved!.media = {
    ...s.resolved!.media,
    hill: picture('hill', spec(1)),
    stars: picture('stars', spec(2)),
    photo: picture('photo'),
  };
  s.seq = ++seq;
  s.live = 0;
  s.armed = 1;
  if (next) s.cues[1]!.backgroundMediaId = next;
  else delete s.cues[1]!.backgroundMediaId;
  s.layers.background = {
    content: bg ? { kind: 'background', mediaId: bg } : null,
    at,
    seq: s.seq,
    ...(fade ? { transition: { kind: 'crossfade', durationMs: fade } } : {}),
  } as LiveState['layers']['background'];
  return s;
}

const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));

function setup() {
  const hub = new HubConnection({ role: 'output', appVersion: 't', url: 'ws://unused' });
  hub.start = () => undefined;
  hub.send = () => true;
  const link = new OutputLink({
    role: 'output',
    appVersion: 't',
    hub,
    fallback: null,
    outputId: 'o1',
    token: 't',
  });
  const posts: LinkToMain[] = [];
  const core = new LinkCore({
    link,
    store: new MemoryStreamStore(),
    json: { get: async () => undefined, set: async () => undefined },
    post: (m) => posts.push(m),
    width: 640,
    height: 360,
    testMode: true,
    fetchConfig: () => Promise.reject(new Error('offline')),
    fetchNetwork: () => Promise.reject(new Error('offline')),
  });
  const ports: MessagePort[] = [];
  const toRender: ToRender[] = [];
  const toAsset: ToAsset[] = [];
  let assetEnd!: MessagePort;
  let renderEnd!: MessagePort;
  const connect = (gens: { link: number; render: number; asset: number }) => {
    const render = new MessageChannel();
    const asset = new MessageChannel();
    ports.push(render.port1, render.port2, asset.port1, asset.port2);
    render.port2.onmessage = (e) => toRender.push(e.data);
    asset.port2.onmessage = (e) => toAsset.push(e.data);
    assetEnd = asset.port2;
    renderEnd = render.port2;
    core.onPorts(render.port1, asset.port1, gens);
  };
  connect({ link: 0, render: 0, asset: 0 });
  const stills = (id: string) =>
    toAsset.flatMap((m) =>
      m.t === 'job' && m.job.kind === 'image' && m.job.hash === `h-${id}`
        ? [m.job as Extract<AssetJob, { kind: 'image' }>]
        : [],
    );
  const motion = () => posts.flatMap((p) => (p.t === 'motion' ? [p] : []));
  const state = async (s: LiveState) => {
    hub.emit('state', { t: 'live.state', v: 1, seq: s.seq, state: s });
    await tick();
  };
  /** The asset worker drew it and the render worker holds it on the background layer. */
  const held = async (live: string, armed = '') => {
    for (const key of [live, armed])
      if (key) assetEnd.postMessage({ t: 'done', layer: 0, key, ms: 1 } satisfies FromAsset);
    renderEnd.postMessage({
      t: 'held',
      layers: [0, 1, 2, 3, 4].map((l) => ({
        live: l ? '' : live,
        armed: l ? '' : armed,
        queued: '',
      })),
    });
    await tick();
  };
  const close = () => {
    for (const p of ports) p.close();
  };
  return { core, posts, toRender, toAsset, stills, motion, state, held, connect, close };
}

describe('generated backgrounds in the output link', () => {
  let t: ReturnType<typeof setup>;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['setInterval'] });
    t = setup();
    await t.core.start();
  });
  afterEach(() => {
    t.close();
    vi.useRealTimers();
  });

  it('is an ordinary picture while the feature is off, and the host hears nothing', async () => {
    t.core.applyConfig(config());
    await t.state(showing('hill', Date.now(), 'stars'));
    expect(t.stills('hill')).toHaveLength(1);
    expect(t.stills('hill')[0]).not.toHaveProperty('motion');
    expect(t.stills('stars')[0]).not.toHaveProperty('motion');
    expect(t.motion()).toEqual([]);
  });

  it('sends each still with its slot and tells the host what moves since when', async () => {
    t.core.applyConfig(config({ enabled: true, moving: true }));
    const at = Date.now() - 5000;
    await t.state(showing('hill', at, 'stars'));
    const live = t.stills('hill')[0]!;
    const armed = t.stills('stars')[0]!;
    expect(live.motion!.slot).toBeGreaterThanOrEqual(MOTION_SLOT_FIRST);
    expect(live.motion!.slot).toBeLessThan(MOTION_SLOT_FIRST + MOTION_SLOTS);
    expect(armed.motion!.slot).not.toBe(live.motion!.slot);
    expect(live).not.toHaveProperty('refresh');
    expect(t.motion().at(-1)).toEqual({
      t: 'motion',
      on: true,
      slots: [
        { ...live.motion, spec: spec(1), at },
        { ...armed.motion, spec: spec(2) },
      ],
    });
    // Nothing changed: nothing is said again.
    const n = t.motion().length;
    await t.state(showing('hill', at, 'stars'));
    expect(t.motion()).toHaveLength(n);
    expect(t.stills('hill')).toHaveLength(1);
  });

  it('keeps the leaving one moving until its fade ends, then frees it by itself', async () => {
    t.core.applyConfig(config({ enabled: true, moving: true }));
    await t.state(showing('hill', Date.now() - 1000, 'stars'));
    await t.held('bg|hill|h-hill', 'bg|stars|h-stars');
    await t.state(showing('stars', Date.now(), undefined, 200));
    const seeds = () =>
      t
        .motion()
        .at(-1)!
        .slots.map((s) => s.spec!.seed);
    expect(seeds()).toEqual([2, 1]);
    // The armed still was sent with its slot: the GO sends nothing again.
    expect(t.stills('stars')).toHaveLength(1);
    await tick(400);
    expect(seeds()).toEqual([2]);
  });

  it('an ordinary background after it empties the list; it is no use of a slot', async () => {
    t.core.applyConfig(config({ enabled: true, moving: true }));
    await t.state(showing('hill', Date.now() - 1000));
    await t.state(showing('photo', Date.now()));
    expect(t.stills('photo')[0]).not.toHaveProperty('motion');
    await vi.waitFor(() => expect(t.motion().at(-1)).toEqual({ t: 'motion', on: true, slots: [] }), {
      timeout: 3000,
      interval: 50,
    });
  });

  it('the switch to still pictures stops the motion and sends no picture again', async () => {
    t.core.applyConfig(config({ enabled: true, moving: true }));
    await t.state(showing('hill', Date.now() - 1000));
    await t.held('bg|hill|h-hill');
    t.core.applyConfig(config({ enabled: true, moving: false }));
    await tick();
    expect(t.motion().at(-1)).toEqual({ t: 'motion', on: false, slots: [] });
    t.core.applyConfig(config({ enabled: true, moving: true }));
    await tick();
    expect(t.motion().at(-1)!.slots).toHaveLength(1);
    expect(t.stills('hill')).toHaveLength(1);
  });

  it('turned on over a still already shown, draws it again in place with its slot', async () => {
    t.core.applyConfig(config());
    await t.state(showing('hill', Date.now() - 1000));
    await t.held('bg|hill|h-hill');
    t.core.applyConfig(config({ enabled: true, moving: true }));
    await tick();
    expect(t.stills('hill')).toHaveLength(2);
    expect(t.stills('hill')[1]).toMatchObject({ refresh: true, motion: { slot: MOTION_SLOT_FIRST } });
  });

  it('a new render worker gets the stills again, with the slots the motion worker draws', async () => {
    t.core.applyConfig(config({ enabled: true, moving: true }));
    await t.state(showing('hill', Date.now() - 1000));
    await t.held('bg|hill|h-hill');
    t.connect({ link: 0, render: 1, asset: 0 });
    await tick();
    const [a, b] = t.stills('hill');
    expect(b!.motion).toEqual(a!.motion);
    expect(b).not.toHaveProperty('refresh');
  });

  it('sends the live cue section swell level when spec.swell is enabled, without re-sending the still', async () => {
    t.core.applyConfig(config({ enabled: true, moving: true }));
    const s1 = showing('hill', Date.now() - 1000);
    s1.resolved!.media.hill = picture('hill', { ...spec(1), swell: true });
    s1.cues[0]!.sectionLabel = 'Verse 1';
    await t.state(s1);
    await t.held('bg|hill|h-hill');
    expect(t.motion().at(-1)!.slots[0]).toMatchObject({ level: 0.32 });

    const s2 = structuredClone(s1);
    s2.seq = ++seq;
    s2.cues[0]!.sectionLabel = 'Chorus';
    await t.state(s2);
    expect(t.motion().at(-1)!.slots[0]).toMatchObject({ level: 0.78 });
    expect(t.stills('hill')).toHaveLength(1);
  });
});

describe('drawn countdowns in the output link (design/38)', () => {
  let t: ReturnType<typeof setup>;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['setInterval'] });
    t = setup();
    await t.core.start();
  });
  afterEach(() => {
    t.close();
    vi.useRealTimers();
  });

  const countdown = { v: 1, scene: 'tide', seed: 1, lengthMs: 300_000 };
  const showingOne = (at: number): LiveState => {
    const s = showing('five', at);
    s.resolved!.media.five = { ...picture('five'), countdown };
    return s;
  };
  const host = (over: Partial<HostStatus>): HostStatus =>
    ({
      slots: [],
      longTasks: 0,
      workers: [],
      rafTicks: 1,
      visible: true,
      hold: false,
      log: [],
      ...over,
    }) as HostStatus;
  /** The words on the props layer. */
  const words = () =>
    t.toAsset
      .flatMap((m) => (m.t === 'job' && m.job.kind === 'props' ? [m.job.model] : []))
      .at(-1)
      ?.items.find((i) => i.id === 'countdown')?.text;

  it('are drawn whether generated backgrounds are on or off, in the venue’s time zone', async () => {
    t.core.applyConfig({ ...config(), general: { timeZone: 'Europe/Oslo' } } as OutputConfigRes);
    const at = Date.now() - 1000;
    await t.state(showingOne(at));
    const still = t.stills('five')[0]!;
    const slot = { ...still.motion, countdown: { spec: countdown, timeZone: 'Europe/Oslo' }, at };
    expect(t.motion().at(-1)).toEqual({ t: 'motion', on: true, slots: [slot] });
    // The operator wants no movement: the time goes on, a picture a second.
    t.core.applyConfig(config({ enabled: true, moving: false }));
    await tick();
    expect(t.motion().at(-1)!.slots[0]).toMatchObject({ at, countdown: { calm: true } });
    expect(t.stills('five')).toHaveLength(1);
  });

  it('have the drawing of this showing, the same on every screen', async () => {
    t.core.applyConfig(config());
    await t.state({ ...showingOne(Date.now() - 1000), countdownTurn: 41 });
    expect(t.motion().at(-1)!.slots[0]!.countdown!.spec).toEqual({ ...countdown, seed: 41 });
  });

  it('start anew when the same one is put on again', async () => {
    t.core.applyConfig(config());
    await t.state(showingOne(Date.now() - 60_000));
    const at = Date.now();
    await t.state(showingOne(at));
    expect(
      t
        .motion()
        .at(-1)!
        .slots.map((s) => s.at),
    ).toEqual([at]);
  });

  it('are shown in words when this screen does not draw them, and only then', async () => {
    let mono = performance.now();
    vi.spyOn(performance, 'now').mockImplementation(() => mono);
    t.core.applyConfig(config());
    await t.state(showingOne(Date.now() - 1000));
    t.core.onHost(host({ countdown: true }));
    mono += 10_000;
    t.core.onHost(host({ countdown: true }));
    mono += 2900;
    t.core.onHost(host({}));
    expect(words()).toBeUndefined();
    mono += 200;
    t.core.onHost(host({}));
    await tick();
    expect(words()).toMatch(/^04:5\d$/);
    expect(t.motion().at(-1)).toMatchObject({ lost: true });
    // Drawn after all: the words go.
    t.core.onHost(host({ countdown: true }));
    await tick();
    expect(t.toRender.filter((m) => m.t === 'flip' && m.layer === 4).at(-1)).toMatchObject({ key: '' });
    vi.restoreAllMocks();
  });
});
