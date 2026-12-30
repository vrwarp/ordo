import type { ManifestFile, Playlist } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { Readiness, type ReadyDeps, sessionsToCome } from '../src/core/ready.ts';
import { readyLine, unsavedScreens } from '../src/lib/readyLine.ts';

/* "Get ready to run without the hub" (design/42 step 3). */

const DAY = '2026-12-28';
const NOW = Date.parse(`${DAY}T12:00:00Z`);
const pl = (id: string, serviceDate?: string, more: Partial<Playlist> = {}): Playlist =>
  ({
    id,
    rev: 1,
    name: `Session ${id}`,
    items: [],
    ...(serviceDate ? { serviceDate } : {}),
    ...more,
  }) as never;
const file = (hash: string, bytes: number): ManifestFile => ({ hash, bytes }) as never;

function setup(o: Partial<ReadyDeps> & { files?: ReadyDeps['files'] } = {}) {
  const disk = new Map<string, unknown>();
  const here = new Set<string>();
  const got: string[] = [];
  const t = {
    needs: { a: [file('x', 10), file('y', 5)], b: [file('x', 10)], c: [] } as Record<string, ManifestFile[]>,
    may: true,
    free: 1000 as number | undefined,
  };
  const deps: ReadyDeps = {
    store: {
      get: async (k: string) => disk.get(k),
      set: async (k: string, v: unknown) => void disk.set(k, v),
    } as never,
    key: 'ready',
    playlists: () => [pl('a', '2099-01-01'), pl('b', '2099-01-02'), pl('c', '2099-01-03')],
    files: (id) => t.needs[id]!,
    has: async (h) => here.has(h),
    download: async (id) => {
      got.push(id);
      for (const f of t.needs[id]!) here.add(f.hash);
    },
    may: () => t.may,
    keeps: () => true,
    free: async () => t.free,
    onChange: () => undefined,
    now: () => NOW,
    ...o,
  };
  return { r: new Readiness(deps), again: () => new Readiness(deps), t, got, here };
}
const states = (r: Readiness) => r.value!.sessions.map((s) => s.state);

describe('the sessions to come', () => {
  it('are those from today on, in order, and what was made lately without a date', () => {
    const l = [
      pl('old', '2026-12-27'),
      pl('mon', '2026-12-29'),
      pl('today', DAY),
      pl('lately', undefined, { updatedAt: '2026-12-20T00:00:00Z' }),
      pl('ages ago', undefined, { updatedAt: '2026-01-20T00:00:00Z' }),
    ];
    expect(sessionsToCome(l, NOW, DAY).map((p) => p.id)).toEqual(['today', 'mon', 'lately']);
  });

  it('are listed when some have no name', () => {
    const nameless = { updatedAt: '2026-12-20T00:00:00Z', name: undefined as never };
    const l = [pl('x', undefined, nameless), pl('y', undefined, nameless), pl('today', DAY)];
    expect(sessionsToCome(l, NOW, DAY).map((p) => p.id)).toEqual(['today', 'x', 'y']);
  });
});

describe('getting ready', () => {
  it('fetches what each session needs, one after the other, and says how far it goes', async () => {
    const { r, got } = setup();
    await r.look();
    expect(readyLine(r.value!)).toEqual({
      ok: false,
      text: 'Not ready without the hub: “Session a” and 1 more',
    });
    await r.get();
    // b shares its file with a: nothing is left to fetch for it.
    expect(got).toEqual(['a']);
    await r.look();
    expect(states(r)).toEqual(['ready', 'ready', 'ready']);
    expect(readyLine(r.value!)).toEqual({ ok: true, text: 'Ready without the hub until “Session c”' });
    const main = { id: 'o', name: 'Main', enabled: true, token: 't' } as never;
    expect(readyLine(r.value!, unsavedScreens([main], {})).text).toBe(
      'Not ready without the hub: open the screen “Main” once',
    );
    expect(readyLine(r.value!, unsavedScreens([main], { o: true })).ok).toBe(true);
    r.dispose();
  });

  it('T3.4 counts a shared file once, and says that the space does not do before it starts', async () => {
    const { r, t, got } = setup();
    t.free = 14;
    await r.get();
    await r.look();
    expect(r.value).toMatchObject({ bytes: 15, full: true });
    expect(got).toEqual([]);
    t.free = 15;
    await r.get();
    expect(got).toEqual(['a']);
    r.dispose();
  });

  it('is “changed” when a session that was ready needs more, also after a restart, and is fetched again', async () => {
    const { r, again, t, got } = setup();
    await r.get();
    await r.look();
    r.dispose();
    t.needs.b = [file('x', 10), file('new', 3)];
    const next = again();
    await next.load();
    await next.look();
    expect(states(next)).toEqual(['ready', 'changed', 'ready']);
    expect(readyLine(next.value!).text).toBe('Changed since it was ready: “Session b”');
    next.again();
    await next.get();
    await next.look();
    expect(got).toEqual(['a', 'b']);
    expect(states(next)).toEqual(['ready', 'ready', 'ready']);
    next.dispose();
  });

  it('stops where the hub goes, says which session is not ready, and goes on when it is back', async () => {
    const { r, t, got } = setup({
      download: async () => {
        t.may = false;
      },
    });
    await r.get();
    await r.look();
    expect(states(r)).toEqual(['missing', 'missing', 'ready']);
    r.again();
    expect(got).toEqual([]);
    r.dispose();
  });

  it('nobody asked: nothing is looked at by itself', async () => {
    const { r, got } = setup();
    await r.load();
    r.again();
    expect([r.value, got]).toEqual([undefined, []]);
  });

  it('T2.2 says that this computer forgets everything when nobody is kept signed in', async () => {
    const { r } = setup({ keeps: () => false });
    await r.get();
    await r.look();
    expect(readyLine(r.value!)).toEqual({
      ok: false,
      text: 'Not ready without the hub: you are not kept signed in',
    });
    r.dispose();
  });
});
