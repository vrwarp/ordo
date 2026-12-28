/**
 * The copy of the library on this computer for a person who did not tick "Keep me signed in" (core/engine.ts): only while
 * a service runs here, since after a reload without the hub the screens are known from it alone (design/34 §3.4).
 */
import type { JsonStore } from '@ordo/cache';
import { type LiveState, parseLyrics, type ResolvedPlaylist, songFromParsed } from '@ordo/domain';
import { initialState, reduce } from '@ordo/live-state';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CoreEngine } from '../src/core/engine.ts';
import { emptyLibrary } from '../src/core/libraryStore.ts';
import type { CoreToMain } from '../src/core/protocol.ts';
import type { LiveCore } from '../src/lib/liveCore.ts';

const song = songFromParsed(parseLyrics('Verse 1\na\nb'), { linesPerSlide: 1 });
const resolved: ResolvedPlaylist = {
  playlist: {
    id: 'pl',
    rev: 1,
    name: 'Sunday',
    items: [{ id: 'i0', kind: 'presentation', presentationId: song.id }],
  },
  presentations: { [song.id]: song },
  media: {},
  fonts: [],
  looks: [],
  files: [],
  manifestId: 'm',
};
const LIVE: LiveState = reduce(initialState(), { k: 'goLive', resolved });
const IDLE: LiveState = { ...initialState(), seq: LIVE.seq + 1 };

describe('without "Keep me signed in"', () => {
  let engine: CoreEngine;
  let map: Map<string, unknown>;
  let posts: CoreToMain[];
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', async () => Response.json({ ...emptyLibrary(), presentations: [song], seq: 1 }));
  });
  afterEach(() => {
    engine.dispose();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  async function start(
    o: {
      keep?: boolean;
      opensToRun?: boolean;
      role?: 'operate' | 'edit';
      stored?: Record<string, unknown>;
    } = {},
  ) {
    map = new Map(Object.entries(o.stored ?? {}));
    posts = [];
    const store = {
      get: async (k: string) => map.get(k),
      set: async (k: string, v: unknown) => void map.set(k, v),
    } as unknown as JsonStore;
    engine = new CoreEngine((m) => posts.push(m), store);
    await engine.init({
      t: 'init',
      role: o.role ?? 'operate',
      appVersion: 't',
      generation: 1,
      test: false,
      launched: false,
      app: 'booth',
      keep: o.keep ?? false,
      opensToRun: o.opensToRun,
    });
    await vi.advanceTimersByTimeAsync(2500);
  }
  /** The hub says what runs. */
  const hub = async (state: LiveState) => {
    const e = engine as unknown as { hub: { emit(t: 'state', m: { state: LiveState }): void } };
    e.hub.emit('state', { state });
    await vi.advanceTimersByTimeAsync(1500);
  };
  const copy = () => map.get('library');

  it('nothing is kept while no service runs; a service keeps it, and its end takes it away', async () => {
    await start();
    await hub(initialState());
    expect(copy()).toBeFalsy();
    await hub(LIVE);
    expect(copy()).toMatchObject({ presentations: [{ id: song.id }] });
    await hub(IDLE);
    expect(copy()).toBeNull();
  });
  it('a copy found at the start stays until the hub has said that no service runs', async () => {
    await start({ stored: { library: { ...emptyLibrary(), presentations: [song] } } });
    expect(copy()).toBeTruthy();
    await hub(initialState());
    expect(copy()).toBeNull();
  });
  it('ended without the hub, it goes too', async () => {
    await start();
    await hub(LIVE);
    const e = engine as unknown as { core: LiveCore };
    e.core.activateFallback();
    await vi.advanceTimersByTimeAsync(1500);
    expect(copy()).toBeTruthy();
    engine.handle({ t: 'call', aid: 'e1', name: 'endService', args: [] });
    await vi.advanceTimersByTimeAsync(1500);
    expect(copy()).toBeNull();
  });
  it('signed in again without the tick, a service that runs keeps it; without one it goes', async () => {
    await start({ keep: true });
    await hub(LIVE);
    engine.handle({ t: 'keep', keep: false });
    await vi.advanceTimersByTimeAsync(1500);
    expect(copy()).toBeTruthy();
    await hub(IDLE);
    expect(copy()).toBeNull();
    engine.handle({ t: 'keep', keep: true });
    await vi.advanceTimersByTimeAsync(1500);
    expect(copy()).toBeTruthy();
    engine.handle({ t: 'keep', keep: false });
    await vi.advanceTimersByTimeAsync(1500);
    expect(copy()).toBeNull();
  });
  it('an editor, who runs no service, has none from an earlier sign-in either', async () => {
    await start({ role: 'edit', stored: { library: { ...emptyLibrary(), presentations: [song] } } });
    expect(copy()).toBeNull();
  });
  it('the booth computer keeps the tokens of its outputs when the next sign-in may only prepare; others do not', async () => {
    const out = { id: 'aud', name: 'Audience', enabled: true };
    const lib = (o: object) => ({
      ...emptyLibrary(),
      settings: { ...emptyLibrary().settings, outputs: [o] },
    });
    vi.stubGlobal('fetch', async () => Response.json({ ...lib({ ...out, name: 'Front' }), seq: 2 }));
    const token = () => (copy() as { settings: { outputs: unknown[] } }).settings.outputs[0];
    for (const opensToRun of [true, false]) {
      await start({
        role: 'edit',
        keep: true,
        opensToRun,
        stored: { library: lib({ ...out, token: 't1' }) },
      });
      await (engine as unknown as { lib: { load(): Promise<void> } }).lib.load();
      await vi.advanceTimersByTimeAsync(1500);
      expect(token()).toEqual({ ...out, name: 'Front', ...(opensToRun && { token: 't1' }) });
      if (opensToRun) engine.dispose();
    }
  });
  it('says that the outputs follow only when it knows of any', async () => {
    const said = () => posts.flatMap((p) => (p.t === 'toast' ? [p.text] : [])).join('\n');
    await start();
    await hub(LIVE);
    (engine as unknown as { core: LiveCore }).core.activateFallback();
    await vi.advanceTimersByTimeAsync(100);
    expect(said()).toContain('running from this computer');
    expect(said()).not.toContain('Outputs follow');
  });
});
