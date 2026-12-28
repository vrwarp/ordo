import type { LiveEvent } from '@ordo/domain';
import { initialState } from '@ordo/live-state';
import { describe, expect, it, vi } from 'vitest';
import { ADVANCE_LEAD_MS, ADVANCE_RETRY_MS, LoopClock } from './loopClock.ts';
import { clampAt, refuseReport, TakenIds } from './rules.ts';

describe('what the hub and Booth both hold to (design/40)', () => {
  it('takes a time that is near, and corrects one that is far off', () => {
    const next = (at: number): LiveEvent => ({ k: 'next', at });
    expect(clampAt(next(10_033), 10_000)).toEqual(next(10_033));
    for (const at of [1, 99_999]) expect(clampAt(next(at), 10_000)).toEqual(next(10_033));
    const select: LiveEvent = { k: 'select', cueIndex: 1 };
    expect(clampAt(select, 10_000)).toBe(select);
  });

  it('refuses from a screen all but the end of what it plays', () => {
    const who = { outputId: 'out1', master: 'out1' };
    expect(refuseReport(initialState(), { k: 'next', at: 1 }, who)).toBeTruthy();
    expect(refuseReport(initialState(), { k: 'media.ended', cueIndex: 0, at: 1 }, who)).toBeTruthy();
  });

  it('takes a command once, and forgets the oldest', () => {
    const t = new TakenIds(2);
    expect([t.take('a'), t.take('a'), t.take('b'), t.take('c')]).toEqual([true, false, true, true]);
    expect([t.has('a'), t.has('b'), t.has('c')]).toEqual([false, true, true]);
  });

  it('stands still when no loop runs, and leaves no timer when stopped', () => {
    const timer = vi.fn(() => () => undefined);
    const clock = new LoopClock({ now: () => 0, timer, state: () => initialState(), advance: vi.fn() });
    clock.arm();
    clock.stop();
    expect(timer).not.toHaveBeenCalled();
    expect(ADVANCE_RETRY_MS).toBeGreaterThan(ADVANCE_LEAD_MS);
  });
});
