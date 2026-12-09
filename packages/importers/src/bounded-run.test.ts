// runBounded's heap holds when the process runs with V8 heap flags (GateFix8). A process-wide
// --max-old-space-size (this container's NODE_OPTIONS sets 8192) overrides a Worker's `resourceLimits` in V8, so the
// *.limits tests' "bounded memory" claims held only up to 8 GB there. The flags are set here, in this test file's
// own process, so the case is the same on every machine.
import { fileURLToPath } from 'node:url';
import v8 from 'node:v8';
import { describe, expect, it } from 'vitest';
import { runBounded } from './bounded-run.test-util.ts';

const FLAGS = ['--max-old-space-size', '--max-semi-space-size', '--max-heap-size'];

/** The heap limit (MB) of a runBounded worker with a 64 MB heap, after setting exactly `flags` (0 is unset). */
async function boundedHeapMb(flags: string[]): Promise<number> {
  for (const f of FLAGS) v8.setFlagsFromString(`${f}=0`);
  for (const f of flags) v8.setFlagsFromString(f);
  const r = await runBounded(
    fileURLToPath(new URL('./bounded-run.test-util.ts', import.meta.url)),
    `return (await import('node:v8')).default.getHeapStatistics().heap_size_limit / 1048576;`,
    null,
    64,
  );
  expect(r.ok).toBe(true);
  return (r as { value: number }).value;
}

describe('runBounded under process-wide V8 heap flags', () => {
  it.each([
    [['--max-old-space-size=8192']],
    [['--max-old-space-size=8192', '--max-semi-space-size=64']],
    [['--max-heap-size=8192']],
  ])('the worker keeps the heap it has without flags after %j', async (flags) => {
    const control = await boundedHeapMb([]);
    // 64 MB of old space plus the young generation (16 MB) and V8's own reserve; far under the flags' 8 GB.
    expect(control).toBeLessThan(256);
    expect(await boundedHeapMb(flags)).toBe(control);
  });
});
