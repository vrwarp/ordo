/**
 * A full disk never stops the service (prd/08 "Disk full on the NAS: live state continues (in memory)", ADR 0019).
 * An event whose journal write fails is applied in memory and sent to every screen like any other; the live service
 * says that what it has saved is behind (`storage()`), tries again with every event and every snapshot tick, and is
 * whole on disk again with the first write that succeeds: a snapshot of the state as it is then, in the same
 * transaction as the event's row, so a restart never replays a journal with a gap.
 *
 * Until 0.16.0 such an event was not applied (repair 1 of sub-wave 2: the state and the copy were put back and the
 * caller got the error). The stress test of 0.15.0 showed what that means at a venue: with the data volume full,
 * Next, Clear all, Logo and End service did nothing.
 */
import { join } from 'node:path';
import pino from 'pino';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openLiveDb } from '../src/db.ts';
import { LiveService } from '../src/live.ts';
import { bigBundle, bundleBytes, bundleSource } from './byref-helpers.ts';
import { tempDir } from './helpers.ts';

const quiet = pino({ level: 'silent' });
const OP = { role: 'operate' as const };
const open: LiveService[] = [];
afterEach(() => {
  for (const l of open.splice(0)) l.stop();
});
const turn = () => new Promise((r) => setImmediate(r));
const later = async () => {
  await turn();
  await turn();
};

function setup(byRef: boolean) {
  const db = openLiveDb(join(tempDir(), 'live.db'));
  const bundles = {
    pl1: bundleBytes(bigBundle(1, 'pl1')),
    pl2: bundleBytes(bigBundle(1, 'pl2')),
  };
  const make = () => {
    const live = new LiveService(db, bundleSource(bundles), quiet, { snapshotIntervalMs: 60_000, byRef });
    open.push(live);
    return live;
  };
  return { db, live: make(), make };
}

/** Every write to the journal fails with the message SQLite gives on a full disk, until `heal` runs. */
function failJournal(db: ReturnType<typeof openLiveDb>): () => void {
  db.exec(
    `CREATE TRIGGER fail_journal BEFORE INSERT ON live_journal BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END`,
  );
  return () => db.exec(`DROP TRIGGER fail_journal`);
}

describe('an event whose write fails is applied in memory and saved later', () => {
  it('Next, Clear all, Logo and End service act with the disk full, and every screen is told', async () => {
    const { db, live } = setup(true);
    await live.submitQueued({ k: 'goLive', playlistId: 'pl1' }, OP);
    await later();
    const before = live.state.seq;
    const deltas: string[] = [];
    live.onDelta((d) => deltas.push(d.event.k));
    expect(live.storage()).toEqual({ ok: true });
    failJournal(db);
    const at = Date.now();
    expect(live.submit({ k: 'next', at }, OP)).toBe(before + 1);
    expect(live.state.live).toBe(0);
    const st = live.storage();
    expect(st.ok).toBe(false);
    expect(!st.ok && st.error).toMatch(/disk is full/);
    expect(live.submit({ k: 'logo', at }, OP)).toBe(before + 2);
    expect(live.state.props.logo).toBe(true);
    expect(live.submit({ k: 'clear', layer: 'all', at }, OP)).toBe(before + 3);
    expect(live.state.black).toBe(true);
    expect(live.submit({ k: 'endService', at }, OP)).toBe(before + 4);
    expect(live.state.mode).toBe('idle');
    expect(deltas).toEqual(['next', 'logo', 'clear', 'endService']);
  });

  for (const byRef of [true, false]) {
    it(`a goLive with the disk full goes live in memory, and is on disk once a write succeeds (byRef ${byRef})`, async () => {
      const { db, live, make } = setup(byRef);
      const heal = failJournal(db);
      const told: boolean[] = [];
      live.onStorage((s) => told.push(s.ok));
      await live.submitQueued({ k: 'goLive', playlistId: 'pl1' }, OP);
      await later();
      expect(live.state.resolved?.playlist.id).toBe('pl1');
      expect(live.rows.resolvedCopy()?.id).toMatch(/^[0-9a-f]{64}$/);
      live.submit({ k: 'next', at: Date.now() }, OP);
      expect(live.storage().ok).toBe(false);
      expect(told).toEqual([false]);
      // a restart now would find nothing of this service: that is what the operator is warned about
      const stale = make();
      stale.restore();
      expect(stale.state.mode).toBe('idle');
      heal();
      const seq = live.submit({ k: 'next', at: Date.now() }, OP);
      expect(live.storage()).toEqual({ ok: true });
      expect(told).toEqual([false, true]);
      // the first write that succeeds saves the whole state: a restart has the service at its cue
      const again = make();
      again.restore();
      expect(again.restoreWarnings).toEqual([]);
      expect(again.state.seq).toBe(seq);
      expect(again.state.resolved?.playlist.id).toBe('pl1');
      expect(again.state.live).toBe(live.state.live);
    });
  }

  it('the snapshot tick saves the state without waiting for another key', async () => {
    const { db, live, make } = setup(true);
    await live.submitQueued({ k: 'goLive', playlistId: 'pl1' }, OP);
    await later();
    const heal = failJournal(db);
    live.submit({ k: 'next', at: Date.now() }, OP);
    live.submit({ k: 'next', at: Date.now() }, OP);
    expect(live.storage().ok).toBe(false);
    heal();
    live.snapshot();
    expect(live.storage()).toEqual({ ok: true });
    const again = make();
    again.restore();
    expect(again.state.live).toBe(1);
  });

  it('a restart while nothing could be saved comes back at the last saved cue, never at a state with a gap', async () => {
    const { db, live, make } = setup(true);
    await live.submitQueued({ k: 'goLive', playlistId: 'pl1' }, OP);
    await later();
    live.submit({ k: 'next', at: Date.now() }, OP);
    const saved = live.state.seq;
    // the snapshot fails too (a full disk fails every write), so the rows after it are the journal's
    db.exec(
      `CREATE TRIGGER fail_snapshot BEFORE INSERT ON live_snapshot BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END`,
    );
    const heal = failJournal(db);
    live.submit({ k: 'next', at: Date.now() }, OP);
    live.submit({ k: 'next', at: Date.now() }, OP);
    heal();
    // the journal takes rows again, the snapshot still does not: the event is not written alone after a gap
    live.submit({ k: 'next', at: Date.now() }, OP);
    expect(live.storage().ok).toBe(false);
    const again = make();
    again.restore();
    expect(again.state.seq).toBe(saved);
    expect(again.state.live).toBe(0);
  });

  it("an operator state adopted with the disk full is the hub's state, unsaved", async () => {
    const { db, live } = setup(true);
    await live.submitQueued({ k: 'goLive', playlistId: 'pl1' }, OP);
    await later();
    const before = live.state;
    const incoming = JSON.parse(JSON.stringify(before)) as typeof before;
    incoming.seq = before.seq + 5;
    const heal = failJournal(db);
    expect(live.adopt(incoming, true)).toEqual({ ok: true, seq: before.seq + 5 });
    expect(live.state.seq).toBe(before.seq + 5);
    expect(live.storage().ok).toBe(false);
    heal();
    live.snapshot();
    expect(live.storage()).toEqual({ ok: true });
  });
});

describe('the loop whose advance cannot be written', () => {
  afterEach(() => vi.useRealTimers());

  it('advances on time all the same, and raises nothing out of its timer', async () => {
    const { db, live } = setup(true);
    await live.submitQueued({ k: 'goLive', playlistId: 'pl1' }, OP);
    await later();
    live.state = { ...live.state, cues: live.state.cues.map((c) => ({ ...c, autoAdvanceMs: 150 })) };
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    live.submit({ k: 'go', cueIndex: 0, at: Date.now() }, OP);
    const before = live.state;
    failJournal(db);
    expect(() => vi.advanceTimersToNextTimer()).not.toThrow();
    expect(live.state.live).toBe(1);
    expect(live.state.seq).toBe(before.seq + 1);
    expect(live.storage().ok).toBe(false);
  });
});

describe('a start with the disk full', () => {
  it('restores the service and starts, though nothing can be written or collected', async () => {
    const { db, live, make } = setup(true);
    await live.submitQueued({ k: 'goLive', playlistId: 'pl1' }, OP);
    await later();
    live.submit({ k: 'next', at: Date.now() }, OP);
    live.snapshot(true);
    for (const [table, op] of [
      ['live_resolved', 'DELETE'],
      ['live_cues', 'DELETE'],
      ['live_snapshot', 'INSERT'],
      ['live_journal', 'INSERT'],
    ] as const)
      db.exec(
        `CREATE TRIGGER full_${table} BEFORE ${op} ON ${table} BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END`,
      );
    // an older copy nothing names: the start's collection would delete it, and cannot
    db.prepare(
      `INSERT INTO live_resolved (resolved_id, copy, bytes, json, saved_at) SELECT ?, copy, bytes, json, saved_at FROM live_resolved`,
    ).run('f'.repeat(64));
    const again = make();
    expect(() => again.start()).not.toThrow();
    expect(again.state.resolved?.playlist.id).toBe('pl1');
    expect(again.state.live).toBe(0);
    expect(again.submit({ k: 'next', at: Date.now() }, OP)).toBe(live.state.seq + 1);
  });
});
