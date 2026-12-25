/**
 * Signing in with an account and the account window (design/34 §3; views/auth, views/account), drawn for each state of
 * the hub and of the session: what is offered, what is said, and that nothing is offered that cannot work.
 */
import type { AuthMeRes, MePerson, SessionRow } from '@ordo/protocol';
import { createElement, type FunctionComponent, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { SignInProps } from '../src/views/auth/SignIn.tsx';

vi.stubGlobal('location', {
  protocol: 'https:',
  host: 'op.example.org',
  hostname: 'op.example.org',
  port: '',
  pathname: '/',
  search: '',
  hash: '',
  href: 'https://op.example.org/',
  origin: 'https://op.example.org',
});
const { enAccounts } = await import('../src/i18n/enAccounts.ts');
const { en } = await import('../src/i18n/en.ts');
const { enCompact } = await import('../src/i18n/enCompact.ts');
const { startApp, useSession } = await import('../src/state/session.ts');
const { useArrival } = await import('../src/views/auth/arrival.ts');
const { endedWords, KeepTick, SignIn, watchAccess } = await import('../src/views/auth/SignIn.tsx');
const { LoginView, sayEditPin } = await import('../src/views/auth/LoginView.tsx');
const { Arrivals, failedWords, Gives, JoinCard } = await import('../src/views/auth/Arrivals.tsx');
const { AccountWindow, DeviceList, MayOpen } = await import('../src/views/account/AccountWindow.tsx');
const { AccountButton, firstName, NavAccountButton } = await import('../src/views/account/AccountButton.tsx');
const { ACCOUNT, ARRIVAL, SIGN_IN } = await import('../src/views/auth/chunks.ts');
const { useToasts } = await import('../src/state/toasts.ts');
const { PageError } = await import('../src/components/ErrorBoundary.tsx');
const { signedOutMessage, sessionEndedMessage } = await import('../src/lib/hubStatus.ts');

beforeAll(async () => {
  await Promise.all([SIGN_IN.load(), ARRIVAL.load(), ACCOUNT.load()]);
});

/** Static rendering reads a store's initial state (see editorMedia.test.ts), so the tests write it there too. */
function put<T extends object>(
  store: { getInitialState: () => T; setState: (p: T, replace: true) => void },
  p: T,
): void {
  const first = store.getInitialState();
  for (const k of Object.keys(first)) delete (first as Record<string, unknown>)[k];
  Object.assign(first, p);
  store.setState({ ...p }, true);
}
const maria: MePerson = {
  id: 'maria',
  name: 'Maria Lopez',
  email: 'maria@example.org',
  decks: true,
  booth: 'none',
  admin: false,
  teams: [],
  until: '2027-03-01T10:00:00.000Z',
  keep: true,
};
const hub = (o: Partial<AuthMeRes> = {}): AuthMeRes =>
  ({
    role: null,
    setupRequired: false,
    version: '1',
    domain: 'example.org',
    caps: ['full', 'light', 'view'],
    accounts: { google: true, pinHere: true },
    ...o,
  }) as AuthMeRes;
const session = (me: AuthMeRes | undefined, o: object = {}) =>
  put(useSession, { status: 'ready', me, ...o } as ReturnType<typeof useSession.getState>);
const html = (e: ReactElement) => renderToStaticMarkup(e);
const signIn = (p: Partial<SignInProps> = {}) => html(createElement(SignIn, { phone: false, ...p }));
const login = (p: { phone?: boolean } = {}) =>
  html(createElement(LoginView as FunctionComponent<{ phone?: boolean }>, { phone: false, ...p }));

beforeEach(() => {
  startApp('booth');
  session(hub());
  put(useArrival, {});
});

describe('the sign-in page', () => {
  it('Google first, an address the browser opens; the tick is off; a PIN below', () => {
    const h = signIn();
    expect(h).toContain('Sign in to Booth');
    expect(h).toContain('href="/api/v1/auth/google/start?app=booth"');
    expect(h).toContain('Keep me signed in on this computer');
    expect(h).toContain('You stay signed in here for 12 hours. Sign out when you leave a shared computer.');
    expect(h).not.toContain('checked=""');
    expect(h).toContain('Use a PIN');
  });

  it('a phone asks for the light session and calls itself a phone', () => {
    const h = signIn({ phone: true });
    expect(h).toContain('app=booth&amp;cap=light');
    expect(h).toContain('Keep me signed in on this phone');
  });

  it('away from the booth it says where the booth PIN works, and offers the edit PIN', () => {
    session(hub({ accounts: { google: true, pinHere: false } }));
    expect(signIn()).toContain('The booth PIN works on the booth computer only.');
    expect(signIn()).toContain('Use the edit PIN');
    startApp('decks');
    expect(signIn()).toContain('Sign in to Decks');
    expect(signIn()).not.toContain('on the booth computer only');
  });

  it('without Google it asks for the sign-in link, and shows no button that cannot work', () => {
    session(hub({ accounts: { google: false, pinHere: true } }));
    expect(signIn()).toContain('Open the sign-in link you were given.');
    expect(signIn()).not.toContain('Google');
    expect(signIn({ over: true, notice: 'x' })).not.toContain('data-second-window');
  });

  it('over a page that must stay it never goes to Google in this window', () => {
    session(hub(), { ended: maria });
    const booth = signIn({ over: true });
    expect(booth).not.toContain('google/start');
    expect(booth).toContain('Sign in with the PIN here');
    expect(booth).toMatch(/<a [^>]*target="_blank"[^>]*href="\/#\/signin-window"/);
    expect(booth).toContain('would close the service open here');
    session(hub({ accounts: { google: true, pinHere: false } }), { ended: maria });
    expect(signIn({ over: true })).not.toContain('data-pin-here');
    startApp('decks');
    expect(signIn({ over: true })).toContain('would close what is open here');
  });

  it('over a page a PIN had opened it asks for the PIN', () => {
    expect(signIn({ over: true })).toContain('class="keypad"');
  });

  it('from the booth computer’s keypad it leads to the account, not to another keypad', () => {
    const h = signIn({ over: true, onBack: () => {} });
    expect(h).toContain('data-second-window');
    expect(h).not.toContain('class="keypad"');
    expect(h).toContain('>Back<');
  });

  it('says why it asks again, with the tick off: whoever sits here now may be somebody else', () => {
    const now = Date.parse('2027-03-01T11:00:00.000Z');
    expect(endedWords(maria, now)).toContain('90 days');
    expect(endedWords({ ...maria, keep: false }, now)).not.toContain('90 days');
    expect(endedWords(maria, now - 86_400_000)).toContain('ended');
    session(hub(), { ended: maria });
    expect(signIn()).toContain('Sign in again');
    expect(signIn()).toContain('Maria Lopez');
    expect(signIn()).not.toContain('checked=""');
    const tick = (on: boolean) => html(createElement(KeepTick, { on, set: () => {}, phone: false }));
    expect(tick(true)).toContain('Only on a computer of your own');
  });

  it('a person without this app: told so, with their address, the other app and Sign out', () => {
    session(hub({ person: maria }));
    const h = signIn();
    expect(h).toContain('Booth is not part of your access');
    expect(h).toContain('maria@example.org');
    expect(h).toContain('href="https://decks.example.org/"');
    expect(h).toContain('Sign out');
    expect(h).not.toContain('google/start');
    session(hub({ person: { ...maria, decks: false } }));
    expect(signIn()).not.toContain('decks.example.org');
    expect(signIn()).toContain('data-ask-access');
  });

  it('a page that could not be loaded points to no menu: the sign-in has none', () => {
    const at = (route: string) => html(createElement(PageError, { route, retry: () => {} }));
    expect(at('signin')).toContain('Check the connection, then press Try again.');
    expect(at('signin')).not.toContain('menu');
    expect(at('library')).toContain('use the menu above');
  });
});

describe('what the hub is asked while a page waits', () => {
  let answer: () => unknown;
  const asked: string[] = [];
  beforeEach(() => {
    asked.length = 0;
    useToasts.setState({ list: [] });
    vi.stubGlobal('document', { hidden: false });
    vi.stubGlobal('fetch', async (url: string) => {
      asked.push(url.replace('/api/v1', ''));
      return Response.json(answer());
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.stubGlobal('document', undefined);
  });

  it('access that an admin gives opens the page by itself; a hidden page asks nothing', async () => {
    vi.useFakeTimers();
    session(hub({ person: maria }));
    let person: MePerson = maria;
    answer = () => hub({ role: person.booth === 'run' ? 'operate' : null, person });
    const off = watchAccess();
    await vi.advanceTimersByTimeAsync(10_500);
    expect(useSession.getState().me?.role).toBeNull();
    person = { ...maria, booth: 'run' };
    await vi.advanceTimersByTimeAsync(10_000);
    expect(useSession.getState().me?.role).toBe('operate');
    const before = asked.length;
    vi.stubGlobal('document', { hidden: true });
    await vi.advanceTimersByTimeAsync(60_000);
    vi.stubGlobal('document', { hidden: false });
    off();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(asked.length).toBe(before);
  });

  it('the edit PIN on the booth computer says what is missing, only there and only during a service', async () => {
    const boothComputer = { id: 'b', name: 'Booth PC', pin: true, lockAfterMin: 0 };
    let mode = 'live';
    answer = () => ({ mode });
    const said = async (me: AuthMeRes) => {
      useToasts.setState({ list: [] });
      session(me);
      await sayEditPin();
      return useToasts.getState().list.map((x) => x.text);
    };
    expect(await said(hub({ role: 'edit', boothComputer }))).toEqual([
      'This is the edit PIN: you can prepare, but not run the service. To run it, lock Booth and enter the booth PIN.',
    ]);
    expect(await said(hub({ role: 'operate', boothComputer }))).toEqual([]);
    expect(await said(hub({ role: 'edit' }))).toEqual([]);
    expect(await said(hub({ role: 'edit', boothComputer, person: maria }))).toEqual([]);
    mode = 'idle';
    expect(await said(hub({ role: 'edit', boothComputer }))).toEqual([]);
  });
});

describe('LoginView', () => {
  const boothComputer = { id: 'b', name: 'Booth PC', pin: true, lockAfterMin: 0 };

  it('the booth computer: its name and the keypad, the account small below', () => {
    session(hub({ boothComputer }));
    const h = login();
    expect(h).toContain('Booth PC');
    expect(h).toContain('Enter the booth PIN');
    expect(h).toContain('class="keypad"');
    expect(h).toContain('Sign in with your account');
  });

  it('a booth computer without a PIN: one button', () => {
    session(hub({ boothComputer: { ...boothComputer, pin: false } }));
    expect(login()).toContain('Open Booth');
    expect(login()).not.toContain('class="keypad"');
  });

  it('a hub without accounts: the PIN form, and not a word about accounts', () => {
    session(hub({ accounts: undefined }));
    expect(login()).toContain('Enter the operate or edit PIN');
    expect(login()).not.toMatch(/Google|account|Keep me/);
  });

  it('the text over a page that was signed out changes only for a person who lost Booth', () => {
    for (const fallback of [true, false]) {
      expect(signedOutMessage(undefined, fallback)).toBe(sessionEndedMessage(fallback));
      expect(signedOutMessage(hub(), fallback)).toBe(sessionEndedMessage(fallback));
      expect(signedOutMessage(hub({ person: maria }), fallback)).toContain('no longer part of your access');
      expect(signedOutMessage(hub({ person: maria, role: 'edit' }), true)).toContain(
        'no longer lets you run',
      );
    }
  });
});

describe('the words over a booth computer’s page', () => {
  const boothComputer = { id: 'b', name: 'Booth PC', pin: true, lockAfterMin: 0 };

  it('locked, only after a lock, and only Booth', () => {
    expect(signedOutMessage(hub({ boothComputer }), false, true)).toMatch(
      /^Booth is locked on this computer\./,
    );
    const changed = signedOutMessage(hub({ boothComputer }), false);
    expect(changed).toContain('Your sign-in on this computer has ended.');
    expect(changed).toContain('The booth PIN may have been changed');
    expect(signedOutMessage(hub({ boothComputer: { ...boothComputer, pin: false } }), false)).not.toContain(
      'PIN',
    );
    const lost = signedOutMessage(hub({ boothComputer, person: maria }), false);
    expect(lost).toContain('Booth is no longer part of your access. Enter the booth PIN, or ask an admin.');
    for (const w of [changed, lost]) expect(w).not.toContain('locked');
  });

  it('while this computer runs the outputs it says so, whatever ended the session', () => {
    expect(signedOutMessage(hub({ boothComputer }), true, true)).toBe(sessionEndedMessage(true));
  });
});

describe('the pages an address opens', () => {
  const arrivals = (now: object, over = false) => {
    put(useArrival, { now } as ReturnType<typeof useArrival.getState>);
    return html(createElement(Arrivals, { over }));
  };

  it('reloaded in the middle: open the link again, with the other ways in below', () => {
    expect(arrivals({ kind: 'signin' })).toContain(enAccounts['acc.linkReload']);
    const h = arrivals({ kind: 'join' });
    expect(h).toContain(enAccounts['acc.joinReload']);
    expect(h).toContain('google/start');
  });

  it('a refused address is shown exactly, to copy, and another account is offered', () => {
    const h = arrivals({ kind: 'error', code: 'refused', email: 'sam@example.org' });
    expect(h).toContain('sam@example.org');
    expect(h).toContain('Copy');
    expect(h).toContain('Use a different Google account');
    expect(h).toContain('I was invited now: try again');
    const links = [...h.matchAll(/href="([^"]*google\/start[^"]*)"/g)].map((m) => m[1]);
    expect(links).toHaveLength(2);
    expect(links[0]).toBe(links[1]);
    expect(arrivals({ kind: 'error', code: 'suspended' })).toContain('>Try again<');
    expect(arrivals({ kind: 'error', code: 'cancelled' })).not.toContain('data-google-again');
  });

  it('an invitation that is over: who has joined goes on with Google, who has just tried it asks for a new one', () => {
    expect(enAccounts['acc.joinEnded']).toContain('If you have joined already, just continue with Google.');
    expect(failedWords('invitation_ended')).toContain('Ask for a new one.');
    expect(failedWords('invitation_ended')).not.toContain('continue with Google');
  });

  it('a second Google account: whose it will be, and no list of what a new person gets', () => {
    const info = {
      decks: true,
      booth: 'none' as const,
      by: 'Ruth',
      email: 'tom.home@example.org',
      name: 'Tom O.',
      expiresAt: '2026-12-27T10:00:00.000Z',
    };
    const second = html(createElement(JoinCard, { info: { ...info, person: 'Tom Okafor' } }));
    expect(second).toContain('Add this Google account to Tom Okafor?');
    expect(second).toContain('You will come to the same decks.');
    expect(second).toContain('tom.home@example.org');
    expect(second).not.toContain('You will be able to open');
    const first = html(createElement(JoinCard, { info }));
    expect(first).toContain('Join as Tom O.?');
    expect(first).toContain('You will be able to open');
  });

  it('every code says something, and shows no code', () => {
    for (const code of [
      'refused',
      'suspended',
      'no_decks',
      'no_booth',
      'invitation_ended',
      'unverified',
      'cancelled',
      'expired',
      'google_down',
      'google_setup',
      'clock',
      'restarting',
      'accounts_off',
      'failed',
      'news',
    ]) {
      const w = failedWords(code, 'sam@example.org');
      expect(w, code).toMatch(/[.:]$/);
      expect(w, code).not.toMatch(/err\.|_|!/);
    }
    expect(failedWords('news')).toBe(failedWords('failed'));
  });

  it('someone signed in goes on to the app, or back to the page under it', () => {
    session(hub({ role: 'edit', person: { ...maria, booth: 'prepare' } }));
    expect(arrivals({ kind: 'error', code: 'cancelled' })).toContain('Go to Booth');
    // Not "Sign in to Booth": they are.
    expect(arrivals({ kind: 'error', code: 'cancelled' })).toContain('You are signed in as Maria Lopez');
    expect(arrivals({ kind: 'error', code: 'cancelled' })).not.toContain('Sign in to Booth');
    expect(arrivals({ kind: 'error', code: 'cancelled' }, true)).toContain('Not now');
  });

  it('a link pasted over someone’s page asks before it signs in', () => {
    session(hub({ role: 'edit', person: { ...maria, booth: 'prepare' } }));
    const h = arrivals({ kind: 'signin', secret: 'x'.repeat(43) }, true);
    expect(h).toContain('You are signed in here as Maria Lopez.');
    expect(h).toContain('Not now');
  });

  it('the second window says to go back once someone is signed in', () => {
    expect(arrivals({ kind: 'window' })).toContain('google/start');
    session(hub({ role: 'operate', person: { ...maria, booth: 'run' } }));
    expect(arrivals({ kind: 'window' })).toContain('Close this window and go back');
  });

  it('the hub away: says so, with another try', () => {
    session(undefined, { status: 'error' });
    expect(arrivals({ kind: 'join-as' })).toContain('Try again');
  });

  it('what an invitation gives, each app in a line', () => {
    const h = html(createElement(Gives, { of: { decks: true, booth: 'prepare' } }));
    expect(h).toContain('You cannot go live.');
    expect(html(createElement(Gives, { of: { decks: true, booth: 'none' } }))).not.toContain('Booth');
  });
});

describe('the account', () => {
  const rows: SessionRow[] = [
    {
      id: 'a',
      device: 'Safari on iPhone',
      app: 'decks',
      signedIn: '2026-12-01T10:00:00.000Z',
      lastSeen: '2026-12-02T10:00:00.000Z',
      until: '2027-03-01T10:00:00.000Z',
    },
    {
      id: 'b',
      device: 'Chrome on Windows',
      app: 'booth',
      signedIn: '2026-12-01T10:00:00.000Z',
      lastSeen: '2026-12-03T10:00:00.000Z',
      until: '2027-03-01T10:00:00.000Z',
    },
    {
      id: 'c',
      device: 'Firefox on Linux',
      app: 'decks',
      signedIn: '2026-12-01T10:00:00.000Z',
      lastSeen: '2026-12-01T10:00:00.000Z',
      until: '2027-03-01T10:00:00.000Z',
      here: true,
    },
  ];
  const list = (r: SessionRow[]) =>
    html(createElement(DeviceList, { rows: r, busy: false, onEnd: () => {}, onEndOthers: () => {} }));

  it('devices: this one first and without End, the others by their last use', () => {
    const h = list(rows);
    expect([...h.matchAll(/data-device="(\w)"/g)].map((m) => m[1])).toEqual(['c', 'b', 'a']);
    expect(h.match(/>End</g)).toHaveLength(2);
    expect(h).toContain('This device');
    expect(h).toContain('Sign out everywhere else');
    expect(list(rows.slice(1))).not.toContain('Sign out everywhere else');
  });

  it('what a person may open', () => {
    const h = html(createElement(MayOpen, { person: { decks: true, booth: 'run', admin: true } }));
    expect(h).toContain('run services');
    expect(h).toContain('Admin');
  });

  it('the window: name, address, teams, the other app and Sign out; People for an admin in Decks', () => {
    const p = { ...maria, booth: 'run' as const, teams: [{ id: 't', name: 'Youth' }] };
    const win = () => html(createElement(AccountWindow, { onClose: () => {} }));
    session(hub({ role: 'operate', person: p }));
    expect(win()).toContain('maria@example.org');
    expect(win()).toContain('Youth');
    expect(win()).toContain('Open Decks');
    expect(win()).toContain('data-sign-out');
    startApp('decks');
    expect(win()).toContain('Open Booth');
    expect(win()).not.toContain('#/people');
    session(hub({ role: 'operate', person: { ...p, admin: true } }));
    expect(win()).toContain('href="#/people"');
    session(hub({ role: 'operate', cap: 'light', person: { ...p, admin: true } }));
    expect(win()).not.toContain('#/people');
  });

  it('without the hub: the name, and nothing that needs it', () => {
    session(undefined, { status: 'offline', offlineRole: 'edit', offlinePerson: maria });
    const h = html(createElement(AccountWindow, { onClose: () => {} }));
    expect(h).toContain('Maria Lopez');
    expect(h).not.toMatch(/data-sign-out|>Change<|>End</);
  });

  it('the button has the first name, and the whole one in its title; a phone the picture only', () => {
    expect(firstName('  Maria   Lopez ')).toBe('Maria');
    expect(html(createElement(NavAccountButton, { name: 'Maria Lopez' }))).toMatch(
      /title="Your account \(Maria Lopez\)".*>Maria</,
    );
    expect(html(createElement(AccountButton, { name: 'Maria Lopez', small: true }))).not.toContain('>Maria<');
  });
});

describe('the strings', () => {
  it('share no key with the other catalogs, and have no exclamation mark', () => {
    for (const [k, v] of Object.entries(enAccounts)) {
      expect(Object.hasOwn(en, k) || Object.hasOwn(enCompact, k), k).toBe(false);
      expect(String(v), k).not.toContain('!');
    }
  });
});
