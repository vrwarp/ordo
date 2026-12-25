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
vi.mock('../src/state/session.ts', () => ({ logout }));

const { guardedLogout } = await import('../src/state/signOut.ts');
const { markBypassBeforeUnload, setDraftJournalBackendForTests } = await import(
  '../src/state/draftJournal.ts'
);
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
});
