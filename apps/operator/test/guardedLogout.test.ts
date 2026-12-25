/**
 * Sign out asks about unsaved changes first (src/state/signOut.ts), on the full page and in the phone's More
 * sheet alike: an iPad in a narrow Split View shows the phone's frame while an editor draft is still open.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearUnsavedRegistryForTests, upsertUnsaved } from '../src/state/unsaved.ts';
import { APP } from './importGraph.ts';

const calls: string[] = [];
let answer: 'save' | 'discard' | 'cancel' = 'cancel';
vi.mock('../src/components/Confirm.tsx', () => ({
  choiceDialog: async (o: { text: string }) => {
    calls.push(`ask ${o.text.includes('Amazing Grace')}`);
    return answer;
  },
}));
vi.mock('../src/state/session.ts', () => ({
  logout: async () => void calls.push('logout'),
  // A hub without accounts, in Booth.
  thisApp: () => 'booth',
  currentRole: () => 'operate',
  hasAccounts: () => false,
  runsShow: () => false,
  scopeNow: () => '',
  signOutForgets: () => false,
}));
vi.mock('../src/state/draftJournal.ts', () => ({
  journalClearAll: async () => void calls.push('clear journal'),
  markBypassBeforeUnload: () => undefined,
  journalLeftBehind: async () => [],
  journalOfSilentTabs: async () => [],
  ownKey: () => true,
  pageNow: () => '',
}));
const { guardedLogout } = await import('../src/state/signOut.ts');

const draft = (saved: boolean) =>
  upsertUnsaved({
    key: 'pres:p1',
    kind: 'presentation',
    id: 'p1',
    label: 'Amazing Grace',
    route: { name: 'edit', id: 'p1' },
    save: async () => {
      calls.push('save');
      if (saved) clearUnsavedRegistryForTests();
      return saved;
    },
    discard: () => void calls.push('discard'),
  });

describe('guardedLogout', () => {
  beforeEach(() => {
    calls.length = 0;
    clearUnsavedRegistryForTests();
  });
  afterEach(() => clearUnsavedRegistryForTests());

  it('signs out at once with nothing unsaved', async () => {
    await guardedLogout();
    expect(calls).toEqual(['logout']);
  });

  it('asks first, and Cancel or a failed save keeps the session', async () => {
    draft(false);
    answer = 'cancel';
    await guardedLogout();
    expect(calls).toEqual(['ask true']);
    answer = 'save';
    await guardedLogout();
    expect(calls).toEqual(['ask true', 'ask true', 'save']);
  });

  it('saves or discards, clears the kept drafts, then signs out', async () => {
    draft(true);
    answer = 'save';
    await guardedLogout();
    expect(calls).toEqual(['ask true', 'save', 'clear journal', 'logout']);
    calls.length = 0;
    draft(true);
    answer = 'discard';
    await guardedLogout();
    expect(calls).toEqual(['ask true', 'discard', 'clear journal', 'logout']);
  });

  it('is what both Sign out buttons call', () => {
    for (const file of ['src/views/Nav.tsx', 'src/views/compact/MoreSheet.tsx']) {
      const src = readFileSync(join(APP, file), 'utf8');
      expect(src, file).toContain('guardedLogout()');
      expect(src, file).not.toMatch(/\blogout\(\)/);
    }
  });
});
