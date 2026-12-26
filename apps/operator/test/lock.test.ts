/**
 * Locking the booth computer (design/34 §5; src/services/lock.ts, src/views/LockCover.tsx): when it locks itself and when
 * never, what "Lock now" does with and without the hub, and what a dialog under the lock may not do.
 */
import { whileUploading } from '@ordo/client';
import type { AuthMeRes } from '@ordo/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type FocusBox,
  type FocusDoc,
  installDialogEscape,
  modalOpen,
  openDialogCount,
  registerModal,
} from '../src/components/dialogEscape.ts';
import {
  canLock,
  idleStep,
  installIdleLock,
  isBooth,
  isUse,
  lockedHere,
  lockNow,
  openWithoutHub,
  resumeLock,
  setShowsOutputs,
  useLock,
} from '../src/services/lock.ts';
import { useLive } from '../src/state/live.ts';
import { roleNow, startApp, useSession } from '../src/state/session.ts';
import { useToasts } from '../src/state/toasts.ts';

const ask = vi.hoisted(() => vi.fn());
vi.mock('../src/components/Confirm.tsx', () => ({ confirmDialog: ask }));

const MIN = 60_000;
const OWED = 'ordo.op.lockOwed';

const kept = new Map<string, string>();
const listeners = new Set<(e: Event) => void>();
/** What the hub is asked, and how it answers a logout. */
let asked: string[] = [];
let logout: () => Response | Promise<Response>;
let role: 'operate' | null = 'operate';

const me = (o: Partial<AuthMeRes> = {}): AuthMeRes =>
  ({
    role: 'operate',
    setupRequired: false,
    version: '1',
    domain: 'example.org',
    accounts: { google: true, pinHere: true },
    boothComputer: { id: 'b1', name: 'Booth PC', pin: true, lockAfterMin: 5 },
    ...o,
  }) as AuthMeRes;
const live = (o: Partial<ReturnType<typeof useLive.getState>> = {}) =>
  useLive.setState({
    stateKnown: true,
    hubConnected: true,
    authority: 'hub',
    state: { ...useLive.getInitialState().state, mode: 'idle' },
    ...o,
  });
const running = { ...useLive.getInitialState().state, mode: 'live' as const };
/** Someone at the computer. */
const touch = (e: Partial<PointerEvent> = {}) => {
  for (const fn of [...listeners]) fn({ isTrusted: true, type: 'keydown', ...e } as Event);
};
const locked = () => roleNow(useSession.getState()) === null || useLock.getState().locking;

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2027-03-07T08:00:00.000Z') });
  kept.clear();
  listeners.clear();
  asked = [];
  ask.mockReset();
  role = 'operate';
  logout = () => {
    role = null;
    return new Response(null, { status: 204 });
  };
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  });
  vi.stubGlobal('window', {
    addEventListener: (_: string, fn: (e: Event) => void) => void listeners.add(fn),
    removeEventListener: (_: string, fn: (e: Event) => void) => void listeners.delete(fn),
  });
  vi.stubGlobal('fetch', async (url: string) => {
    asked.push(url.replace('/api/v1', ''));
    return url.endsWith('/auth/logout') ? logout() : Response.json(me({ role }));
  });
  startApp('booth');
  useSession.setState({ status: 'ready', me: me(), offlineRole: undefined });
  useLock.setState({ locking: false });
  useToasts.setState({ list: [] });
  setShowsOutputs(() => false);
  live();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('when it locks itself', () => {
  const at = (o: Partial<Parameters<typeof idleStep>[0]> = {}) =>
    idleStep({ now: 10 * MIN, lastUse: 0, lockAfterMin: 5, known: true, live: false, outputs: false, ...o });

  it('after the time that is set, and never without one', () => {
    expect(at()).toBe('lock');
    expect(at({ now: 5 * MIN - 1 })).toBe('wait');
    expect(at({ now: 5 * MIN })).toBe('lock');
    expect(at({ lockAfterMin: 0 })).toBe('wait');
    expect(at({ lockAfterMin: undefined })).toBe('wait');
  });

  it('never while a service runs or this computer shows it', () => {
    expect(at({ live: true })).toBe('hold');
    expect(at({ outputs: true })).toBe('hold');
    expect(at({ live: true, known: false })).toBe('hold');
  });

  it('not while a file is on its way to the hub, but one that hangs does not keep it open for ever', () => {
    expect(at({ uploading: 0 })).toBe('hold');
    expect(at({ now: 119 * MIN, uploading: 0 })).toBe('hold');
    expect(at({ now: 121 * MIN, uploading: 0 })).toBe('lock');
  });

  it('starts counting when the upload has ended', async () => {
    let end!: () => void;
    const sent = whileUploading(() => new Promise<void>((r) => (end = r)));
    const off = installIdleLock();
    await vi.advanceTimersByTimeAsync(30 * MIN);
    expect(locked()).toBe(false);
    end();
    await sent;
    await vi.advanceTimersByTimeAsync(4 * MIN);
    expect(locked()).toBe(false);
    await vi.advanceTimersByTimeAsync(1.2 * MIN);
    expect(locked()).toBe(true);
    // Nobody is there to answer a question.
    expect(ask).not.toHaveBeenCalled();
    off();
  });

  it('not while nobody knows whether a service runs, which is no use of it either', () => {
    expect(at({ known: false })).toBe('wait');
  });

  it('a script’s event is no use, nor the page moving under a still pointer', () => {
    expect(isUse({ isTrusted: true, type: 'keydown' })).toBe(true);
    expect(isUse({ isTrusted: false, type: 'keydown' })).toBe(false);
    expect(isUse({ isTrusted: true, type: 'pointermove', movementX: 0, movementY: 0 })).toBe(false);
    expect(isUse({ isTrusted: true, type: 'pointermove', movementX: 0, movementY: 2 })).toBe(true);
  });

  it('counts from the last use of the computer', async () => {
    const off = installIdleLock();
    await vi.advanceTimersByTimeAsync(4 * MIN);
    touch();
    await vi.advanceTimersByTimeAsync(4 * MIN);
    expect(locked()).toBe(false);
    await vi.advanceTimersByTimeAsync(1.2 * MIN);
    expect(locked()).toBe(true);
    expect(asked).toContain('/auth/logout');
    off();
    expect(listeners.size).toBe(0);
  });

  it('a use in another tab counts, and a clock that was set back does not keep it open for ever', async () => {
    const off = installIdleLock();
    await vi.advanceTimersByTimeAsync(4 * MIN);
    kept.set('ordo.op.lastUse', String(Date.now()));
    await vi.advanceTimersByTimeAsync(4 * MIN);
    expect(locked()).toBe(false);
    kept.set('ordo.op.lastUse', String(Date.now() + 600 * MIN));
    await vi.advanceTimersByTimeAsync(2 * MIN);
    expect(locked()).toBe(true);
    off();
  });

  it('starts counting when the service has ended', async () => {
    live({ state: running });
    const off = installIdleLock();
    await vi.advanceTimersByTimeAsync(90 * MIN);
    expect(locked()).toBe(false);
    live();
    await vi.advanceTimersByTimeAsync(4 * MIN);
    expect(locked()).toBe(false);
    await vi.advanceTimersByTimeAsync(1.2 * MIN);
    expect(locked()).toBe(true);
    off();
  });

  it('not while its output windows are open or it runs the service alone, and says so to the other tabs', async () => {
    setShowsOutputs(() => true);
    const off = installIdleLock();
    await vi.advanceTimersByTimeAsync(30 * MIN);
    expect(locked()).toBe(false);
    expect(Date.now() - Number(kept.get('ordo.op.lastUse'))).toBeLessThan(MIN);
    setShowsOutputs(() => false);
    live({ authority: 'fallback', hubConnected: false });
    await vi.advanceTimersByTimeAsync(30 * MIN);
    expect(locked()).toBe(false);
    off();
  });

  it('a computer that slept is locked for whoever wakes it, their first key included', () => {
    const off = installIdleLock();
    vi.setSystemTime(Date.now() + 600 * MIN);
    touch();
    expect(locked()).toBe(true);
    off();
  });

  it('only a booth computer, in Booth', async () => {
    useSession.setState({ me: me({ boothComputer: undefined }) });
    expect(canLock()).toBe(false);
    const off = installIdleLock();
    await vi.advanceTimersByTimeAsync(30 * MIN);
    await lockNow();
    expect(asked).toEqual([]);
    off();
    useSession.setState({ me: me() });
    expect(canLock()).toBe(true);
    startApp('decks');
    expect(canLock()).toBe(false);
  });
});

describe('Lock now', () => {
  it('covers the page at once, ends the session and asks who it is', async () => {
    let answer!: (r: Response) => void;
    logout = () => new Promise<Response>((r) => (answer = r));
    const done = lockNow();
    expect(useLock.getState().locking).toBe(true);
    await vi.advanceTimersByTimeAsync(100);
    role = null;
    answer(new Response(null, { status: 204 }));
    await done;
    await vi.advanceTimersByTimeAsync(0);
    expect(useLock.getState().locking).toBe(false);
    expect(roleNow(useSession.getState())).toBeNull();
    expect(kept.has(OWED)).toBe(false);
    expect(asked).toEqual(['/auth/logout', '/auth/me']);
  });

  it('works during a service: the outputs do not need the session', async () => {
    live({ state: running });
    await lockNow();
    expect(roleNow(useSession.getState())).toBeNull();
  });

  it('not while this computer runs the service alone: nothing may cover its keys', async () => {
    live({ authority: 'fallback', hubConnected: false });
    await lockNow();
    expect(locked()).toBe(false);
    expect(asked).toEqual([]);
    expect(useToasts.getState().list[0]?.text).toContain('Lock it after the service ends');
  });

  it('asks first while an upload runs, and goes on with it when told to', async () => {
    let end!: () => void;
    const sent = whileUploading(() => new Promise<void>((r) => (end = r)));
    ask.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    await lockNow();
    expect(ask.mock.calls[0]![1]).toContain('Locking stops the upload');
    expect([locked(), asked]).toEqual([false, []]);
    await lockNow();
    expect(locked()).toBe(true);
    end();
    await sent;
  });

  it('is what ended the session only when someone locked, until the next sign-in, for every tab', async () => {
    const off = resumeLock();
    expect(lockedHere()).toBe(false);
    // The PIN was changed: the hub ends the session.
    useSession.setState({ me: me({ role: null }) });
    expect(lockedHere()).toBe(false);
    useSession.setState({ me: me() });
    await lockNow();
    expect([useLock.getState().locking, lockedHere()]).toEqual([false, true]);
    useSession.setState({ me: me() });
    expect(lockedHere()).toBe(false);
    off();
  });

  it('a page that started without the hub knows that it is a booth computer, and stays covered until the hub has said who it is', async () => {
    resumeLock()();
    useSession.setState({ status: 'offline', me: undefined, offlineRole: 'operate' });
    expect([isBooth(useSession.getState()), canLock()]).toEqual([true, true]);
    logout = () => {
      throw new TypeError('Failed to fetch');
    };
    void lockNow();
    await vi.advanceTimersByTimeAsync(4000);
    expect(useLock.getState().locking).toBe(true);
    logout = () => {
      role = null;
      return new Response(null, { status: 204 });
    };
    const seen: boolean[] = [];
    const off = useLock.subscribe((l) => seen.push(l.locking || roleNow(useSession.getState()) === null));
    await vi.advanceTimersByTimeAsync(4000);
    off();
    expect(useSession.getState().me?.boothComputer?.name).toBe('Booth PC');
    expect(seen).toEqual([true]);
    // Retired meanwhile: no booth computer, with the hub or without it.
    const stop = resumeLock();
    useSession.setState({ me: me({ boothComputer: undefined }) });
    stop();
    useSession.setState({ me: undefined, offlineRole: 'operate' });
    expect(canLock()).toBe(false);
  });

  it('without the hub it stays covered over a reload, and tells the hub as soon as it answers', async () => {
    logout = () => {
      throw new TypeError('Failed to fetch');
    };
    void lockNow();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(useLock.getState().locking).toBe(true);
    expect(kept.has(OWED)).toBe(true);
    // Once at a time, also when the reloaded page asks to go on.
    const before = asked.length;
    resumeLock();
    await vi.advanceTimersByTimeAsync(3000);
    expect(asked.length).toBe(before + 1);
    logout = () => new Response(null, { status: 503 });
    await vi.advanceTimersByTimeAsync(6000);
    expect(useLock.getState().locking).toBe(true);
    logout = () => {
      role = null;
      return new Response(null, { status: 204 });
    };
    await vi.advanceTimersByTimeAsync(3000);
    expect(useLock.getState().locking).toBe(false);
    expect(kept.has(OWED)).toBe(false);
  });

  it('a hub that refuses does not leave the page covered for good', async () => {
    logout = () => Response.json({ error: { code: 'forbidden', message: 'No' } }, { status: 403 });
    await lockNow();
    expect(useLock.getState().locking).toBe(false);
    expect(kept.has(OWED)).toBe(false);
  });

  it('a hub that is only busy has not ended the session: the page stays covered and it asks again', async () => {
    let busy = true;
    const ends = logout;
    logout = () =>
      busy ? Response.json({ error: { code: 'rate_limited', message: 'Wait' } }, { status: 429 }) : ends();
    void lockNow();
    await vi.advanceTimersByTimeAsync(4000);
    expect(useLock.getState().locking).toBe(true);
    expect(kept.has(OWED)).toBe(true);
    busy = false;
    await vi.advanceTimersByTimeAsync(4000);
    expect(useLock.getState().locking).toBe(false);
    expect(kept.has(OWED)).toBe(false);
  });

  it('opens without the hub to run a service, and the session it ended stays owed', async () => {
    logout = () => {
      throw new TypeError('Failed to fetch');
    };
    void lockNow();
    await vi.advanceTimersByTimeAsync(4000);
    openWithoutHub();
    expect(useLock.getState().locking).toBe(false);
    expect(roleNow(useSession.getState())).toBe('operate');
    expect(kept.has(OWED)).toBe(true);
    logout = () => {
      role = null;
      return new Response(null, { status: 204 });
    };
    await vi.advanceTimersByTimeAsync(4000);
    expect(roleNow(useSession.getState())).toBeNull();
  });
});

describe('a dialog that is open when the page locks', () => {
  type Key = { key: string; preventDefault(): void };
  const keys = () => {
    const fns: ((e: Event) => void)[] = [];
    return {
      target: {
        addEventListener: (_: string, fn: (e: Event) => void) => void fns.push(fn),
        removeEventListener: (_: string, fn: (e: Event) => void) => void fns.splice(fns.indexOf(fn), 1),
      } as unknown as Window,
      escape: () => {
        const e: Key = { key: 'Escape', preventDefault: () => undefined };
        for (const fn of [...fns]) fn(e as unknown as Event);
      },
    };
  };
  const doc = () => {
    const fns: Record<string, ((e: never) => void)[]> = { focusin: [], keydown: [] };
    return {
      activeElement: null,
      addEventListener: (t: string, fn: (e: never) => void) => void fns[t]!.push(fn),
      removeEventListener: (t: string, fn: (e: never) => void) =>
        void (fns[t] = fns[t]!.filter((f) => f !== fn)),
      focusOn: (target: unknown) => {
        for (const fn of fns.focusin!) fn({ target } as never);
      },
    } as unknown as FocusDoc & { focusOn(t: unknown): void };
  };
  const box = (...inside: unknown[]) => {
    const b = { focused: 0, contains: (n: unknown) => inside.includes(n), querySelectorAll: () => [] };
    return Object.assign(b, { focus: () => void b.focused++ }) as FocusBox & { focused: number };
  };

  it('is not closed by Escape behind the lock, and closes with it again afterwards', () => {
    const k = keys();
    const close = vi.fn();
    const off = installDialogEscape(close, k.target);
    const unlock = installDialogEscape(() => undefined, k.target, true);
    k.escape();
    expect(close).not.toHaveBeenCalled();
    unlock();
    k.escape();
    expect(close).toHaveBeenCalledTimes(1);
    off();
  });

  it('a question asked while it is locked waits behind it, for Escape and for the focus', () => {
    const k = keys();
    const d = doc();
    const cover = box('pin');
    const question = box('yes');
    const closed = vi.fn();
    const offs = [
      installDialogEscape(() => undefined, k.target, true),
      registerModal(cover, d, true),
      // It opens now.
      installDialogEscape(closed, k.target),
      registerModal(question, d),
    ];
    k.escape();
    expect(closed).not.toHaveBeenCalled();
    d.focusOn('yes');
    expect([cover.focused, question.focused]).toEqual([1, 0]);
    d.focusOn('pin');
    expect([cover.focused, question.focused]).toEqual([1, 0]);
    // Unlocked: it is its turn, and it gets the focus.
    offs[0]!();
    offs[1]!();
    expect(question.focused).toBe(1);
    k.escape();
    expect(closed).toHaveBeenCalledTimes(1);
    offs[2]!();
    offs[3]!();
    expect([modalOpen(), openDialogCount()]).toEqual([false, 0]);
  });
});
