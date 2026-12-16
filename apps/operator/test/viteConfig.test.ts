import { describe, expect, it } from 'vitest';
import config from '../vite.config.ts';

/*
 * The operator build merges small shared chunks (B2 lazy, deepen 2). The first-load split (T0) left ten tiny
 * shared chunks (keys 182 B, demo 98 B, time, mediaUse, the audio preview...), each one more request and its own
 * import glue: the regular total grew 5.3 kB. Rollup's experimentalMinChunkSize at 2,000 B folds chunks without
 * side effects under that size into a chunk loaded under the same conditions. Measured (deepen2-L notes): regular
 * total 2,499,244 -> 2,495,874 B, 74 -> 62 files; scripts the venue PC fetches before its Shell 56 -> 45; time to
 * the Shell with 20 ms per request 421-454 -> 354-355 ms (median of 9); initial +526 B (keys, demo, color,
 * pictureFx and wordart joined the entry). 4,000 B grew the initial by 4.1 kB and 8,000 B folded first-run setup
 * (SetupView) into the entry: tools/bundle-report.mjs --check fails on that (pageSets.ts INITIAL_FORBIDDEN).
 */
describe('the operator build', () => {
  it('merges chunks under 2,000 B', () => {
    const output = config.build?.rollupOptions?.output;
    expect(Array.isArray(output) ? undefined : output?.experimentalMinChunkSize).toBe(2_000);
  });
});
