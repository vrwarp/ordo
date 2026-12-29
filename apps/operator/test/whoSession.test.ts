/**
 * Whose page this is (design/34 §3.3, §6): the role a session has in each app, whose copies are opened, and what
 * signing out leaves on the computer.
 */
import type { AuthMeRes, LibrarySnapshot, MePerson } from '@ordo/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let me: Partial<AuthMeRes> | 'gone' = {};
const calls: string[] = [];
vi.mock('../src/lib/layout.ts', () => ({ thisIsPhone: () => false }));
vi.mock('@ordo/client', async (orig) => ({
  ...(await orig<typeof import('@ordo/client')>()),
  api: vi.fn(async (path: string) => {
    calls.push(path);
    if (me === 'gone') throw new TypeError('Failed to fetch');
    return path === '/auth/me' ? me : {};
  }),
}));
const { applyLibPatch, diffLibrary, emptyLibrary } = await import('../src/core/libraryStore.ts');
const { applyLibraryDelta, fromSnapshot } = await import('../src/lib/libraryData.ts');
const { accessTo, mayEdit, mayManage, mayOwn } = await import('../src/lib/access.ts');
const { journalPut, journalReadAll, setDraftJournalBackendForTests, setDraftScope } = await import(
  '../src/state/draftJournal.ts'
);
const s = await import('../src/state/session.ts');

const person = (o: Partial<MePerson> = {}): MePerson => ({
  id: 'maria',
  name: 'Maria',
  email: 'maria@example.org',
  decks: true,
  booth: 'none',
  admin: false,
  teams: [],
  until: new Date(Date.now() + 86_400_000).toISOString(),
  keep: true,
  ...o,
});
const res = (o: Partial<AuthMeRes>): AuthMeRes =>
  ({ role: null, setupRequired: false, version: '1', domain: '', ...o }) as AuthMeRes;

const local = new Map<string, string>();
const dropped: string[] = [];
const stored = new Map<string, unknown>();
const reload = vi.fn();
beforeEach(() => {
  local.clear();
  stored.clear();
  dropped.length = 0;
  calls.length = 0;
  reload.mockClear();
  const g = globalThis as Record<string, unknown>;
  g.localStorage = {
    getItem: (k: string) => local.get(k) ?? null,
    setItem: (k: string, v: string) => void local.set(k, v),
    removeItem: (k: string) => void local.delete(k),
  };
  g.location = { hash: '', reload };
  // As much of IndexedDB as JsonStore and deleteDatabase use.
  const later = (r: object) => queueMicrotask(() => (r as { onsuccess?: () => void }).onsuccess?.());
  g.indexedDB = {
    deleteDatabase: (name: string) => {
      dropped.push(name);
      const r = {};
      later(r);
      return r;
    },
    open: () => {
      const r = {
        result: {
          objectStoreNames: { contains: () => true },
          transaction: () => {
            const tx: { oncomplete?: () => void; objectStore: () => unknown } = {
              objectStore: () => ({ put: (v: unknown, k: string) => void stored.set(k, v) }),
            };
            queueMicrotask(() => tx.oncomplete?.());
            return tx;
          },
        },
      };
      later(r);
      return r;
    },
  };
  s.setRunning(undefined);
  s.useSession.setState({
    status: 'loading',
    me: undefined,
    offlineRole: undefined,
    offlinePerson: undefined,
  });
});
afterEach(() => {
  const g = globalThis as Record<string, unknown>;
  for (const k of ['localStorage', 'location', 'indexedDB']) delete g[k];
});

describe('the role in each app', () => {
  it('Decks is for a person who has it, whatever they may do in Booth', () => {
    expect(s.roleOf(res({ person: person() }), 'decks')).toBe('edit');
    expect(
      s.roleOf(res({ role: 'operate', person: person({ booth: 'run', decks: false }) }), 'decks'),
    ).toBeNull();
    expect(s.roleOf(res({ role: 'operate', person: person({ booth: 'run' }) }), 'decks')).toBe('edit');
  });
  it('Booth is what the hub says, and a PIN is as before in both', () => {
    expect(s.roleOf(res({ person: person() }), 'booth')).toBeNull();
    expect(s.roleOf(res({ role: 'operate', person: person({ booth: 'run' }) }), 'booth')).toBe('operate');
    for (const app of ['booth', 'decks'] as const)
      expect(s.roleOf(res({ role: 'operate' }), app)).toBe('operate');
  });
  it('copies are a person’s own in Decks, and one for all in Booth', () => {
    expect(s.scopeOf(res({ person: person() }), 'decks')).toBe('maria');
    expect(s.scopeOf(res({ person: person() }), 'booth')).toBe('');
    expect(s.scopeOf(res({ role: 'edit' }), 'decks')).toBe('');
  });
  it('the library stays on the computer only for who asked, and on the booth computer', () => {
    expect(s.keepsCopy(res({ role: 'operate' }))).toBe(true);
    expect(s.keepsCopy(res({ person: person() }))).toBe(true);
    expect(s.keepsCopy(res({ person: person({ keep: false }) }))).toBe(false);
    const boothComputer = { id: 'b', name: 'Booth', pin: true, lockAfterMin: 0 };
    expect(s.keepsCopy(res({ person: person({ keep: false }), boothComputer }))).toBe(true);
  });
});

describe('without the hub', () => {
  it('Decks opens the copy of who was signed in, until their last day', async () => {
    s.startApp('decks');
    me = res({ person: person() });
    await s.refreshSession();
    s.useSession.setState({ me: undefined });
    me = 'gone';
    await s.refreshSession();
    expect(s.useSession.getState()).toMatchObject({ status: 'offline', offlineRole: 'edit' });
    expect(s.scopeNow()).toBe('maria');
    local.set(
      'ordo.op.lastPerson',
      JSON.stringify(person({ until: new Date(Date.now() - 1000).toISOString() })),
    );
    await s.refreshSession();
    expect(s.useSession.getState().status).toBe('error');
    // Booth may be running the service: it opens.
    s.startApp('booth');
    await s.refreshSession();
    expect(s.useSession.getState().status).toBe('offline');
  });
});

describe('signing out', () => {
  const signedIn = async (app: 'booth' | 'decks', m: Partial<AuthMeRes>) => {
    s.startApp(app);
    me = res(m);
    await s.refreshSession();
  };
  it('takes a person’s library, show and drafts off the computer', async () => {
    await signedIn('decks', { person: person() });
    const stop = vi.fn(() => ({ serviceRuns: false }));
    s.setRunning({ scope: 'maria', stop });
    await s.logout();
    expect(stop).toHaveBeenCalled();
    expect([...stored.keys()].sort()).toEqual([
      'kept-decks:maria',
      'library:maria',
      'show-deck:maria',
      'show-state:maria',
    ]);
    expect([...stored.values()]).toEqual([null, null, null, null]);
    expect(dropped).toEqual(['ordo-drafts:maria']);
    expect(local.get('ordo.op.lastRole')).toBeUndefined();
    expect(local.get('ordo.op.lastPerson')).toBeUndefined();
    expect(local.get('ordo.op.forget')).toBeUndefined();
    expect(reload).toHaveBeenCalled();
  });
  it('takes Booth’s copy too, unless a service runs here or this is the booth computer', async () => {
    const m = { role: 'operate' as const, person: person({ booth: 'run' as const }) };
    await signedIn('booth', m);
    await s.logout();
    expect(dropped).toEqual(['ordo-operator', 'ordo-drafts']);
    dropped.length = 0;
    await signedIn('booth', m);
    s.setRunning({ scope: '', stop: () => ({ serviceRuns: true }) });
    await s.logout();
    await signedIn('booth', { ...m, boothComputer: { id: 'b', name: 'Booth', pin: true, lockAfterMin: 0 } });
    await s.logout();
    // A PIN, as before.
    await signedIn('booth', { role: 'operate' });
    await s.logout();
    expect(dropped).toEqual([]);
  });
  it('is finished by the next page when this one closed half way', async () => {
    const { finishForgetting } = await import('../src/state/copies.ts');
    local.set('ordo.op.forget', JSON.stringify([{ scope: 'maria', service: false }]));
    await finishForgetting();
    expect(dropped).toEqual(['ordo-drafts:maria']);
    expect(local.get('ordo.op.forget')).toBeUndefined();
  });
  it('someone else signing in over an open page starts it again, with nothing of the first person', async () => {
    await signedIn('decks', { person: person() });
    s.setRunning({ scope: 'maria', stop: () => ({ serviceRuns: false }) });
    me = res({ person: person({ id: 'ben', name: 'Ben' }) });
    await s.refreshSession();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(s.useSession.getState().me?.person?.id).toBe('maria');
  });
});

describe('drafts', () => {
  it('are kept apart for each person', async () => {
    const mem = new Map<string, Map<string, unknown>>();
    const open = (name: string) => {
      const m = mem.get(name) ?? new Map<string, unknown>();
      mem.set(name, m);
      return {
        get: async <T>(k: string) => m.get(k) as T | undefined,
        set: async (k: string, v: unknown) => void m.set(k, v),
      };
    };
    setDraftJournalBackendForTests(open('ordo-drafts'));
    const entry = (id: string) =>
      ({ kind: 'playlist', id, baseRev: 1, draft: {} as never, updatedAt: 1 }) as const;
    setDraftScope('maria', open);
    journalPut('playlist:1', entry('1'));
    // Queued and not written yet: it is Maria's, not Ben's.
    setDraftScope('ben', open);
    expect(await journalReadAll()).toEqual([]);
    journalPut('playlist:2', entry('2'));
    expect((await journalReadAll()).map((x) => x.key)).toEqual(['playlist:2']);
    setDraftScope('maria', open);
    expect((await journalReadAll()).map((x) => x.key)).toEqual(['playlist:1']);
    expect(mem.get('ordo-drafts')?.size).toBe(0);
    setDraftJournalBackendForTests();
  });
});

describe('what each item is to me', () => {
  const BEN = { id: 'ben', name: 'Ben' };
  const p = (id: string) => ({ id, title: id }) as never;
  const snap = (access?: LibrarySnapshot['access']) =>
    fromSnapshot({
      ...emptyLibrary(),
      presentations: [p('a'), p('b')],
      ...(access ? { access } : {}),
    } as never);
  it('comes with the library, follows its changes, and reaches the page as a patch', () => {
    const one = snap({
      presentations: { a: { can: 'own', mine: true }, b: { can: 'view', owner: BEN } },
      folders: {},
      media: {},
    });
    expect(mayEdit(accessTo(one, 'presentations', 'b'))).toBe(false);
    const two = applyLibraryDelta(one, [
      { kind: 'presentation', id: 'b', entity: p('b'), access: { can: 'edit', owner: BEN } },
      { kind: 'presentation', id: 'a', deleted: true },
    ]).data;
    expect(two.access?.presentations).toEqual({ b: { can: 'edit', owner: BEN } });
    expect(one.access?.presentations.a).toBeDefined();
    const patch = diffLibrary(one, two)!;
    expect(patch.access).toEqual({ presentations: { a: null, b: { can: 'edit', owner: BEN } } });
    expect(applyLibPatch(one, patch).access).toEqual(two.access);
    // Without accounts any more: every limit goes.
    const off = { ...two };
    delete off.access;
    expect(applyLibPatch(two, diffLibrary(two, off)!).access).toBeUndefined();
  });
  it('a hub without accounts sends none, and everyone may do everything', () => {
    const lib = snap();
    expect(lib.access).toBeUndefined();
    expect(mayOwn(accessTo(lib, 'presentations', 'a'))).toBe(true);
  });
  it('a deck just made here is mine until the hub says so; a team’s is archived by its people, not by who may edit it', () => {
    const lib = snap({ presentations: {}, folders: {}, media: {} });
    expect(accessTo(lib, 'presentations', 'new')).toMatchObject({ can: 'own', mine: true });
    expect(mayManage({ can: 'team' })).toBe(true);
    expect(mayManage({ can: 'team', owner: { id: 'team:y', name: 'Youth' } })).toBe(true);
    expect(mayManage({ can: 'edit' })).toBe(false);
    expect(mayManage({ can: 'edit', owner: BEN })).toBe(false);
  });
});
