import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const goLive = vi.fn();
vi.mock('../src/services/controller.ts', () => ({
  controller: () => ({ goLive, offlineCheck: vi.fn(), goLiveLocal: vi.fn() }),
}));

const { startService } = await import('../src/lib/startService.ts');
const { useLive } = await import('../src/state/live.ts');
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

  it('asks about going live without the hub when it does not come', async () => {
    const started = startService('p1');
    await vi.advanceTimersByTimeAsync(6000);
    expect(await started).toBe(true);
    expect(useLive.getState().localGoLive).toBe('p1');
    expect(goLive).not.toHaveBeenCalled();
  });

  it.each([
    ['the sign-in found no hub', () => useSession.setState({ status: 'offline' })],
    ['the hub was there and is gone', () => useLive.setState({ everConnected: true })],
  ])('asks at once when %s', async (_why, set) => {
    set();
    await startService('p1');
    expect(useLive.getState().localGoLive).toBe('p1');
  });
});
