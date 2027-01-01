import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/*
 * A context a spec opens with browser.newContext() must be closed: by closeContextsAfterEach (e2e/contexts.ts), or by
 * the spec itself in a `finally`. Left open, its renderers stay for the rest of the CI shard.
 */
const DIR = new URL('.', import.meta.url).pathname;
const opens = readdirSync(DIR)
  .filter((f) => f.endsWith('.spec.ts'))
  .map((f) => ({ f, src: readFileSync(join(DIR, f), 'utf8') }))
  .filter(({ src }) => /\b(?!request\b)\w+\.newContext\(/.test(src));

/** Read by hand: each of these closes every context it opens (or the browser it started). */
const CLOSES_ITS_OWN = [
  'bake.spec.ts',
  'chaos-output.spec.ts',
  'editor-group.spec.ts',
  'editor-lock.spec.ts',
  'editor-merge.spec.ts',
  'editor-table.spec.ts',
  'editor-whole.spec.ts',
  'layout-class.spec.ts',
  'list-swipe.spec.ts',
  'live-by-ref.spec.ts',
  'pages-demo-ipad-test.spec.ts',
  'phones-live-load.spec.ts',
  'show.spec.ts',
  'split-full.spec.ts',
  'surfaces-upgrade.spec.ts',
  'touch-holds.spec.ts',
];

describe('e2e specs close the browser contexts they open', () => {
  it('every spec that opens one uses closeContextsAfterEach, or is listed as closing its own', () => {
    const left = opens.filter(({ src }) => !/^closeContextsAfterEach\(test\);$/m.test(src)).map(({ f }) => f);
    expect(left).toEqual(CLOSES_ITS_OWN);
  });
});
