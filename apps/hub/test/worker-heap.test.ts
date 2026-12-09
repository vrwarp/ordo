// The hub's worker heaps hold when the process runs with V8 heap flags (GateFix8). A process-wide
// --max-old-space-size (an operator's NODE_OPTIONS; this container sets 8192) overrides every worker's
// `resourceLimits` in V8, so without the fix a runaway parse grew one CPU worker to 8 GB, took about 20 s to
// fail instead of under 2 s, and with small objects took the whole process down (V8's fatal OOM) instead of
// failing inside the worker.
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { GOLIVE_WORKER_LIMITS } from '../src/golive-worker.ts';
import { WORKER_LIMITS } from '../src/pool.ts';

const here = dirname(fileURLToPath(import.meta.url));
const tsx = pathToFileURL(
  join(dirname(createRequire(import.meta.url).resolve('tsx/package.json')), 'dist', 'loader.mjs'),
).href;

const kinds = [
  ['cpu', WORKER_LIMITS.maxOldGenerationSizeMb],
  ['golive', GOLIVE_WORKER_LIMITS.maxOldGenerationSizeMb],
] as const;
// [NODE_OPTIONS, node's own flags]; --max-heap-size is refused in NODE_OPTIONS, so it is given to node.
const flagSets = [
  ['--max-old-space-size=8192', []],
  ['--max-old-space-size=8192 --max-semi-space-size=64', []],
  ['', ['--max-heap-size=8192']],
] as const;

/** The heap limit (MB) a worker of `kind` gets in a child hub process started with these V8 flags. */
function workerHeapMb(kind: string, options: string, flags: readonly string[]): number {
  const r = spawnSync(
    process.execPath,
    [...flags, '--import', tsx, join(here, 'fixtures/heap-child.ts'), kind],
    {
      env: { ...process.env, NODE_OPTIONS: options },
      encoding: 'utf8',
      timeout: 20_000,
    },
  );
  expect(r.status, r.stderr).toBe(0);
  return (JSON.parse(r.stdout.trim().split('\n').at(-1) ?? '{}') as { heapMb: number }).heapMb;
}

describe('worker heaps under process-wide V8 heap flags', () => {
  it.each(kinds)('a %s worker gets the same heap with the flags as without (%i MB old space)', (kind, mb) => {
    const control = workerHeapMb(kind, '', []);
    // Its old space plus room for the young generation; far under the flags' 8 GB.
    expect(control).toBeGreaterThanOrEqual(mb);
    expect(control).toBeLessThanOrEqual(mb + 256);
    for (const [options, flags] of flagSets) {
      expect({ options, flags, heapMb: workerHeapMb(kind, options, flags) }).toEqual({
        options,
        flags,
        heapMb: control,
      });
    }
  });
});
