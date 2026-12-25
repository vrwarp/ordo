/**
 * The hub with accounts as it is deployed: the supervisor carries each change, and whose access changed with it, from the
 * library process to the sockets of the live process, in order, also after either of the two was killed; and a deck that
 * was unshared stays in the service that has it (design/34 §4.4, §6).
 */
import { type ChildProcess, spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { LiveState } from '@ordo/domain';
import { newId } from '@ordo/domain';
import { BYE_ACCESS } from '@ordo/protocol';
import Database from 'better-sqlite3';
import { pino } from 'pino';
import { afterAll, expect, it } from 'vitest';
import { Auth } from '../src/auth.ts';
import type { DB } from '../src/db.ts';
import { addPerson, type Place } from './accounts-helpers.ts';
import { byType, type Client, connectWs, sleep, song, tempDir, type TestHub } from './helpers.ts';

const PORT = 8587;
const base = `http://localhost:${PORT}`;
let proc: ChildProcess | undefined;
let db: DB | undefined;
afterAll(async () => {
  db?.close();
  if (proc && proc.exitCode === null) {
    proc.kill('SIGTERM');
    await new Promise((r) => proc!.once('exit', r));
  }
});

async function until(fn: () => Promise<boolean>, ms: number, what: string): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn().catch(() => false)) return;
    await sleep(50);
  }
  throw new Error(`timed out waiting for ${what}`);
}

it('tells the open apps of what is theirs, and of nothing else, across a crash of either process', async () => {
  const dir = tempDir();
  const tsx = pathToFileURL(
    join(dirname(createRequire(import.meta.url).resolve('tsx/package.json')), 'dist', 'loader.mjs'),
  ).href;
  proc = spawn(process.execPath, ['--import', tsx, join(import.meta.dirname, '../src/main.ts')], {
    env: {
      ...process.env,
      ORDO_DATA: dir,
      ORDO_DOMAIN: 'localhost',
      ORDO_PORT: String(PORT),
      ORDO_HOST: '127.0.0.1',
      ORDO_DEV_PIN: '111111:222222',
      ORDO_LOG_LEVEL: 'warn',
      ORDO_SINGLE_PROCESS: '',
      ORDO_ACCOUNTS: 'on',
      ORDO_MIN_FREE_GB: '0',
    },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  const health = async () =>
    (await (await fetch(`${base}/api/v1/health`)).json()) as { library?: string; mode?: string };
  await until(async () => (await health()).library === 'up', 40_000, 'hub up');
  const pid = (name: string) =>
    (
      JSON.parse(readFileSync(join(dir, 'supervisor.json'), 'utf8')) as {
        processes: { name: string; pid: number }[];
      }
    ).processes.find((p) => p.name === name)!.pid;

  // People come in by the database, as if they had signed in.
  db = new Database(join(dir, 'ordo.db')) as DB;
  db.pragma('busy_timeout = 5000');
  const log = pino({ level: 'silent' });
  const auth = new Auth(db, {} as ConstructorParameters<typeof Auth>[1], log, { accounts: true });
  const place = { db, auth, url: base } satisfies Place as unknown as TestHub;
  const maria = addPerson(place, { name: 'Maria' });
  const cleo = addPerson(place, { name: 'Cleo' });
  const ben = addPerson(place, { name: 'Ben', booth: 'run', app: 'booth' });
  const ruth = addPerson(place, { name: 'Ruth', admin: true });
  const socket = async (c: Client, role: string, app: string) => {
    const ws = await connectWs(base, { cookie: c.cookie, hello: { role, app } });
    await ws.next(byType('welcome'));
    return ws;
  };
  const about = (id: string) => (m: Record<string, unknown>) =>
    m.t === 'library.delta' && JSON.stringify(m).includes(id);
  const mariaWs = await socket(maria, 'edit', 'decks');
  const cleoWs = await socket(cleo, 'edit', 'decks');
  let benWs = await socket(ben, 'operate', 'booth');

  const d = await maria.json<{ id: string }>('/presentations', {
    method: 'POST',
    json: { ...song('Shown'), kind: 'slides' },
  });
  const share = (can: 'view' | null) =>
    maria.json(`/presentations/${d.id}/shares`, { method: 'PUT', json: { with: { kind: 'booth' }, can } });
  await share('view');
  expect(await benWs.next(about(d.id))).toMatchObject({
    changes: [{ id: d.id, entity: { id: d.id }, access: { can: 'view' } }],
  });
  const pl = await ben.json<{ id: string }>('/playlists', {
    method: 'POST',
    json: { name: 'Sunday', items: [{ id: newId(), kind: 'presentation', presentationId: d.id }] },
  });
  await ben.json('/live/events', { method: 'POST', json: { k: 'goLive', playlistId: pl.id } });
  await share(null);
  expect(await benWs.next((m) => about(d.id)(m) && JSON.stringify(m).includes('"deleted"'))).toMatchObject({
    changes: [{ kind: 'presentation', id: d.id, deleted: true }],
  });

  process.kill(pid('library'), 'SIGKILL');
  await until(async () => (await maria.fetch('/library/snapshot')).status === 200, 30_000, 'library back');
  // The restarted library's changes come through, chosen as before.
  const e = await maria.json<{ id: string }>('/presentations', {
    method: 'POST',
    json: { ...song('After'), kind: 'slides' },
  });
  await mariaWs.next(about(e.id));
  // Whose access changed goes the same way: Cleo is suspended, Maria may open Booth from now on.
  const patch = (id: string, json: object) => ruth.json(`/people/${id}`, { method: 'PUT', json });
  await patch(cleo.id, { state: 'suspended' });
  expect((await cleoWs.next(byType('bye'))).reason).toBe('unauthorized');
  await patch(maria.id, { booth: 'prepare' });
  expect((await mariaWs.next(byType('bye'))).reason).toBe(BYE_ACCESS);
  expect(
    cleoWs.messages.filter((m) => m.t === 'library.delta').map((m) => JSON.stringify(m)),
  ).not.toContainEqual(expect.stringMatching(new RegExp(`${d.id}|${e.id}`)));

  const locked = () => ben.json<{ mode: string; lockedPresentationIds: string[] }>('/live/summary');
  expect(await locked()).toMatchObject({ mode: 'live', lockedPresentationIds: [d.id] });
  process.kill(pid('live'), 'SIGKILL');
  await sleep(100);
  await until(async () => (await health()).mode === 'live', 30_000, 'live process back');
  const s = await ben.json<{ state: LiveState }>('/live');
  expect(Object.keys(s.state.resolved!.presentations)).toEqual([d.id]);
  benWs = await socket(ben, 'operate', 'booth');
  await until(async () => (await maria.fetch('/library/snapshot')).status === 200, 30_000, 'proxy back');
  await maria.json(`/presentations/${e.id}/shares`, {
    method: 'PUT',
    json: { with: { kind: 'booth' }, can: 'edit' },
  });
  expect(await benWs.next(about(e.id))).toMatchObject({ changes: [{ id: e.id, access: { can: 'edit' } }] });
  for (const w of [mariaWs, cleoWs, benWs]) w.close();
}, 120_000);
