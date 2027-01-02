import { afterAll, expect, it, vi } from 'vitest';
import { thumbHarness } from './thumbWordArt.test-util.ts';

/** The thumbnail worker lets go of its decoded files once no slide has been drawn for a while. */
afterAll(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('the decoded files go after a rest, and are decoded again for the next slide', async () => {
  const h = await thumbHarness(() => import('../src/workers/thumb.worker.ts'));
  const { BITMAPS_IDLE_MS } = await import('../src/workers/thumb.worker.ts');
  let made = 0;
  let closed = 0;
  vi.stubGlobal('fetch', async () => ({ ok: true, blob: async () => new Blob(['x']) }));
  vi.stubGlobal('createImageBitmap', async () => {
    made++;
    return { width: 640, height: 360, close: () => closed++ };
  });
  // The harness faked the heartbeat's interval only; timers already fake are not faked anew.
  vi.useRealTimers();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const draw = () =>
    h.render({
      slide: { id: 's', objects: [] },
      isSong: false,
      images: {},
      bg: 'photo',
      width: 480,
      height: 270,
    });
  await draw();
  await vi.advanceTimersByTimeAsync(BITMAPS_IDLE_MS / 2);
  await draw();
  expect([made, closed]).toEqual([1, 0]);
  // The rest is counted from the last slide.
  await vi.advanceTimersByTimeAsync(BITMAPS_IDLE_MS / 2);
  expect(closed).toBe(0);
  await vi.advanceTimersByTimeAsync(BITMAPS_IDLE_MS);
  expect(closed).toBe(1);
  await draw();
  expect(made).toBe(2);
});
