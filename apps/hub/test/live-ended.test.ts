import { join } from 'node:path';
import type { LiveCommand } from '@ordo/domain';
import pino from 'pino';
import { afterEach, describe, expect, it } from 'vitest';
import { openLiveDb } from '../src/db.ts';
import { LiveService } from '../src/live.ts';
import type { AsideJob } from '../src/liveaside.ts';
import { bigBundle, bundleBytes, bundleSource } from './byref-helpers.ts';
import { tempDir } from './helpers.ts';

/* T1.4: the hub ends a service that ended on the operator's PC while it was away, and no other (design/40 step 1). */

const open: LiveService[] = [];
afterEach(() => {
  for (const l of open.splice(0)) l.stop();
});

function hub() {
  const live = new LiveService(
    openLiveDb(join(tempDir(), 'live.db')),
    bundleSource({ pl1: bundleBytes(bigBundle(1, 'pl1')), pl2: bundleBytes(bigBundle(1, 'pl2')) }),
    pino({ level: 'silent' }),
    { snapshotIntervalMs: 60_000 },
  );
  open.push(live);
  const told: AsideJob[] = [];
  live.aside.onJobs(async (j) => void told.push(j));
  let n = 0;
  const op = (event: LiveCommand) => live.submitQueued(event, { role: 'operate', id: `c${++n}` });
  return { live, op, told };
}

describe('live.endTaken', () => {
  it('ends that service, tells no fixes of it, and does nothing more when asked twice', async () => {
    const { live, op, told } = hub();
    await op({ k: 'goLive', playlistId: 'pl1' });
    await op({ k: 'item.skip', itemId: live.state.resolved!.playlist.items[0]!.id, skipped: true });
    const m = { service: live.service!, seq: live.state.seq };
    expect(live.endTaken(m)).toBe('ended');
    expect(live.state.mode).toBe('idle');
    const { seq } = live.state;
    expect(live.endTaken(m)).toBe('other');
    expect(live.state.seq).toBe(seq);
    await live.aside.flush();
    expect(told.map((j) => ('t' in j ? j.t : 'fixes'))).toEqual(['start', 'end']);
  });

  it('leaves another service and an unknown one alone', async () => {
    const { live, op } = hub();
    await op({ k: 'goLive', playlistId: 'pl1' });
    const first = { service: live.service!, seq: live.state.seq };
    await op({ k: 'endService', at: Date.now() });
    await op({ k: 'goLive', playlistId: 'pl2' });
    expect(live.endTaken(first)).toBe('other');
    expect(live.endTaken({ service: 'nobody', seq: 1 })).toBe('other');
    expect(live.state.mode).toBe('live');
  });

  it('leaves one that somebody used since, until it is told to end it anyway', async () => {
    const { live, op, told } = hub();
    await op({ k: 'goLive', playlistId: 'pl1' });
    const m = { service: live.service!, seq: live.state.seq };
    await op({ k: 'next', at: Date.now() });
    expect(live.endTaken(m)).toBe('used');
    expect(live.state.mode).toBe('live');
    await op({ k: 'item.skip', itemId: live.state.resolved!.playlist.items.at(-1)!.id, skipped: true });
    expect(live.endTaken({ ...m, force: true })).toBe('ended');
    // What was changed there since nobody else knows, so the hub keeps it itself.
    await live.aside.flush();
    expect(told.some((j) => !('t' in j))).toBe(true);
  });

  it('a loop that moved on, and a clip that ran out, are nobody', async () => {
    const { live, op } = hub();
    await op({ k: 'goLive', playlistId: 'pl1' });
    const m = { service: live.service!, seq: live.state.seq };
    live.apply({ k: 'next', at: Date.now() }, 'auto-advance');
    live.apply({ k: 'media.ended', cueIndex: 0, at: Date.now() }, 'x');
    expect(live.endTaken(m)).toBe('ended');
  });

  it('takes the operator PC’s state over a loop that ran on here, and not over what somebody did here', async () => {
    const { live, op } = hub();
    await op({ k: 'goLive', playlistId: 'pl1' });
    const taken = { service: live.service!, seq: live.state.seq };
    const there = { ...live.state, blank: true } as typeof live.state;
    for (let i = 0; i < 3; i++) live.apply({ k: 'next', at: Date.now() }, 'auto-advance');
    expect(live.adopt(there).ok).toBe(false);
    expect(live.adopt(there, false, undefined, { ...taken, service: 'other' }).ok).toBe(false);
    const took = live.adopt(there, false, undefined, taken);
    expect(took).toMatchObject({ ok: true, seq: taken.seq + 4 });
    expect(live.service).toBe(taken.service);
    await op({ k: 'next', at: Date.now() });
    expect(live.adopt(there, false, undefined, taken).ok).toBe(false);
  });
});
