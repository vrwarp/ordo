/**
 * What the session store knows of accounts (state/session.ts, state/slideLocks.ts; design/33 §3.3): whose sign-in ended,
 * a sign-out the hub did not hear of, answers that come late, and the name others see beside a slide.
 */
import { ApiFailure } from '@ordo/client';
import type { AuthMeRes, MePerson } from '@ordo/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let me: () => Promise<Partial<AuthMeRes>> = async () => ({});
let logoutAnswer: () => Promise<unknown> = async () => ({});
const calls: string[] = [];
vi.mock('../src/lib/layout.ts', () => ({ thisIsPhone: () => false }));
vi.mock('@ordo/client', async (orig) => ({
  ...(await orig<typeof import('@ordo/client')>()),
  api: vi.fn(async (path: string) => {
    calls.push(path);
    return path === '/auth/me' ? me() : path === '/auth/logout' ? logoutAnswer() : {};
  }),
}));

const kept = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => kept.get(k) ?? null,
  setItem: (k: string, v: string) => void kept.set(k, v),
  removeItem: (k: string) => void kept.delete(k),
});
const { logout, refreshSession, useSession } = await import('../src/state/session.ts');
const { setMyName, useLocks } = await import('../src/state/slideLocks.ts');

const maria: MePerson = {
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
const res = (o: Partial<AuthMeRes>): AuthMeRes =>
  ({
    role: null,
    setupRequired: false,
    version: '1',
    domain: '',
    accounts: { google: true, pinHere: true },
    ...o,
  }) as AuthMeRes;
const away = async (): Promise<never> => {
  throw new TypeError('Failed to fetch');
};
const signedIn = async () => {
  me = async () => res({ role: 'operate', person: maria });
  await refreshSession();
};

beforeEach(() => {
  kept.clear();
  calls.length = 0;
  logoutAnswer = async () => ({});
  vi.stubGlobal('location', { hash: '', reload: vi.fn() });
  useSession.setState({ status: 'loading', me: undefined, ended: undefined, offlinePerson: undefined });
});
afterEach(() => vi.clearAllMocks());

describe('a sign-in that ended', () => {
  it('is remembered with whose it was until someone is signed in', async () => {
    await signedIn();
    me = async () => res({});
    await refreshSession();
    expect(useSession.getState().ended).toMatchObject({ name: 'Maria', keep: true });
    await refreshSession();
    expect(useSession.getState().ended).toMatchObject({ name: 'Maria' });
    await signedIn();
    expect(useSession.getState().ended).toBeUndefined();
  });

  it('is told after a reload too, and not after Sign out', async () => {
    await signedIn();
    useSession.setState({ status: 'loading', me: undefined, ended: undefined });
    me = async () => res({});
    await refreshSession();
    expect(useSession.getState().ended).toMatchObject({ name: 'Maria' });
    await signedIn();
    await logout();
    useSession.setState({ status: 'loading', me: undefined, ended: undefined });
    me = async () => res({});
    await refreshSession();
    expect(useSession.getState().ended).toBeUndefined();
  });

  it('is nobody’s for a PIN session', async () => {
    me = async () => res({ role: 'operate' });
    await refreshSession();
    me = async () => res({});
    await refreshSession();
    expect(useSession.getState().ended).toBeUndefined();
  });
});

describe('Sign out while the hub does not answer', () => {
  it('is done before anything else once it answers', async () => {
    await signedIn();
    logoutAnswer = away;
    await logout();
    // The hub still has the session: the page must not open with it.
    useSession.setState({ status: 'loading', me: undefined });
    await refreshSession();
    expect(useSession.getState().status).toBe('error');
    expect(useSession.getState().me).toBeUndefined();
    logoutAnswer = async () => ({});
    me = async () => res({});
    calls.length = 0;
    await refreshSession();
    expect(calls).toEqual(['/auth/logout', '/auth/me']);
    calls.length = 0;
    await refreshSession();
    expect(calls).toEqual(['/auth/me']);
  });

  it('a hub that says there is no session counts as done', async () => {
    await signedIn();
    logoutAnswer = async () => {
      throw new ApiFailure(401, 'unauthorized', 'no');
    };
    await logout();
    calls.length = 0;
    me = async () => res({});
    await refreshSession();
    expect(calls).toEqual(['/auth/me']);
  });
});

it('an answer that comes late does not replace a newer one', async () => {
  let late: (r: Partial<AuthMeRes>) => void = () => {};
  me = () => new Promise((r) => (late = r));
  const first = refreshSession();
  await Promise.resolve();
  await signedIn();
  late(res({}));
  await first;
  expect(useSession.getState().me?.person?.name).toBe('Maria');
});

describe('the name beside a slide', () => {
  it('is the account’s, and follows it; a PIN session keeps the one typed here', async () => {
    useSession.setState({ me: res({ role: 'edit' }) });
    setMyName('Booth');
    expect(useLocks.getState().name).toBe('Booth');
    useSession.setState({ me: res({ role: 'edit', person: maria }) });
    expect(useLocks.getState().name).toBe('Maria');
    setMyName('Someone else');
    expect(useLocks.getState().name).toBe('Maria');
    useSession.setState({ me: res({ role: 'edit', person: { ...maria, name: 'Maria L.' } }) });
    expect(useLocks.getState().name).toBe('Maria L.');
    useSession.setState({ me: res({ role: 'edit' }) });
    expect(useLocks.getState().name).toBe('Booth');
  });
});
