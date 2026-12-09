// Worker heap test child: started by worker-heap.test.ts with process-wide V8 heap flags (as an operator's
// NODE_OPTIONS would set them). Starts a CPU pool worker and a goLive worker on the heap.worker.mjs fixture and
// prints the heap limit each worker got, as one JSON line.
import { GoLiveWorker } from '../../src/golive-worker.ts';
import { CpuPool } from '../../src/pool.ts';

const url = new URL('./heap.worker.mjs', import.meta.url);
const pool = new CpuPool(1, url);
const golive = new GoLiveWorker(url);
const cpu = (await pool.run('font', {} as never)) as unknown as { heapMb: number };
const live = (await golive.run({} as never)) as unknown as { heapMb: number };
await pool.close();
await golive.close();
process.stdout.write(`${JSON.stringify({ cpu: cpu.heapMb, golive: live.heapMb })}\n`);
