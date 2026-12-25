/**
 * What Booth shows before anyone is signed in, and when the hub does not take this sign-in for the service (App.tsx,
 * design/34 §3.4): on the booth computer there is always a way to run it.
 */
import type { AuthMeRes, MePerson } from '@ordo/protocol';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { web } from './fakeBrowser.ts';

/** The shell that is mounted, if one is. */
const shell = vi.hoisted(() => ({ role: undefined as 'operate' | 'edit' | undefined }));
vi.mock('../src/services/controller.ts', async (real) => ({
  ...(await real<object>()),
  controller: () => (shell.role ? { role: shell.role } : undefined),
}));
/** Whether the page waits for all that a service needs: only the one that runs it does. */
const gate = vi.hoisted(() => vi.fn((_chunks: unknown, _runs: boolean) => ({ ready: false })));
vi.mock('../src/pages.ts', async (real) => ({ ...(await real<object>()), useGate: gate }));
// Drawn without a browser: what these ask of it they get here.
vi.mock('../src/useRoute.ts', async (real) => ({
  ...(await real<object>()),
  useRoute: () => ({ name: 'live' }),
}));
vi.mock('../src/lib/layout.ts', async (real) => ({ ...(await real<object>()), useLayout: () => 'regular' }));
vi.mock('../src/lib/capabilities.ts', async (real) => ({
  ...(await real<object>()),
  useProfile: () => 'full',
}));
vi.stubGlobal('localStorage', web());
vi.stubGlobal('location', { search: '', hash: '#/live', hostname: 'op.example.org' });

const { App } = await import('../src/App.tsx');
const { HUB_UNREACHABLE, startApp, useSession } = await import('../src/state/session.ts');
const { useLive } = await import('../src/state/live.ts');
const { AccountButton } = await import('../src/views/account/AccountButton.tsx');

/** Static rendering reads a store's initial state (see accountPages.test.ts), so the tests write it there too. */
function put<T extends object>(
  store: { getInitialState: () => T; setState: (p: Partial<T>) => void },
  p: Partial<T>,
): void {
  Object.assign(store.getInitialState(), p);
  store.setState(p);
}
const boothPc = { id: 'b1', name: 'Booth PC', pin: true, lockAfterMin: 0 };
const session = (o: Partial<ReturnType<typeof useSession.getState>>) =>
  put(useSession, { me: undefined, error: undefined, offlineRole: undefined, signingOut: undefined, ...o });
const shown = () => renderToStaticMarkup(createElement(App));

beforeEach(() => {
  vi.stubGlobal('localStorage', web());
  startApp('booth');
  shell.role = undefined;
  gate.mockClear();
});
afterEach(() => put(useLive, { authority: 'hub' }));

describe('Booth that was signed out, while the hub is away', () => {
  const away = () => session({ status: 'error', error: HUB_UNREACHABLE });

  it('on the booth computer waits for "Open without the PIN" (views/LockCover.tsx), with no keypad that nobody can check', () => {
    localStorage.setItem('ordo.op.boothComputer', boothPc.name);
    away();
    expect(shown()).toContain(HUB_UNREACHABLE);
    expect(shown()).not.toMatch(/<button|<input/);
  });

  it('on any other computer has nothing to open: as before', () => {
    away();
    expect(shown()).toContain('data-session-error');
    expect(shown()).toContain('Try again');
  });

  it('a hub that answers with an error is not away', () => {
    localStorage.setItem('ordo.op.boothComputer', boothPc.name);
    session({ status: 'error', error: 'Too many requests' });
    expect(shown()).toContain('Too many requests');
    expect(shown()).toContain('Try again');
  });
});

describe('the hub is back while this computer runs the service', () => {
  const edits = (o: Partial<AuthMeRes>) =>
    session({
      status: 'ready',
      me: { role: 'edit', accounts: { google: true, pinHere: true }, ...o } as AuthMeRes,
    });
  const runs = () => {
    try {
      shown();
    } catch {
      // The shell itself needs a browser.
    }
    return gate.mock.calls.map((c) => c[1]);
  };

  it('and has the edit PIN for its sign-in: what runs the service stays, under the sign-in', () => {
    put(useLive, { authority: 'fallback' });
    shell.role = 'operate';
    edits({ boothComputer: boothPc });
    expect(runs()).toEqual([true]);
  });

  it('nothing runs here, or the hub has no accounts: the page is what the hub says', () => {
    shell.role = 'operate';
    edits({ boothComputer: boothPc });
    expect(runs()).toEqual([false]);
    gate.mockClear();
    put(useLive, { authority: 'fallback' });
    edits({ accounts: undefined });
    expect(runs()).toEqual([false]);
  });

  it('and an admin has changed the access of who runs it on their own computer: it stays too', () => {
    put(useLive, { authority: 'fallback' });
    shell.role = 'operate';
    edits({});
    expect(runs()).toEqual([true]);
  });
});

describe('the account button', () => {
  it('says that the sign-out is on its way', () => {
    const button = () =>
      renderToStaticMarkup(createElement(AccountButton, { name: 'Maria Lopez' } as { name: string }));
    session({ status: 'ready', me: { person: { name: 'Maria Lopez' } as MePerson } as AuthMeRes });
    expect(button()).toContain('>Maria<');
    session({ status: 'ready', signingOut: true });
    expect(button()).toContain('>Signing out…<');
    expect(button()).toContain('disabled');
  });
});
