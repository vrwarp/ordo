/**
 * The venue's live summary as the compact layout reads it (lib/venueLive.ts; design/28 §2.2): its status is
 * 'unknown' before the first answer, 'ok' after one and 'failing' after two failed polls in a row (the Live now
 * strip's "can't reach ordo"); a poll can be asked for at once (pageshow, online); stopping forgets it all.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const answers: (() => unknown)[] = [];
vi.mock('@ordo/client', () => ({
  api: vi.fn(async () => {
    const next = answers.shift();
    if (!next) throw new Error('no answer queued');
    return next();
  }),
}));

const {
  LIVE_STALE_MARK_ON,
  VENUE_POLL_BACKOFF_ON,
  VENUE_POLL_MAX_MS,
  pollVenueLiveNow,
  useVenueLive,
  VENUE_FAILS,
  venueChip,
  watchVenueLive,
} = await import('../src/lib/venueLive.ts');

const live = (seq: number) => () => ({
  seq,
  mode: 'live',
  playlistId: 'p1',
  playlistName: 'Sunday Service',
  liveLabel: 'Amazing grace how sweet the sound',
  lockedPresentationIds: ['b', 'a'],
});
const fail = () => () => {
  throw Object.assign(new Error('unreachable'), { status: 0 });
};

beforeEach(() => {
  vi.useFakeTimers();
  answers.length = 0;
  (globalThis as { document?: unknown }).document = {
    hidden: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
});
afterEach(() => {
  vi.useRealTimers();
  delete (globalThis as { document?: unknown }).document;
});

describe('watchVenueLive status', () => {
  it('unknown, then ok, failing after two failures in a row, ok again; stop resets it', async () => {
    expect(useVenueLive.getState().status).toBe('unknown');
    answers.push(live(1), fail(), live(1), fail(), fail(), live(2));
    // The fixed interval of 0.15.0 (d/svc 9a's backoff off; its own tests below).
    const stop = watchVenueLive('edit', 1000, { backoff: false });
    await vi.advanceTimersByTimeAsync(0);
    expect(useVenueLive.getState()).toMatchObject({ status: 'ok', seq: 1 });
    expect(useVenueLive.getState().live).toMatchObject({
      playlistName: 'Sunday Service',
      presentationIds: ['a', 'b'],
    });
    await vi.advanceTimersByTimeAsync(1000);
    // One failure keeps the last answer and its status.
    expect(useVenueLive.getState().status).toBe('ok');
    await vi.advanceTimersByTimeAsync(1000);
    expect(useVenueLive.getState().status).toBe('ok');
    await vi.advanceTimersByTimeAsync(1000);
    expect(useVenueLive.getState().status).toBe('ok');
    await vi.advanceTimersByTimeAsync(1000);
    expect(VENUE_FAILS).toBe(2);
    expect(useVenueLive.getState().status).toBe('failing');
    // The last known plan stays (the iPad's lock keeps working); the strip says it cannot tell.
    expect(useVenueLive.getState().live?.playlistName).toBe('Sunday Service');
    answers.splice(0, answers.length, live(2));
    pollVenueLiveNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(useVenueLive.getState()).toMatchObject({ status: 'ok', seq: 2 });
    stop();
    expect(useVenueLive.getState()).toMatchObject({ status: 'unknown', seq: -1, live: undefined });
    // No watch: asking for a poll does nothing.
    answers.push(fail());
    pollVenueLiveNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(answers).toHaveLength(1);
  });

  it('what this person may see changes between two cues: the same seq brings the new answer', async () => {
    const held =
      (...ids: string[]) =>
      () => ({ seq: 7, mode: 'live', lockedPresentationIds: ids });
    answers.push(held(), held('shared'), held('shared'), held());
    const stop = watchVenueLive('edit', 1000, { backoff: false });
    await vi.advanceTimersByTimeAsync(0);
    expect(useVenueLive.getState().live?.presentationIds).toEqual([]);
    await vi.advanceTimersByTimeAsync(1000);
    const live = useVenueLive.getState().live;
    expect(live?.presentationIds).toEqual(['shared']);
    // Nothing new: the same object, so the page that shows it does not draw again.
    await vi.advanceTimersByTimeAsync(1000);
    expect(useVenueLive.getState().live).toBe(live);
    await vi.advanceTimersByTimeAsync(1000);
    expect(useVenueLive.getState().live?.presentationIds).toEqual([]);
    stop();
  });

  it('a 401 (the hub refused the session) asks who this is at once and never reads as unreachable', async () => {
    // Before: a PIN change read as "Live status unknown: can't reach ordo" for 10 to 15 s, until the socket's
    // refusal brought up the sign-in.
    const refused = () => () => {
      throw Object.assign(new Error('Sign in'), { status: 401 });
    };
    answers.push(live(1), refused(), refused(), refused());
    const asked: number[] = [];
    const stop = watchVenueLive('edit', 1000, { onRefused: () => asked.push(Date.now()), backoff: false });
    await vi.advanceTimersByTimeAsync(0);
    expect(useVenueLive.getState().status).toBe('ok');
    await vi.advanceTimersByTimeAsync(1000);
    expect(asked).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2000);
    expect(asked).toHaveLength(3);
    expect(useVenueLive.getState().status).toBe('ok');
    stop();
    // The regular layout (the iPad's chip) counts a 401 as a failure, as before.
    answers.push(live(1), refused(), refused());
    const ipad = watchVenueLive('edit', 1000, { backoff: false });
    await vi.advanceTimersByTimeAsync(2000);
    expect(useVenueLive.getState().status).toBe('failing');
    ipad();
  });
});

describe('d/svc 9a: the poll backs off while the hub is unreachable (VENUE_POLL_BACKOFF_ON)', () => {
  const pollTimes = async (n: number, until: number, backoff?: boolean) => {
    const at: number[] = [];
    const t0 = Date.now();
    for (let i = 0; i < n; i++)
      answers.push(() => {
        at.push((Date.now() - t0) / 1000);
        throw Object.assign(new Error('unreachable'), { status: 0 });
      });
    const stop = watchVenueLive('edit', 8000, backoff === undefined ? {} : { backoff });
    await vi.advanceTimersByTimeAsync(until);
    stop();
    answers.length = 0;
    return at;
  };

  it('is on in this build', () => {
    expect(VENUE_POLL_BACKOFF_ON).toBe(true);
    expect(VENUE_POLL_MAX_MS).toBe(60_000);
  });

  it('failing polls wait twice as long each time, capped at 60 s; failing after exactly two', async () => {
    const at = await pollTimes(6, 240_000);
    // 0, then gaps of 16, 32, 60, 60 s.
    expect(at).toEqual([0, 16, 48, 108, 168, 228]);
  });

  it('off: every 8 s (0.15.0)', async () => {
    const at = await pollTimes(5, 33_000, false);
    expect(at).toEqual([0, 8, 16, 24, 32]);
  });

  it('a success returns to 8 s; a poll asked for during the backoff runs at once', async () => {
    const at: number[] = [];
    const t0 = Date.now();
    const rec = (f: () => unknown) => () => {
      at.push((Date.now() - t0) / 1000);
      return f();
    };
    answers.push(rec(fail()), rec(fail()), rec(live(1)), rec(live(1)), rec(fail()));
    const stop = watchVenueLive('edit', 8000);
    await vi.advanceTimersByTimeAsync(20_000);
    // 0 fail, 16 fail (status failing), then asked at once (online): ok, back to 8 s.
    expect(at).toEqual([0, 16]);
    expect(useVenueLive.getState().status).toBe('failing');
    pollVenueLiveNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(at).toEqual([0, 16, 20]);
    expect(useVenueLive.getState().status).toBe('ok');
    await vi.advanceTimersByTimeAsync(8_000);
    expect(at).toEqual([0, 16, 20, 28]);
    await vi.advanceTimersByTimeAsync(8_000);
    expect(at).toEqual([0, 16, 20, 28, 36]);
    stop();
    answers.length = 0;
  });
});

describe('d/svc 9b: the iPad chip marks a stale summary (LIVE_STALE_MARK_ON)', () => {
  const lv = { playlistId: 'p', playlistName: 'Sunday', cueLabel: 'Verse 1', presentationIds: [] };
  const okAt = new Date(2026, 11, 20, 10, 5).getTime();

  it('is on in this build', () => {
    expect(LIVE_STALE_MARK_ON).toBe(true);
  });

  it('failing with a last known plan: the text, marked stale with the time of the last answer', () => {
    expect(venueChip({ live: lv, status: 'failing', okAt })).toEqual({
      text: 'Live now: Sunday, Verse 1',
      stale: 'last seen 10:05',
    });
  });

  it('ok has no mark; nothing live gives no chip; switch off has no mark', () => {
    expect(venueChip({ live: lv, status: 'ok', okAt })).toEqual({ text: 'Live now: Sunday, Verse 1' });
    expect(venueChip({ status: 'failing', okAt })).toEqual({ text: '' });
    expect(venueChip({ live: lv, status: 'failing', okAt }, false)).toEqual({
      text: 'Live now: Sunday, Verse 1',
    });
  });

  it('a success records when it was (okAt)', async () => {
    answers.push(live(5));
    const stop = watchVenueLive('edit', 8000);
    await vi.advanceTimersByTimeAsync(0);
    expect(useVenueLive.getState().okAt).toBe(Date.now());
    stop();
  });
});
