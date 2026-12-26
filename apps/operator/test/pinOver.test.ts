/**
 * "Use a PIN" where a person's page is open, or was (views/auth/SignIn.tsx, design/34 §3.3): the page says what that ends
 * before a PIN can be typed. Clicked through without a browser: each step is what `SignIn` draws next.
 */
import type { AuthMeRes, MePerson } from '@ordo/protocol';
import * as React from 'react';
import { createElement, isValidElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeIndexedDb } from './fakeBrowser.ts';

vi.stubGlobal('location', {
  protocol: 'https:',
  host: 'decks.example.org',
  hostname: 'decks.example.org',
  port: '',
  pathname: '/',
  search: '',
  hash: '',
  href: 'https://decks.example.org/',
  origin: 'https://decks.example.org',
});
const leave = vi.hoisted(() => vi.fn(async (_told?: boolean) => undefined));
vi.mock('../src/state/signOut.ts', () => ({ guardedLogout: leave }));
const { holdShow, letShowGo } = await import('../src/state/copies.ts');
const { setDraftJournalBackendForTests } = await import('../src/state/draftJournal.ts');
const { setRunning, setShowEnd, startApp, useSession } = await import('../src/state/session.ts');
const { clearUnsavedRegistryForTests, upsertUnsaved } = await import('../src/state/unsaved.ts');
const { SignIn } = await import('../src/views/auth/SignIn.tsx');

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
    domain: '',
    accounts: { google: true, pinHere: true },
    ...o,
  }) as AuthMeRes;

/** One component drawn by hand, with its state kept between two drawings. */
type Hooks = Record<string, unknown>;
const internals = (React as unknown as Record<string, { H: Hooks | null }>)
  .__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE!;
function page<P extends object>(draw: (p: P) => ReactElement | null, props: P) {
  const state: unknown[] = [];
  return () => {
    let n = 0;
    const was = internals.H;
    internals.H = {
      useState: (first: unknown) => {
        const i = n++;
        if (!(i in state)) state[i] = typeof first === 'function' ? first() : first;
        return [state[i], (v: unknown) => void (state[i] = v)];
      },
      useEffect: () => undefined,
      useCallback: (fn: unknown) => fn,
      useDebugValue: () => undefined,
      useSyncExternalStore: (_on: unknown, get: () => unknown) => get(),
    };
    try {
      return draw(props) as ReactElement<Record<string, () => void>>;
    } finally {
      internals.H = was;
    }
  };
}
const signIn = (o: object = {}) => page(SignIn, { phone: false, over: true, ...o });
/** Static rendering reads a store's initial state (see accountPages.test.ts). */
const html = (e: ReactElement) => {
  Object.assign(useSession.getInitialState(), useSession.getState());
  return renderToStaticMarkup(e);
};
const words = (e: ReactElement) => html(e).replace(/<[^>]+>/g, '|');
const soon = () => new Promise((r) => setTimeout(r, 20));
const typed = () =>
  upsertUnsaved({
    key: 'pres:1',
    kind: 'presentation',
    id: '1',
    label: 'Easter',
    route: { name: 'home' },
    save: async () => true,
    discard: () => undefined,
  } as unknown as Parameters<typeof upsertUnsaved>[0]);

let shows: string[];
const present = (scope: string) => {
  shows.push(`show-${Math.random()}`);
  holdShow(shows.at(-1)!, scope);
};
beforeEach(() => {
  shows = [];
  startApp('decks');
  setDraftJournalBackendForTests();
  // Maria's page, whose sign-in has ended.
  useSession.setState({ status: 'ready', me: hub({ person: maria }), ended: undefined }, true);
  setRunning({ scope: 'maria', stop: () => ({ serviceRuns: false }) });
  useSession.setState({ status: 'ready', me: hub(), ended: maria }, true);
});
afterEach(async () => {
  for (const id of shows) await letShowGo(id);
  setRunning(undefined);
  setShowEnd(undefined);
  clearUnsavedRegistryForTests();
  vi.clearAllMocks();
});

describe('a PIN over the page of a person', () => {
  it('says that the show ends and what is deleted, and only then asks for the PIN', async () => {
    present('maria');
    typed();
    const step = signIn();
    step().props.onPin!();
    await soon();
    const h = html(step());
    expect(h).not.toContain('class="keypad"');
    expect(words(step())).toContain(
      'Signing in with a PIN replaces your current sign-in, so this page will close. Your show ends. Unsaved changes made by Maria Lopez here will be discarded.',
    );
    // The way back is the plain one, and comes first.
    expect(h).toMatch(
      /<button[^>]*class="primary big"[^>]*>Back<.*<button[^>]*data-anyway[^>]*>Use a PIN anyway</,
    );
    step().props.onGo!();
    expect(html(step())).toContain('class="keypad"');
  });
  it('says one of the two when it is only that, and leads back to signing in again', async () => {
    typed();
    const step = signIn();
    step().props.onPin!();
    await soon();
    expect(words(step())).toContain('will close. Unsaved changes made by Maria Lopez');
    expect(words(step())).not.toContain('Your show ends.');
    step().props.onBack!();
    expect(html(step())).toContain('data-second-window');
    clearUnsavedRegistryForTests();
    present('maria');
    step().props.onPin!();
    await soon();
    expect(words(step())).toMatch(/will close\. Your show ends\.\|/);
  });
  it('knows of the draft that waits from another tab, or from before a reload', async () => {
    const drafts = new Map<string, unknown>([
      ['index', ['pres:1#2']],
      ['pres:1#2', { kind: 'presentation', updatedAt: Date.now(), page: '2' }],
    ]);
    vi.stubGlobal('indexedDB', fakeIndexedDb(new Map([['ordo-drafts:maria', drafts]])));
    setRunning(undefined);
    const step = signIn({ over: false });
    step().props.onPin!();
    await soon();
    expect(words(step())).toContain(
      'Signing in with a PIN replaces your current sign-in. Unsaved changes made by Maria Lopez here',
    );
    vi.stubGlobal('indexedDB', undefined);
  });
  it('is asked for at once when it ends nothing, over the page and on a plain one', async () => {
    for (const over of [true, false]) {
      const step = signIn({ over });
      step().props.onPin!();
      await soon();
      expect(html(step())).toContain('class="keypad"');
    }
  });
  it('a show that a PIN began goes on with a PIN; Booth is the same for everyone', async () => {
    present('');
    const step = signIn();
    step().props.onPin!();
    await soon();
    expect(html(step())).toContain('class="keypad"');
    startApp('booth');
    present('maria');
    typed();
    const booth = signIn();
    booth().props.onPin!();
    await soon();
    expect(html(booth())).toContain('class="keypad"');
  });
  it('does not take the keys of a running show: the step has no focus there', async () => {
    present('maria');
    const step = signIn();
    step().props.onPin!();
    await soon();
    expect(step().props.focus).toBe(false);
  });
});

describe('Decks taken away while her page is open', () => {
  beforeEach(() =>
    useSession.setState({ me: hub({ person: { ...maria, decks: false } }), ended: undefined }),
  );
  /** What the card of `SignIn` draws, one step further in. */
  const card = () => {
    const e = signIn()() as unknown as ReactElement<object> & { type: (p: object) => ReactElement };
    return page(e.type, e.props);
  };
  const press = (e: ReactElement): void => {
    const all = (n: unknown): ReactElement<Record<string, unknown>>[] =>
      Array.isArray(n)
        ? n.flatMap(all)
        : isValidElement<Record<string, unknown>>(n)
          ? [n, ...all(n.props.children)]
          : [];
    (all(e).find((b) => 'data-sign-out' in b.props)!.props.onClick as () => void)();
  };
  it('signing out says on the card what it ends: a question would lie behind the cover', async () => {
    setShowEnd(async () => undefined);
    typed();
    const step = card();
    press(step());
    await soon();
    expect(leave).not.toHaveBeenCalled();
    expect(words(step())).toContain(
      'Your show ends. Unsaved changes made by Maria Lopez here will be discarded.',
    );
    step().props.onGo!();
    expect(leave).toHaveBeenCalledWith(true);
  });
  it('with nothing to lose it signs out as before', async () => {
    press(card()());
    await soon();
    expect(leave).toHaveBeenCalledWith();
  });
});

it('the pages of this file are the real ones', () => {
  expect(renderToStaticMarkup(createElement(SignIn, { phone: false }))).toContain('auth-card');
});
