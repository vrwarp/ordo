import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { trashText } from '../src/lib/boothDeck.ts';
import { trashedWhat } from '../src/services/trash.ts';
import { whenRun } from '../src/views/playlists/PastServices.tsx';

/** What is said of what is kept (design/39 step 3): the services that were run and the trash. */
describe('what is kept', () => {
  beforeEach(() => vi.stubEnv('TZ', 'UTC'));
  afterEach(() => vi.unstubAllEnvs());
  it('a service is said with its room, when there are rooms, and when it began and ended', () => {
    const at = Date.UTC(2026, 11, 27, 9, 30);
    const said = whenRun({ startedAt: at, endedAt: at + 75 * 60_000, room: 'English' });
    expect(said).toMatch(/^English · .*9:30.* – .*10:45/);
    expect(whenRun({ startedAt: at, endedAt: undefined })).toMatch(/^[^·]*9:30.* – now$/);
  });
  it('the trash says what each thing is', () => {
    const row = (kind: string) => trashedWhat({ kind } as never);
    expect([row('presentation'), row('playlist'), row('media')]).toEqual(['Deck', 'Playlist', 'Media']);
  });
  it('deleting a deck says it stays 30 days and which playlists have it', () => {
    expect(trashText({ title: 'Grace' }, ['English 9:30'], true)).toMatch(
      /30 days[\s\S]*English 9:30[\s\S]*unsaved/,
    );
  });
});
