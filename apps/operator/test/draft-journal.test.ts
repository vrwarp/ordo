import type { Presentation } from '@ordo/domain';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type DraftStoreBackend,
  journalDrop,
  journalFlushNow,
  journalPut,
  journalReadAll,
  journalRemove,
  ownKey,
  type RemovalMarkStore,
  setDraftJournalBackendForTests,
} from '../src/state/draftJournal.ts';

/* The drafts kept in the browser, when more than one page load has written there (design/15 "Unsaved drafts"). */

class Store implements DraftStoreBackend {
  data = new Map<string, unknown>();
  async get<T>(key: string): Promise<T | undefined> {
    return structuredClone(this.data.get(key)) as T | undefined;
  }
  async set(key: string, value: unknown): Promise<void> {
    this.data.set(key, structuredClone(value));
  }
}
class Marks implements RemovalMarkStore {
  data = new Map<string, string>();
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.data.set(k, v);
  }
  removeItem(k: string) {
    this.data.delete(k);
  }
}

let store: Store;
let marks: Marks;
/** Another page load on the same computer: a reload, or a second tab (whose own memory these tests do not need). */
const page = () => setDraftJournalBackendForTests(store, marks);
let clock = 1000;
const put = (id: string, title: string) => {
  const p = { id, title } as Presentation;
  journalPut(`pres:${id}`, { kind: 'presentation', id, base: p, draft: p, updatedAt: ++clock });
  return journalFlushNow();
};
const titles = async () =>
  (await journalReadAll()).map((d) => (d.entry.kind === 'presentation' ? d.entry.draft.title : '?')).sort();

beforeEach(() => {
  store = new Store();
  marks = new Marks();
  page();
});

describe('the drafts of another page load', () => {
  it('a page that has nothing unsaved in a deck removes nothing of it', async () => {
    await put('d', 'an hour of work');
    page();
    journalRemove('pres:d');
    await journalFlushNow();
    expect(await titles()).toEqual(['an hour of work']);
    page();
    expect(await titles(), 'and none is taken for removed at the next start').toEqual(['an hour of work']);
  });

  it('typing into the same deck keeps the earlier draft beside the new one, and a save removes only the new one', async () => {
    await put('d', 'before the crash');
    page();
    await put('d', 'typed at once');
    await put('d', 'typed at once, and more');
    expect(await titles()).toEqual(['before the crash', 'typed at once, and more']);
    journalRemove('pres:d');
    await journalFlushNow();
    expect(await titles()).toEqual(['before the crash']);
  });

  it('two tabs at once: neither forgets or removes what the other has unsaved', async () => {
    const tab = async () => {
      vi.resetModules();
      const j = await import('../src/state/draftJournal.ts');
      j.setDraftJournalBackendForTests(store, marks);
      await j.journalReadAll();
      const write = (id: string, title: string) => {
        const p = { id, title } as Presentation;
        j.journalPut(`pres:${id}`, { kind: 'presentation', id, base: p, draft: p, updatedAt: ++clock });
        return j.journalFlushNow();
      };
      return { ...j, write };
    };
    const one = await tab();
    const two = await tab();
    await one.write('a', 'a, in the first');
    await two.write('b', 'b, in the second');
    await one.write('d', 'd, in the first');
    await two.write('d', 'd, in the second');
    await one.write('d', 'd, in the first, longer');
    page();
    const all = ['a, in the first', 'b, in the second', 'd, in the first, longer', 'd, in the second'];
    expect(await titles()).toEqual(all);
    one.journalRemove('pres:d');
    await one.journalFlushNow();
    page();
    expect(await titles()).toEqual(all.filter((t) => t !== 'd, in the first, longer'));
  });

  it('one that was restored or discarded goes, also from beside a newer one, and nothing newer goes with it', async () => {
    await put('d', 'old');
    page();
    const [old] = await journalReadAll();
    expect(ownKey(old!)).toBeUndefined();
    await put('d', 'new');
    journalDrop(old!);
    await journalFlushNow();
    expect(await titles()).toEqual(['new']);
    expect([...store.data.values()].filter((v) => v && typeof v === 'object' && 'kind' in v)).toHaveLength(1);
    const [mine] = await journalReadAll();
    expect(ownKey(mine!)).toBe('pres:d');
    page();
    const [read] = await journalReadAll();
    // The page that wrote it is still open in another tab, and wrote again since.
    store.data.set('pres:d', { ...(store.data.get('pres:d') as object), updatedAt: ++clock });
    journalDrop(read!);
    await journalFlushNow();
    expect(await titles()).toEqual(['new']);
  });

  it('one that an older build wrote is offered and removed like any other', async () => {
    const p = { id: 'd', title: 'from before the update' } as Presentation;
    store.data.set('index', ['pres:d']);
    store.data.set('pres:d', { kind: 'presentation', id: 'd', base: p, draft: p, updatedAt: 5 });
    await put('d', 'today');
    expect(await titles()).toEqual(['from before the update', 'today']);
    const old = (await journalReadAll()).find((d) => !d.entry.page)!;
    journalDrop(old);
    await journalFlushNow();
    expect(await titles()).toEqual(['today']);
  });

  it('a store that cannot be read is left as it is', async () => {
    await put('a', 'kept');
    page();
    const get = store.get.bind(store);
    store.get = async () => {
      throw new Error('busy');
    };
    await put('b', 'lost for now');
    store.get = get as typeof store.get;
    expect(await titles()).toEqual(['kept']);
  });
});
