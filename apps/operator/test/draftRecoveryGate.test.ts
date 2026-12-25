import type { Playlist } from '@ordo/domain';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type DraftStoreBackend,
  journalFlushNow,
  journalPut,
  setDraftJournalBackendForTests,
} from '../src/state/draftJournal.ts';
import {
  checkStartupDraftRecovery,
  mayPromptRecovery,
  type RecoveryGate,
  resetDraftRecoveryForTests,
} from '../src/state/draftRecovery.ts';
import { emptyLibrary } from '../src/core/libraryStore.ts';
import { useLibrary } from '../src/state/library.ts';

/*
 * Stress test of 0.15.0, bug 4: "Restore unsaved drafts?" covered the live view in the middle of a service after a
 * reload of the operator tab. The library was loaded before the first live state had arrived, so the page still
 * read "no service is live" when it decided; a modal dialog then keeps every live key (Right, Escape) to itself.
 * The prompt now waits until the page knows the live state, and looks once more just before it opens.
 */

const idle: RecoveryGate = {
  loaded: true,
  regular: true,
  restricted: false,
  signedOut: false,
  operate: true,
  liveRunning: false,
  fallback: false,
  liveKnown: true,
  hubConnected: true,
  waited: false,
};

describe('mayPromptRecovery', () => {
  it('waits on an operator PC for the first live state from the hub', () => {
    // just after a reload: the library is there, the live state is still the empty one this page started with
    expect(mayPromptRecovery({ ...idle, liveKnown: false })).toBe(false);
    expect(mayPromptRecovery({ ...idle, liveKnown: false, waited: true })).toBe(false);
    expect(mayPromptRecovery(idle)).toBe(true);
  });

  it('never opens while a service is live or this PC runs it', () => {
    expect(mayPromptRecovery({ ...idle, liveRunning: true })).toBe(false);
    expect(mayPromptRecovery({ ...idle, fallback: true })).toBe(false);
  });

  it('with the hub unreachable, asks once the page has waited for it and what it restored is not live', () => {
    const down = { ...idle, liveKnown: false, hubConnected: false };
    expect(mayPromptRecovery(down)).toBe(false);
    expect(mayPromptRecovery({ ...down, waited: true })).toBe(true);
    expect(mayPromptRecovery({ ...down, waited: true, liveRunning: true })).toBe(false);
  });

  it('an editing device (no live keys to block) does not wait for a live state', () => {
    expect(mayPromptRecovery({ ...idle, operate: false, liveKnown: false, liveRunning: true })).toBe(true);
  });

  it('keeps its older conditions', () => {
    for (const off of [{ loaded: false }, { regular: false }, { restricted: true }, { signedOut: true }])
      expect(mayPromptRecovery({ ...idle, ...off }), JSON.stringify(off)).toBe(false);
  });
});

class MemoryJournal implements DraftStoreBackend {
  data = new Map<string, unknown>();
  async get<T>(key: string): Promise<T | undefined> {
    const v = this.data.get(key);
    return v === undefined ? undefined : (structuredClone(v) as T);
  }
  async set(key: string, value: unknown): Promise<void> {
    this.data.set(key, structuredClone(value));
  }
}

describe('checkStartupDraftRecovery', () => {
  const stored: Playlist = { id: 'pl', rev: 1, name: 'Sunday', items: [] };
  beforeEach(async () => {
    setDraftJournalBackendForTests(new MemoryJournal());
    resetDraftRecoveryForTests();
    useLibrary.setState({ data: { ...emptyLibrary(), playlists: [stored] }, loaded: true });
    journalPut('playlist:pl', {
      kind: 'playlist',
      id: 'pl',
      baseRev: stored.rev,
      draft: { ...stored, name: 'Sunday (edited)' },
      updatedAt: Date.now(),
    });
    await journalFlushNow();
  });
  afterEach(() => vi.restoreAllMocks());

  it('does not open when a service went live while the drafts were read, and asks again later', async () => {
    const confirmMod = await import('../src/components/Confirm.tsx');
    const dialog = vi.spyOn(confirmMod, 'choiceDialog').mockResolvedValue('discard');
    let live = true;
    await checkStartupDraftRecovery('operate', () => !live);
    expect(dialog, 'no dialog over a live service').not.toHaveBeenCalled();
    // the service ended: the same page load asks now
    live = false;
    await checkStartupDraftRecovery('operate', () => !live);
    expect(dialog).toHaveBeenCalledTimes(1);
  });
});

describe('offerDraftRecovery (what the pages call: the recovery itself is loaded when there are drafts)', () => {
  const draft: Playlist = { id: 'pl', rev: 1, name: 'Sunday (edited)', items: [] };
  const typed = () =>
    journalPut('playlist:pl', { kind: 'playlist', id: 'pl', baseRev: 1, draft, updatedAt: Date.now() });
  /** A page load of its own: the modules anew, with the journal as it is on the computer. */
  const load = async (backend: MemoryJournal) => {
    vi.resetModules();
    const journal = await import('../src/state/draftJournal.ts');
    journal.setDraftJournalBackendForTests(backend);
    const library = await import('../src/state/library.ts');
    library.useLibrary.setState({
      data: { ...emptyLibrary(), playlists: [{ ...draft, name: 'Sunday' }] },
      loaded: true,
    });
    const confirmMod = await import('../src/components/Confirm.tsx');
    const dialog = vi.spyOn(confirmMod, 'choiceDialog').mockResolvedValue('discard');
    return { journal, dialog, ...(await import('../src/state/recoveryGate.ts')) };
  };
  let kept: MemoryJournal;
  beforeEach(async () => {
    kept = new MemoryJournal();
    setDraftJournalBackendForTests(kept);
  });
  afterEach(() => {
    vi.doUnmock('../src/state/draftRecovery.ts');
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it('asks about the drafts of an earlier session', async () => {
    typed();
    await journalFlushNow();
    const page = await load(kept);
    await page.offerDraftRecovery('operate');
    expect(page.dialog).toHaveBeenCalledTimes(1);
  });

  it('never offers what is typed on this page: there was nothing when it started', async () => {
    const page = await load(kept);
    await page.offerDraftRecovery('operate');
    page.journal.journalPut('playlist:pl', {
      kind: 'playlist',
      id: 'pl',
      baseRev: 1,
      draft,
      updatedAt: Date.now(),
    });
    await page.journal.journalFlushNow();
    await page.offerDraftRecovery('operate');
    expect(page.dialog).not.toHaveBeenCalled();
  });

  it('keeps the drafts for the next start when the recovery cannot be loaded', async () => {
    typed();
    await journalFlushNow();
    vi.doMock('../src/state/draftRecovery.ts', () => {
      throw new Error('Failed to fetch dynamically imported module');
    });
    const page = await load(kept);
    await page.offerDraftRecovery('operate');
    expect(page.dialog).not.toHaveBeenCalled();
    expect(await page.journal.journalReadAll()).toHaveLength(1);
    vi.doUnmock('../src/state/draftRecovery.ts');
    const next = await load(kept);
    await next.offerDraftRecovery('operate');
    expect(next.dialog).toHaveBeenCalledTimes(1);
  });
});
