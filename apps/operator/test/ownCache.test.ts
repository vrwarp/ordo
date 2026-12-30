import type { FileStore } from '@ordo/cache';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OwnCache } from '../src/core/ownCache.ts';
import { SharedDownloads } from '../src/lib/downloads.ts';

const file = (hash: string) => ({ hash, bytes: 1, mime: 'image/png' });

describe("the operator's own copy of the running service's files", () => {
  afterEach(() => vi.unstubAllGlobals());
  /** Requests that hang until they are aborted. */
  function setup(o: { spent?: boolean } = {}) {
    const asked = new Map<string, AbortSignal>();
    vi.stubGlobal('fetch', (url: string, init: { signal: AbortSignal }) => {
      asked.set(url.split('/').at(-1)!, init.signal);
      return new Promise((_, no) => init.signal.addEventListener('abort', () => no(new Error('aborted'))));
    });
    const downloads = new SharedDownloads<Blob>();
    const cache = new OwnCache({
      files: () => ({ has: async () => false, list: async () => [] }) as unknown as FileStore,
      downloads,
      connected: () => true,
      budgets: { exceeded: () => !!o.spent } as never,
      recordBudget: () => undefined,
      log: () => undefined,
      onChange: () => undefined,
    });
    let offline: AbortSignal | undefined;
    downloads
      .run('next week', 'offline', (signal) => {
        offline = signal;
        return new Promise<Blob>(() => undefined);
      })
      .catch(() => undefined);
    return { asked, cache, stopped: () => offline!.aborted };
  }

  it('leaves the offline download of another playlist alone when a service goes live or changes', async () => {
    const { asked, cache, stopped } = setup();
    void cache.fillOwnCache([file('a'), file('b')], 'm1');
    await vi.waitFor(() => expect([...asked.keys()]).toEqual(['a', 'b']));
    void cache.fillOwnCache([file('b')], 'm2');
    expect([asked.get('a')!.aborted, asked.get('b')!.aborted, stopped()]).toEqual([true, false, false]);
    cache.dispose();
    expect(stopped()).toBe(true);
  });

  it('leaves it alone, too, when the service cache gives up', async () => {
    const { cache, stopped } = setup({ spent: true });
    await cache.fillOwnCache([file('a')], 'm1');
    expect([cache.value.failed, stopped()]).toEqual([1, false]);
  });
});
