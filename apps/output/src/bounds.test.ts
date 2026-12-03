import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as C from './picture-contract.ts';

/**
 * B1 bounds (design/29 B1 §1.8): the pinned constants and the numbers the docs state cannot drift apart. A change
 * to 150, 183.3, the 150 ms late-timer check, the watchdog's 120/400 or the 1920 cap must change design/29's B1
 * chain block (and docs/b1-contracts.md's table) in the same commit, or this test is red.
 */

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const flat = (s: string) => s.replace(/\s+/g, ' ');

/** design/29's B1 chain block (`<!-- b1:chain -->`), whitespace folded. */
function chainBlock(): string {
  const doc = readFileSync(`${ROOT}docs/design/29-prerender-and-limits.md`, 'utf8');
  const m = /<!-- b1:chain -->([\s\S]*?)<!-- \/b1:chain -->/.exec(doc);
  if (!m) throw new Error('design/29 has no <!-- b1:chain --> block');
  return flat(m[1]!);
}

/** docs/b1-contracts.md's constant table: name -> the value as written. */
function contractTable(): Map<string, string> {
  const doc = readFileSync(`${ROOT}docs/b1-contracts.md`, 'utf8');
  const rows = new Map<string, string>();
  for (const line of doc.split('\n')) {
    const m = /^\|\s*([A-Z][A-Z0-9_]+)\s*\|\s*([0-9.]+)\s*\|/.exec(line);
    if (m) rows.set(m[1]!, m[2]!);
  }
  return rows;
}

/** Every numeric constant the output's picture contract exports (renderer side included). */
const numeric = Object.entries(C).filter(
  (e): e is [string, number] => typeof e[1] === 'number' && /^[A-Z]/.test(e[0]),
);
const RANKS = new Set(['RANK_LIVE_FALLBACK', 'RANK_LIVE_PICTURE', 'RANK_NEXT_PICTURE', 'RANK_OTHER']);

describe('B1 bounds', () => {
  it('the owner-pinned values are the decided ones', () => {
    expect(C.PICTURE_FIRST_DRAW_MS).toBe(150);
    expect(C.HOLD_BOUND_MS).toBe(150 + 2000 / 60);
    expect(C.HOLD_BOUND_MS.toFixed(1)).toBe('183.3');
    expect(C.LATE_TIMER_FAIL_MS).toBe(150);
    expect(C.PICTURE_MAX_WIDTH).toBe(1920);
    expect(C.PICTURE_MAX_HEIGHT).toBe(1080);
    expect(C.HEARTBEAT_MISS_MS).toBe(120);
    expect(C.JOB_HARD_LIMIT_MS).toBe(400);
    expect(C.WATCHDOG_STANDIN_MS).toBe(450);
  });

  it("design/29's B1 chain block states the same numbers", () => {
    const b = chainBlock();
    expect(b).toContain(`never decodes a picture wider than ${C.PICTURE_MAX_WIDTH}`);
    expect(b).toContain(`The give-up comes ${C.PICTURE_FIRST_DRAW_MS} ms after the link RECEIVED the GO`);
    expect(b).toContain(
      `The hold bound the tests apply is ${C.HOLD_BOUND_MS.toFixed(1)} ms (${C.PICTURE_FIRST_DRAW_MS} + two frames at 60 Hz)`,
    );
    expect(b).toContain(
      `no heartbeat for ${C.HEARTBEAT_MISS_MS} ms, or a job past ${C.JOB_HARD_LIMIT_MS} ms`,
    );
    expect(b).toContain(`may exceed the ${C.PICTURE_FIRST_DRAW_MS} ms first-draw bound`);
  });

  it("docs/b1-contracts.md's table lists every constant with the code's value, and nothing else", () => {
    const table = contractTable();
    const code = new Map(numeric.filter(([k]) => !RANKS.has(k)).map(([k, v]) => [k, v]));
    expect([...table.keys()].sort()).toEqual([...code.keys()].sort());
    for (const [k, v] of code) {
      const written = table.get(k)!;
      const ok = Number.isInteger(v)
        ? Number(written) === v
        : written === v.toFixed(written.split('.')[1]?.length ?? 0);
      expect(ok, `${k}: code ${v}, docs/b1-contracts.md ${written}`).toBe(true);
    }
  });

  it('the derived values keep their derivations', () => {
    // The stand-in flips after the hard limit plus at least a frame; the e2e limit tells it from the injected stall.
    expect(C.WATCHDOG_STANDIN_MS).toBeGreaterThanOrEqual(C.JOB_HARD_LIMIT_MS + C.FRAME_MS_60);
    expect(C.WATCHDOG_E2E_LIMIT_MS).toBeGreaterThan(C.WATCHDOG_STANDIN_MS);
    expect(C.WATCHDOG_E2E_LIMIT_MS).toBeLessThan(C.WATCHDOG_E2E_STALL_MS / 2);
    // At least two beats inside a miss window, so one late beat is not a stall.
    expect(C.HEARTBEAT_MS * 2).toBeLessThan(C.HEARTBEAT_MISS_MS);
    expect(C.ADMIT_WINDOW_MS).toBeGreaterThanOrEqual(C.ADMIT_WINDOW_MIN_MS);
    // Ring sizes cover arm N's window twice at the measured worst rates (Phase 0).
    expect(C.FLIP_RING_RECORDS).toBeGreaterThanOrEqual(Math.ceil(43.3 * 333 * 2));
    expect(C.LINK_TRACE_RECORDS).toBeGreaterThanOrEqual(12 * (1000 / 150) * 333 * 2);
    expect(C.RING_STALL_MS).toBe(25);
  });
});
