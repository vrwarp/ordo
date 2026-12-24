/**
 * 0.16.0 HD-4 (`PPTX_SPLIT_ON`, design/29 B13): a deck listing more than 2,000 slides is handed to the hub (which imports
 * it in parts from the file) instead of being parsed in the browser; a deck of 2,000 or fewer parses as before. The
 * switch is a constant (on since the 0.16.0 close); this file mocks it on, so it does not depend on the build.
 */
import { buildDeck } from '@ordo/pptx-scene/test-util.ts';
import JSZip from 'jszip';
import { describe, expect, it, vi } from 'vitest';
import { parsePptxScene, SplitHandOver } from './pptx-client.ts';

vi.mock('@ordo/pptx-scene/version.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@ordo/pptx-scene/version.ts')>()),
  PPTX_SPLIT_ON: true,
}));

const zipped = async (parts: Map<string, Uint8Array>) => {
  const z = new JSZip();
  for (const [k, v] of parts) z.file(k, v);
  return z.generateAsync({ type: 'uint8array' });
};
const empty = (n: number) => buildDeck({ slides: Array.from({ length: n }, () => ({ shapes: '' })) });

describe('client parse hand-over of a deck over 2,000 slides (HD-4)', () => {
  it('2,001 listed slides: refused with SplitHandOver (the deck goes to the hub without a scene)', async () => {
    const bytes = await zipped(empty(2001));
    const e = await parsePptxScene(bytes).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(SplitHandOver);
    expect((e as SplitHandOver).listed).toBe(2001);
  }, 120_000);
  it('split false (a caller with no split-part import, the demo hub): 2,001 listed slides parse their first 2,000', async () => {
    const parse = await parsePptxScene(await zipped(empty(2001)), { split: false });
    expect(parse.scene.listed).toHaveLength(2000);
  }, 120_000);
  it('a short deck parses in the browser as before', async () => {
    const parse = await parsePptxScene(await zipped(empty(3)));
    expect(parse.scene.listed).toHaveLength(3);
  });
});
