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
vi.mock('../src/components/Confirm.tsx', () => ({ choiceDialog: ask }));
const app = vi.hoisted(() => ({ now: 'booth' }));
vi.mock('../src/state/session.ts', () => ({
  logout,
  thisApp: () => app.now,
  scopeNow: () => 'maria',
  currentRole: () => 'edit',
  signOutForgets: () => true,
}));

const { guardedLogout } = await import('../src/state/signOut.ts');
const { markBypassBeforeUnload, setDraftJournalBackendForTests } = await import(
  '../src/state/draftJournal.ts'
);
const { useLive } = await import('../src/state/live.ts');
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
    ).toContain('runs the service without the hub');
    // A show of Decks is no service.
    app.now = 'decks';
    await guardedLogout();
    app.now = 'booth';
    useLive.setState({ authority: 'fallback', state: { ...was.state, mode: 'idle' } });
    await guardedLogout();
    expect(logout).toHaveBeenCalledTimes(2);
    useLive.setState(was);
  });

  describe('of Decks, with other tabs open', () => {
    /** Another tab of the same person, by what it says on the channel. */
    let tab: BroadcastChannel;
    let asked: string[];
    let failed: string | undefined;
    beforeEach(() => {
      app.now = 'decks';
      asked = [];
      failed = undefined;
      tab = new BroadcastChannel('ordo-sign-out');
      tab.onmessage = (e: MessageEvent<{ t: string }>) => {
        asked.push(e.data.t);
        if (e.data.t === 'unsaved?') tab.postMessage({ t: 'unsaved', tab: '2', labels: ['Easter'] });
        else tab.postMessage({ t: 'saved', tab: '2', failed });
      };
    });
    afterEach(() => {
      tab.close();
      app.now = 'booth';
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
      expect(heard).toMatchObject([{ t: 'unsaved', labels: ['Playlist: Easter'] }, { t: 'saved' }]);
      off();
    });
  });
});
