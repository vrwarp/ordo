import { beforeEach, expect, it, vi } from 'vitest';

/** The editor canvas's pictures: kept while it is open, the most recent few once it closes. */
const cleanups: (() => void)[] = [];
vi.mock('react', () => ({
  useState: (v: unknown) => [v, () => undefined],
  useEffect: (fn: () => () => void) => cleanups.push(fn()),
}));
vi.mock('../src/services/fonts.ts', () => ({
  onFontsChanged: () => () => undefined,
  onOutlinesRead: () => () => undefined,
}));

const asked: string[] = [];
class FakeImage {
  complete = true;
  naturalWidth = 10;
  onload?: () => void;
  set src(u: string) {
    asked.push(u);
    this.onload?.();
  }
}
beforeEach(() => {
  vi.stubGlobal('Image', FakeImage);
  return () => vi.unstubAllGlobals();
});

it('a closed canvas keeps its most recent pictures; an open one keeps all', async () => {
  const { imageFor, IMAGES_KEPT, pictureSettled, useImageTick } = await import(
    '../src/views/editor/canvas/images.ts'
  );
  const all = Array.from({ length: IMAGES_KEPT + 10 }, (_, i) => `h${i}`);
  useImageTick();
  for (const h of all) expect(imageFor(h)).toBeDefined();
  // Shown again: the first is now the most recent.
  imageFor('h0');
  for (const h of all) expect(pictureSettled(h)).toBe(true);
  expect(asked).toHaveLength(all.length);

  // The next deck's canvas is open before this one's closes: nothing goes.
  useImageTick();
  cleanups.shift()!();
  expect(all.every(pictureSettled)).toBe(true);

  cleanups.shift()!();
  expect(all.filter(pictureSettled)).toEqual(['h0', ...all.slice(11)]);
  // One that went is read again when it is asked for.
  imageFor('h1');
  expect(asked).toHaveLength(all.length + 1);
});
