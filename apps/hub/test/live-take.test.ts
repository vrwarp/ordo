import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { LiveCommand, LiveState, Playlist } from '@ordo/domain';
import pino from 'pino';
import { afterEach, describe, expect, it } from 'vitest';
import { openLiveDb } from '../src/db.ts';
import { type DeltaListener, LiveService } from '../src/live.ts';
import type { AsideJob } from '../src/liveaside.ts';
import { bigBundle, bundleBytes, bundleSource } from './byref-helpers.ts';
import { tempDir } from './helpers.ts';

/* Something new in a running service, on the hub (design/40 step 7): what `withTaken` does is tested in live-state. */

const open: LiveService[] = [];
afterEach(() => {
  for (const l of open.splice(0)) l.stop();
});

type Bundle = {
  playlist: Playlist;
  presentations: Record<string, { id: string; rev: number; title: string }>;
};

function hub(dir = tempDir()) {
  const lib = bigBundle(1, 'pl') as unknown as Bundle;
  const extra = Object.values((bigBundle(0.1, 'x') as unknown as Bundle).presentations)[0]!;
  const source = {
    ...bundleSource({ pl: bundleBytes(lib), other: bundleBytes(bigBundle(0.1, 'other')) }),
    async part(playlist: Playlist) {
      const presentations = { ...lib.presentations, [extra.id]: extra };
      return { bytes: bundleBytes({ ...lib, playlist, presentations }), takenAt: 1 };
    },
  };
  const live = new LiveService(openLiveDb(join(dir, 'live.db')), source, pino({ level: 'silent' }), {
    snapshotIntervalMs: 60_000,
  });
  open.push(live);
  const told: AsideJob[] = [];
  live.aside.onJobs(async (j) => void told.push(j));
  let n = 0;
  const op = (event: LiveCommand) => live.submitQueued(event, { role: 'operate', id: `c${++n}` });
  return { live, op, told, lib, extra, dir };
}
const add = (id: string, after: string): LiveCommand => ({
  k: 'goLive',
  playlistId: 'pl',
  take: { items: [{ item: { id: 'new', kind: 'presentation', presentationId: id }, after }] },
});
const shown = (s: LiveState) => s.resolved?.playlist.items.map((i) => i.id);

describe('goLive with take', () => {
  it('goes into the running service, which goes on: its id, its slide and what was skipped', async () => {
    const { live, op, told, extra } = hub();
    await op({ k: 'goLive', playlistId: 'pl' });
    await op({ k: 'go', cueIndex: 1, at: Date.now() });
    const { service } = live;
    const items = shown(live.state)!;
    await op({ k: 'item.skip', itemId: items.at(-1)!, skipped: true });
    const seen: Parameters<DeltaListener>[0][] = [];
    live.onDelta((d) => seen.push(d));
    await op(add(extra.id, items[0]!));
    expect(shown(live.state)).toEqual([items[0], 'new', ...items.slice(1)]);
    expect(live.state).toMatchObject({ live: 1, held: { cueIndex: 1 } });
    expect(live.service).toBe(service);
    // Every screen is told in one delta that says it is taken without a break.
    expect(seen).toHaveLength(1);
    expect(seen[0]!.event).toMatchObject({ k: 'goLive', keep: true });
    expect(JSON.parse(new TextDecoder().decode(seen[0]!.copy!.json)).playlist.items[1].id).toBe('new');
    // Only what was skipped is a change for the library: the new item is not somebody's fix.
    await op({ k: 'endService', at: Date.now() });
    await live.aside.flush();
    expect(told.flatMap((j) => ('t' in j ? [j.t] : []))).toEqual(['start', 'end']);
    const fixes = told.flatMap((j) => ('t' in j ? [] : [j.fixes]));
    expect(fixes).toHaveLength(1);
    expect(fixes[0]!.decks).toEqual([]);
    expect(fixes[0]!.playlist?.items.filter((i) => i.skipped).map((i) => i.id)).toEqual([items.at(-1)]);
  });

  it('a newer version of a deck is no fix either, and is what the next fix is made of', async () => {
    const { live, op, told, lib } = hub();
    await op({ k: 'goLive', playlistId: 'pl' });
    await op({ k: 'go', cueIndex: 0, at: Date.now() });
    const id = Object.keys(lib.presentations)[1]!;
    lib.presentations[id] = { ...lib.presentations[id]!, rev: 7, title: 'Again' };
    await op({ k: 'goLive', playlistId: 'pl', take: { decks: [id] } });
    expect(live.state.resolved!.presentations[id]).toMatchObject({ rev: 7, title: 'Again' });
    await op({ k: 'endService', at: Date.now() });
    await live.aside.flush();
    expect(told.filter((j) => !('t' in j))).toEqual([]);
  });

  it('is there after a restart, from the journal', async () => {
    const { live, op, extra, dir } = hub();
    await op({ k: 'goLive', playlistId: 'pl' });
    await op({ k: 'go', cueIndex: 0, at: Date.now() });
    live.snapshot(true);
    await op(add(extra.id, 'i0'));
    await op({ k: 'next', at: Date.now() });
    const was = JSON.parse(JSON.stringify(live.state));
    expect(live.state.held).toBeUndefined();
    live.stop();
    const again = hub(dir).live;
    again.restore();
    expect(again.restoreWarnings).toEqual([]);
    // Not `toEqual`: it would print a megabyte of slides.
    expect(isDeepStrictEqual(JSON.parse(JSON.stringify(again.state)), was)).toBe(true);
  });

  it('is refused for a playlist that is not live, and what cannot be had changes nothing', async () => {
    const { live, op } = hub();
    await expect(op(add('x', 'i0'))).rejects.toThrow('not running');
    await op({ k: 'goLive', playlistId: 'pl' });
    const { seq } = live.state;
    await expect(op(add('nothing', 'i0'))).rejects.toThrow(/deleted from the library/);
    await expect(op({ k: 'goLive', playlistId: 'other', take: { decks: ['x'] } })).rejects.toThrow(
      'not running',
    );
    expect(live.state.seq).toBe(seq);
  });
});
