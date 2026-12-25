/**
 * Signing out with a hub that is up, away or silent, and the other tabs of the browser (state/session.ts `logout`,
 * `watchOtherTabs`; design/33 §3.3, §3.4): what the next page and the other tabs need is written down before anything is
 * waited for, and nobody waits long for a hub that says nothing.
 */
import type { AuthMeRes, MePerson } from '@ordo/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeChannels, fakeIndexedDb, fakeLocks, web } from './fakeBrowser.ts';

vi.mock('../src/lib/layout.ts', () => ({ thisIsPhone: () => false }));

type Session = typeof import('../src/state/session.ts');
type Copies = typeof import('../src/state/copies.ts');
type Journal = typeof import('../src/state/draftJournal.ts');

const MARIA: MePerson = {
  id: 'maria',
  name: 'Maria',
  email: 'maria@example.org',
  decks: true,
  booth: 'run',
  admin: false,
  teams: [],
  until: new Date(Date.now() + 86_400_000).toISOString(),
  keep: true,
};
const BOOTH_PC = { id: 'b1', name: 'Booth PC', pin: true, lockAfterMin: 0 };
const res = (o: Partial<AuthMeRes> = {}): AuthMeRes =>
  ({
    role: null,
    setupRequired: false,
    version: '1',
    domain: '',
    accounts: { google: true, pinHere: true },
    ...o,
  }) as AuthMeRes;

const dbs = new Map<string, Map<string, unknown>>();
let local = web();
let reload: ReturnType<typeof vi.fn>;
/** The hub: whether it answers, whose session the browser's cookie is, and what it was asked. */
let hub: 'up' | 'silent' | 'dead' | 'busy';
let me: Partial<AuthMeRes>;
let nobody: Partial<AuthMeRes>;
let asked: string[];
let givenUp: number;

const SIGN_OUT = 'ordo.op.signOut';
const PENDING = 'ordo.op.forget';
const LAST_PERSON = 'ordo.op.lastPerson';
const LAST_ROLE = 'ordo.op.lastRole';
const wait = (ms = 60) => vi.advanceTimersByTimeAsync(ms);
const has = (words: string) => JSON.stringify([...dbs].map(([n, m]) => [n, [...m]])).includes(words);

/** A tab: modules of its own, and what tabs share is the browser's. */
async function tab(app: 'booth' | 'decks'): Promise<Session & { copies: Copies; journal: Journal }> {
  vi.resetModules();
  const session = await import('../src/state/session.ts');
  session.startApp(app);
  return {
    ...session,
    copies: await import('../src/state/copies.ts'),
    journal: await import('../src/state/draftJournal.ts'),
  };
}
/** Opens a page in it as main.tsx does, with a core that runs. */
async function opens(app: 'booth' | 'decks', service = false) {
  const t = await tab(app);
  await Promise.all([t.copies.finishForgetting(), wait()]);
  await Promise.all([t.refreshSession(), wait()]);
  const stop = vi.fn(() => ({ serviceRuns: service }));
  t.setRunning({ scope: t.scopeNow(), serviceRuns: () => service, stop });
  const gone = t.watchOtherTabs();
  return { ...t, stop, gone, serviceEnds: () => (service = false) };
}
/** What the pages have written: Maria's decks and draft in Decks, the service in Booth. */
function written() {
  dbs.set(
    'ordo-operator',
    new Map([
      ['library:maria', 'her decks'],
      ['core', 'the service'],
      ['library', 'the decks of Booth'],
    ]),
  );
  dbs.set('ordo-drafts:maria', new Map([['pres:1', 'her draft']]));
}

beforeEach(() => {
  vi.useFakeTimers({ now: Date.now() });
  dbs.clear();
  local = web();
  reload = vi.fn();
  hub = 'up';
  nobody = {};
  asked = [];
  givenUp = 0;
  vi.stubGlobal('localStorage', local);
  vi.stubGlobal('sessionStorage', web());
  vi.stubGlobal('indexedDB', fakeIndexedDb(dbs));
  vi.stubGlobal('location', { hash: '', hostname: 'localhost', reload });
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal(
    'document',
    Object.assign(new EventTarget(), { visibilityState: 'visible', documentElement: { style: {} } }),
  );
  vi.stubGlobal('navigator', { locks: fakeLocks() });
  vi.stubGlobal('BroadcastChannel', fakeChannels());
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    asked.push(url.replace('/api/v1/auth', ''));
    if (hub === 'dead') return Promise.reject(new TypeError('Failed to fetch'));
    if (hub === 'busy') return Promise.resolve(new Response(null, { status: 429 }));
    if (hub === 'silent')
      return new Promise((_, no) =>
        init?.signal?.addEventListener('abort', () => {
          givenUp++;
          no(new DOMException('Aborted', 'AbortError'));
        }),
      );
    if (!url.endsWith('/auth/logout')) return Promise.resolve(Response.json(res(me)));
    me = nobody;
    return Promise.resolve(new Response(null, { status: 204 }));
  });
  written();
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('signing out while the hub says nothing', () => {
  beforeEach(() => {
    me = { person: MARIA };
  });

  it('waits five seconds and no longer, and the page says so meanwhile', async () => {
    const t = await opens('decks');
    hub = 'silent';
    void t.logout();
    expect(t.useSession.getState().signingOut).toBe(true);
    await wait(4900);
    expect(reload).not.toHaveBeenCalled();
    await wait(1000);
    expect(reload).toHaveBeenCalledOnce();
    // Not to be answered later, when somebody else has signed in.
    expect(givenUp).toBe(1);
    expect(has('her d')).toBe(false);
  });

  it('the next page is nobody’s: the hub hears of it before it is asked who is here', async () => {
    const t = await opens('decks');
    hub = 'silent';
    void t.logout();
    // Also when it is loaded again before the five seconds are over.
    expect(local.getItem(SIGN_OUT)).toBe('1');
    expect(local.getItem(LAST_PERSON)).toBeNull();
    asked = [];
    const next = await tab('decks');
    void next.refreshSession();
    await wait(6000);
    expect(asked).toEqual(['/logout']);
    expect(next.useSession.getState().status).toBe('error');
    expect(next.useSession.getState().me).toBeUndefined();
    hub = 'up';
    asked = [];
    await Promise.all([next.refreshSession(), wait()]);
    expect(asked).toEqual(['/logout', '/me']);
    expect(next.useSession.getState().me?.person).toBeUndefined();
    expect(local.getItem(SIGN_OUT)).toBeNull();
  });

  it('a hub that has heard leaves no mark; one that is busy has not', async () => {
    await Promise.all([(await opens('decks')).logout(), wait(500)]);
    expect(local.getItem(SIGN_OUT)).toBeNull();
    me = { person: MARIA };
    const t = await opens('decks');
    hub = 'busy';
    await Promise.all([t.logout(), wait(500)]);
    expect(local.getItem(SIGN_OUT)).toBe('1');
  });

  it('an answer that was on its way when somebody signed out is not believed', async () => {
    const t = await opens('decks');
    // Another tab does it while this one asks.
    const asks = t.refreshSession();
    local.setItem(SIGN_OUT, '1');
    await Promise.all([asks, wait()]);
    expect(t.useSession.getState().me?.person).toBeUndefined();
    expect(asked.slice(-3)).toEqual(['/me', '/logout', '/me']);
  });

  it('a hub without accounts is waited for as before, and nothing is owed to it', async () => {
    me = { role: 'operate', accounts: undefined };
    const t = await opens('booth');
    hub = 'silent';
    void t.logout();
    await wait(120_000);
    expect(reload).not.toHaveBeenCalled();
    expect(local.getItem(SIGN_OUT)).toBeNull();
    expect(local.getItem(LAST_ROLE)).toBe('operate');
    expect(t.useSession.getState().signingOut).toBeUndefined();
  });
});

describe('a page that is closed while it signs out', () => {
  it('has written down what to forget: the next one does it', async () => {
    me = { person: MARIA };
    const t = await opens('decks');
    void t.logout();
    expect(JSON.parse(local.getItem(PENDING)!)).toEqual([{ scope: 'maria', service: false }]);
    expect(has('her draft')).toBe(true);
    const next = await tab('decks');
    await Promise.all([next.copies.finishForgetting(), wait()]);
    expect(has('her d')).toBe(false);
    expect(local.getItem(PENDING)).toBeNull();
  });

  it('the same when somebody else has signed in over it', async () => {
    me = { person: MARIA };
    const t = await opens('decks');
    // The show takes its time to close, and the page does not come back.
    t.setShowEnd(() => new Promise(() => undefined));
    me = { person: { ...MARIA, id: 'ben', name: 'Ben' } };
    const written: string[] = [];
    vi.stubGlobal('localStorage', {
      ...local,
      setItem: (k: string, v: string) => {
        written.push(k);
        local.setItem(k, v);
      },
    });
    void t.refreshSession();
    await wait(100);
    // While it still says whose it was.
    expect(written.indexOf(PENDING)).toBeLessThan(written.indexOf(LAST_PERSON));
    expect(written).toContain(PENDING);
    expect(JSON.parse(local.getItem(LAST_PERSON)!).id).toBe('ben');
    expect(JSON.parse(local.getItem(PENDING)!)).toEqual([{ scope: 'maria', service: false }]);
  });

  it('and nothing goes of whoever has signed in again before it was done', async () => {
    me = { role: 'operate', person: MARIA };
    const t = await opens('booth');
    hub = 'silent';
    void t.logout();
    expect(JSON.parse(local.getItem(PENDING)!)).toEqual([{ scope: '', service: true }]);
    hub = 'up';
    nobody = { role: 'operate', person: MARIA };
    const next = await tab('booth');
    await Promise.all([next.refreshSession(), wait()]);
    expect(local.getItem(PENDING)).toBeNull();
  });
});

describe('the other tabs, when the browser stores nothing', () => {
  it('hear of it all the same, and what is on the computer goes', async () => {
    me = { person: MARIA };
    const one = await opens('decks');
    const two = await opens('decks');
    vi.stubGlobal('localStorage', {
      ...local,
      setItem: () => {
        throw new DOMException('full', 'QuotaExceededError');
      },
    });
    await Promise.all([one.logout(), wait(1000)]);
    expect(two.stop).toHaveBeenCalledOnce();
    expect(reload).toHaveBeenCalledTimes(2);
    expect(has('her d')).toBe(false);
  });
});

describe('signing out of Booth on a computer that is not the booth computer', () => {
  beforeEach(() => {
    me = { role: 'operate', person: MARIA };
  });
  const booths = async (service: boolean) => [await opens('booth'), await opens('booth', service)] as const;

  it('takes the other tabs along: their core is stopped before the copy goes', async () => {
    const [one, two] = await booths(false);
    // A core that runs would write its copy again.
    two.stop.mockImplementation(() => {
      expect(has('the service')).toBe(true);
      return { serviceRuns: false };
    });
    await Promise.all([one.logout(), wait(1000)]);
    expect(one.stop).toHaveBeenCalledOnce();
    expect(two.stop).toHaveBeenCalledOnce();
    expect(reload).toHaveBeenCalledTimes(2);
    expect(has('the service')).toBe(false);
  });

  it('but not the one that runs the service, which keeps the copies until it has ended', async () => {
    const [one, two] = await booths(true);
    await Promise.all([one.logout(), wait(1000)]);
    expect(reload).toHaveBeenCalledOnce();
    expect(two.stop).not.toHaveBeenCalled();
    expect(has('the service')).toBe(true);
    expect(local.getItem(PENDING)).toBeNull();
  });

  it('and once the service has ended the copies go, when nobody has signed in', async () => {
    const [one, two] = await booths(true);
    await Promise.all([one.logout(), wait(1000)]);
    // The tab with the service is closed.
    two.gone();
    const next = await tab('booth');
    await Promise.all([next.refreshSession(), wait(2000)]);
    expect(has('the service')).toBe(false);
  });

  it('nor one whose service has ended meanwhile, when somebody has signed in again', async () => {
    const [one, two] = await booths(true);
    await Promise.all([one.logout(), wait(1000)]);
    me = { role: 'operate', person: MARIA };
    await Promise.all([two.refreshSession(), wait()]);
    two.serviceEnds();
    window.dispatchEvent(new Event('pageshow'));
    await wait(1000);
    expect(two.stop).not.toHaveBeenCalled();
  });

  it('nor those of Decks, under one address', async () => {
    const decks = await opens('decks');
    const booth = await opens('booth');
    await Promise.all([booth.logout(), wait(1000)]);
    expect(decks.stop).not.toHaveBeenCalled();
    expect(has('her draft')).toBe(true);
  });

  it('while a service runs in one of them, a tab that has none leaves too, and deletes nothing', async () => {
    const [one, two] = await booths(true);
    const three = await opens('booth');
    await Promise.all([one.logout(), wait(1000)]);
    expect(three.stop).toHaveBeenCalledOnce();
    expect(two.stop).not.toHaveBeenCalled();
    expect(has('the service')).toBe(true);
  });

  for (const state of ['up', 'dead'] as const)
    it(`with a PIN they leave as well, with the hub ${state}, and what this computer keeps stays`, async () => {
      me = { role: 'operate' };
      const [one, two] = await booths(false);
      hub = state;
      await Promise.all([one.logout(), wait(1000)]);
      expect(two.stop).toHaveBeenCalledOnce();
      expect(reload).toHaveBeenCalledTimes(2);
      expect(has('the service')).toBe(true);
      expect(local.getItem(PENDING)).toBeNull();
    });

  it('what was being typed with a PIN waits for the next one', async () => {
    me = { role: 'operate' };
    const [one, two] = await booths(false);
    const draft = { id: 'p', name: 'Typed just now' } as never;
    two.journal.journalPut('playlist:p', {
      kind: 'playlist',
      id: 'p',
      baseRev: 1,
      draft,
      updatedAt: Date.now(),
    });
    // The other one waits for the hub, so it is this tab that goes first.
    hub = 'silent';
    const kept: boolean[] = [];
    reload.mockImplementation(() => void kept.push(has('Typed just now')));
    void one.logout();
    await wait(300);
    expect(two.stop).toHaveBeenCalledOnce();
    expect(kept).toEqual([true]);
  });

  it('on a hub without accounts all is as before: the hub says it to the others', async () => {
    me = { role: 'operate', accounts: undefined };
    const [one, two] = await booths(false);
    await Promise.all([one.logout(), wait(1000)]);
    expect(two.stop).not.toHaveBeenCalled();
    expect(reload).toHaveBeenCalledOnce();
  });
});

describe('the booth computer without the hub', () => {
  const pc = { boothComputer: BOOTH_PC };
  /** Something runs on it with this sign-in; `note` of services/lock.ts writes down what computer it is. */
  const used = async (o: Partial<AuthMeRes>) => {
    me = { ...pc, ...o };
    nobody = pc;
    const t = await opens('booth');
    local.setItem('ordo.op.boothComputer', BOOTH_PC.name);
    return t;
  };

  it('signed out it is as when it was locked: nobody’s, and it opens to run the service', async () => {
    const t = await used({ role: 'edit', person: MARIA });
    hub = 'dead';
    await Promise.all([t.logout(), wait(1000)]);
    expect(has('the service')).toBe(true);
    expect(local.getItem('ordo.op.locked')).toBe('1');
    expect(local.getItem(LAST_ROLE)).toBeNull();
    const next = await opens('booth');
    // It does not open by itself: App.tsx shows the sign-in, with "Open without the PIN".
    expect(next.useSession.getState()).toMatchObject({ status: 'error', error: next.HUB_UNREACHABLE });
    expect(next.isBooth(next.useSession.getState())).toBe(true);
    next.startWithoutHub();
    expect(next.roleNow(next.useSession.getState())).toBe('operate');
    expect(next.useSession.getState().offlinePerson).toBeUndefined();
    // And goes on by itself after a reload in the middle of it.
    const again = await opens('booth');
    expect(again.useSession.getState()).toMatchObject({ status: 'offline', offlineRole: 'operate' });
    expect(has('the service')).toBe(true);
  });

  it('opens to run the service, whatever PIN was typed last', async () => {
    await used({ role: 'edit' });
    hub = 'dead';
    const next = await opens('booth');
    expect(next.useSession.getState()).toMatchObject({ status: 'offline', offlineRole: 'operate' });
  });

  it('any other computer opens as what was signed in', async () => {
    me = { role: 'edit' };
    await opens('booth');
    hub = 'dead';
    const next = await opens('booth');
    expect(next.useSession.getState()).toMatchObject({ status: 'offline', offlineRole: 'edit' });
    // Signed out, nobody opens it.
    me = { role: 'operate', person: MARIA };
    hub = 'up';
    const t = await opens('booth');
    hub = 'dead';
    await Promise.all([t.logout(), wait(1000)]);
    const after = await opens('booth');
    expect(after.useSession.getState().status).toBe('error');
    expect(after.isBooth(after.useSession.getState())).toBe(false);
  });

  it('a hub that says nothing at all is as good as away', async () => {
    await used({ role: 'operate' });
    hub = 'silent';
    const next = await tab('booth');
    void next.refreshSession();
    await wait(11_000);
    expect(next.useSession.getState()).toMatchObject({ status: 'offline', offlineRole: 'operate' });
  });
});
