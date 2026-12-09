// runBounded's heap holds when the process runs with V8 heap flags (GateFix8). A process-wide
// --max-old-space-size (this container's NODE_OPTIONS sets 8192) overrides a Worker's `resourceLimits` in V8, so the
// *.limits tests' "bounded memory" claims held only up to 8 GB there. The flag is set here, in this test file's own
// process, so the case is the same on every machine.
import { fileURLToPath } from 'node:url';
import v8 from 'node:v8';
import { describe, expect, it } from 'vitest';
import { runBounded } from './bounded-run.test-util.ts';

describe('runBounded under process-wide V8 heap flags', () => {
  it.each(['--max-old-space-size=8192', '--max-heap-size=8192'])(
    'the worker keeps its small heap after %s',
    async (flag) => {
      // Each case sets only its own flag (0 is unset in V8).
      for (const f of ['--max-old-space-size=0', '--max-heap-size=0']) v8.setFlagsFromString(f);
      v8.setFlagsFromString(flag);
      const r = await runBounded(
        fileURLToPath(new URL('./bounded-run.test-util.ts', import.meta.url)),
        `return (await import('node:v8')).default.getHeapStatistics().heap_size_limit / 1048576;`,
        null,
        64,
      );
      expect(r.ok).toBe(true);
      // 64 MB of old space plus the young generation (16 MB) and V8's own reserve; far under the flag's 8 GB.
      expect((r as { value: number }).value).toBeLessThan(256);
    },
  );
});
