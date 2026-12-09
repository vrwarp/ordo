// Worker heap test child: `heap-child.ts cpu|golive`, started by worker-heap.test.ts with process-wide V8 heap
// flags (as an operator's NODE_OPTIONS would set them). Starts one CPU pool worker or one goLive worker on the
// heap.worker.mjs fixture (one kind per process, so one kind's fix cannot cover the other's) and prints the heap
// limit it got, as one JSON line.
import { GoLiveWorker } from '../../src/golive-worker.ts';
import { CpuPool } from '../../src/pool.ts';

const url = new URL('./heap.worker.mjs', import.meta.url);
let heapMb: number;
if (process.argv[2] === 'cpu') {
  const pool = new CpuPool(1, url);
  heapMb = ((await pool.run('font', {} as never)) as unknown as { heapMb: number }).heapMb;
  await pool.close();
} else {
  const golive = new GoLiveWorker(url);
  heapMb = ((await golive.run({} as never)) as unknown as { heapMb: number }).heapMb;
  await golive.close();
}
process.stdout.write(`${JSON.stringify({ heapMb })}\n`);
