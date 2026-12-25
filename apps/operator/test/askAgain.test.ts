/**
 * What a sign-in may open can change while the hub is away or this computer sleeps, and nobody can tell the page then. So
 * it asks when the hub is back (services/controller.ts), quietly: nothing on it moves unless the answer is another one,
 * and a running service is left alone.
 */
import { ApiFailure } from '@ordo/client';
import type { AuthMeRes, MePerson } from '@ordo/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Controller } from '../src/services/controller.ts';
import { useLive } from '../src/state/live.ts';
import { askIfRefused, startApp, useSession } from '../src/state/session.ts';
import { web } from './fakeBrowser.ts';

vi.mock('../src/lib/layout.ts', () => ({ thisIsPhone: () => false }));

class FakeWorker extends EventTarget {
  /** Or the page takes it for one that hangs, and starts another. */
  private beat = setInterval(() => this.says({ __ordo: 'hb', at: Date.now() }), 500);
  postMessage(): void {}
  terminate(): void {
    clearInterval(this.beat);
  }
  says(data: unknown): void {
    this.dispatchEvent(new MessageEvent('message', { data }));
  }
}

const MARIA: MePerson = {
  id: 'maria',
  name: 'Maria',
  email: 'maria@example.org',
  decks: true,
  booth: 'prepare',
  admin: false,
  teams: [{ id: 'band', name: 'Band' }],
  until: '2099-01-01T00:00:00.000Z',
  keep: true,
};
const says = (o: Partial<AuthMeRes> = {}): AuthMeRes =>
  ({
    role: 'operate',
    setupRequired: false,
    version: '1',
    domain: '',
    accounts: { google: true },
    ...o,
  }) as AuthMeRes;

let worker: FakeWorker;
let ctl: Controller;
let answer: AuthMeRes | 'away';
let asked: number;
/** Each time something on the page would be drawn again. */
let drawn: number;
let off: () => void;
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const welcome = () => worker.says({ t: 'hub', e: 'welcome', appVersion: '1' });
const mode = (m: 'live' | 'idle') =>
  useLive.setState((s) => ({ hubConnected: true, state: { ...s.state, mode: m } }));

function opens(role: 'operate' | 'edit') {
  worker = new FakeWorker();
  ctl = new Controller(role, () => worker as unknown as Worker);
  worker.says({ t: 'ready', generation: 0 });
}

beforeEach(() => {
  vi.useFakeTimers({ now: Date.now() });
  vi.stubGlobal('localStorage', web());
  vi.stubGlobal('sessionStorage', web());
  vi.stubGlobal('fetch', async () => {
    asked++;
    if (answer === 'away') throw new TypeError('Failed to fetch');
    return Response.json(answer);
  });
  startApp('booth');
  answer = says();
  asked = 0;
  drawn = 0;
  useSession.setState({ status: 'ready', me: says(), error: undefined });
  off = useSession.subscribe(() => drawn++);
  mode('idle');
  opens('operate');
});
afterEach(() => {
  off();
  ctl.stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the hub is back after it was away', () => {
  it('the page asks once who it is, and nothing on it moves when that is the same', async () => {
    welcome();
    await wait(20_000);
    // The page has just asked when it started.
    expect(asked).toBe(0);
    // A connection that comes and goes.
    welcome();
    welcome();
    welcome();
    await wait(20_000);
    expect(asked).toBe(1);
    expect(drawn).toBe(0);
  });

  it('the pages of a church do not ask all at once', async () => {
    welcome();
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.9);
    welcome();
    await wait(2000);
    expect(asked).toBe(0);
    await wait(1000);
    expect(asked).toBe(1);
    random.mockRestore();
  });

  it('shows what this sign-in has lost or been given', async () => {
    startApp('decks');
    useSession.setState({ me: says({ role: null, person: MARIA }) });
    welcome();
    answer = says({ role: null, person: { ...MARIA, teams: [] } });
    welcome();
    await wait(3000);
    expect(useSession.getState().me?.person?.teams).toEqual([]);
    startApp('booth');
    answer = says({ role: 'edit' });
    welcome();
    await wait(3000);
    expect(useSession.getState().me?.role).toBe('edit');
  });

  it('asks too when the page opened while it was away, and connected only later', async () => {
    await wait(60_000);
    welcome();
    await wait(3000);
    expect(asked).toBe(1);
  });

  it('not while a service runs from here, but when it has ended', async () => {
    mode('live');
    welcome();
    answer = says({ role: null });
    welcome();
    await wait(120_000);
    expect(asked).toBe(0);
    mode('idle');
    await wait(10_000);
    expect(asked).toBe(1);
    expect(useSession.getState().me?.role).toBeNull();
  });

  it('a page that only prepares asks during a service too', async () => {
    ctl.stop();
    opens('edit');
    mode('live');
    welcome();
    welcome();
    await wait(3000);
    expect(asked).toBe(1);
  });

  it('when it does not answer the page stays as it is, and asks again', async () => {
    welcome();
    answer = 'away';
    welcome();
    await wait(3000);
    expect([asked, drawn]).toEqual([1, 0]);
    answer = says({ role: 'edit' });
    await wait(10_000);
    expect(useSession.getState()).toMatchObject({ status: 'ready', me: { role: 'edit' } });
    // Gone again: the next time it is back.
    answer = 'away';
    welcome();
    useLive.setState({ hubConnected: false });
    await wait(60_000);
    expect(asked).toBe(3);
  });

  it('a hub without accounts is not asked: a PIN opens what it always has', async () => {
    useSession.setState({ me: says({ accounts: undefined }) });
    welcome();
    welcome();
    await wait(20_000);
    expect(asked).toBe(0);
  });

  it('a page that has been left asks nothing', async () => {
    welcome();
    welcome();
    ctl.stop();
    await wait(60_000);
    expect(asked).toBe(0);
  });
});

describe('a save the hub refuses', () => {
  it('for what this sign-in is: the page asks what it is now, once', async () => {
    answer = says({ role: 'edit' });
    askIfRefused(new ApiFailure(403, 'forbidden', 'This needs the decks role'));
    askIfRefused(new ApiFailure(403, 'forbidden', 'This needs the decks role'));
    await wait(10);
    expect(asked).toBe(1);
    expect(useSession.getState().me?.role).toBe('edit');
  });

  it('for another reason, or not at all: nothing', async () => {
    askIfRefused(new ApiFailure(403, 'not_yours', 'Only Ben can change this deck'));
    askIfRefused(new ApiFailure(409, 'conflict', 'Changed meanwhile'));
    askIfRefused(new TypeError('Failed to fetch'));
    await wait(10);
    expect(asked).toBe(0);
  });
});
