/**
 * A show and the other tabs of its browser (state/copies.ts, design/34 §3.3): whichever of them deletes a person's copies
 * leaves what the show still needs, and that goes when the show is over.
 */
import type { AuthMeRes, MePerson } from '@ordo/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeIndexedDb, fakeLocks, web } from './fakeBrowser.ts';

let answer: Partial<AuthMeRes> = {};
vi.mock('../src/lib/layout.ts', () => ({ thisIsPhone: () => false }));
vi.mock('@ordo/client', async (orig) => ({
  ...(await orig<typeof import('@ordo/client')>()),
  api: vi.fn(async (path: string) => (path === '/auth/me' ? answer : {})),
}));

type Copies = typeof import('../src/state/copies.ts');
type Session = typeof import('../src/state/session.ts');

const dbs = new Map<string, Map<string, unknown>>();
let local = web();
let locks: ReturnType<typeof fakeLocks>;
let files: Set<string>;
let win: EventTarget;

const MARIA: MePerson = {
  id: 'maria',
  name: 'Maria',
  email: 'maria@example.org',
  decks: true,
  booth: 'none',
  admin: false,
  teams: [],
  until: new Date(Date.now() + 86_400_000).toISOString(),
  keep: true,
};
const NOBODY_HERE = { role: null, accounts: { google: true, pinHere: false } } as Partial<AuthMeRes>;

/** A tab: modules of its own, and what tabs share is the browser's. */
async function tab(): Promise<{ copies: Copies; session: Session }> {
  vi.resetModules();
  const session = await import('../src/state/session.ts');
  session.startApp('decks');
  return { copies: await import('../src/state/copies.ts'), session };
}
/** What Maria's pages and the window of her show have written. */
function written() {
  dbs.set(
    'ordo-operator',
    new Map([
      ['library:maria', 'her decks'],
      ['show-deck:maria', 'her show'],
      ['show-state:maria', 'her show'],
      ['core', 'the service'],
    ]),
  );
  dbs.set('ordo-drafts:maria', new Map([['pres:1', 'her draft']]));
  dbs.set('ordo-output', new Map([['config:show-1', 'her show']]));
  files = new Set(['ordo-files', 'ordo-cache']);
  local.setItem('ordo.op.lastPerson', JSON.stringify(MARIA));
}
const has = (words: string) => JSON.stringify([...dbs].map(([n, m]) => [n, [...m]])).includes(words);
const pending = () => local.getItem('ordo.op.forget');
const wait = (ms = 60) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers({ now: Date.now() });
  dbs.clear();
  local = web();
  locks = fakeLocks();
  win = new EventTarget();
  vi.stubGlobal('localStorage', local);
  vi.stubGlobal('sessionStorage', web());
  vi.stubGlobal('indexedDB', fakeIndexedDb(dbs));
  vi.stubGlobal('location', { hash: '', hostname: 'decks.example.org', reload: vi.fn() });
  vi.stubGlobal('window', win);
  vi.stubGlobal('caches', { delete: async (n: string) => files.delete(n) });
  const root = { removeEntry: async (n: string) => void files.delete(n) };
  vi.stubGlobal('navigator', { locks, storage: { getDirectory: async () => root } });
  written();
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('a show that runs in another tab', () => {
  let show: Copies;
  beforeEach(async () => {
    show = (await tab()).copies;
    show.holdShow('show-1', 'maria');
  });
  /** Her sign-in has ended, and this tab opens then. */
  const opensHere = async () => {
    const { session } = await tab();
    answer = NOBODY_HERE;
    await Promise.all([session.refreshSession(), wait()]);
  };

  it('keeps its deck and its pictures when the sign-in has ended; her library goes', async () => {
    await opensHere();
    expect(has('her decks')).toBe(false);
    expect(dbs.get('ordo-operator')!.get('show-deck:maria')).toBe('her show');
    expect(dbs.get('ordo-output')!.size).toBe(1);
    expect(files.size).toBe(2);
    // And as long as it runs.
    await wait(60_000);
    expect(files.size).toBe(2);
    await show.letShowGo('show-1');
    await Promise.all([show.showOver('maria'), wait()]);
    expect(has('her show')).toBe(false);
    expect(files.size).toBe(0);
    expect(has('her draft')).toBe(true);
    expect(pending()).toBeNull();
  });
  it('that is closed instead: this page sees it, and what was left goes', async () => {
    await opensHere();
    locks.closed();
    await wait(16_000);
    expect(has('her show')).toBe(false);
    expect(files.size).toBe(0);
    expect(pending()).toBeNull();
  });
  it('is still there after signing out here, until it has ended; the draft goes at once', async () => {
    const { session } = await tab();
    answer = { ...NOBODY_HERE, person: MARIA };
    await Promise.all([session.refreshSession(), wait()]);
    await Promise.all([session.logout(), wait()]);
    expect(has('her d')).toBe(false);
    expect(has('her show')).toBe(true);
    const next = (await tab()).copies;
    await Promise.all([next.finishForgetting(), wait()]);
    expect(files.size).toBe(2);
    await show.letShowGo('show-1');
    await wait(6000);
    expect(has('her show')).toBe(false);
    expect(files.size).toBe(0);
  });
  it('and she signs in again: nothing of it goes afterwards, it is hers', async () => {
    await opensHere();
    expect(pending()).not.toBeNull();
    const { session } = await tab();
    answer = { ...NOBODY_HERE, person: MARIA };
    await Promise.all([session.refreshSession(), wait()]);
    expect(pending()).toBeNull();
    await show.letShowGo('show-1');
    await wait(16_000);
    expect(has('her show')).toBe(true);
  });
  it('keeps the files of the service when Booth has the same address, and Booth’s own copy goes', async () => {
    const booth = (await tab()).copies;
    await Promise.all([booth.forgetCopies({ scope: '', service: true }), wait()]);
    expect(has('the service')).toBe(false);
    expect(has('her show')).toBe(true);
    expect(files.has('ordo-files')).toBe(true);
    await show.letShowGo('show-1');
    await Promise.all([booth.forgetCopies({ scope: '', service: true }), wait()]);
    expect(dbs.has('ordo-operator')).toBe(false);
    expect(files.has('ordo-files')).toBe(false);
  });
});

describe('the tab of a show', () => {
  it('holds it again after a reload before anything goes, also when her sign-in has ended', async () => {
    const before = (await tab()).copies;
    before.holdShow('show-1', 'maria');
    await wait(60_000);
    win.dispatchEvent(new Event('pagehide'));
    locks.closed();
    // Another tab looks just then.
    const other = (await tab()).copies;
    await Promise.all([other.copiesWait('maria', true), wait()]);
    expect(files.size).toBe(2);
    sessionStorage.setItem('ordo.show', JSON.stringify({ id: 'show-1', deckId: 'd', scope: 'maria' }));
    const page = (await tab()).copies;
    await Promise.all([page.finishForgetting(), wait()]);
    sessionStorage.removeItem('ordo.show');
    await wait(60_000);
    expect(has('her show')).toBe(true);
    expect(files.size).toBe(2);
    expect(await page.showsRunning()).toEqual(new Set(['maria']));
  });
  it('does not begin again what has ended there', async () => {
    const { copies } = await tab();
    copies.holdShow('show-1', 'maria');
    await copies.letShowGo('show-1');
    copies.holdShow('show-1', 'maria');
    expect(await copies.showsRunning()).toEqual(new Set());
    expect(local.getItem('ordo.op.shows')).toBeNull();
  });
  it('without locks (no https) says every now and then that it is there', async () => {
    vi.stubGlobal('navigator', {});
    const show = (await tab()).copies;
    show.holdShow('show-1', 'maria');
    const other = (await tab()).copies;
    await wait(600_000);
    expect(await other.showsRunning()).toEqual(new Set(['maria']));
    // Closed: its timers are gone (which sets the clock back, too).
    const closed = Date.now();
    vi.clearAllTimers();
    vi.setSystemTime(closed + 151_000);
    expect(await other.showsRunning()).toEqual(new Set());
  });
});
