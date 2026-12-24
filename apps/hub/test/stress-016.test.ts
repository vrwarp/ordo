/**
 * The hub's part of the stress test of 0.15.0 and 0.16.0, over a real socket:
 * - a live command the hub cannot parse is refused with an answer (it was dropped, and the operator kept it as
 *   pending, applied on its own screen, for ever: bug 6);
 * - with the journal refusing every write (a full disk), keys still act and the operator is told the hub is not
 *   saving, then that it saves again (bug 1, ADR 0019);
 * - a hub restarted with its disk full starts: the job queue's tidying at start may fail and is tried again (it threw
 *   out of the library process's start, which the supervisor then restarted for ever).
 */
import { join } from 'node:path';
import pino from 'pino';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openDb } from '../src/db.ts';
import { JOBS_RETRY_MS, JobQueue } from '../src/jobs.ts';
import { byType, connectWs, login, OPERATE_PIN, startHub, tempDir, type TestHub } from './helpers.ts';

let hub: TestHub | undefined;
afterEach(async () => {
  await hub?.cleanup();
  hub = undefined;
});

async function liveHub() {
  hub = await startHub();
  const op = await login(hub.url, OPERATE_PIN);
  const ws = await connectWs(hub.url, { cookie: op.cookie });
  await ws.next(byType('welcome'));
  await ws.next(byType('live.state'));
  const song = await op.json<{ id: string }>('/import/songselect', {
    method: 'POST',
    json: { text: 'Song\n\nVerse 1\na\nb\n\nChorus\nc\nd' },
  });
  const pl = await op.json<{ id: string }>('/playlists', {
    method: 'POST',
    json: { name: 'P', items: [{ id: 'i1', kind: 'presentation', presentationId: song.id }] },
  });
  ws.send({ t: 'live.event', id: 'gl', event: { k: 'goLive', playlistId: pl.id } });
  await ws.next((m) => m.t === 'live.ack' && m.id === 'gl');
  return { hub, op, ws };
}

describe('a live command the hub cannot parse', () => {
  it('is refused with an answer that says why, and changes nothing', async () => {
    const { hub, ws } = await liveHub();
    const seq = hub.live.state.seq;
    // the Service Countdown started with its time field empty
    ws.send({
      t: 'live.event',
      id: 'cd1',
      event: {
        k: 'timer.start',
        timerId: 'service-countdown',
        spec: { kind: 'countdownTo', timeOfDay: '', label: 'Service starts in' },
        at: Date.now(),
      },
    });
    const ack = await ws.next((m) => m.t === 'live.ack' && m.id === 'cd1');
    expect(ack.rejected).toMatch(/^invalid command: .*timeOfDay/);
    // a banner longer than the 2,000 characters the schema takes
    ws.send({
      t: 'live.event',
      id: 'lt1',
      event: { k: 'lowerThird', text: 'x'.repeat(2001), at: Date.now() },
    });
    expect((await ws.next((m) => m.t === 'live.ack' && m.id === 'lt1')).rejected).toMatch(/^invalid command/);
    expect(hub.live.state.seq).toBe(seq);
    expect(hub.live.state.timers).toEqual({});
    // the socket is as good as before
    ws.send({ t: 'live.event', id: 'n1', event: { k: 'next', at: Date.now() } });
    expect(await ws.next((m) => m.t === 'live.ack' && m.id === 'n1')).toMatchObject({ seq: seq + 1 });
    ws.close();
  });
});

describe('a hub whose disk is full', () => {
  it('goes on acting on keys, and tells the operator it is not saving until it saves again', async () => {
    const { hub, op, ws } = await liveHub();
    const seq = hub.live.state.seq;
    const db = (hub.live as unknown as { db: { exec(sql: string): void } }).db;
    db.exec(
      `CREATE TRIGGER fail_journal BEFORE INSERT ON live_journal BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END`,
    );
    ws.send({ t: 'live.event', id: 'n1', event: { k: 'next', at: Date.now() } });
    expect(await ws.next((m) => m.t === 'live.ack' && m.id === 'n1')).toMatchObject({ seq: seq + 1 });
    expect(hub.live.state.live).toBe(0);
    const unsaved = (m: Record<string, unknown>) =>
      (m.hub as { unsaved?: { since: number } } | undefined)?.unsaved;
    const warned = await ws.next((m) => m.t === 'health.summary' && !!unsaved(m));
    expect(unsaved(warned)?.since).toBeGreaterThan(0);
    expect(await op.json<{ liveSaved: boolean }>('/health')).toMatchObject({ liveSaved: false });
    ws.send({ t: 'live.event', id: 'end', event: { k: 'endService', at: Date.now() } });
    expect(await ws.next((m) => m.t === 'live.ack' && m.id === 'end')).toMatchObject({ seq: seq + 2 });
    expect(hub.live.state.mode).toBe('idle');
    db.exec(`DROP TRIGGER fail_journal`);
    hub.live.snapshot();
    await ws.next((m) => m.t === 'health.summary' && !unsaved(m));
    expect(await op.json<{ liveSaved: boolean }>('/health')).toMatchObject({ liveSaved: true });
    ws.close();
  });
});

describe('the job queue started with the disk full', () => {
  afterEach(() => vi.useRealTimers());

  it('starts, leaves the interrupted job for later, and runs it once it can write again', async () => {
    const db = openDb(join(tempDir(), 'ordo.db'));
    const ran: string[] = [];
    const make = () => {
      const q = new JobQueue(db, pino({ level: 'silent' }), { heavy: 1, light: 1 }, () => undefined);
      q.register<{ x: string }>('work', async (ctx) => {
        ran.push(ctx.payload.x);
        return {};
      });
      return q;
    };
    // a job that was running when the hub stopped (the disk filled up under its transcode)
    const job = make().enqueue('work', { x: 'film.mov' });
    db.prepare(`UPDATE jobs SET state = 'running' WHERE id = ?`).run(job.id);
    db.exec(
      `CREATE TRIGGER full_jobs BEFORE UPDATE ON jobs BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END`,
    );
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const q = make();
    expect(() => q.start()).not.toThrow();
    expect(q.get(job.id).state).toBe('running');
    expect(ran).toEqual([]);
    // still full at the next try: nothing is raised out of the timer either
    expect(() => vi.advanceTimersByTime(JOBS_RETRY_MS)).not.toThrow();
    db.exec(`DROP TRIGGER full_jobs`);
    vi.advanceTimersByTime(JOBS_RETRY_MS);
    vi.useRealTimers();
    await q.idle();
    expect(ran).toEqual(['film.mov']);
    expect(q.get(job.id).state).toBe('done');
    await q.stop();
    db.close();
  });
});
