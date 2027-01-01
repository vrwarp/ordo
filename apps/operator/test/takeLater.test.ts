import type { LiveCommand, Media, Playlist, PlaylistItem, Take } from '@ordo/domain';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GoingLive, type GoingLiveDeps } from '../src/core/goingLive.ts';

/** What is added to a running service while the hub still prepares its file. */

const timer = (id: string, mediaId?: string): PlaylistItem => ({
  id,
  kind: 'timer',
  timer: { kind: 'elapsed', label: id },
  ...(mediaId ? { mediaId } : {}),
});

let saved: PlaylistItem[];
let running: PlaylistItem[];
let media: Partial<Media>[];
let mode: 'live' | 'idle';
let sent: Take[];
let later: string[];
let going: GoingLive;

beforeEach(() => {
  vi.useFakeTimers();
  running = [timer('a'), timer('z')];
  saved = [timer('a'), timer('new', 'm1'), timer('z')];
  media = [{ id: 'm1', name: 'Two dots, until 16:45', state: 'processing' }];
  mode = 'live';
  sent = [];
  later = [];
  const list = (items: PlaylistItem[]) => ({ id: 'pl', rev: 1, name: 'S', items }) as Playlist;
  going = new GoingLive({
    hub: () => ({ connected: true }),
    core: () => ({ authority: 'hub', view: { mode, resolved: { playlist: list(running) } } }),
    data: () => ({ playlists: [list(saved)], presentations: [], media }),
    waiting: () => [],
    sendHome: async () => {},
    submit: (cmd: LiveCommand) => {
      if (cmd.k === 'goLive' && 'take' in cmd && cmd.take) sent.push(cmd.take);
    },
    notTaken: () => {},
    takenLater: (name: string) => later.push(name),
    post: () => {},
    log: () => {},
  } as unknown as GoingLiveDeps);
});
afterEach(() => vi.useRealTimers());

const add = (item: PlaylistItem, after?: string) =>
  void going.take({ items: [{ item, ...(after ? { after } : {}) }] }, 'x');
const added = () => sent.flatMap((t) => (t.items ?? []).map((x) => [x.item.id, x.after]));

describe('added to a running service before its file is ready', () => {
  it('goes in once the file is ready, and it is said once', async () => {
    add(timer('new', 'm1'), 'a');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(added()).toEqual([]);
    expect(later).toEqual(['Two dots, until 16:45']);
    media = [{ ...media[0], state: 'ready' }];
    await vi.advanceTimersByTimeAsync(500);
    expect(added()).toEqual([['new', 'a']]);
    expect(later).toHaveLength(1);
  });

  it('a file that is ready, or an item without one, goes in at once', async () => {
    media = [{ ...media[0], state: 'ready' }];
    add(timer('new', 'm1'), 'a');
    add(timer('b'), 'a');
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toHaveLength(2);
    expect(later).toEqual([]);
  });

  it('a file that this page has not heard of yet is waited for a moment', async () => {
    const m = { ...media[0], state: 'ready' as const };
    media = [];
    add(timer('new', 'm1'), 'a');
    await vi.advanceTimersByTimeAsync(1000);
    expect(added()).toEqual([]);
    media = [m];
    await vi.advanceTimersByTimeAsync(500);
    expect(added()).toEqual([['new', 'a']]);
    // One that never comes is the hub's to refuse.
    media = [];
    add(timer('new', 'm1'), 'a');
    await vi.advanceTimersByTimeAsync(6000);
    expect(sent).toHaveLength(2);
  });

  it('a file that failed is not waited for: the hub says so', async () => {
    media = [{ ...media[0], state: 'failed' }];
    add(timer('new', 'm1'), 'a');
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toHaveLength(1);
  });

  it('what was added meanwhile keeps its place in the saved playlist', async () => {
    saved = [timer('a'), timer('first'), timer('new', 'm1'), timer('next'), timer('z')];
    add(timer('new', 'm1'), 'a');
    add(timer('next'), 'new');
    await vi.advanceTimersByTimeAsync(0);
    expect(added()).toEqual([['next', 'a']]);
    running = [timer('a'), timer('first'), timer('next'), timer('z')];
    media = [{ ...media[0], state: 'ready' }];
    await vi.advanceTimersByTimeAsync(500);
    expect(added()[1]).toEqual(['new', 'first']);
  });

  it('does not go in after the service ended, or when it was taken out of the playlist', async () => {
    add(timer('new', 'm1'), 'a');
    await vi.advanceTimersByTimeAsync(1000);
    saved = [timer('a'), timer('z')];
    await vi.advanceTimersByTimeAsync(500);
    saved = [timer('a'), timer('new', 'm1'), timer('z')];
    add(timer('new', 'm1'), 'a');
    await vi.advanceTimersByTimeAsync(1000);
    mode = 'idle';
    await vi.advanceTimersByTimeAsync(500);
    media = [{ ...media[0], state: 'ready' }];
    await vi.advanceTimersByTimeAsync(5000);
    expect(sent).toEqual([]);
  });
});
