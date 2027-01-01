import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const goLive = vi.fn();
vi.mock('../src/services/controller.ts', () => ({
  controller: () => ({ goLive, offlineCheck: vi.fn(), goLiveLocal: vi.fn() }),
}));

const { startService } = await import('../src/lib/startService.ts');
const { useLive } = await import('../src/state/live.ts');
const { useUi } = await import('../src/state/ui.ts');
const { useSession } = await import('../src/state/session.ts');

/** Go live pressed right after Booth was opened, before the page has its connection. */
describe('Go live while Booth still connects', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    goLive.mockClear();
    useSession.setState({ status: 'ready' });
    useLive.setState({
      hubConnected: false,
      everConnected: false,
      hubRefused: undefined,
      hubLostAt: undefined,
      localGoLive: undefined,
    });
  });
  afterEach(() => vi.useRealTimers());

  it('goes live through the hub once it is there, and asks nothing', async () => {
    const started = startService('p1');
    await vi.advanceTimersByTimeAsync(800);
    expect(useLive.getState().localGoLive).toBeUndefined();
    useLive.setState({ hubConnected: true, everConnected: true });
    await vi.advanceTimersByTimeAsync(2000);
    expect(await started).toBe(true);
    expect(goLive).toHaveBeenCalledExactlyOnceWith('p1');
    expect(useLive.getState().localGoLive).toBeUndefined();
  });

  it('shows the playlist in Live from the press on, and again the one before when it did not start', async () => {
    useUi.setState({ selectedPlaylistId: 'picked-before' });
    useLive.setState({ goingLive: undefined });
    const started = startService('p1');
    expect(useUi.getState().selectedPlaylistId).toBe('p1');
    expect(useLive.getState().goingLive).toBe('p1');
    useLive.setState({ hubConnected: true, everConnected: true });
    await vi.advanceTimersByTimeAsync(2000);
    expect(await started).toBe(true);
    expect(useUi.getState().selectedPlaylistId).toBe('p1');

    useUi.setState({ selectedPlaylistId: 'picked-before' });
    goLive.mockImplementationOnce(() => {
      throw new Error('it did not start');
    });
    await expect(startService('p1')).rejects.toThrow('it did not start');
    expect(useUi.getState().selectedPlaylistId).toBe('picked-before');
    expect(useLive.getState().goingLive).toBeUndefined();
  });

  it('asks about going live without the hub when it does not come', async () => {
    const started = startService('p1');
    await vi.advanceTimersByTimeAsync(6000);
    expect(await started).toBe(true);
    expect(useLive.getState().localGoLive).toBe('p1');
    expect(goLive).not.toHaveBeenCalled();
  });

  it('waits for a connection lost a moment ago, and asks nothing when it is back', async () => {
    useLive.setState({ everConnected: true, hubLostAt: Date.now() - 100 });
    const started = startService('p1');
    await vi.advanceTimersByTimeAsync(500);
    expect(useLive.getState().localGoLive).toBeUndefined();
    useLive.setState({ hubConnected: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(await started).toBe(true);
    expect(goLive).toHaveBeenCalledExactlyOnceWith('p1');
    expect(useLive.getState().localGoLive).toBeUndefined();
  });

  it('asks two seconds after the loss when it stays away', async () => {
    useLive.setState({ everConnected: true, hubLostAt: Date.now() - 500 });
    const started = startService('p1');
    await vi.advanceTimersByTimeAsync(1400);
    expect(useLive.getState().localGoLive).toBeUndefined();
    await vi.advanceTimersByTimeAsync(200);
    expect(await started).toBe(true);
    expect(useLive.getState().localGoLive).toBe('p1');
    expect(goLive).not.toHaveBeenCalled();
  });

  it.each([
    ['the sign-in found no hub', () => useSession.setState({ status: 'offline' })],
    ['the hub was there and is gone', () => useLive.setState({ everConnected: true })],
    [
      'the hub has been gone for a while',
      () => useLive.setState({ everConnected: true, hubLostAt: Date.now() - 3000 }),
    ],
  ])('asks at once when %s', async (_why, set) => {
    set();
    await startService('p1');
    expect(useLive.getState().localGoLive).toBe('p1');
  });
});
