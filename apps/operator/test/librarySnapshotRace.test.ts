import type { Presentation } from '@ordo/domain';
import type { LibrarySnapshot } from '@ordo/protocol';
import { describe, expect, it } from 'vitest';
import { EMPTY_SETTINGS, LibraryStore } from '../src/core/libraryStore.ts';

/**
 * The library snapshot against the socket's deltas (bake e2e E5 at 69e55e46: a presentation the hub created
 * after the page opened never reached its library, so its picture was never made). A snapshot is read at the
 * hub when the request arrives and lands later: a delta the socket brought meanwhile is newer than it, and a
 * snapshot that left before the socket said welcome may miss a change no delta will ever bring.
 */

const pres = (id: string, name = id) => ({ id, name, slides: [] }) as unknown as Presentation;
const snapOf = (presentations: Presentation[]): LibrarySnapshot => ({
  seq: 1,
  presentations,
  playlists: [],
  media: [],
  fonts: [],
  themes: [],
  folders: [],
  settings: EMPTY_SETTINGS,
});

function harness() {
  const hub: { presentations: Presentation[] } = { presentations: [pres('a')] };
  const pending: { resolve: () => void }[] = [];
  let fetches = 0;
  const store = new LibraryStore({
    // the hub reads its library when the request arrives; the answer lands when the test says so
    fetchSnapshot: () => {
      fetches++;
      const snap = snapOf([...hub.presentations]);
      return new Promise((r) => pending.push({ resolve: () => r(snap) }));
    },
    fetchSettings: async () => EMPTY_SETTINGS,
    cacheGet: async () => undefined,
    cacheSet: async () => undefined,
    onChange: () => undefined,
    setTimer: () => 0,
    clearTimer: () => undefined,
  });
  const land = async () => {
    pending.shift()!.resolve();
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };
  const ids = () => store.data.presentations.map((p) => p.id).sort();
  return { hub, store, land, ids, fetches: () => fetches, pending };
}

describe('the library snapshot and the deltas that arrive while it is on its way', () => {
  it('a delta that arrives while the snapshot is on its way is not undone by it', async () => {
    const h = harness();
    const loaded = h.store.load();
    // the hub creates a presentation after it read the snapshot; the socket brings its delta first
    h.hub.presentations.push(pres('b'));
    h.store.applyDelta({
      t: 'library.delta',
      v: 1,
      changes: [{ kind: 'presentation', id: 'b', entity: pres('b') }],
    });
    await h.land();
    await loaded;
    expect(h.ids()).toEqual(['a', 'b']);
  });

  it('a deletion that arrives while the snapshot is on its way stays deleted', async () => {
    const h = harness();
    const loaded = h.store.load();
    h.hub.presentations = [];
    h.store.applyDelta({
      t: 'library.delta',
      v: 1,
      changes: [{ kind: 'presentation', id: 'a', deleted: true }],
    });
    await h.land();
    await loaded;
    expect(h.ids()).toEqual([]);
  });

  it('a load asked for while one is on its way reads the hub again after it (the welcome after a start)', async () => {
    const h = harness();
    void h.store.load();
    // a change the socket, not yet connected, never brings; then the socket's welcome asks for the library
    h.hub.presentations.push(pres('c'));
    const again = h.store.load();
    await h.land();
    expect(h.fetches()).toBe(2);
    await h.land();
    await again;
    expect(h.ids()).toEqual(['a', 'c']);
  });

  it('however many ask while one is on its way, one more read follows it', async () => {
    const h = harness();
    void h.store.load();
    void h.store.load();
    void h.store.load();
    await h.land();
    expect(h.fetches()).toBe(2);
    await h.land();
    expect(h.fetches()).toBe(2);
    expect(h.pending).toHaveLength(0);
  });
});
