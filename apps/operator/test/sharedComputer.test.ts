/**
 * What stays on a computer several people use (design/34 §3.3, state/session.ts, state/copies.ts): the other tabs of who
 * signs out, a sign-in that ended by itself, a show and its window, the tick of the person before.
 */
import type { AuthMeRes, MePerson } from '@ordo/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Answer = Partial<AuthMeRes> | 'away' | 'broken';
let answer: Answer = {};
vi.mock('../src/lib/layout.ts', () => ({ thisIsPhone: () => false }));
vi.mock('@ordo/client', async (orig) => {
  const real = await orig<typeof import('@ordo/client')>();
  return {
    ...real,
    api: vi.fn(async (path: string) => {
      if (answer === 'away') throw new TypeError('Failed to fetch');
      if (answer === 'broken') throw new real.ApiFailure(503, 'busy', 'busy');
      return path === '/auth/me' ? answer : {};
    }),
  };
});

const { appHeaders } = await import('@ordo/client');
const { HEADER_PERSON, NOBODY } = await import('@ordo/protocol');
const { finishForgetting, forgetShow } = await import('../src/state/copies.ts');
const { keepChoice, rememberKeep } = await import('../src/views/auth/arrival.ts');
const s = await import('../src/state/session.ts');

/** The databases of this browser, as much of them as JsonStore and copies.ts use. */
const dbs = new Map<string, Map<string, unknown>>();
function fakeIndexedDb() {
  const done = (r: object, result?: unknown) => {
    queueMicrotask(() => {
      Object.assign(r, { result });
      (r as { onsuccess?: () => void }).onsuccess?.();
    });
    return r;
  };
  const kvOf = (name: string) => {
    const m = dbs.get(name) ?? new Map<string, unknown>();
    dbs.set(name, m);
    return m;
  };
  return {
    databases: async () => [...dbs.keys()].map((name) => ({ name, version: 1 })),
    deleteDatabase: (name: string) => {
      dbs.delete(name);
      return done({});
    },
    open: (name: string) =>
      done(
        {},
        {
          objectStoreNames: { contains: () => true },
          close: () => {},
          transaction: () => {
            const m = kvOf(name);
            const tx: { oncomplete?: () => void; objectStore: () => unknown } = {
              objectStore: () => ({
                put: (v: unknown, k: string) => void m.set(k, v),
                get: (k: string) => done({}, m.get(k)),
                delete: (k: string) => void m.delete(k),
                getAllKeys: () => done({}, [...m.keys()]),
              }),
            };
            setTimeout(() => tx.oncomplete?.(), 1);
            return tx;
          },
        },
      ),
  };
}
const web = () => {
  const m = new Map<string, string>();
  return {
    m,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
};
let local = web();
let session = web();
let win: EventTarget;
let reload: ReturnType<typeof vi.fn>;

const MARIA: MePerson = {
  id: 'maria',
  name: 'Maria',
  email: 'maria@example.org',
  decks: true,
  booth: 'none',
  admin: false,
  teams: [],
  until: new Date(Date.now() + 86_400_000).toISOString(),
  keep: true,
};
const BEN: MePerson = { ...MARIA, id: 'ben', name: 'Ben', email: 'ben@example.org' };
const res = (o: Partial<AuthMeRes> = {}): AuthMeRes =>
  ({
    role: null,
    setupRequired: false,
    version: '1',
    domain: '',
    accounts: { google: true, pinHere: false },
    ...o,
  }) as AuthMeRes;

/** What a page of theirs has written. */
function written(id: string) {
  const core = dbs.get('ordo-operator') ?? new Map();
  for (const k of ['library', 'show-deck', 'show-state']) core.set(`${k}:${id}`, `${id}'s secret`);
  dbs.set('ordo-operator', core);
  dbs.set(`ordo-drafts:${id}`, new Map([['pres:1', `${id}'s draft`]]));
}
const has = (words: string) => JSON.stringify([...dbs].map(([n, m]) => [n, [...m]])).includes(words);
/** A page load: nothing runs, and nothing is known but what is stored. */
function newPage() {
  s.setRunning(undefined);
  s.setShowEnd(undefined);
  s.useSession.setState({
    status: 'loading',
    me: undefined,
    ended: undefined,
    offlineRole: undefined,
    offlinePerson: undefined,
  });
}
async function opens(a: Answer) {
  answer = a;
  await s.refreshSession();
  await new Promise((r) => setTimeout(r, 60));
}
const says = () => s.useSession.getState();
const settled = async (what: () => void) => vi.waitFor(what, { timeout: 4000 });

beforeEach(() => {
  dbs.clear();
  local = web();
  session = web();
  win = new EventTarget();
  reload = vi.fn();
  vi.stubGlobal('localStorage', local);
  vi.stubGlobal('sessionStorage', session);
  vi.stubGlobal('indexedDB', fakeIndexedDb());
  vi.stubGlobal('location', { hash: '', hostname: 'localhost', reload });
  s.startApp('decks');
  newPage();
});
afterEach(() => vi.unstubAllGlobals());

describe('the other tabs of who signs out', () => {
  /** This page is another tab: the event a browser sends it when `key` changes. */
  const elsewhere = (key: string, value: unknown) => {
    if (value === undefined) local.removeItem(key);
    else local.setItem(key, JSON.stringify(value));
    win.dispatchEvent(Object.assign(new Event('storage'), { key }));
  };
  let stop: ReturnType<typeof vi.fn>;
  let off: () => void;
  beforeEach(async () => {
    vi.stubGlobal('window', win);
    vi.stubGlobal(
      'document',
      Object.assign(new EventTarget(), { visibilityState: 'visible', documentElement: { style: {} } }),
    );
    off = s.watchOtherTabs();
    await opens(res({ person: MARIA }));
    written('maria');
    stop = vi.fn(() => ({ serviceRuns: false }));
    s.setRunning({ scope: 'maria', stop });
  });
  afterEach(() => off());

  it('leave their pages at once: the show ends, the core stops, and nothing of hers stays', async () => {
    const order: string[] = [];
    stop.mockImplementation(() => {
      order.push('core');
      return { serviceRuns: false };
    });
    s.setShowEnd(async () => void order.push('show'));
    elsewhere('ordo.op.lastPerson', undefined);
    elsewhere('ordo.op.signedOut', { scope: 'maria', at: Date.now() });
    expect(document.documentElement.style.visibility).toBe('hidden');
    await settled(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(order).toEqual(['show', 'core']);
    expect(has('maria')).toBe(true); // the empty keys
    expect(has("maria's")).toBe(false);
  });
  it('a tab that slept looks when it is back', async () => {
    local.removeItem('ordo.op.lastPerson');
    local.setItem('ordo.op.signedOut', JSON.stringify({ scope: 'maria', at: Date.now() }));
    win.dispatchEvent(new Event('pageshow'));
    await settled(() => expect(reload).toHaveBeenCalled());
  });
  it('stay when somebody else signed out, or she did before this page opened', async () => {
    elsewhere('ordo.op.signedOut', { scope: 'ben', at: Date.now() });
    elsewhere('ordo.op.signedOut', { scope: 'maria', at: Date.now() - 60_000 });
    await new Promise((r) => setTimeout(r, 50));
    expect(stop).not.toHaveBeenCalled();
  });
  it('keep her copies when she has signed in again meanwhile', async () => {
    elsewhere('ordo.op.signedOut', { scope: 'maria', at: Date.now() });
    await settled(() => expect(reload).toHaveBeenCalled());
    expect(has("maria's secret")).toBe(true);
  });
  it('ask who is here when somebody else signs in, and leave the page to them', async () => {
    answer = res({ person: BEN });
    elsewhere('ordo.op.lastPerson', { id: 'ben', name: 'Ben', until: BEN.until });
    await settled(() => expect(reload).toHaveBeenCalled());
    expect(stop).toHaveBeenCalled();
    expect(says().me?.person?.id).toBe('maria');
    expect(has("maria's")).toBe(false);
  });
  it('signing out tells them', async () => {
    await s.logout();
    expect(JSON.parse(local.getItem('ordo.op.signedOut')!)).toMatchObject({ scope: 'maria' });
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe('a sign-in that ended by itself', () => {
  beforeEach(async () => {
    await opens(res({ person: MARIA }));
    written('maria');
    newPage();
  });
  it('once the hub has said so nothing opens without it, and the library is gone; the draft waits', async () => {
    await opens(res());
    expect(says().ended?.name).toBe('Maria');
    expect(has("maria's secret")).toBe(false);
    expect(has("maria's draft")).toBe(true);
    newPage();
    await opens('away');
    expect(says().status).toBe('error');
    expect(says().offlinePerson).toBeUndefined();
  });
  it('a hub that is away or broken has said nothing', async () => {
    for (const a of ['broken', 'away'] as const) {
      await opens(a);
      expect(has("maria's secret")).toBe(true);
      newPage();
    }
    await opens('away');
    expect(says().offlinePerson?.id).toBe('maria');
  });
  it('she signs in again: her draft is there, and her copy opens without the hub', async () => {
    await opens(res());
    newPage();
    await opens(res({ person: MARIA }));
    expect(has("maria's draft")).toBe(true);
    newPage();
    await opens('away');
    expect(says().offlinePerson?.id).toBe('maria');
  });
  it('somebody else signs in: nothing of hers is left', async () => {
    await opens(res());
    newPage();
    await opens(res({ person: BEN }));
    expect(has("maria's")).toBe(false);
    expect(local.getItem('ordo.op.ended')).toBeNull();
  });
  it('the same when the hub was never asked in between, and for a person without Decks', async () => {
    await opens(res({ person: { ...BEN, decks: false } }));
    expect(has("maria's")).toBe(false);
  });
  it('a draft waits two weeks, and still nothing opens after that', async () => {
    await opens(res());
    await finishForgetting();
    expect(has("maria's draft")).toBe(true);
    const [w] = JSON.parse(local.getItem('ordo.op.ended')!);
    local.setItem('ordo.op.ended', JSON.stringify([{ ...w, at: w.at - 15 * 86_400_000 }]));
    await finishForgetting();
    expect(has("maria's")).toBe(false);
    newPage();
    await opens('away');
    expect(says().status).toBe('error');
  });
  it('with a page of hers still open its core forgets the library itself, and the next page does', async () => {
    s.setRunning({ scope: 'maria', stop: () => ({ serviceRuns: false }) });
    await opens(res());
    expect(has("maria's secret")).toBe(true); // services/controller.ts tells the core
    newPage();
    await opens(res());
    expect(has("maria's secret")).toBe(false);
  });
  it('a show whose window is open stays hers until somebody else is here', async () => {
    session.setItem('ordo.show', JSON.stringify({ id: 'show-1', deckId: 'd', scope: 'maria' }));
    await opens(res());
    const core = dbs.get('ordo-operator')!;
    expect(core.get('library:maria')).toBeNull();
    expect(core.get('show-deck:maria')).toBe("maria's secret");
    newPage();
    await opens(res({ person: BEN }));
    expect(has("maria's")).toBe(false);
  });
  it('Decks asks for her on the booth computer too, not for its PIN; Booth does not', async () => {
    const boothComputer = { id: 'b', name: 'Front desk', pin: true, lockAfterMin: 0 };
    await opens(res({ boothComputer }));
    expect(says().ended?.name).toBe('Maria');
    s.startApp('booth');
    newPage();
    await opens(res({ boothComputer }));
    expect(says().ended).toBeUndefined();
  });
  it('in Booth her copy stays: it may be what runs the service', async () => {
    s.startApp('booth');
    await opens(res());
    expect(has("maria's secret")).toBe(true);
    expect(local.getItem('ordo.op.ended')).toBeNull();
    newPage();
    await opens('away');
    expect(says().offlineRole).toBe('edit');
  });
});

describe('what the window of a show kept', () => {
  it('goes with its show; that of another show, and a screen of the service, stay', async () => {
    const kept = ['state:show-1', 'config:show-1', 'state:show-12', 'state:main'];
    dbs.set('ordo-output', new Map(kept.map((k) => [k, 'a slide'])));
    await forgetShow('show-1');
    expect([...dbs.get('ordo-output')!.keys()]).toEqual(['state:show-12', 'state:main']);
  });
});

describe('signing out', () => {
  it('of Decks takes her copies on the booth computer too, which are kept there for Booth alone', async () => {
    const boothComputer = { id: 'b', name: 'Front desk', pin: true, lockAfterMin: 0 };
    const me = res({ person: { ...MARIA, keep: false }, boothComputer });
    expect(s.keepsCopy(me)).toBe(false);
    await opens(me);
    written('maria');
    await s.logout();
    expect(has("maria's")).toBe(false);
  });
  it('ends the show first, and what its window kept goes', async () => {
    await opens(res({ person: MARIA }));
    written('maria');
    dbs.set(
      'ordo-output',
      new Map([
        ['config:show-1', "maria's"],
        ['copy:show-1:c1:p:d', "maria's"],
        ['config:audience', 'the service'],
      ]),
    );
    const end = vi.fn(async () => expect(has("maria's")).toBe(true));
    s.setShowEnd(end);
    await s.logout();
    expect(end).toHaveBeenCalledTimes(1);
    expect(has("maria's")).toBe(false);
    expect([...dbs.get('ordo-output')!.keys()]).toEqual(['config:audience']);
  });
  it('where Decks has a host name of its own the files of shows go as well', async () => {
    const gone: string[] = [];
    vi.stubGlobal('location', { hash: '', hostname: 'decks.example.org', reload });
    vi.stubGlobal('caches', { delete: async (n: string) => void gone.push(n) });
    vi.stubGlobal('navigator', {
      storage: { getDirectory: async () => ({ removeEntry: async (n: string) => void gone.push(n) }) },
    });
    await opens(res({ person: MARIA }));
    dbs.set('ordo-output', new Map([['config:show-1', "maria's"]]));
    await s.logout();
    expect(gone.sort()).toEqual(['ordo-cache', 'ordo-files', 'ordo-thumbs']);
    expect(dbs.has('ordo-output')).toBe(false);
  });
});

describe('"Keep me signed in"', () => {
  it('is what was chosen until somebody is signed in, and off for the next person', async () => {
    rememberKeep(true);
    await opens(res());
    expect(keepChoice()).toBe(true);
    await opens(res({ person: MARIA }));
    expect(keepChoice()).toBeUndefined();
    rememberKeep(true);
    await s.logout();
    expect(keepChoice()).toBeUndefined();
  });
});

describe('what a page says of itself to the hub', () => {
  it('whose it is in Decks, also without the hub; nothing in Booth', async () => {
    await opens(res({ person: MARIA }));
    expect(appHeaders()[HEADER_PERSON]).toBe('maria');
    await opens(res());
    expect(appHeaders()[HEADER_PERSON]).toBe('maria');
    await opens(res({ role: 'edit' }));
    expect(appHeaders()[HEADER_PERSON]).toBe(NOBODY);
    s.startApp('booth');
    await opens(res({ role: 'operate', person: { ...MARIA, booth: 'run' } }));
    expect(appHeaders()[HEADER_PERSON]).toBeUndefined();
  });
});
