/**
 * Worker heaps that hold under process-wide V8 heap flags (GateFix8).
 *
 * V8 takes --max-old-space-size, --max-semi-space-size and --max-heap-size over the `resourceLimits` a Worker is
 * given: with an operator's `NODE_OPTIONS=--max-old-space-size=8192` every CPU pool and goLive worker got an
 * 8 GB heap, so a runaway parse grew the library process by gigabytes and took about 20 s to fail (or, with small
 * objects, ended the whole process in V8's fatal out-of-memory) instead of failing in seconds inside its worker.
 *
 * The process's own heap is sized when it starts and keeps the operator's flags; clearing the flags here only
 * changes how later isolates are sized, and every worker the hub starts names its own limits. A flag set to 0 is
 * unset in V8, so the next worker's `resourceLimits` apply.
 */
import v8 from 'node:v8';

const HEAP_FLAGS = ['--max-old-space-size=0', '--max-semi-space-size=0', '--max-heap-size=0'];
/**
 * Call right before `new Worker(..., { resourceLimits })`: the limits then hold whatever flags the process has.
 * Cheap, and done for every worker, so a flag set again after the last call cannot widen the next one.
 */
export function letWorkerLimitsHold(): void {
  for (const f of HEAP_FLAGS) v8.setFlagsFromString(f);
}
