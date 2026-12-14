/**
 * B1 Track D item 8: the HUB-side hypothesis for arm H (plain GOs flipped late with pictures on). Measures what the hub
 * does at a GO with pictures on versus off, on the same data: a real hub (supervisor, library and live processes, the
 * sources through tsx) pinned by the caller (`taskset -c 0,1`), a service of plain song cues interleaved with
 * pre-rendered slides that have both picture sizes, rapid GOs sent on the operator's socket, and for each GO the ack
 * time (operator socket) and the delta time (a second, read-only socket), plus the hub process tree's CPU over the GO
 * window. Optionally (`--fill`) a screen-like client downloads every manifest file during the GOs, as an output's cache
 * fill does at Go live (with pictures on that includes the 3840 copies unless the screen skips them, `screenFiles`).
 *
 * Usage (from the repo root): taskset -c 0,1 apps/hub/node_modules/.bin/tsx tools/b1/hub-go-cpu.ts --setting on|off [--fill all|screen|none]
 *   [--heavy 10] [--gos 40] [--gap 300] [--data <dir>] [--port 8931] [--seed]
 * `--seed` creates the data (run with --setting on); later runs reuse --data. Prints one JSON line of results.
 * Synthetic fixtures only (e2e/slidefiles.ts, e2e/prerender-seed.ts).
 */
import { type ChildProcess, spawn } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { screenFiles } from '../../packages/domain/src/goLive.ts';
import type { ResolvedPlaylist } from '../../packages/domain/src/live.ts';
import { type SeedApi, type SeedResponse, seedBothSizes } from '../../e2e/prerender-seed.ts';
import { slideFileOf } from '../../packages/domain/src/slidefile.ts';
import { APP_VERSION } from '../../packages/protocol/src/index.ts';

const require = createRequire(new URL('../../apps/hub/package.json', import.meta.url));
const WebSocket = require('ws') as typeof import('ws').default;

const arg = (name: string, d: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1]! : d;
};
const setting = arg('setting', 'on');
const fill = arg('fill', 'none');
const heavy = Number(arg('heavy', '10'));
const gos = Number(arg('gos', '40'));
const gap = Number(arg('gap', '300'));
const port = Number(arg('port', '8931'));
const data = arg('data', join(tmpdir(), 'ordo-hub-go-cpu'));
const seed = process.argv.includes('--seed');
const base = `http://127.0.0.1:${port}`;
const OP = '246810';
/** Command ids are unique per run: the hub acknowledges a repeated id (journalled) without applying it again. */
const RUN = `r${Date.now().toString(36)}`;
const ED = '018642';

const TICK = 100; // USER_HZ
/** CPU ticks (user + system) of a process and all its descendants. */
function treeTicks(pid: number): number {
  let sum = 0;
  const visit = (p: number) => {
    try {
      const f = readFileSync(`/proc/${p}/stat`, 'utf8');
      const rest = f.slice(f.lastIndexOf(')') + 2).split(' ');
      sum += Number(rest[11]) + Number(rest[12]);
      for (const t of readdirSync(`/proc/${p}/task`))
        for (const c of readFileSync(`/proc/${p}/task/${t}/children`, 'utf8').split(' ').filter(Boolean))
          visit(Number(c));
    } catch {
      // gone
    }
  };
  visit(pid);
  return sum;
}

class Session {
  cookie = '';
  async fetch(path: string, init: RequestInit & { json?: unknown } = {}): Promise<Response> {
    const h = new Headers(init.headers);
    h.set('x-ordo', '1');
    if (this.cookie) h.set('cookie', this.cookie);
    let body = init.body;
    if (init.json !== undefined) {
      h.set('content-type', 'application/json');
      body = JSON.stringify(init.json);
    }
    const r = await fetch(`${base}/api/v1/${path.replace(/^\//, '')}`, { ...init, headers: h, body });
    for (const sc of r.headers.getSetCookie()) this.cookie = sc.split(';')[0]!;
    return r;
  }
  async json<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
    const r = await this.fetch(path, init);
    const t = await r.text();
    if (!r.ok) throw new Error(`${path}: ${r.status} ${t.slice(0, 300)}`);
    return (t ? JSON.parse(t) : undefined) as T;
  }
  static async login(pin: string): Promise<Session> {
    const s = new Session();
    await s.json('auth/pin', { method: 'POST', json: { pin } });
    return s;
  }
}

const wrap = (r: Response): SeedResponse => {
  let b: Promise<string> | undefined;
  const text = () => (b ??= r.text());
  return { status: () => r.status, text, json: async () => JSON.parse(await text()) };
};

function startHub(): ChildProcess {
  const env = {
    ...process.env,
    NODE_ENV: 'production',
    ORDO_DATA: data,
    ORDO_PORT: String(port),
    ORDO_HOST: '127.0.0.1',
    ORDO_DOMAIN: 'localhost',
    ORDO_DEV_PIN: `${OP}:${ED}`,
    ORDO_MIN_FREE_GB: '0',
    ORDO_PRERENDER: setting,
    ORDO_LOG_LEVEL: 'warn',
  };
  return spawn('apps/hub/node_modules/.bin/tsx', ['apps/hub/src/main.ts'], {
    env,
    stdio: ['ignore', 'ignore', 'inherit'],
    detached: true,
  });
}

async function ready(): Promise<void> {
  for (let i = 0; i < 600; i++) {
    try {
      if ((await fetch(`${base}/api/v1/health`)).ok) return;
    } catch {
      // not yet
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('hub did not start');
}

const song = (i: number) => ({
  title: `Plain ${i}`,
  kind: 'song',
  meta: { tags: [] },
  sections: [
    {
      id: `v${i}`,
      label: 'Verse',
      short: 'V',
      slides: [{ id: `p${i}`, objects: [], lyrics: `Line ${i}` }],
    },
  ],
  arrangements: [{ id: `a${i}`, name: 'Default', sectionIds: [`v${i}`] }],
  archived: false,
});

async function doSeed(ed: Session): Promise<string> {
  const api: SeedApi = {
    get: async (u) => wrap(await ed.fetch(u)),
    put: async (u, o) =>
      wrap(await ed.fetch(u, { method: 'PUT', headers: o.headers, body: new Uint8Array(o.data) })),
  };
  const ids: string[] = [];
  for (let i = 0; i < heavy; i++) {
    const plain = await ed.json<{ id: string }>('presentations', { method: 'POST', json: song(i) });
    ids.push(plain.id);
    // a heavy slide of small squares kept in its slide file (as e2e/bakefixtures.ts fileFormSlide)
    const id = `heavy${i}`;
    const objects = Array.from({ length: 1200 + i }, (_, k) => ({
      id: `${id}-r${k}`,
      type: 'shape',
      box: { x: (k % 40) * 46, y: Math.floor(k / 40) * 30, w: 40, h: 20, rotation: 0 },
      shape: 'rect',
      fill: { r: (k * 37) % 256, g: (k * 91 + i) % 256, b: (k * 53) % 256, a: 1 },
      opacity: 1,
      radius: 0,
    }));
    const file = slideFileOf({ id, objects } as never);
    for (const pg of file.pages) await ed.json(`files/slide/${pg.name}`, { method: 'PUT', json: pg.page });
    await ed.json(`files/slide/${file.name}`, { method: 'PUT', json: file.head });
    const slide = {
      id,
      objects: objects.slice(0, 50),
      prerender: { why: ['count'], live: [], file: { ref: file.name, bytes: file.bytes } },
    };
    const body = {
      title: `Detailed ${i}`,
      kind: 'slides',
      sections: [{ id: 'sec', label: 'S', short: 'S', slides: [slide] }],
    };
    const p = await ed.json<{ id: string }>('presentations', { method: 'POST', json: body });
    await seedBothSizes(api, p.id, { rgb: [(i * 40) % 256, 80, 160], noise: 0.35 });
    ids.push(p.id);
  }
  const items = ids.map((presentationId, i) => ({ id: `it${i}`, kind: 'presentation', presentationId }));
  const pl = await ed.json<{ id: string }>('playlists', { method: 'POST', json: { name: 'Measure', items } });
  return pl.id;
}

function socket(
  cookie: string,
): Promise<{ ws: InstanceType<typeof WebSocket>; msgs: { at: number; m: Record<string, unknown> }[] }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${base.replace('http', 'ws')}/ws`, { headers: { cookie } });
    const msgs: { at: number; m: Record<string, unknown> }[] = [];
    ws.on('message', (d) => msgs.push({ at: performance.now(), m: JSON.parse(d.toString()) }));
    ws.once('open', () => {
      ws.send(JSON.stringify({ v: 1, t: 'hello', appVersion: APP_VERSION, role: 'operate' }));
      resolve({ ws, msgs });
    });
    ws.once('error', reject);
  });
}

const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]! : NaN;
};

async function main() {
  const hub = startHub();
  try {
    await ready();
    const ed = await Session.login(ED);
    const op = await Session.login(OP);
    let playlistId: string;
    if (seed) playlistId = await doSeed(ed);
    else playlistId = (await ed.json<{ id: string }[]>('playlists')).find(() => true)!.id;
    const opWs = await socket(op.cookie);
    const watch = await socket(op.cookie);
    let n = 0;
    const send = (event: Record<string, unknown>) => {
      const id = `${RUN}-${++n}`;
      const at = performance.now();
      opWs.ws.send(JSON.stringify({ v: 1, t: 'live.event', id, event }));
      return { id, at };
    };
    const ackOf = async (id: string) => {
      for (let i = 0; i < 3000; i++) {
        const a = opWs.msgs.find((x) => x.m.t === 'live.ack' && x.m.id === id);
        if (a) return a;
        await new Promise((r) => setTimeout(r, 2));
      }
      throw new Error(`no ack for ${id}`);
    };
    const t0 = performance.now();
    const g = send({ k: 'goLive', playlistId });
    const gAck = await ackOf(g.id);
    if (gAck.m.rejected) throw new Error(`goLive: ${gAck.m.rejected}`);
    // the goLive is prepared beside the running state (M8): the ack can come before the service is live
    type Live = { state: { resolved?: ResolvedPlaylist; cues: unknown[]; mode: string } };
    let live = await op.json<Live>('live');
    for (let i = 0; i < 1500 && !(live.state.mode === 'live' && live.state.resolved); i++) {
      await new Promise((r) => setTimeout(r, 20));
      live = await op.json<Live>('live');
    }
    if (!live.state.resolved)
      throw new Error(
        `not live (${playlistId}): ${JSON.stringify(opWs.msgs.map((x) => x.m).filter((m) => m.t !== 'live.delta')).slice(0, 600)}`,
      );
    const goLiveMs = performance.now() - t0;
    const resolved = live.state.resolved;
    if (!resolved) throw new Error('no resolved playlist');
    const cues = live.state.cues.length;
    const manifest = resolved.files;
    const wanted = fill === 'all' ? manifest : fill === 'screen' ? screenFiles(resolved, 1920) : [];
    let fillBytes = 0;
    let fillDone = 0;
    const fillStart = performance.now();
    const filling = (async () => {
      for (const f of wanted) {
        const r = await op.fetch(`files/${f.hash}`);
        fillBytes += (await r.arrayBuffer()).byteLength;
      }
      fillDone = performance.now() - fillStart;
    })();
    const cpu0 = treeTicks(hub.pid!);
    const rows: { cue: number; ack: number; delta: number }[] = [];
    for (let i = 0; i < gos; i++) {
      const cueIndex = (i + 1) % cues;
      const mark = watch.msgs.length;
      const s = send({ k: 'go', cueIndex, at: Date.now() });
      const a = await ackOf(s.id);
      let d: number | undefined;
      for (let k = 0; k < 2000 && d === undefined; k++) {
        const hit = watch.msgs.slice(mark).find((x) => x.m.t === 'live.delta');
        if (hit) d = hit.at - s.at;
        else await new Promise((r) => setTimeout(r, 1));
      }
      rows.push({ cue: cueIndex, ack: a.at - s.at, delta: d ?? NaN });
      await new Promise((r) => setTimeout(r, gap));
    }
    const window = performance.now() - fillStart;
    const cpu1 = treeTicks(hub.pid!);
    await filling;
    const acks = rows.map((r) => r.ack);
    const deltas = rows.map((r) => r.delta);
    console.log(
      JSON.stringify({
        at: new Date().toISOString(),
        setting,
        fill,
        cues,
        gos,
        gapMs: gap,
        goLiveMs: Math.round(goLiveMs),
        manifestFiles: manifest.length,
        manifestBytes: manifest.reduce((s, f) => s + f.bytes, 0),
        prerenderRows: resolved.prerenders?.length ?? 0,
        fillFiles: wanted.length,
        fillBytes,
        fillMs: Math.round(fillDone),
        windowMs: Math.round(window),
        hubCpuMs: (cpu1 - cpu0) * (1000 / TICK),
        hubCpuPct: Math.round(((cpu1 - cpu0) * (1000 / TICK) * 100) / window),
        ackP50: +pct(acks, 50).toFixed(1),
        ackP95: +pct(acks, 95).toFixed(1),
        ackMax: +Math.max(...acks).toFixed(1),
        deltaP50: +pct(deltas, 50).toFixed(1),
        deltaP95: +pct(deltas, 95).toFixed(1),
        deltaMax: +Math.max(...deltas).toFixed(1),
        over16: deltas.filter((x) => x > 16.7).length,
      }),
    );
    send({ k: 'endService', at: Date.now() });
    await new Promise((r) => setTimeout(r, 300));
    opWs.ws.close();
    watch.ws.close();
  } finally {
    // the hub's whole process group (tsx, the supervisor, the library and live processes): by the PID started here
    process.kill(-hub.pid!, 'SIGTERM');
    await new Promise((r) => hub.once('exit', r));
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
