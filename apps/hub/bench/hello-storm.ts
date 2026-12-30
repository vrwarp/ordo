/**
 * d/svc deepen 2 (0.16.0 track RB, item 10): the live loop while 20 screens say hello at once (design/29 r2b.9: p99
 * 9-13 ms, the gate 5 ms; OQ-LBR6). Report-only: `--check` exits 1 when the median run's p99 passes the gate.
 *
 *   pnpm --filter @ordo/hub bench:storm [--mib 20] [--runs 5] [--screens 20] [--pacing on|off] [--holds on|off] [--check]
 *
 * A real hub (createHub, in this process: its sockets and its live service run on this loop) with a generated service
 * of about `--mib` MiB live; the screens are real `ws` sockets in a worker thread (storm-clients.mjs), so reading
 * what they receive never runs on the measured loop. All sockets are open first; then every hello is sent in one turn
 * and the loop is measured from that moment until each socket has its first live.state: `monitorEventLoopDelay` (1 ms
 * resolution) p99 and max, and a 1 ms ticker's longest gap. `--holds on` (default) says hello as a screen that holds
 * the live copy (the state goes by name, as after a hub restart); `--holds off` as a fresh screen (the whole copy is
 * sent). `--pacing off` runs `HELLO_PACING_ON` off (every state sent in its hello's turn, 0.15.0): the bench drops the
 * hub's pacer, which is what the switch's off value leaves out (ws.ts `helloPacing`).
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { Worker } from 'node:worker_threads';
import { lyricSlide, newId } from '@ordo/domain';
import { APP_VERSION } from '@ordo/protocol';
import { prerenderConfig, prerenderMovingConfig } from '../src/config.ts';
import { createHub } from '../src/hub.ts';
import type { LiveSource } from '../src/livesource.ts';
import { noSystemFaces } from '../src/pptx/systemFaces.ts';

const arg = (name: string, d: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? (process.argv[i + 1] ?? d) : d;
};
const MIB = Number(arg('mib', '20'));
const RUNS = Number(arg('runs', '5'));
const SCREENS = Number(arg('screens', '20'));
const PACING = arg('pacing', 'on') !== 'off';
const HOLDS = arg('holds', 'on') !== 'off';
/** Exploration only: the pacer's sockets a turn (`HELLO_PACE_PER_TURN` when absent). */
const PER_TURN = arg('per-turn', '');
const CHECK = process.argv.includes('--check');
const STORM_GATE_MS = 5;
const PIN = '111111';

function bigBundle(mib: number): Uint8Array {
  const presentations: Record<string, unknown> = {};
  const items: unknown[] = [];
  const line = 'Amazing grace how sweet the sound that saved a wretch like me ';
  let bytes = 0;
  let k = 0;
  while (bytes < mib * 1024 * 1024) {
    const slides = Array.from({ length: 50 }, (_, i) => lyricSlide(`${k}.${i} ${line.repeat(30)}`));
    const sid = newId();
    const p = {
      id: newId(),
      rev: 1,
      title: `Song ${k}`,
      kind: 'song',
      meta: { tags: [] },
      sections: [{ id: sid, label: 'Verse 1', short: 'V1', slides }],
      arrangements: [{ id: newId(), name: 'Default', sectionIds: [sid] }],
      archived: false,
    };
    presentations[p.id] = p;
    items.push({ id: `i${k}`, kind: 'presentation', presentationId: p.id });
    bytes += JSON.stringify(p).length;
    k++;
  }
  const b = {
    playlist: { id: 'pl', rev: 1, name: 'Sunday service', items },
    presentations,
    media: {},
    files: {},
  };
  return new TextEncoder().encode(JSON.stringify({ ...b, fonts: [], looks: [], general: {} }));
}

type Done = { all: number; states: { ms: number; bytes: number }[] };
type Run = {
  p99: number;
  max: number;
  gap: number;
  all: number;
  stateP50: number;
  stateMax: number;
  bytes: number;
};

const pct = (xs: number[], q: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)] ?? 0;
};

async function once(bytes: Uint8Array): Promise<Run> {
  const dir = mkdtempSync(join(tmpdir(), 'ordo-bench-storm-'));
  const hub = await createHub({
    dataDir: dir,
    minFreeBytes: 0,
    prerender: prerenderConfig(undefined, false),
    prerenderMoving: prerenderMovingConfig(undefined, false),
    domain: 'localhost',
    devPin: `${PIN}:222222`,
    logToStdout: false,
    logLevel: 'warn',
    scheduleBackups: false,
    appsDir: join(dir, 'no-apps'),
    importRoots: [join(dir, 'import')],
    host: '127.0.0.1',
    healthIntervalMs: 60_000,
    toolProbe: () => ({ state: 'available' }),
    systemFaces: noSystemFaces,
  });
  try {
    // `HELLO_PACING_ON` off is the hub without its pacer (ws.ts: `this.pacer` absent sends each state at once).
    if (!PACING) (hub.sockets as unknown as { pacer?: unknown }).pacer = undefined;
    else if (PER_TURN)
      (hub.sockets as unknown as { pacer: { perTurn: number } }).pacer.perTurn = Number(PER_TURN);
    const url = await hub.listen(0);
    const source = (hub.live as unknown as { source: LiveSource }).source;
    source.bundle = async (id) => (id === 'pl' ? { bytes, takenAt: 1 } : undefined);
    await hub.live.submitQueued({ k: 'goLive', playlistId: 'pl' }, { role: 'operate' });
    const res = await fetch(`${url}/api/v1/auth/pin`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-ordo': '1' },
      body: JSON.stringify({ pin: PIN }),
    });
    if (!res.ok) throw new Error(`login failed ${res.status}`);
    const cookie = res.headers
      .getSetCookie()
      .map((c) => c.split(';')[0])
      .join('; ');
    const resolvedId = (hub.live as unknown as { resolvedCopy(): { id: string } | undefined }).resolvedCopy()
      ?.id;
    const hello = {
      v: 1,
      t: 'hello',
      role: 'operate',
      appVersion: APP_VERSION,
      ...(HOLDS && resolvedId ? { resolvedId } : {}),
    };
    const w = new Worker(new URL('./storm-clients.mjs', import.meta.url), {
      workerData: { url: `${url.replace(/^http/, 'ws')}/ws`, cookie, n: SCREENS, hello },
    });
    await new Promise<void>((resolve, reject) => {
      w.once('message', () => resolve());
      w.once('error', reject);
    });
    // Let the opens settle, then measure from the moment every hello is sent until the last state arrived.
    await new Promise((r) => setTimeout(r, 200));
    const h = monitorEventLoopDelay({ resolution: 1 });
    let last = performance.now();
    let gap = 0;
    const t = setInterval(() => {
      const now = performance.now();
      gap = Math.max(gap, now - last);
      last = now;
    }, 1);
    h.enable();
    const done = new Promise<Done>((resolve, reject) => {
      w.on('message', (m: { t: string } & Done) => {
        if (m.t === 'done') resolve(m);
      });
      w.once('error', reject);
    });
    w.postMessage('go');
    const d = await done;
    await new Promise((r) => setImmediate(r));
    h.disable();
    clearInterval(t);
    gap = Math.max(gap, performance.now() - last);
    await w.terminate();
    const ms = d.states.map((s) => s.ms);
    return {
      p99: h.percentile(99) / 1e6,
      max: h.max / 1e6,
      gap,
      all: d.all,
      stateP50: pct(ms, 0.5),
      stateMax: Math.max(...ms),
      bytes: d.states[0]?.bytes ?? 0,
    };
  } finally {
    await hub.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

const bytes = bigBundle(MIB);
const runs: Run[] = [];
for (let i = 0; i < RUNS; i++) runs.push(await once(bytes));
const f = (n: number) => n.toFixed(1);
for (const [i, r] of runs.entries())
  console.log(
    `  run ${i + 1}: loop delay p99 ${f(r.p99)} ms, max ${f(r.max)} ms, longest gap ${f(r.gap)} ms; hello to state p50 ${f(r.stateP50)} ms, max ${f(r.stateMax)} ms; all states ${f(r.all)} ms; state ${r.bytes} B`,
  );
const med = pct(
  runs.map((r) => r.p99),
  0.5,
);
const worst = Math.max(...runs.map((r) => r.p99));
const gapMed = pct(
  runs.map((r) => r.gap),
  0.5,
);
const stateMed = pct(
  runs.map((r) => r.stateMax),
  0.5,
);
const who = HOLDS ? 'holding the copy' : 'fresh';
console.log(
  `bench:storm ${MIB} MiB, ${SCREENS} screens (${who}), hello pacing ${PACING ? 'on' : 'off'}: loop delay p99 median ${f(med)} ms, worst ${f(worst)} ms; longest gap median ${f(gapMed)} ms; hello to state max median ${f(stateMed)} ms over ${RUNS} runs (gate p99 ${STORM_GATE_MS} ms)`,
);
process.exit(CHECK && med > STORM_GATE_MS ? 1 : 0);
