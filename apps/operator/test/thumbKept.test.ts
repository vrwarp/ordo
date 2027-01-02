import { afterAll, expect, it, vi } from 'vitest';
import { thumbHarness } from './thumbWordArt.test-util.ts';

afterAll(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('only so many files stay decoded, and a background that many slides share is one of them', async () => {
  const h = await thumbHarness(() => import('../src/workers/thumb.worker.ts'));
  const { SMALL_KEPT } = await import('../src/workers/thumb.worker.ts');
  let made = 0;
  let closed = 0;
  vi.stubGlobal('fetch', async () => ({ ok: true, blob: async () => new Blob(['x']) }));
  vi.stubGlobal('createImageBitmap', async () => {
    made++;
    return { width: 640, height: 360, close: () => closed++ };
  });
  const draw = (bg: string) =>
    h.render({ slide: { id: 's', objects: [] }, isSong: false, images: {}, bg, width: 480, height: 270 });
  await draw('shared');
  for (let i = 0; i < SMALL_KEPT + 5; i++) {
    await draw(`photo${i}`);
    await draw('shared');
  }
  expect(made).toBe(SMALL_KEPT + 6);
  expect(made - closed).toBe(SMALL_KEPT);
});
