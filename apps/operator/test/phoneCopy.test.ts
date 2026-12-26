/** How long a phone shows Booth's copy without the hub, and when that copy goes (design/28 §3.10; state/session.ts). */
import type { AuthMeRes } from '@ordo/protocol';
import { beforeEach, describe, expect, it, vi } from 'vitest';

let me: () => Promise<Partial<AuthMeRes>> = async () => ({});
let phone = true;
const forgot = vi.fn(async (_: unknown) => undefined);
vi.mock('../src/lib/layout.ts', () => ({ thisIsPhone: () => phone }));
vi.mock('../src/state/copies.ts', async (orig) => ({
  ...(await orig<typeof import('../src/state/copies.ts')>()),
  forgetCopies: forgot,
}));
vi.mock('@ordo/client', async (orig) => ({
  ...(await orig<typeof import('@ordo/client')>()),
  api: vi.fn(async (path: string) => (path === '/auth/me' ? me() : {})),
}));
const kept = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => kept.get(k) ?? null,
  setItem: (k: string, v: string) => void kept.set(k, v),
  removeItem: (k: string) => void kept.delete(k),
});
vi.stubGlobal('location', { hash: '', reload: vi.fn() });
const { COPY_OLD, looksOnly, refreshSession, useSession } = await import('../src/state/session.ts');

const away = async (): Promise<never> => {
  throw new TypeError('Failed to fetch');
};
const contact = (days: number) => kept.set('ordo.op.lastContact', String(Date.now() - days * 86_400_000));
const signedIn = async () => {
  me = async () => ({ role: 'edit', cap: 'light', setupRequired: false }) as Partial<AuthMeRes>;
  await refreshSession();
  expect(useSession.getState().me?.role).toBe('edit');
  forgot.mockClear();
  useSession.setState({ status: 'loading', me: undefined, error: undefined });
  me = away;
};

beforeEach(() => {
  kept.clear();
  forgot.mockClear();
  phone = true;
  useSession.setState({ status: 'loading', me: undefined, error: undefined });
});

describe('the copy on a phone', () => {
  it('opens without the hub for 14 days', async () => {
    await signedIn();
    contact(13);
    await refreshSession();
    expect(useSession.getState()).toMatchObject({ status: 'offline', offlineRole: 'edit' });
    expect(forgot).not.toHaveBeenCalled();
  });

  it('is gone after them, says why, and what was typed stays', async () => {
    await signedIn();
    contact(15);
    await refreshSession();
    expect(useSession.getState()).toMatchObject({ status: 'error', me: undefined, error: COPY_OLD });
    expect(forgot).toHaveBeenCalledWith(expect.objectContaining({ keepDrafts: true }));
  });

  it('goes when the hub says nobody is signed in here any more', async () => {
    await signedIn();
    me = async () => ({ role: null, setupRequired: false }) as Partial<AuthMeRes>;
    await refreshSession();
    expect(forgot).toHaveBeenCalledWith(expect.objectContaining({ keepDrafts: true }));
  });

  it('on a computer stays as before', async () => {
    phone = false;
    await signedIn();
    contact(15);
    await refreshSession();
    expect(useSession.getState()).toMatchObject({ status: 'offline', offlineRole: 'edit' });
    expect(forgot).not.toHaveBeenCalled();
  });
});

it('someone who only looks at Booth does so without the hub too', async () => {
  const until = new Date(Date.now() + 86_400_000).toISOString();
  const person = {
    id: 'sam',
    name: 'Sam',
    booth: 'view',
    decks: false,
    admin: false,
    teams: [],
    until,
    keep: true,
  };
  me = async () =>
    ({ role: 'edit', cap: 'view', setupRequired: false, person }) as never as Partial<AuthMeRes>;
  await refreshSession();
  expect(looksOnly(useSession.getState())).toBe(true);
  useSession.setState({ status: 'loading', me: undefined, offlinePerson: undefined });
  me = away;
  await refreshSession();
  expect(useSession.getState().status).toBe('offline');
  expect(looksOnly(useSession.getState())).toBe(true);
});
