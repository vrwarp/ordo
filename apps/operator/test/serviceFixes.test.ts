import type { LiveFixes, Playlist, Presentation, ResolvedPlaylist, TextObject } from '@ordo/domain';
import { DEFAULT_THEME, lyricSlide } from '@ordo/domain';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * What was changed in a service that ended without the hub waits on this computer until the hub has taken it (design/39
 * step 0); and End service says whose service it ends.
 */

const sent: LiveFixes[] = [];
let answer: () => void = () => undefined;
vi.mock('@ordo/client', async (orig) => ({
  ...(await orig<typeof import('@ordo/client')>()),
  api: vi.fn(async (_path: string, init: { json: LiveFixes }) => {
    answer();
    sent.push(init.json);
  }),
}));
const { ApiFailure } = await import('@ordo/client');
const { sendServiceFixes, serviceEnded } = await import('../src/services/serviceFixes.ts');
const { endServiceText } = await import('../src/lib/whoseService.ts');
const { emptyLibrary } = await import('../src/core/libraryStore.ts');
const { useLibrary } = await import('../src/state/library.ts');
const { useLive } = await import('../src/state/live.ts');

const deck = (text: string): Presentation => {
  const sl = lyricSlide(text, DEFAULT_THEME);
  const o = { ...(sl.objects[0] as TextObject), id: 't' };
  return {
    id: 'p',
    rev: 3,
    title: 'Song',
    kind: 'song',
    meta: { tags: [] },
    sections: [{ id: 's', label: 'V1', short: 'V1', slides: [{ ...sl, id: 'sl', objects: [o] }] }],
    arrangements: [],
    archived: false,
  };
};
const playlist = { id: 'pl', rev: 1, name: 'Sunday', items: [] } as unknown as Playlist;
const service = (text: string) =>
  ({ playlist, presentations: { p: deck(text) } }) as unknown as ResolvedPlaylist;

const live = useLive.getState();
let store: Map<string, string>;
beforeEach(() => {
  sent.length = 0;
  answer = () => undefined;
  store = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
  });
  useLibrary.setState({ data: { ...emptyLibrary(), playlists: [playlist], presentations: [deck('one')] } });
});
afterEach(() => {
  useLive.setState(live, true);
  vi.unstubAllGlobals();
});
const settled = () => new Promise((r) => setTimeout(r, 0));

describe('a service that ended on this computer', () => {
  it('keeps what was changed until the hub is there, and sends it once', async () => {
    useLive.setState({ hubConnected: false });
    serviceEnded(service('won'), true);
    await settled();
    expect(sent).toEqual([]);
    expect(store.size).toBe(1);
    useLive.setState({ hubConnected: true });
    await sendServiceFixes();
    await sendServiceFixes();
    expect(sent).toEqual([
      { decks: [{ id: 'p', rev: 3, texts: [{ slideId: 'sl', objectId: 't', text: 'won', place: 1 }] }] },
    ]);
    expect(store.size).toBe(0);
  });

  it('keeps it when the hub does not answer, and lets go of what the hub will never take', async () => {
    useLive.setState({ hubConnected: true });
    answer = () => {
      throw new ApiFailure(503, 'unavailable', 'away');
    };
    serviceEnded(service('won'), true);
    await settled();
    expect(store.size).toBe(1);
    answer = () => {
      throw new ApiFailure(400, 'bad_request', 'no');
    };
    await sendServiceFixes();
    expect(store.size).toBe(0);
  });

  it('keeps nothing when nothing was changed, or when the hub ran the service', async () => {
    useLive.setState({ hubConnected: false });
    serviceEnded(service('one'), true);
    serviceEnded(service('won'), false);
    expect(store.size).toBe(0);
  });
});

describe('what End service asks', () => {
  const clock = { timeZone: 'UTC', clock24h: true };
  const at = Date.UTC(2026, 11, 27, 8, 47);
  it('names the service, and who started it when that was somebody else', () => {
    expect(endServiceText('Sunday', undefined, clock)).toEqual({
      title: 'End service',
      text: 'Clear every screen, end “Sunday”, and unlock the playlist for editing?',
    });
    expect(endServiceText('Sunday', { at, here: true, by: 'Booth' }, clock).title).toBe('End service');
    const other = endServiceText('Sunday', { at, here: false, by: 'Sanctuary booth' }, clock);
    expect(other.title).toBe('End someone else’s service?');
    expect(other.text).toMatch(/^“Sunday” was started at 0?8:47 by Sanctuary booth\./);
    expect(endServiceText('Sunday', { here: false }, clock).text).toMatch(
      /^“Sunday” was started on another computer\./,
    );
  });
});
