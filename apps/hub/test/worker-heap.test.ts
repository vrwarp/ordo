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

/** A worker's V8 heap limit is its old space plus room for the young generation; well under the next GB. */
const near = (mb: number) => [mb, mb + 256] as const;

describe('worker heaps under process-wide V8 heap flags', () => {
  // [NODE_OPTIONS, node's own flags]; --max-heap-size is refused in NODE_OPTIONS, so it is given to node.
  it.each([
    ['--max-old-space-size=8192', []],
    ['--max-old-space-size=8192 --max-semi-space-size=64', []],
    ['', ['--max-heap-size=8192']],
  ])(
    'each CPU pool and goLive worker keeps its own limit with NODE_OPTIONS "%s" and flags %j',
    (options, flags) => {
      const r = spawnSync(
        process.execPath,
        [...flags, '--import', tsx, join(here, 'fixtures/heap-child.ts')],
        {
          env: { ...process.env, NODE_OPTIONS: options },
          encoding: 'utf8',
          timeout: 20_000,
        },
      );
      expect(r.status, r.stderr).toBe(0);
      const got = JSON.parse(r.stdout.trim().split('\n').at(-1) ?? '{}') as { cpu: number; golive: number };
      const [cpuLo, cpuHi] = near(WORKER_LIMITS.maxOldGenerationSizeMb);
      const [liveLo, liveHi] = near(GOLIVE_WORKER_LIMITS.maxOldGenerationSizeMb);
      expect(got.cpu).toBeGreaterThanOrEqual(cpuLo);
      expect(got.cpu).toBeLessThanOrEqual(cpuHi);
      expect(got.golive).toBeGreaterThanOrEqual(liveLo);
      expect(got.golive).toBeLessThanOrEqual(liveHi);
    },
  );
});
