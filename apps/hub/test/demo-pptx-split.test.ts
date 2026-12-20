/**
 * 0.16.0 HD-4 (`PPTX_SPLIT_ON`), review round 1 correct-1: the service-worker demo hub (`?hub=legacy`,
 * apps/demo/src/hub.ts) has no split-part import, so its own parse of a deck (`demoParse`, the fallback when the
 * operator's import worker sent no scene) never hands a deck over: a deck listing more than 2,000 slides imports
 * its first 2,000, as in 0.15.0, whatever the switch says. This file runs with the switch on.
 */
import { buildDeck } from '@ordo/pptx-scene/test-util.ts';
import JSZip from 'jszip';
import { describe, expect, it, vi } from 'vitest';
import { demoParse } from '../../demo/src/hub.ts';

vi.mock('@ordo/pptx-scene/version.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@ordo/pptx-scene/version.ts')>()),
  PPTX_SPLIT_ON: true,
}));

const zipped = async (parts: Map<string, Uint8Array>) => {
  const z = new JSZip();
  for (const [k, v] of parts) z.file(k, v);
  return z.generateAsync({ type: 'arraybuffer' });
};
const empty = (n: number) => buildDeck({ slides: Array.from({ length: n }, () => ({ shapes: '' })) });

describe('the demo hub parse of a deck over 2,000 slides with the split on (HD-4, correct-1)', () => {
  it('the operator sent no scene (its worker handed the deck over): the demo imports the first 2,000 slides', async () => {
    const file = new File([await zipped(empty(2001))], 'long.pptx');
    const parse = await demoParse(file, null, true);
    expect(parse.fromClient).toBe(false);
    expect(parse.scene.listed).toHaveLength(2000);
  }, 120_000);
});
