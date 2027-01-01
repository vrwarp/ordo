/**
 * Signing out asks about unsaved work first, from every page that offers it (state/signOut.ts). `logout` itself asks
 * nothing, so nothing but the guard and the session's own module may call it.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APP } from './importGraph.ts';

const ask = vi.hoisted(() => vi.fn());
const logout = vi.hoisted(() => vi.fn(async () => undefined));
const sure = vi.hoisted(() => vi.fn<(...words: unknown[]) => Promise<boolean>>());
vi.mock('../src/components/Confirm.tsx', () => ({ choiceDialog: ask, confirmDialog: sure }));
const app = vi.hoisted(() => ({
  now: 'booth',
  scope: 'maria',
  show: false,
  accounts: true,
  role: 'edit',
  phone: false,
}));
vi.mock('../src/lib/layout.ts', () => ({ thisIsPhone: () => app.phone }));
vi.mock('../src/state/session.ts', () => ({
  logout,
  thisApp: () => app.now,
  scopeNow: () => app.scope,
  runsShow: () => app.show,
  currentRole: () => app.role,
  signOutForgets: () => true,
  hasAccounts: () => app.accounts,
}));

const { guardedLogout } = await import('../src/state/signOut.ts');
const { markBypassBeforeUnload, setDraftJournalBackendForTests } = await import(
  '../src/state/draftJournal.ts'
);
const { useLive } = await import('../src/state/live.ts');
const { useCapabilities } = await import('../src/lib/capabilities.ts');
const { useToasts } = await import('../src/state/toasts.ts');
const { saveForOthers } = await import('../src/state/signOut.ts');
const { clearUnsavedRegistryForTests, upsertUnsaved } = await import('../src/state/unsaved.ts');

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? sources(p) : /(?<!\.test)\.tsx?$/.test(n) ? [p] : [];
  });
}

describe('sign out', () => {
  beforeEach(() => setDraftJournalBackendForTests());
  afterEach(() => {
    clearUnsavedRegistryForTests();
    markBypassBeforeUnload(false);
    vi.clearAllMocks();
  });
  const unsaved = (o: { save?: () => Promise<boolean>; discard?: () => void } = {}) =>
    upsertUnsaved({
      key: 'playlist:p',
      kind: 'playlist',
      id: 'p',
      label: 'Playlist: Easter',
      route: { name: 'playlists', id: 'p' },
      save: o.save ?? (async () => true),
      discard: o.discard ?? (() => undefined),
    });

  it('is asked for through the guard on every page', () => {
    const src = join(APP, 'src');
    const direct = sources(src)
      .filter((f) =>
        /import\s*\{[^}]*\blogout\b[^}]*\}\s*from\s*'[^']*\/session\.ts'/.test(readFileSync(f, 'utf8')),
      )
      .map((f) => f.slice(src.length + 1).replaceAll('\\', '/'));
    expect(direct).toEqual(['state/signOut.ts']);
  });

  it('goes at once when nothing is unsaved', async () => {
    await guardedLogout();
    expect(ask).not.toHaveBeenCalled();
    expect(logout).toHaveBeenCalledTimes(1);
  });

  it('names what is unsaved, and stays when the person cancels or a save fails', async () => {
    unsaved({ save: async () => false });
    ask.mockResolvedValueOnce('cancel').mockResolvedValueOnce('save');
    await guardedLogout();
    expect(ask.mock.calls[0]![0].text).toContain('Playlist: Easter');
    await guardedLogout();
    expect(ask).toHaveBeenCalledTimes(2);
    expect(logout).not.toHaveBeenCalled();
  });

  it('discards first when told to', async () => {
    const discard = vi.fn();
    unsaved({ discard });
    ask.mockResolvedValueOnce('discard');
    await guardedLogout();
    expect(discard).toHaveBeenCalledTimes(1);
    expect(logout).toHaveBeenCalledTimes(1);
  });

  it('waits while this computer runs the service without the hub: nothing could open the page again', async () => {
    const was = useLive.getState();
    useLive.setState({ authority: 'fallback', state: { ...was.state, mode: 'live' } });
    await guardedLogout();
    expect(logout).not.toHaveBeenCalled();
    expect(
      useToasts
        .getState()
        .list.map((t) => t.text)
        .join(),
    ).toContain('is currently running the service without the hub');
    // A show of Decks is no service.
    app.now = 'decks';
    await guardedLogout();
    app.now = 'booth';
    useLive.setState({ authority: 'fallback', state: { ...was.state, mode: 'idle' } });
    await guardedLogout();
    expect(logout).toHaveBeenCalledTimes(2);
    useLive.setState(was);
  });

  describe('while this page runs a live service', () => {
    const was = useLive.getState();
    const caps = useCapabilities.getState().caps;
    beforeEach(() => {
      app.role = 'operate';
      useCapabilities.setState({ caps: { ...caps, windowManagement: true, hid: true } });
      useLive.setState({ authority: 'hub', state: { ...was.state, mode: 'live' } });
    });
    afterEach(() => {
      app.role = 'edit';
      app.phone = false;
      app.now = 'booth';
      useCapabilities.setState({ caps, forced: null });
      useLive.setState(was);
    });

    it('asks first, and stays signed in when the person does', async () => {
      sure.mockResolvedValueOnce(false);
      await guardedLogout();
      expect(sure.mock.calls[0]![0]).toBe('Sign out during the service?');
      expect(sure.mock.calls[0]![1]).toContain('is live');
      expect(logout).not.toHaveBeenCalled();
      sure.mockResolvedValueOnce(true);
      await guardedLogout();
      expect(sure).toHaveBeenCalledTimes(2);
      expect(logout).toHaveBeenCalledTimes(1);
    });

    it('asks nothing on a phone, on an edit-only device, for an editor, in Decks and with no service', async () => {
      app.phone = true;
      await guardedLogout();
      app.phone = false;
      useCapabilities.setState({ forced: 'edit' });
      await guardedLogout();
      useCapabilities.setState({ forced: null });
      app.role = 'edit';
      await guardedLogout();
      app.role = 'operate';
      app.now = 'decks';
      app.scope = '';
      await guardedLogout();
      app.scope = 'maria';
      app.now = 'booth';
      useLive.setState({ state: { ...was.state, mode: 'idle' } });
      await guardedLogout();
      expect(sure).not.toHaveBeenCalled();
      expect(logout).toHaveBeenCalledTimes(5);
    });
  });

  describe('while the hub says nothing', () => {
    const never = () => new Promise<boolean>(() => undefined);
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => {
      vi.useRealTimers();
      app.accounts = true;
    });
    const typing = () =>
      upsertUnsaved({
        key: 'playlist:q',
        kind: 'playlist',
        id: 'q',
        label: 'Playlist: Sunday',
        route: { name: 'playlists', id: 'q' },
        debouncePending: true,
        save: never,
        discard: () => undefined,
      });

    it('asks after three seconds, also about what is just being saved', async () => {
      typing();
      ask.mockResolvedValueOnce('discard');
      const going = guardedLogout();
      await vi.advanceTimersByTimeAsync(4000);
      expect(ask.mock.calls[0]![0].text).toContain('Playlist: Sunday');
      await going;
      expect(logout).toHaveBeenCalledTimes(1);
    });

    it('a save that gets no answer keeps the person signed in, and says so', async () => {
      unsaved({ save: never });
      useToasts.setState({ list: [] });
      ask.mockResolvedValueOnce('save');
      const going = guardedLogout();
      await vi.advanceTimersByTimeAsync(10_000);
      await going;
      expect(logout).not.toHaveBeenCalled();
      expect(useToasts.getState().list.map((t) => t.text)).toEqual([
        'The hub does not answer, so you are still signed in. Your changes are kept on this computer.',
      ]);
    });

    it('a hub without accounts is waited for, as before', async () => {
      app.accounts = false;
      typing();
      void guardedLogout();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(ask).not.toHaveBeenCalled();
      expect(logout).not.toHaveBeenCalled();
    });
  });

  describe('of Booth, with other tabs open', () => {
    let tab: BroadcastChannel;
    let asked: number;
    beforeEach(() => {
      asked = 0;
      tab = new BroadcastChannel('ordo-sign-out-booth');
      tab.onmessage = (e: MessageEvent<{ t: string }>) => {
        asked++;
        if (e.data.t === 'unsaved?') tab.postMessage({ t: 'unsaved', tab: '2', labels: ['Easter'] });
      };
    });
    afterEach(() => tab.close());

    it('they leave with this one, so what is unsaved there is asked about', async () => {
      ask.mockResolvedValueOnce('cancel');
      await guardedLogout();
      expect(ask.mock.calls[0]![0].text).toContain('Easter (in another tab)');
      expect(logout).not.toHaveBeenCalled();
    });

    it('while a service runs they stay, and nothing is asked', async () => {
      const was = useLive.getState();
      useLive.setState({ state: { ...was.state, mode: 'live' } });
      await guardedLogout();
      useLive.setState(was);
      expect(asked).toBe(0);
      expect(logout).toHaveBeenCalledTimes(1);
    });
  });

  describe('of Decks, with other tabs open', () => {
    /** Another tab of the same person, by what it says on the channel. */
    let tab: BroadcastChannel;
    let asked: string[];
    let failed: string | undefined;
    let presents: boolean | undefined;
    let labels: string[];
    beforeEach(() => {
      app.now = 'decks';
      presents = undefined;
      labels = ['Easter'];
      asked = [];
      failed = undefined;
      tab = new BroadcastChannel('ordo-sign-out');
      tab.onmessage = (e: MessageEvent<{ t: string }>) => {
        asked.push(e.data.t);
        if (e.data.t === 'unsaved?') tab.postMessage({ t: 'unsaved', tab: '2', labels, show: presents });
        else tab.postMessage({ t: 'saved', tab: '2', failed });
      };
    });
    afterEach(() => {
      tab.close();
      app.now = 'booth';
      app.scope = 'maria';
      app.show = false;
      vi.unstubAllGlobals();
    });
    it('names what is unsaved there, and saves it', async () => {
      ask.mockResolvedValueOnce('save');
      await guardedLogout();
      expect(ask.mock.calls[0]![0].text).toContain('Easter (in another tab)');
      expect(asked).toEqual(['unsaved?', 'save']);
      expect(logout).toHaveBeenCalledTimes(1);
    });
    it('stays signed in when that fails', async () => {
      ask.mockResolvedValueOnce('save');
      failed = 'Easter';
      await guardedLogout();
      expect(logout).not.toHaveBeenCalled();
    });
    it('a tab answers and saves for a person’s own tabs only', async () => {
      const heard: unknown[] = [];
      tab.onmessage = (e) => void heard.push(e.data);
      const save = vi.fn(async () => true);
      unsaved({ save });
      const off = saveForOthers();
      const wait = () => new Promise((r) => setTimeout(r, 60));
      tab.postMessage({ t: 'save', scope: 'ben' });
      await wait();
      expect(save).not.toHaveBeenCalled();
      tab.postMessage({ t: 'unsaved?', scope: 'maria' });
      await wait();
      tab.postMessage({ t: 'save', scope: 'maria' });
      await wait();
      expect(save).toHaveBeenCalledTimes(1);
      expect(heard).toMatchObject([
        { t: 'unsaved', labels: ['Playlist: Easter'], show: false },
        { t: 'saved' },
      ]);
      off();
    });
    it('a tab with a show says so', async () => {
      const heard: unknown[] = [];
      tab.onmessage = (e) => void heard.push(e.data);
      app.show = true;
      const off = saveForOthers();
      tab.postMessage({ t: 'unsaved?', scope: 'maria' });
      await vi.waitFor(() => expect(heard).toMatchObject([{ t: 'unsaved', labels: [], show: true }]));
      off();
    });
    const PRESENTING = ['Sign out', 'You are presenting. Signing out ends your show.', 'Sign out', true];
    it('asks first when one of them presents, and stays when the person does', async () => {
      presents = true;
      sure.mockResolvedValueOnce(false);
      await guardedLogout();
      expect(sure.mock.calls).toEqual([PRESENTING]);
      // Not about unsaved work as well: nothing happens.
      expect(ask).not.toHaveBeenCalled();
      expect(logout).not.toHaveBeenCalled();
      labels = [];
      sure.mockResolvedValueOnce(true);
      await guardedLogout();
      expect(sure).toHaveBeenCalledTimes(2);
      expect(logout).toHaveBeenCalledTimes(1);
    });
    it('the same for a show in this tab, and in one too busy to answer', async () => {
      labels = [];
      sure.mockResolvedValue(false);
      app.show = true;
      await guardedLogout();
      app.show = false;
      tab.onmessage = null;
      vi.stubGlobal('navigator', {
        locks: { query: async () => ({ held: [{ name: 'ordo-show-maria', mode: 'shared' }] }) },
      });
      await guardedLogout();
      expect(sure.mock.calls).toEqual([PRESENTING, PRESENTING]);
      expect(logout).not.toHaveBeenCalled();
    });
    it('no show, or one that a PIN began: no question', async () => {
      labels = [];
      vi.stubGlobal('navigator', { locks: { query: async () => ({ held: [{ name: 'ordo-show-ben' }] }) } });
      await guardedLogout();
      app.scope = '';
      app.show = true;
      await guardedLogout();
      expect(sure).not.toHaveBeenCalled();
      expect(logout).toHaveBeenCalledTimes(2);
    });
    it('a page that has said what is lost is not asked again: its card lies over every question', async () => {
      app.show = true;
      await guardedLogout(true);
      expect(sure).not.toHaveBeenCalled();
      expect(ask).not.toHaveBeenCalled();
      expect(logout).toHaveBeenCalledTimes(1);
    });
  });
});
