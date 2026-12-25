/**
 * What Booth's own pages say on a hub with accounts to whoever is there with a PIN: the bar of a booth computer that
 * started without the hub, a change of the booth PIN during a service, and the way from the PIN to an admin's account.
 */
import type { AuthMeRes } from '@ordo/protocol';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const ask = vi.hoisted(() => vi.fn());
vi.mock('../src/components/Confirm.tsx', async (real) => ({ ...(await real<object>()), confirmDialog: ask }));

const { startApp, useSession } = await import('../src/state/session.ts');
const { useLive } = await import('../src/state/live.ts');
const { Nav } = await import('../src/views/Nav.tsx');
const { mayChangeNow } = await import('../src/views/settings/PinsPage.tsx');
const { BoothPinSection } = await import('../src/views/settings/BoothPinSection.tsx');

const kept = new Map<string, string>();
/** What the hub says of the service; undefined: it does not answer. */
let summary: { mode: string } | undefined;

/** Static rendering reads a store's initial state (see editorMedia.test.ts), so the tests write it there too. */
function put<T extends object>(
  store: { getInitialState: () => T; setState: (p: Partial<T>) => void },
  p: Partial<T>,
): void {
  Object.assign(store.getInitialState(), p);
  store.setState(p);
}
const live = (mode: 'live' | 'idle') =>
  put(useLive, { state: { ...useLive.getInitialState().state, mode } as never });
const session = (me: Partial<AuthMeRes> | undefined) =>
  put(useSession, {
    status: me ? 'ready' : 'offline',
    offlineRole: me ? undefined : 'operate',
    me: me && ({ role: 'operate', accounts: { google: true, pinHere: true }, ...me } as AuthMeRes),
  });

beforeEach(() => {
  kept.clear();
  ask.mockReset();
  summary = { mode: 'idle' };
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  });
  vi.stubGlobal('location', { search: '', hash: '' });
  vi.stubGlobal('fetch', async () => {
    if (!summary) throw new TypeError('Failed to fetch');
    return Response.json(summary);
  });
  startApp('booth');
  live('idle');
});

describe('the bar', () => {
  const bar = () =>
    renderToStaticMarkup(createElement(Nav, { role: 'operate', route: { name: 'library' } as never }));

  it('of a booth computer that started without the hub has Lock, not Sign out', () => {
    session(undefined);
    expect(bar()).toContain('aria-label="Sign out"');
    kept.set('ordo.op.boothComputer', 'Booth PC');
    expect(bar()).toContain('data-lock');
    expect(bar()).not.toContain('aria-label="Sign out"');
  });

  it('believes the hub, not what was written down', () => {
    kept.set('ordo.op.boothComputer', 'Booth PC');
    session({});
    expect(bar()).toContain('aria-label="Sign out"');
  });
});

describe('changing the booth PIN', () => {
  it('asks first while a service runs, and only for the booth PIN', async () => {
    expect(await mayChangeNow('operatePin')).toBe(true);
    summary = { mode: 'live' };
    expect(await mayChangeNow('editPin')).toBe(true);
    expect(ask).not.toHaveBeenCalled();
    ask.mockResolvedValueOnce(false);
    expect(await mayChangeNow('operatePin')).toBe(false);
    expect(ask.mock.calls[0]![1]).toContain('The booth computer will ask for the new PIN at once');
  });

  it('without an answer from the hub, by what this page knows of the service', async () => {
    summary = undefined;
    expect(await mayChangeNow('operatePin')).toBe(true);
    live('live');
    ask.mockResolvedValueOnce(true);
    expect(await mayChangeNow('operatePin')).toBe(true);
    expect(ask).toHaveBeenCalledTimes(1);
  });
});

describe('where the booth PIN works, for whoever is no admin', () => {
  const section = () => renderToStaticMarkup(createElement(BoothPinSection));

  it('with a PIN: an admin signs in with their account, but not during a service', () => {
    session({});
    expect(section()).toContain('If you are an admin, sign in with your account.');
    expect(section()).toContain('data-use-account');
    live('live');
    expect(section()).toContain('If you are an admin, sign in with your account.');
    expect(section()).not.toContain('data-use-account');
  });

  it('a person who is no admin is only told who chooses', () => {
    session({ person: { id: 'o', name: 'Omar', admin: false, booth: 'run' } as AuthMeRes['person'] });
    expect(section()).toContain('An admin chooses where the booth PIN works.');
    expect(section()).not.toContain('sign in');
  });
});
