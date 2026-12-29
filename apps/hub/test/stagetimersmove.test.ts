/** The countdowns that playlists have get a stage timer of their own, once (design/16 "Stage timer"). */
import type { Playlist, PlaylistItem } from '@ordo/domain';
import { afterEach, expect, it } from 'vitest';
import { moveStageTimers } from '../src/stagetimersmove.ts';
import { login, OPERATE_PIN, startHub, type TestHub } from './helpers.ts';

let hub: TestHub | undefined;
afterEach(async () => {
  await hub?.cleanup();
  hub = undefined;
});

it('gives each countdown its stage timer with the same time, once', async () => {
  hub = await startHub();
  const op = await login(hub.url, OPERATE_PIN);
  const loop: PlaylistItem = {
    id: 'pre',
    kind: 'loop',
    defaultSlideMs: 5000,
    entries: [],
    countdownTimer: { kind: 'countdownTo', timeOfDay: '10:00', label: 'Soon' },
  };
  const items: PlaylistItem[] = [
    loop,
    { id: 'five', kind: 'timer', timer: { kind: 'countdownFor', lengthMs: 300_000 } },
    { id: 'up', kind: 'timer', timer: { kind: 'elapsed' } },
    { id: 'h', kind: 'header', title: 'Worship' },
  ];
  const make = (name: string, list: PlaylistItem[]) =>
    op.json<Playlist>('/playlists', { method: 'POST', json: { name, items: list } });
  const sunday = await make('Sunday', items);
  const plain = await make('Plain', [items[3]!]);
  const get = (id: string) => op.json<Playlist>(`/playlists/${id}`);
  // The hub did it as it started, for a library without playlists.
  expect(moveStageTimers(hub.lib)).toBe(0);
  expect((await get(sunday.id)).items).toEqual(items);

  hub.db.prepare(`DELETE FROM meta WHERE key = 'stage_timers_apart'`).run();
  expect(moveStageTimers(hub.lib)).toBe(1);
  const now = await get(sunday.id);
  expect(now.rev).toBe(sunday.rev + 1);
  expect(now.items).toEqual([
    { ...loop, stageTimer: { timeOfDay: '10:00', pastZero: false } },
    { ...items[1], stageTimer: { lengthMs: 300_000, pastZero: false } },
    items[2],
    items[3],
  ]);
  expect((await get(plain.id)).rev).toBe(plain.rev);
  expect(moveStageTimers(hub.lib)).toBe(0);
});
