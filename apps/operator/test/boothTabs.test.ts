/**
 * The booth computer with Booth open in more than one tab (services/lock.ts): they share one sign-in, so Lock and Sign
 * out in one of them cover all, whether the hub is there to say so or not, and the PIN opens all again.
 */
import type { AuthMeRes } from '@ordo/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeChannels, fakeIndexedDb, fakeLocks, web } from './fakeBrowser.ts';

vi.mock('../src/lib/layout.ts', () => ({ thisIsPhone: () => false }));
vi.mock('../src/components/Confirm.tsx', () => ({ confirmDialog: vi.fn() }));

const OWED = 'ordo.op.lockOwed';
const LOCKED = 'ordo.op.locked';
let local = web();
let hub: 'up' | 'dead';
let role: 'operate' | null;
let asked: string[];
const logouts = () => asked.filter((a) => a === '/logout').length;
const wait = (ms = 60) => vi.advanceTimersByTimeAsync(ms);

/** A tab with Booth open and signed in, with modules and a window of its own. */
async function tab() {
  vi.resetModules();
  const win = new EventTarget();
  vi.stubGlobal('window', win);
  const session = await import('../src/state/session.ts');
  const lock = await import('../src/services/lock.ts');
  const { useLive } = await import('../src/state/live.ts');
  session.startApp('booth');
  useLive.setState({ stateKnown: true, hubConnected: true, authority: 'hub' });
  await Promise.all([session.refreshSession(), wait()]);
  const close = lock.resumeLock();
  session.watchOtherTabs();
  return {
    ...session,
    ...lock,
    useLive,
    close,
    covered: () => lock.useLock.getState().locking || session.roleNow(session.useSession.getState()) === null,
    /** What the browser sends the other tabs when `key` was written. */
    stores: (key: string) => win.dispatchEvent(Object.assign(new Event('storage'), { key })),
  };
}
type Tab = Awaited<ReturnType<typeof tab>>;
let one: Tab;
let two: Tab;

beforeEach(async () => {
  vi.useFakeTimers({ now: Date.now() });
  local = web();
  hub = 'up';
  role = 'operate';
  asked = [];
  vi.stubGlobal('localStorage', local);
  vi.stubGlobal('sessionStorage', web());
  vi.stubGlobal('indexedDB', fakeIndexedDb(new Map()));
  vi.stubGlobal('location', { hash: '', hostname: 'localhost', reload: vi.fn() });
  vi.stubGlobal(
    'document',
    Object.assign(new EventTarget(), { visibilityState: 'visible', documentElement: { style: {} } }),
  );
  vi.stubGlobal('navigator', { locks: fakeLocks() });
  vi.stubGlobal('BroadcastChannel', fakeChannels());
  vi.stubGlobal('fetch', async (url: string) => {
    if (hub === 'dead') throw new TypeError('Failed to fetch');
    asked.push(url.replace('/api/v1/auth', ''));
    if (url.endsWith('/auth/logout')) {
      role = null;
      return new Response(null, { status: 204 });
    }
    return Response.json({
      role,
      setupRequired: false,
      version: '1',
      domain: '',
      accounts: { google: true, pinHere: true },
      boothComputer: { id: 'b1', name: 'Booth PC', pin: true, lockAfterMin: 0 },
    } as AuthMeRes);
  });
  one = await tab();
  two = await tab();
  asked = [];
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Lock in one tab', () => {
  it('covers the other at once, and the hub is told once', async () => {
    void one.lockNow();
    await wait(1);
    expect([one.covered(), two.covered()]).toEqual([true, true]);
    await wait(2000);
    expect(logouts()).toBe(1);
    for (const t of [one, two]) {
      expect(t.useLock.getState().locking).toBe(false);
      expect(t.useSession.getState().me?.role).toBeNull();
      expect(t.lockedHere()).toBe(true);
    }
  });

  it('without the hub too; both are signed out when it is back', async () => {
    hub = 'dead';
    void one.lockNow();
    await wait(60_000);
    expect(two.useLock.getState().locking).toBe(true);
    hub = 'up';
    await wait(4000);
    expect(two.useLock.getState().locking).toBe(false);
    expect([one.covered(), two.covered()]).toEqual([true, true]);
  });

  it('without a channel between tabs by what it writes down', async () => {
    vi.stubGlobal('BroadcastChannel', undefined);
    one = await tab();
    two = await tab();
    void one.lockNow();
    await wait(1);
    // The hub was quick: the first is taken back already.
    two.stores(OWED);
    two.stores(LOCKED);
    expect(two.covered()).toBe(true);
  });

  it('and closed before the hub has heard: the other one tells it', async () => {
    // What a tab that is closed at once has done.
    local.setItem(OWED, '1');
    local.setItem(LOCKED, '1');
    two.stores(LOCKED);
    expect(two.covered()).toBe(true);
    await wait(12_000);
    expect(logouts()).toBe(1);
    expect(two.useLock.getState().locking).toBe(false);
    expect(two.useSession.getState().me?.role).toBeNull();
  });

  it('is over with the PIN in one of them', async () => {
    void one.lockNow();
    await wait(2000);
    role = 'operate';
    await Promise.all([one.refreshSession(), wait()]);
    expect(local.getItem(LOCKED)).toBeNull();
    expect(two.covered()).toBe(true);
    two.stores(LOCKED);
    await wait();
    expect(two.covered()).toBe(false);
    expect(logouts()).toBe(1);
  });

  it('leaves the keys of a tab that runs the service without the hub', async () => {
    two.useLive.setState({ authority: 'fallback' });
    void one.lockNow();
    await wait(1);
    expect(two.useLock.getState().locking).toBe(false);
    expect(one.covered()).toBe(true);
  });

  it('asks again in a tab whose sign-in may only prepare, once somebody has signed in', async () => {
    const me = two.useSession.getState().me!;
    two.useSession.setState({ me: { ...me, role: 'edit' } });
    two.stores('ordo.op.locked');
    await wait();
    expect(two.useSession.getState().me!.role).toBe('operate');
  });

  it('that a tab hears of late, when somebody has signed in again, is over', async () => {
    one.tellTabs({ t: 'lock', at: Date.now() - 60_000 });
    await wait(1);
    expect(two.covered()).toBe(false);
  });
});

describe('Sign out in one tab', () => {
  for (const state of ['up', 'dead'] as const)
    it(`covers the other, with the hub ${state}, and does not take it away`, async () => {
      // As a person or with a PIN: on this computer both leave the same.
      hub = state;
      const stop = vi.fn(() => ({ serviceRuns: false }));
      two.setRunning({ scope: '', stop });
      void one.logout();
      await wait(1);
      expect(two.covered()).toBe(true);
      await wait(10_000);
      expect(two.covered()).toBe(true);
      expect(two.useLock.getState().locking).toBe(false);
      expect(stop).not.toHaveBeenCalled();
    });
});

describe('the page that ends the session itself', () => {
  it('locks: the hub closing its socket changes nothing, nor what it said a moment before', async () => {
    const shown = vi.fn();
    void one.lockNow();
    const off = one.useSession.subscribe(() => !one.covered() && shown());
    // services/controller.ts asks when the core says "unauthorized".
    await Promise.all([one.refreshSession(), wait(2000)]);
    await Promise.all([one.refreshSession(), wait()]);
    off();
    expect(shown).not.toHaveBeenCalled();
    expect(logouts()).toBe(1);
    expect(one.useLock.getState().locking).toBe(false);
    expect(one.lockedHere()).toBe(true);
  });

  it('signs out: it asks nothing more, and its sign-in page does not show before it goes', async () => {
    void one.logout();
    asked = asked.filter((a) => a !== '/me');
    await Promise.all([one.refreshSession(), one.askQuietly()]);
    expect(asked.filter((a) => a === '/me')).toEqual([]);
    expect(one.useSession.getState().me?.role).toBe('operate');
  });
});
