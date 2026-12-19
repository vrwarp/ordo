/**
 * 0.16.0 SO-3 off-golden: with PRO7_KEEP_ON off (injected), the four real samples import with exactly 0.15.0's
 * log, recorded before any SO-3 change (test-fixtures/pro7-golden/logs-0.15.0.json).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GOLDEN, sampleLogs } from './pro7.keep.golden.test-util.ts';

describe('ProPresenter samples: 0.15.0 logs (switch off)', () => {
  it('match the recorded golden', async () => {
    expect(await sampleLogs({ keep: false, headers: false })).toEqual(
      JSON.parse(readFileSync(GOLDEN, 'utf8')),
    );
  });
  it('on: the golden less its slide label, hot key, colour and header lines, nothing else', async () => {
    const golden = JSON.parse(readFileSync(GOLDEN, 'utf8')) as Record<string, string[]>;
    const want = Object.fromEntries(
      Object.entries(golden).map(([k, v]) => [
        k,
        v.filter((l) => !/slide labels|hot key|header ".*" before item/.test(l)),
      ]),
    );
    expect(await sampleLogs({ keep: true, headers: true })).toEqual(want);
  });
});
