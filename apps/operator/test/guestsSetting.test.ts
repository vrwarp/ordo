import { describe, expect, it } from 'vitest';
import { emptyLibrary, withDefaults } from '../src/core/libraryStore.ts';
import { applyLibraryDelta } from '../src/lib/libraryData.ts';

/** The Guest Decks switch went off again at once: the hub had it on, and the page's copy of the settings dropped it. */
describe('the Guest Decks setting in the library copy', () => {
  it('is kept as the hub has it, and is off when an older hub sends none', () => {
    expect(withDefaults({ guests: { enabled: true } }).guests).toEqual({ enabled: true });
    expect(withDefaults({ guests: { enabled: false } }).guests).toEqual({ enabled: false });
    expect(withDefaults({}).guests).toEqual({ enabled: false });
  });

  it('takes a change by value, without reading all settings again', () => {
    const r = applyLibraryDelta(emptyLibrary(), [
      { kind: 'settings', id: 'guests', entity: { enabled: true } },
    ] as never);
    expect(r.refetchSettings).toBe(false);
    expect(withDefaults(r.data.settings).guests).toEqual({ enabled: true });
  });
});
