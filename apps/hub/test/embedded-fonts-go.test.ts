/**
 * B3 embedded fonts, f-bar-1 (deepen round 2): a GO during an import that decodes large embedded faces. The real
 * two-process hub (library and live processes, the CPU pool at its default of one worker) runs a service while a
 * golden deck with four large MicroType Express faces is imported; GOs are sent all along. Asserted: every GO is
 * applied (in order, none refused), and at least one was sent and answered inside the decode window the job's own log
 * marks, and the faces were decoded on the
 * pool of the library process. The GO round trips with and without the import are printed, not asserted (a wall
 * clock on this 2-CPU container is no test): see the B3 notes for the numbers.
 */
import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { newId } from '@ordo/domain';
import { afterAll, describe, expect, it } from 'vitest';
import { login, sleep, song, tempDir } from './helpers.ts';

const here = dirname(fileURLToPath(import.meta.url));
const ELCA = join(
  here,
  '../../../reference/golden-pptx/church-announcements-ministry/elca_2018_gathering_template.pptx',
);

async function until(fn: () => boolean | Promise<boolean>, ms: number, what: string): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return;
    await sleep(25);
  }
  throw new Error(`timed out waiting for ${what}`);
}

const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return Math.round(s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] ?? 0);
};

describe.skipIf(!existsSync(ELCA))('a GO while an import decodes large embedded faces (f-bar-1)', () => {
  let proc: ChildProcess | undefined;
  afterAll(async () => {
    if (proc && proc.exitCode === null) {
      proc.kill('SIGTERM');
      await new Promise((r) => proc!.once('exit', r));
    }
  });

  it('every GO is applied in order while the faces decode in the library process', async () => {
    const dir = tempDir();
    const port = await new Promise<number>((resolve) => {
      const srv = createServer();
      srv.listen(0, '127.0.0.1', () => {
        const p = (srv.address() as AddressInfo).port;
        srv.close(() => resolve(p));
      });
    });
    const base = `http://localhost:${port}`;
    const tsx = pathToFileURL(
      join(dirname(createRequire(import.meta.url).resolve('tsx/package.json')), 'dist', 'loader.mjs'),
    ).href;
    proc = spawn(process.execPath, ['--import', tsx, join(here, '../src/main.ts')], {
      env: {
        ...process.env,
        ORDO_DATA: dir,
        ORDO_DOMAIN: 'localhost',
        ORDO_PORT: String(port),
        ORDO_HOST: '127.0.0.1',
        ORDO_DEV_PIN: '111111:222222',
        ORDO_LOG_LEVEL: 'warn',
        ORDO_SINGLE_PROCESS: '',
        // the free-space floor off, as in every test hub (floor-off.test.ts)
        ORDO_MIN_FREE_GB: '0',
        ORDO_EMBEDDED_FONTS: 'on',
        ORDO_CPU_WORKERS: '1',
      },
      stdio: ['ignore', 'ignore', 'inherit'],
    });
    await until(
      async () => {
        try {
          const r = await fetch(`${base}/api/v1/health`);
          return r.ok && ((await r.json()) as { library?: string }).library === 'up';
        } catch {
          return false;
        }
      },
      60_000,
      'hub up',
    );
    const op = await login(base, '111111');
    const p = await op.json<{ id: string }>('/presentations', { method: 'POST', json: song('Live') });
    const pl = await op.json<{ id: string }>('/playlists', {
      method: 'POST',
      json: { name: 'Sunday', items: [{ id: newId(), kind: 'presentation', presentationId: p.id }] },
    });
    expect(
      (
        await op.json<{ seq: number }>('/live/events', {
          method: 'POST',
          json: { k: 'goLive', playlistId: pl.id },
        })
      ).seq,
    ).toBe(1);
    let seq = 1;
    let n = 0;
    // next and back again, so every GO moves the cue
    const go = async (): Promise<number> => {
      const k = n++ % 2 ? 'prev' : 'next';
      const t = performance.now();
      const r = await op.fetch('/live/events', { method: 'POST', json: { k, at: Date.now() } });
      const ms = performance.now() - t;
      expect(r.status).toBe(200);
      const got = ((await r.json()) as { seq: number }).seq;
      expect(got).toBeGreaterThan(seq);
      seq = got;
      return ms;
    };

    // idle: GOs with nothing else running
    const idle: number[] = [];
    for (let i = 0; i < 30; i++) {
      idle.push(await go());
      await sleep(20);
    }

    // An import is refused while a playlist is live (423): the one that runs during a service is one started just
    // before it. End this service, start the import, and go live again at once; then GOs all along until it is done.
    await op.json('/live/events', { method: 'POST', json: { k: 'endService', at: Date.now() } });
    const fd = new FormData();
    fd.append('file', new Blob([readFileSync(ELCA)]), 'elca.pptx');
    const queued = await op.fetch('/import/document', { method: 'POST', body: fd });
    expect(queued.status).toBe(202);
    const jobId = ((await queued.json()) as { id: string }).id;
    seq = (
      await op.json<{ seq: number }>('/live/events', {
        method: 'POST',
        json: { k: 'goLive', playlistId: pl.id },
      })
    ).seq;
    type Job = { state: string; log: string[] };
    const jobNow = () => op.json<Job>(`/jobs/${jobId}`);
    // The decode window, from the job's own log: from 'decoding <n> embedded face(s)' (written as the first decode
    // starts) to 'embedded fonts read in' (written after the last one ended and the faces were stored).
    const decodeStarted = (j: Job) => j.log.some((l) => /decoding \d+ embedded face\(s\)/.test(l));
    const decodeEnded = (j: Job) => j.log.some((l) => /embedded fonts read in/.test(l));
    let job = await jobNow();
    // GOs sent after the decodes started and answered before they ended (the job read before and after each GO),
    // and every other GO of the import.
    const decoding: number[] = [];
    const rest: number[] = [];
    while (!/^(done|failed)$/.test(job.state)) {
      const before = job;
      const ms = await go();
      job = await jobNow();
      (decodeStarted(before) && !decodeEnded(job) ? decoding : rest).push(ms);
    }
    expect(job.state, job.log.join('\n')).toBe('done');
    // the faces were decoded and used (four large MicroType Express faces among them), while the service ran
    expect(job.log.join('\n')).toMatch(/\d+ embedded face\(s\) used/);
    expect(decodeStarted(job) && decodeEnded(job)).toBe(true);
    // At least one GO was sent and applied wholly inside the decode window: the GOs interleave with the decode.
    expect(decoding.length).toBeGreaterThan(0);
    console.log(
      `GO round trip (ms) idle p50 ${pct(idle, 50)} p95 ${pct(idle, 95)} max ${pct(idle, 100)} (n=${idle.length}); ` +
        `while the faces decode p50 ${pct(decoding, 50)} p95 ${pct(decoding, 95)} max ${pct(decoding, 100)} (n=${decoding.length}); ` +
        `rest of the import p50 ${pct(rest, 50)} p95 ${pct(rest, 95)} max ${pct(rest, 100)} (n=${rest.length})`,
    );
    proc.kill('SIGTERM');
    await new Promise((r) => proc!.once('exit', r));
  }, 240_000);
});
