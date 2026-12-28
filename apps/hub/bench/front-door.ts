/**
 * The front door (src/door.ts, `ORDO_FRONT_DOOR`): what it costs. Report-only. Needs the built hub (`pnpm build`), started as it
 * is in use: a supervisor, the library process, the live processes and, with the switch on, the front door.
 *
 *   pnpm --filter @ordo/hub bench:door [--gos 300] [--rounds 3] [--slides 3000]
 *
 * For the hub without the front door, with it, and with it and two live processes, in turn: how long a GO takes from the operator's
 * socket to an output's (another connection, as in use) and until it is acknowledged, how long a small request takes, and the
 * memory of each process (RSS, and PSS, which counts pages shared with the others once), idle and with a service live.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lyricSlide, newId } from '@ordo/domain';
import { APP_VERSION } from '@ordo/protocol';
import pino from 'pino';
import WebSocket from 'ws';
import { HEADER_LIVE } from '../src/door.ts';
import { Supervisor } from '../src/supervisor.ts';

const arg = (name: string, d: number) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? Number(process.argv[i + 1]) : d;
};
const [GOS, ROUNDS, SLIDES] = [arg('gos', 300), arg('rounds', 3), arg('slides', 3000)];
const PIN = '111111';
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const at = (xs: number[], q: number) =>
  [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * q))]!;

type Msg = { t: string; id?: string; [k: string]: unknown };
async function connect(url: string, headers: Record<string, string>, role: string) {
  const ws = new WebSocket(url, { headers });
  const on = new Set<(m: Msg) => void>();
  ws.on('message', (d) => {
    const m = JSON.parse(String(d)) as Msg;
    for (const f of [...on]) f(m);
  });
  const next = (ok: (m: Msg) => boolean) =>
    new Promise<number>((resolve) => {
      const f = (m: Msg) => {
        if (!ok(m)) return;
        on.delete(f);
        resolve(performance.now());
      };
      on.add(f);
    });
  const state = next((m) => m.t === 'live.state');
  await new Promise((r, j) => ws.once('open', r).once('error', j));
  ws.once('close', (code) => {
    if (code !== 1005 && code !== 1000) throw new Error(`the hub closed the socket: ${code}`);
  });
  ws.send(JSON.stringify({ v: 1, t: 'hello', appVersion: APP_VERSION, role }));
  await state;
  return { ws, next };
}

type Row = { deliver: number[]; ack: number[]; http: number[]; mem: Map<string, number[]> };
const rows = new Map<string, Row>();

async function run(label: string, door: boolean, lives?: string[]) {
  const row: Row = rows.get(label) ?? { deliver: [], ack: [], http: [], mem: new Map() };
  rows.set(label, row);
  const dir = mkdtempSync(join(tmpdir(), 'ordo-door-'));
  const port = await new Promise<number>((resolve) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => resolve(p));
    });
  });
  const sup = new Supervisor({
    entry: join(import.meta.dirname, '../dist/main.js'),
    // Not this program's own: tsx's loader would be in each of them, and is most of their memory then.
    execArgv: [],
    env: {
      ...process.env,
      ORDO_DATA: dir,
      ORDO_DOMAIN: 'localhost',
      ORDO_HOST: '127.0.0.1',
      ORDO_PORT: String(port),
      ORDO_DEV_PIN: `${PIN}:222222`,
      ORDO_LOG_LEVEL: 'fatal',
      ORDO_MIN_FREE_GB: '0',
    },
    dataDir: dir,
    log: pino({ level: 'silent' }),
    door,
    lives,
  });
  const memory = (when: string) => {
    for (const p of sup.status()) {
      const m = readFileSync(`/proc/${p.pid}/smaps_rollup`, 'utf8');
      const kb = (k: string) => Number(new RegExp(`^${k}:\\s+(\\d+)`, 'm').exec(m)?.[1] ?? 0) / 1024;
      for (const k of ['Rss', 'Pss'] as const) {
        const name = `${p.name}, ${when}, ${k.toUpperCase()}`;
        row.mem.set(name, [...(row.mem.get(name) ?? []), kb(k)]);
      }
    }
  };
  try {
    await sup.start();
    while (!sup.status().every((p) => p.state === 'up')) await sleep(50);
    await sleep(3000);
    memory('idle');
    const base = `http://localhost:${port}`;
    for (const id of lives ?? ['main']) {
      const h: Record<string, string> = { 'x-ordo': '1', [HEADER_LIVE]: id };
      const api = async (path: string, body?: object): Promise<{ id: string }> => {
        const r = await fetch(`${base}/api/v1${path}`, {
          method: body ? 'POST' : 'GET',
          headers: { ...h, ...(body ? { 'content-type': 'application/json' } : {}) },
          body: body && JSON.stringify(body),
        });
        if (!r.ok) throw new Error(`${path}: ${r.status} ${await r.text()}`);
        for (const c of r.headers.getSetCookie()) h.cookie = c.split(';')[0]!;
        return (await r.json()) as { id: string };
      };
      await api('/auth/pin', { pin: PIN });
      const items: object[] = [];
      for (let n = 0; n < SLIDES; n += 100) {
        const slides = Array.from({ length: 100 }, (_, i) =>
          lyricSlide(`Line ${n + i}\nand the one after it`),
        );
        const section = { id: newId(), label: 'Verse 1', short: 'V1', kind: 'verse', slides };
        const deck = { id: newId(), title: `Deck ${n}`, sections: [section] };
        const p = await api('/presentations', { ...deck, arrangements: [], kind: 'song' });
        items.push({ id: newId(), kind: 'presentation', presentationId: p.id });
      }
      const pl = await api('/playlists', { name: `Service ${id}`, items });
      await api('/live/events', { id: newId(), event: { k: 'goLive', playlistId: pl.id } });
      const ws = `ws://localhost:${port}/ws`;
      const op = await connect(ws, h, 'operate');
      const out = await connect(ws, h, 'operate');
      for (let i = 0; i < GOS; i++) {
        const go = newId();
        const seen = out.next((m) => m.t === 'live.delta');
        const acked = op.next((m) => m.t === 'live.ack' && m.id === go);
        const t0 = performance.now();
        const event = { k: 'go', cueIndex: i % 100, at: Date.now() + 33 };
        op.ws.send(JSON.stringify({ v: 1, t: 'live.event', id: go, event }));
        row.deliver.push((await seen) - t0);
        row.ack.push((await acked) - t0);
        // Under the 50 messages a second a socket may send (ws.ts RATE_PER_S).
        await sleep(25);
      }
      for (let i = 0; i < GOS; i++) {
        const t0 = performance.now();
        await api('/live/summary');
        row.http.push(performance.now() - t0);
      }
      op.ws.close();
      out.ws.close();
    }
    memory('service live');
  } finally {
    await sup.shutdown('bench');
    rmSync(dir, { recursive: true, force: true });
  }
}

for (let r = 0; r < ROUNDS; r++) {
  await run('off', false);
  await run('on', true);
  await run('on, two live', true, ['main', 'second']);
}
const ms = (xs: number[]) => [0.5, 0.95, 0.99].map((q) => at(xs, q).toFixed(2)).join(' / ');
console.log(
  `front door: ${ROUNDS} rounds of ${GOS} GOs, a service of ${SLIDES} slides; ms as median / p95 / p99`,
);
for (const [label, r] of rows) {
  console.log(`\n${label}`);
  console.log(`  GO to an output    ${ms(r.deliver)}`);
  console.log(`  GO acknowledged    ${ms(r.ack)}`);
  console.log(`  GET /live/summary  ${ms(r.http)}`);
  for (const [k, v] of [...r.mem].sort()) console.log(`  ${k.padEnd(34)} ${at(v, 0.5).toFixed(0)} MiB`);
}
process.exit(0);
