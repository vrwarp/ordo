/**
 * The People and Teams pages read their lists again while somebody looks at them (src/views/people/data.ts): whoever was
 * invited comes in while the admin waits. Not for a page nobody sees, and not under a dialog that is being filled in.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const page = Object.assign(new EventTarget(), { visibilityState: 'visible' });
const win = new EventTarget();
vi.stubGlobal('document', page);
vi.stubGlobal('window', win);
const people = vi.fn<() => Promise<unknown[]>>();
vi.mock('@ordo/client', async (real) => ({
  ...(await real<typeof import('@ordo/client')>()),
  api: (path: string) => (path === '/people' ? people() : Promise.resolve([])),
}));
const { AGAIN_MS, usePeople, watchPeople } = await import('../src/views/people/data.ts');

const flush = () => vi.advanceTimersByTimeAsync(0);
let stop: (() => void) | undefined;
beforeEach(() => {
  vi.useFakeTimers();
  page.visibilityState = 'visible';
  people.mockReset().mockResolvedValue([]);
  usePeople.setState({ data: undefined, error: undefined }, true);
});
afterEach(() => {
  stop?.();
  stop = undefined;
  vi.useRealTimers();
});

describe('the People page while it is open', () => {
  it('reads again every while and when the window comes back, never while hidden', async () => {
    stop = watchPeople();
    expect(people).toHaveBeenCalledTimes(1);
    people.mockResolvedValue([{ id: 'maria' }]);
    await vi.advanceTimersByTimeAsync(AGAIN_MS);
    expect(people).toHaveBeenCalledTimes(2);
    expect(usePeople.getState().data?.people).toEqual([{ id: 'maria' }]);

    page.visibilityState = 'hidden';
    await vi.advanceTimersByTimeAsync(3 * AGAIN_MS);
    expect(people).toHaveBeenCalledTimes(2);

    page.visibilityState = 'visible';
    page.dispatchEvent(new Event('visibilitychange'));
    win.dispatchEvent(new Event('focus'));
    expect(people).toHaveBeenCalledTimes(3);
  });

  it('stops for a dialog, and an answer still on its way does not change what it was filled from', async () => {
    stop = watchPeople();
    await flush();
    const before = usePeople.getState().data;
    let answer: (v: unknown[]) => void = () => undefined;
    people.mockReturnValue(new Promise((r) => (answer = r)));
    await vi.advanceTimersByTimeAsync(AGAIN_MS);
    stop();
    answer([{ id: 'maria' }]);
    await flush();
    expect(usePeople.getState().data).toBe(before);
    await vi.advanceTimersByTimeAsync(3 * AGAIN_MS);
    win.dispatchEvent(new Event('focus'));
    expect(people).toHaveBeenCalledTimes(2);
  });
});
