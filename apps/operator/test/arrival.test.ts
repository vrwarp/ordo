/**
 * The addresses that sign someone in (design/34 §3; views/auth/arrival.ts and links.ts): what each one is, that a secret
 * leaves the address bar and the history before anything else and is kept nowhere, that a page that runs already stays
 * where it was, and what a tab remembers on its way to Google and back.
 */
import type { AuthMeRes } from '@ordo/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  askedBefore,
  keepChoice,
  leaveArrival,
  parseArrival,
  rememberKeep,
  rememberPlace,
  startArrivals,
  useArrival,
} from '../src/views/auth/arrival.ts';
import { googleHref, inAppBrowser, signInWith } from '../src/views/auth/google.ts';
import { appUrl, opens } from '../src/views/auth/links.ts';

const SECRET = 'S3cret_s3cret-s3cretS3cret_s3cret-s3cret123';

const kept = new Map<string, string>();
/** Every address the page put into the history, in order. */
let written: string[] = [];
let onHash: ((e: { oldURL: string }) => void) | undefined;
let stop = () => {};
const at = (hash: string) => {
  (globalThis as unknown as { location: { hash: string } }).location.hash = hash;
};
/** A page loaded at `hash`, in the same tab as before. */
function load(hash: string): void {
  stop();
  written = [];
  at(hash);
  stop = startArrivals();
}
/** The address changes while the page is open. */
function go(from: string, to: string): void {
  at(to);
  onHash?.({ oldURL: `https://op.example.org/${from}` });
}

beforeEach(() => {
  kept.clear();
  vi.stubGlobal('location', { pathname: '/', search: '', hash: '' });
  vi.stubGlobal('sessionStorage', {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  });
  vi.stubGlobal('history', {
    replaceState: (_s: unknown, _t: string, url: string) => {
      written.push(url);
      at(url.includes('#') ? url.slice(url.indexOf('#')) : '');
    },
  });
  vi.stubGlobal('window', {
    addEventListener: (_t: string, fn: typeof onHash) => (onHash = fn),
    removeEventListener: () => (onHash = undefined),
  });
});
afterEach(() => {
  stop();
  stop = () => {};
  useArrival.setState({ now: undefined });
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('parseArrival', () => {
  it('knows the pages, and no other address', () => {
    expect(parseArrival(`#/signin/${SECRET}`)).toEqual({ kind: 'signin', secret: SECRET });
    expect(parseArrival(`#/join/${SECRET}`)).toEqual({ kind: 'join', secret: SECRET });
    expect(parseArrival('#/join-as')).toEqual({ kind: 'join-as' });
    expect(parseArrival('#/signin-window')).toEqual({ kind: 'window' });
    for (const h of ['', '#', '#/', '#/live', '#/library/signin', '#/edit/join'])
      expect(parseArrival(h), h).toBeUndefined();
  });

  it('an address that names no secret, or something else, has none', () => {
    expect(parseArrival('#/signin')).toEqual({ kind: 'signin' });
    expect(parseArrival('#/join/short')).toEqual({ kind: 'join' });
    expect(parseArrival('#/join/a%20b%3Cscript%3Eabcdef')).toEqual({ kind: 'join' });
  });

  it('an error has a code of ours, and an address only when it looks like one', () => {
    expect(parseArrival('#/signin-error/refused/sam%40example.org')).toEqual({
      kind: 'error',
      code: 'refused',
      email: 'sam@example.org',
    });
    expect(parseArrival('#/signin-error/refused/call%20this%20number')).toEqual({
      kind: 'error',
      code: 'refused',
    });
    expect(parseArrival('#/signin-error/refused/%E0%A4%A')).toEqual({ kind: 'error', code: 'refused' });
    expect(parseArrival('#/signin-error/<b>')).toEqual({ kind: 'error', code: 'failed' });
  });
});

describe('a secret', () => {
  it.each(['signin', 'join'] as const)(
    '%s: is out of the address as the page starts, and stored nowhere',
    (kind) => {
      load(`#/${kind}/${SECRET}`);
      expect(useArrival.getState().now).toEqual({ kind, secret: SECRET });
      expect(location.hash).toBe(`#/${kind}`);
      expect(written.join()).not.toContain(SECRET);
      expect([...kept.values()].join()).not.toContain(SECRET);
    },
  );

  it('a reload in the middle finds the page without it', () => {
    load(`#/join/${SECRET}`);
    load(location.hash);
    expect(useArrival.getState().now).toEqual({ kind: 'join' });
  });

  it('pasted into a page that is open: the page stays where it was', () => {
    load('#/edit/deck1');
    expect(useArrival.getState().now).toBeUndefined();
    go('#/edit/deck1', `#/signin/${SECRET}`);
    expect(useArrival.getState().now).toEqual({ kind: 'signin', secret: SECRET });
    expect(location.hash).toBe('#/edit/deck1');
    expect(written.join()).not.toContain(SECRET);
    leaveArrival();
    expect(location.hash).toBe('#/edit/deck1');
    expect(useArrival.getState().now).toBeUndefined();
  });

  it('a second one over the first page: again without it in the address', () => {
    load(`#/signin/${SECRET}`);
    go('#/signin', `#/join/${SECRET}x`);
    expect(useArrival.getState().now).toEqual({ kind: 'join', secret: `${SECRET}x` });
    expect(location.hash).toBe('#/join');
  });
});

describe('to Google and back', () => {
  it('comes back to where the page was, once', () => {
    load('#/edit/deck1');
    rememberPlace();
    load('');
    expect(location.hash).toBe('#/edit/deck1');
    load('');
    expect(location.hash).toBe('');
  });

  it('never comes back to a sign-in page, nor after a quarter of an hour', () => {
    load(`#/signin/${SECRET}`);
    rememberPlace();
    expect(kept.size).toBe(0);
    vi.useFakeTimers();
    load('#/live');
    rememberPlace();
    vi.advanceTimersByTime(16 * 60_000);
    load('');
    expect(location.hash).toBe('');
  });

  it('an error in between keeps the place for the next try', () => {
    load('#/edit/deck1');
    rememberPlace();
    load('#/signin-error/cancelled');
    expect(useArrival.getState().now).toEqual({ kind: 'error', code: 'cancelled' });
    leaveArrival();
    expect(location.hash).toBe('#/edit/deck1');
  });

  it('the second window is still one when Google sends it back to the start page', () => {
    load('#/signin-window');
    load('');
    expect(useArrival.getState().now).toEqual({ kind: 'window' });
    leaveArrival();
    load('');
    expect(useArrival.getState().now).toBeUndefined();
  });

  it('the tick is as it was chosen', () => {
    expect(keepChoice()).toBeUndefined();
    rememberKeep(true);
    expect(keepChoice()).toBe(true);
    rememberKeep(false);
    expect(keepChoice()).toBe(false);
  });
});

describe('links', () => {
  const loc = (hostname: string, port = '') => ({ protocol: 'https:', hostname, port, search: '' });

  it('the other app: its own host name, its path, or its page in the demo', () => {
    expect(appUrl('decks', '', loc('op.example.org'))).toBe('https://decks.example.org/');
    expect(appUrl('booth', '#/join/x', loc('decks.example.org', '8443'))).toBe(
      'https://op.example.org:8443/#/join/x',
    );
    expect(appUrl('decks', '', loc('hub.example.org'))).toBe('https://decks.example.org/');
    expect(appUrl('decks', '', loc('192.0.2.7', '8080'))).toBe('/decks/');
    expect(appUrl('booth', '', loc('192.0.2.7', '8080'))).toBe('/');
    expect(appUrl('decks', '', { ...loc('demo.example.org'), search: '?simple=1' }, true)).toBe(
      './decks.html?simple=1',
    );
    expect(appUrl('booth', '', loc('demo.example.org'), true)).toBe('./');
  });

  it('a phone asks for the light session, where the hub grants one', () => {
    const me = { caps: ['full', 'light', 'view'] } as unknown as AuthMeRes;
    expect(signInWith(me, { keep: false, phone: true, app: 'decks' })).toEqual({
      app: 'decks',
      keep: false,
      cap: 'light',
    });
    expect(signInWith(me, { keep: true, phone: false, app: 'booth' })).toEqual({ app: 'booth', keep: true });
    expect(signInWith(undefined, { keep: true, phone: true, app: 'booth' })).toEqual({
      app: 'booth',
      keep: true,
    });
    expect(googleHref({ app: 'decks', keep: true, cap: 'light' })).toBe(
      '/api/v1/auth/google/start?app=decks&keep=1&cap=light',
    );
    expect(googleHref({ app: 'booth', keep: false })).toBe('/api/v1/auth/google/start?app=booth');
  });

  it('what a person may open', () => {
    expect(opens({ decks: false, booth: 'none' }, 'decks')).toBe(false);
    expect(opens({ decks: false, booth: 'prepare' }, 'booth')).toBe(true);
    expect(opens({ decks: false, booth: 'none', admin: true }, 'booth')).toBe(false);
  });

  it('a browser inside another app', () => {
    const iphone =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)';
    expect(inAppBrowser(`${iphone} Mobile/15E148 Instagram 300.0`)).toBe(true);
    expect(inAppBrowser(`${iphone} Mobile/15E148 [FBAN/FBIOS;FBAV/450.0]`)).toBe(true);
    expect(inAppBrowser('Mozilla/5.0 (Linux; Android 15; Pixel 8 Build/AP3A; wv) Chrome/140.0')).toBe(true);
    expect(inAppBrowser(`${iphone} Version/18.5 Mobile/15E148 Safari/604.1`)).toBe(false);
    expect(inAppBrowser('Mozilla/5.0 (X11; Linux x86_64) Chrome/140.0 Safari/537.36')).toBe(false);
  });
});

describe('an assistant', () => {
  it('gives a link for pictures, whose key leaves the address', () => {
    load(`#/picture/${SECRET}`);
    expect(useArrival.getState().now).toEqual({ kind: 'picture', secret: SECRET });
    expect(written.join()).not.toContain(SECRET);
  });
  it('is not forgotten where Google brings somebody back who opens only the other app', () => {
    load('#/assistant/abc-123');
    rememberPlace();
    load('#/signin-error/no_booth');
    expect(askedBefore()).toBe('#/assistant/abc-123');
    leaveArrival();
    expect(askedBefore()).toBe('');
  });
});
