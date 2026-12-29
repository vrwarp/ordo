import type { ManifestFile } from '@ordo/domain';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getFile, type KeptDeck, KeptDeckFiles, type KeptDecksDeps } from '../src/core/keptDecks.ts';
import { keptLine } from '../src/lib/keptLine.ts';

/* "Keep on this computer" (design/43). */

const file = (hash: string, bytes = 10): ManifestFile => ({ hash, bytes, mime: 'image/png' });

function setup(o: Partial<KeptDecksDeps> = {}) {
  const disk = new Map<string, unknown>();
  const here = new Set<string>();
  const t = {
    decks: { a: [file('x'), file('y', 30)], b: [file('x')] } as Record<string, ManifestFile[] | Error>,
    connected: true,
    sure: true,
    free: 1e9 as number | undefined,
    fails: new Set<string>(),
    failsWith: new Error('no') as Error,
    used: new Set<string>(),
    writes: true,
    wrote: 0,
    states: [] as string[],
    /** Runs while a file comes. */
    during: undefined as ((hash: string) => void | Promise<void>) | undefined,
  };
  let k: KeptDeckFiles;
  const deps: KeptDecksDeps = {
    store: {
      get: async (key: string) => structuredClone(disk.get(key)) as never,
      set: async (key: string, v: unknown) => void disk.set(key, structuredClone(v)),
    },
    key: () => 'kept',
    needs: (id) => {
      const f = t.decks[id];
      if (f instanceof Error) throw f;
      return f && { files: f, name: (h) => `file ${h}` };
    },
    has: async (h) => here.has(h),
    get: async (f, tell) => {
      tell(f.bytes / 2);
      await t.during?.(f.hash);
      if (t.fails.has(f.hash)) throw t.failsWith;
      here.add(f.hash);
    },
    drop: async (h) => void here.delete(h),
    inUse: () => t.used,
    writeLibrary: async () => {
      t.wrote++;
      return t.writes;
    },
    connected: () => t.connected,
    sure: () => t.sure,
    free: async () => t.free,
    onChange: () => {
      const s = k.value.a?.state;
      if (s && t.states.at(-1) !== s) t.states.push(s);
    },
    ...o,
  };
  k = new KeptDeckFiles(deps);
  return { k, t, here, disk, again: () => new KeptDeckFiles(deps) };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('a kept deck', () => {
  it('gets its files and the library, and only then is ready', async () => {
    const { k, t, here } = setup();
    await k.load();
    await k.keep('a');
    expect(t.states).toEqual(['getting', 'ready']);
    expect([...here]).toEqual(['x', 'y']);
    expect(k.value.a).toEqual({ state: 'ready', files: 2, bytes: 40, here: 40, missing: [] });
    expect(t.wrote).toBe(1);
  });

  it('is found again after the computer was off, without the hub', async () => {
    const { k, t, again } = setup();
    await k.load();
    await k.keep('a');
    t.connected = t.sure = false;
    const k2 = again();
    await k2.load();
    expect(k2.value.a?.state).toBe('ready');
  });

  it('is not ready with a file missing, says which, and goes on when the hub is back', async () => {
    const { k, t } = setup();
    await k.load();
    t.during = (h) => {
      if (h !== 'y') return;
      t.fails.add('y');
      t.connected = false;
    };
    await k.keep('a');
    expect(k.value.a).toMatchObject({ state: 'missing', here: 10, missing: ['file y'] });
    t.during = undefined;
    t.fails.clear();
    t.connected = true;
    k.lookSoon();
    await vi.advanceTimersByTimeAsync(400);
    expect(k.value.a?.state).toBe('ready');
  });

  it('tries again by itself when a download failed with the hub there', async () => {
    const { k, t } = setup();
    await k.load();
    t.fails.add('y');
    await k.keep('a');
    expect(k.value.a?.state).toBe('missing');
    t.fails.clear();
    await vi.advanceTimersByTimeAsync(21_000);
    expect(k.value.a?.state).toBe('ready');
  });

  it('is short of space: by what the browser says it has, by what it then refuses, and for the library', async () => {
    const { k, t, here } = setup();
    await k.load();
    t.free = 1000;
    await k.keep('a');
    expect(k.value.a).toMatchObject({ state: 'short', here: 0 });
    expect(here.size).toBe(0);
    t.free = 1e9;
    t.fails.add('y');
    t.failsWith = Object.assign(new Error('full'), { name: 'QuotaExceededError' });
    await k.look();
    expect(k.value.a?.state).toBe('short');
    t.fails.clear();
    t.writes = false;
    await k.look();
    expect(k.value.a?.state).toBe('short');
    t.writes = true;
    await vi.advanceTimersByTimeAsync(21_000);
    expect(k.value.a?.state).toBe('ready');
  });

  it('is not ready while the list of kept decks could not be written: it would be forgotten', async () => {
    let refuses = true;
    const disk = new Map<string, unknown>();
    const { k, again } = setup({
      store: {
        get: async (key: string) => disk.get(key) as never,
        set: async (key: string, v: unknown) => {
          if (refuses) throw new Error('full');
          disk.set(key, structuredClone(v));
        },
      },
    });
    await k.load();
    await k.keep('a');
    expect(k.value.a?.state).toBe('short');
    refuses = false;
    await vi.advanceTimersByTimeAsync(21_000);
    expect(k.value.a?.state).toBe('ready');
    const k2 = again();
    await k2.load();
    expect(k2.value.a?.state).toBe('ready');
  });

  it('follows the deck: a new file comes, and the one it no longer uses goes', async () => {
    const { k, t, here } = setup();
    await k.load();
    await k.keep('a');
    t.decks.a = [file('x'), file('z')];
    k.lookSoon();
    await vi.advanceTimersByTimeAsync(400);
    expect([...here].sort()).toEqual(['x', 'z']);
    expect(k.value.a?.state).toBe('ready');
  });

  it('keeps the old files while the new one is not here', async () => {
    const { k, t, here } = setup();
    await k.load();
    await k.keep('a');
    t.decks.a = [file('x'), file('z')];
    t.fails.add('z');
    await k.look();
    expect(k.value.a?.state).toBe('missing');
    expect(here.has('y')).toBe(true);
  });

  it('is let go of with its files, but not with those of another deck or of a show that runs', async () => {
    const { k, t, here, disk } = setup();
    await k.load();
    await k.keep('a');
    await k.keep('b');
    t.used.add('y');
    await k.letGo('a');
    expect([...here].sort()).toEqual(['x', 'y']);
    expect(k.value.a).toBeUndefined();
    await k.letGo('b');
    expect([...here]).toEqual(['y']);
    expect(disk.get('kept')).toBeNull();
  });

  it('is let go of while it comes: nothing of it stays', async () => {
    const { k, t, here } = setup();
    await k.load();
    let go: Promise<void> | undefined;
    t.during = (h) => {
      if (h === 'y') go ??= k.letGo('a');
    };
    await k.keep('a');
    await go;
    expect(here.size).toBe(0);
    expect(k.value).toEqual({});
  });

  it('goes when the hub says the deck is gone, and stays when only this computer does not know it', async () => {
    const { k, t, here } = setup();
    await k.load();
    await k.keep('a');
    t.decks = {};
    t.sure = false;
    await k.look();
    expect(here.size).toBe(2);
    t.sure = true;
    await k.look();
    expect(here.size).toBe(0);
    expect(k.value).toEqual({});
  });

  it('says why no show can be made of it', async () => {
    const { k, t } = setup();
    await k.load();
    t.decks.a = new Error('a film is still being prepared');
    await k.keep('a');
    expect(k.value.a).toMatchObject({ state: 'stopped', error: 'a film is still being prepared' });
  });
});

describe('getting a file', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('gives up when nothing comes any more', async () => {
    vi.stubGlobal('fetch', (_: string, o: { signal: AbortSignal }) =>
      Promise.resolve(
        new Response(
          new ReadableStream({
            start(c) {
              c.enqueue(new Uint8Array(3));
              o.signal.addEventListener('abort', () => c.error(new Error('stopped')));
            },
          }),
        ),
      ),
    );
    const told: number[] = [];
    const got = expect(getFile('/f', (n) => told.push(n))).rejects.toThrow('stopped');
    await vi.advanceTimersByTimeAsync(21_000);
    await got;
    expect(told).toEqual([3]);
  });
  it('refuses what is not the file', async () => {
    vi.stubGlobal('fetch', async () => new Response('gone', { status: 404 }));
    await expect(getFile('/f', () => undefined)).rejects.toThrow('HTTP 404');
  });
});

describe('what is said about it', () => {
  const k = (v: Partial<KeptDeck>): KeptDeck => ({
    state: 'ready',
    files: 2,
    bytes: 4_000_000,
    here: 4_000_000,
    missing: [],
    ...v,
  });
  it('is "ready" only when the page of the slides is here too', () => {
    expect(keptLine(k({}), 'here', true).tone).toBe('ready');
    expect(keptLine(k({}), 'here', false).tone).toBe('ready');
    for (const page of ['unknown', 'getting', 'missing', 'short', 'never'] as const)
      for (const connected of [true, false]) expect(keptLine(k({}), page, connected).tone).not.toBe('ready');
    for (const state of ['getting', 'missing', 'short', 'stopped'] as const)
      expect(keptLine(k({ state }), 'here', true).tone).not.toBe('ready');
  });
  it('names what is missing, and how far it is', () => {
    expect(keptLine(k({ state: 'getting', here: 1_000_000 }), 'getting', true)).toMatchObject({
      tag: 'Downloading 25%',
      part: 0.25,
    });
    expect(keptLine(k({ state: 'missing', missing: ['A', 'B', 'C'] }), 'here', false).text).toBe(
      'Not here yet: “A”, “B” and 1 more. The rest is downloaded when you are connected again.',
    );
  });
});
