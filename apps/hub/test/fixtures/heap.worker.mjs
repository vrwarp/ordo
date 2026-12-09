// Heap-limit test worker: answers any message with its own V8 heap limit in MB, in the CPU pool's reply shape
// (`{ id, ok, result }`) for a pool task and in the goLive check's shape (`{ id, out }`) otherwise.
import v8 from 'node:v8';
import { parentPort } from 'node:worker_threads';

parentPort.on('message', (m) => {
  const heapMb = Math.round(v8.getHeapStatistics().heap_size_limit / 1048576);
  if (m.kind) parentPort.postMessage({ id: m.id, ok: true, result: { heapMb } });
  else parentPort.postMessage({ id: m.id, out: { ok: false, heapMb } });
});
