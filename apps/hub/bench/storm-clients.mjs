// d/svc deepen 2 (bench:storm, hello-storm.ts): the screens of the hello storm, in a worker thread of their own so
// that reading the states they receive never runs on the hub's loop (which the bench measures). Opens `n` sockets with
// the session cookie, says nothing until the main thread posts 'go', then sends every hello in one turn and reports,
// per socket, the time from its hello to its first live.state frame (this thread's clock) and the frame's bytes.
import { parentPort, workerData } from 'node:worker_threads';
import WebSocket from 'ws';

const { url, cookie, n, hello } = workerData;
const socks = [];
for (let i = 0; i < n; i++) {
  const ws = new WebSocket(url, { headers: { cookie } });
  await new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', reject);
  });
  socks.push(ws);
}
parentPort.postMessage({ t: 'ready' });
parentPort.once('message', () => {
  const got = [];
  const t0 = performance.now();
  for (const ws of socks) {
    const sent = performance.now();
    ws.on('message', (d) => {
      const text = d.toString();
      if (!text.startsWith('{"t":"live.state"')) return;
      if (got.some((g) => g.ws === ws)) return;
      got.push({ ws, ms: performance.now() - sent, bytes: text.length });
      if (got.length === socks.length) {
        parentPort.postMessage({
          t: 'done',
          all: performance.now() - t0,
          states: got.map((g) => ({ ms: g.ms, bytes: g.bytes })),
        });
        for (const s of socks) s.close();
      }
    });
    ws.send(JSON.stringify(hello));
  }
});
