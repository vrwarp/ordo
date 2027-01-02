import { ApiFailure } from '@ordo/client';
import type { Presentation } from '@ordo/domain';
import type { LibrarySnapshot, LibrarySnapshotDelta } from '@ordo/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ChangesPoll,
  POLL_AGAIN_MS,
  POLL_EVERY_MS,
  POLL_FIRST_MS,
  POLL_GIVE_UP_MS,
  POLL_MAX_MS,
  POLL_SILENT_MS,
} from '../src/core/changesPoll.ts';
import { EMPTY_SETTINGS, LibraryStore } from '../src/core/libraryStore.ts';

/** Decks asks for changes over HTTP while its socket is down (design/17). */

type Ask = { signal: AbortSignal; ok: (r?: 'taken' | 'again') => void; fail: (e: unknown) => void };
function poller() {
  const asks: Ask[] = [];
  const refused = vi.fn();
  const said: (boolean | undefined)[] = [];
  const poll: ChangesPoll = new ChangesPoll({
    read: (signal) =>
      new Promise((res, rej) => asks.push({ signal, ok: (r = 'taken') => res(r), fail: rej })),
    onRefused: refused,
    onChange: () => said.push(poll.answers),
    now: () => Date.now(),
  });
  return { poll, asks, refused, said };
}
const gone = () => new TypeError('Failed to fetch');
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

describe('ChangesPoll', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('asks a second after the socket went, then every 15 s, and never twice at once', async () => {
    const { poll, asks, said } = poller();
    poll.start();
    await pass(POLL_FIRST_MS - 1);
    expect(asks.length).toBe(0);
    await pass(1);
    expect(asks.length).toBe(1);
    poll.soon();
    poll.start();
    await pass(4000);
    expect(asks.length).toBe(1);
    asks[0]!.ok();
    await pass(0);
    expect(said).toEqual([true]);
    await pass(POLL_EVERY_MS - 1);
    expect(asks.length).toBe(1);
    await pass(1);
    expect(asks.length).toBe(2);
    poll.stop();
  });

  it('a socket that is back within the second asks nothing; one that comes back later ends it', async () => {
    const { poll, asks, said } = poller();
    poll.start();
    await pass(POLL_FIRST_MS - 1);
    poll.stop();
    await pass(60_000);
    expect(asks.length).toBe(0);
    poll.start();
    await pass(POLL_FIRST_MS);
    poll.stop();
    expect(asks[0]!.signal.aborted).toBe(true);
    asks[0]!.ok();
    await pass(60_000);
    expect(asks.length).toBe(1);
    expect(poll.answers).toBeUndefined();
    expect(said).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('waits longer after each question without an answer, and as usual after one', async () => {
    const { poll, asks } = poller();
    poll.start();
    await pass(POLL_FIRST_MS);
    for (const wait of [2 * POLL_EVERY_MS, POLL_MAX_MS, POLL_MAX_MS]) {
      const n = asks.length;
      asks.at(-1)!.fail(gone());
      await pass(wait - 1);
      expect(asks.length).toBe(n);
      expect(poll.answers).toBe(false);
      await pass(1);
      expect(asks.length).toBe(n + 1);
    }
    asks.at(-1)!.ok();
    await pass(POLL_EVERY_MS);
    expect(asks.length).toBe(5);
    poll.stop();
  });

  it('a page nobody sees asks nothing, and asks at once when it is seen again after a while', async () => {
    const { poll, asks } = poller();
    poll.start();
    await pass(POLL_FIRST_MS);
    asks[0]!.ok();
    await pass(1000);
    poll.setHidden(true);
    await pass(10 * POLL_EVERY_MS);
    expect(asks.length).toBe(1);
    poll.setHidden(false);
    await pass(0);
    expect(asks.length).toBe(2);
    asks[1]!.ok();
    await pass(5000);
    poll.setHidden(true);
    poll.setHidden(false);
    await pass(POLL_EVERY_MS - 5001);
    expect(asks.length).toBe(2);
    await pass(1);
    expect(asks.length).toBe(3);
    poll.stop();
  });

  it('a silent hub is said not to answer after 5 s, and its late answer still counts; then it is given up', async () => {
    const { poll, asks, said } = poller();
    poll.start();
    await pass(POLL_FIRST_MS + POLL_SILENT_MS);
    expect(said).toEqual([false]);
    await pass(5000);
    asks[0]!.ok();
    await pass(0);
    expect(said).toEqual([false, true]);
    await pass(POLL_EVERY_MS + POLL_GIVE_UP_MS);
    expect(asks[1]!.signal.aborted).toBe(true);
    expect(poll.answers).toBe(false);
    poll.stop();
  });

  it('a refusal is an answer of the hub, and an ended session is told; a proxy before a dead hub is none', async () => {
    const { poll, asks, refused } = poller();
    poll.start();
    await pass(POLL_FIRST_MS);
    asks[0]!.fail(new ApiFailure(401, 'unauthorized', 'Sign in'));
    await pass(0);
    expect(poll.answers).toBe(true);
    expect(refused).toHaveBeenCalledTimes(1);
    for (const e of [
      new ApiFailure(502, 'http_502', 'Bad Gateway'),
      new ApiFailure(503, 'not_ready', 'Starting'),
      new ApiFailure(404, 'http_404', 'Not Found'),
      new ApiFailure(0, 'network', 'No connection'),
    ]) {
      poll.soon();
      asks.at(-1)!.fail(e);
      await pass(0);
      expect(poll.answers).toBe(false);
    }
    expect(refused).toHaveBeenCalledTimes(1);
    poll.stop();
  });

  it('asks again soon when the answer was older than what was saved here', async () => {
    const { poll, asks } = poller();
    poll.start();
    await pass(POLL_FIRST_MS);
    asks[0]!.ok('again');
    await pass(POLL_AGAIN_MS);
    expect(asks.length).toBe(2);
    poll.stop();
  });
});

describe('LibraryStore.catchUp', () => {
  const pres = (id: string, rev = 1) =>
    ({ id, rev, title: `${id}${rev}`, sections: [] }) as unknown as Presentation;
  const snap = (seq: number, presentations: Presentation[]): LibrarySnapshot => ({
    seq,
    presentations,
    playlists: [],
    media: [],
    fonts: [],
    themes: [],
    folders: [],
    settings: EMPTY_SETTINGS,
  });
  const delta = (since: number, seq: number, changes: LibrarySnapshotDelta['changes']) => ({
    since,
    seq,
    changes,
  });

  async function store(answer: (since: number) => unknown) {
    const asked: number[] = [];
    let whole: () => Promise<LibrarySnapshot> = async () => snap(7, [pres('a'), pres('b')]);
    const s = new LibraryStore({
      fetchSnapshot: () => whole(),
      fetchChanges: async (since) => {
        asked.push(since);
        return (await answer(since)) as LibrarySnapshotDelta;
      },
      fetchSettings: async () => EMPTY_SETTINGS,
      cacheGet: async () => undefined,
      cacheSet: async () => undefined,
      onChange: () => undefined,
      setTimer: () => 0,
      clearTimer: () => undefined,
    });
    return {
      s,
      asked,
      setWhole: (f: typeof whole) => {
        whole = f;
      },
      titles: () => s.data.presentations.map((p) => p.title).sort(),
    };
  }
  const never = new AbortController().signal;

  it("takes what others changed as the socket's deltas are taken, and asks from there on", async () => {
    const answers = [
      delta(7, 9, [
        { kind: 'presentation', id: 'b', rev: 2, entity: pres('b', 2) },
        { kind: 'presentation', id: 'a', deleted: true },
      ]),
      delta(9, 9, []),
    ];
    const t = await store(() => answers.shift());
    await t.s.load();
    const applied = vi.spyOn(t.s, 'applyDelta');
    expect(await t.s.catchUp(never)).toBe('taken');
    expect(applied).toHaveBeenCalledTimes(1);
    expect(t.titles()).toEqual(['b2']);
    const { rev } = t.s;
    await t.s.catchUp(never);
    expect(t.asked).toEqual([7, 9]);
    // Nothing new: nothing is drawn again.
    expect(t.s.rev).toBe(rev);
  });

  it('a hub that cannot say what changed answers with everything', async () => {
    const t = await store(() => snap(40, [pres('c')]));
    await t.s.load();
    await t.s.catchUp(never);
    expect(t.titles()).toEqual(['c1']);
    expect(t.s.data.seq).toBe(40);
  });

  it('an answer that left before a save of this page came back does not undo it', async () => {
    let answer!: (a: unknown) => void;
    const t = await store(() => new Promise((r) => (answer = r)));
    await t.s.load();
    const caught = t.s.catchUp(never);
    t.s.applyOp({ k: 'upsert', key: 'presentations', entity: pres('a', 5) } as never);
    answer(delta(7, 8, [{ kind: 'presentation', id: 'a', rev: 4, entity: pres('a', 4) }]));
    expect(await caught).toBe('again');
    expect(t.titles()).toEqual(['a5', 'b1']);
    expect(t.s.data.seq).toBe(7);
  });

  it('an answer that comes after the socket is back is not taken', async () => {
    const stop = new AbortController();
    const t = await store(() => {
      stop.abort();
      return delta(7, 8, [{ kind: 'presentation', id: 'a', deleted: true }]);
    });
    await t.s.load();
    expect(await t.s.catchUp(stop.signal)).toBe('again');
    expect(t.titles()).toEqual(['a1', 'b1']);
  });

  it("without a library of the hub's it reads the whole one, and fails as that does", async () => {
    const t = await store(() => undefined);
    const e = new TypeError('Failed to fetch');
    t.setWhole(() => Promise.reject(e));
    await expect(t.s.catchUp(never)).rejects.toBe(e);
    t.setWhole(async () => snap(3, [pres('a')]));
    expect(await t.s.catchUp(never)).toBe('taken');
    expect(t.titles()).toEqual(['a1']);
    expect(t.asked).toEqual([]);
  });

  it("the page of a network's own sign-in is no answer", async () => {
    const t = await store(() => new Blob(['<html>'], { type: 'text/html' }));
    await t.s.load();
    await expect(t.s.catchUp(never)).rejects.toThrow('No connection');
    expect(t.titles()).toEqual(['a1', 'b1']);
  });
});
