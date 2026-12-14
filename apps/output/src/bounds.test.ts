import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SCREEN_PICTURE_MAX } from '@ordo/domain/prerender.ts';
import * as C from './picture-contract.ts';

/**
 * B1 bounds (design/29 `b1:chain` and `b1:constants`, ADR 0017): the pinned constants and the numbers the docs state cannot drift apart. A change
 * to 150, 183.3, the 150 ms late-timer check, the watchdog's 160/400 (and the fresh grace, 400 at 1080), the 50 ms slice cap or the 1920 cap must change
 * design/29's B1 chain block and its constants block in the same commit, or this test is red.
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

/** design/29's B1 constants block (`<!-- b1:constants -->`), as written. */
function constantsBlock(): string {
  const doc = readFileSync(`${ROOT}docs/design/29-prerender-and-limits.md`, 'utf8');
  const m = /<!-- b1:constants -->([\s\S]*?)<!-- \/b1:constants -->/.exec(doc);
  if (!m) throw new Error('design/29 has no <!-- b1:constants --> block');
  return m[1]!;
}

/**
 * The constants block's table: name -> the value as written. Only the marked block is read: design/29's limit tables
 * (§2.2) have rows of the same shape, and a stray one must not stand in for a constant.
 */
function contractTable(): Map<string, string> {
  const rows = new Map<string, string>();
  for (const line of constantsBlock().split('\n')) {
    const m = /^\|\s*([A-Z][A-Z0-9_]+)\s*\|\s*([0-9.]+)\s*\|/.exec(line);
    if (m) {
      if (rows.has(m[1]!)) throw new Error(`design/29's constants block lists ${m[1]} twice`);
      rows.set(m[1]!, m[2]!);
    }
  }
  return rows;
}

/** Every numeric constant the output's picture contract exports (renderer side included). */
const numeric = Object.entries(C).filter(
  (e): e is [string, number] => typeof e[1] === 'number' && /^[A-Z]/.test(e[0]),
);
const RANKS = new Set([
  'RANK_LIVE_STANDIN',
  'RANK_LIVE_FALLBACK',
  'RANK_LIVE_PICTURE',
  'RANK_NEXT_PICTURE',
  'RANK_OTHER',
]);

describe('B1 bounds', () => {
  it('the owner-pinned values are the decided ones', () => {
    expect(C.PICTURE_FIRST_DRAW_MS).toBe(150);
    expect(C.HOLD_BOUND_MS).toBe(150 + 2000 / 60);
    expect(C.HOLD_BOUND_MS.toFixed(1)).toBe('183.3');
    expect(C.LATE_TIMER_FAIL_MS).toBe(150);
    expect(C.PICTURE_MAX_WIDTH).toBe(1920);
    // W33's judgement (domain) counts a picture a screen decodes: the same width (O3)
    expect(SCREEN_PICTURE_MAX).toBe(C.PICTURE_MAX_WIDTH);
    expect(C.PICTURE_MAX_HEIGHT).toBe(1080);
    // Q144: the base SILENT limit is 160 ms (it replaced Q143's 120).
    expect(C.HEARTBEAT_MISS_MS).toBe(160);
    expect(C.JOB_HARD_LIMIT_MS).toBe(400);
    // Q139: a fresh generation's SILENT limit is the HUNG limit.
    expect(C.FRESH_SILENT_MS).toBe(C.JOB_HARD_LIMIT_MS);
    // Q143: the warm SILENT limit scales with the window's pixels, capped at the HUNG limit.
    expect(C.silentLimitMs(1920, 1080)).toBe(C.HEARTBEAT_MISS_MS);
    expect(C.silentLimitMs(3840, 2160)).toBe(C.JOB_HARD_LIMIT_MS);
    // Q145: the fresh grace scales the same way from 400, not capped: 1600 ms at 3840x2160.
    expect(C.freshSilentLimitMs(1920, 1080)).toBe(C.FRESH_SILENT_MS);
    expect(C.freshSilentLimitMs(3840, 2160)).toBe(1600);
    // Q146: a verdict pings and waits this long for any message of the generation before it acts.
    expect(C.PING_CONFIRM_MS).toBe(400);
    // Q123.a's "about 450 ms" plus Q146's ping wait (a frozen worker is caught at most 400 ms later).
    expect(C.WATCHDOG_STANDIN_MS).toBe(850);
    expect(C.SLICE_CAP_MS).toBe(50);
    expect(C.WATCHDOG_KILLS_PER_GO).toBe(1);
    // Q114's memory ceiling (arm N, summed PSS): 1080 unchanged; 3840 950 MB by O34 (Q161), replacing O33's 800.
    expect(C.MEMORY_CEILING_1080_MB).toBe(680);
    expect(C.MEMORY_CEILING_3840_MB).toBe(950);
    expect(C.memoryCeilingMb(1920, 1080)).toBe(C.MEMORY_CEILING_1080_MB);
    expect(C.memoryCeilingMb(3840, 2160)).toBe(C.MEMORY_CEILING_3840_MB);
  });

  it("design/29's B1 chain block states the same numbers", () => {
    const b = chainBlock();
    expect(b).toContain(`never decodes a picture wider than ${C.PICTURE_MAX_WIDTH}`);
    expect(b).toContain(`The give-up comes ${C.PICTURE_FIRST_DRAW_MS} ms after the link RECEIVED the GO`);
    expect(b).toContain(
      `The hold bound the tests apply is ${C.HOLD_BOUND_MS.toFixed(1)} ms (${C.PICTURE_FIRST_DRAW_MS} + two frames at 60 Hz)`,
    );
    expect(b).toContain(
      `no heartbeat for ${C.HEARTBEAT_MISS_MS} ms, or no progress of the live cue's job for ${C.JOB_HARD_LIMIT_MS} ms`,
    );
    expect(b).toContain(`slices are capped at ${C.SLICE_CAP_MS} ms`);
    expect(b).toContain('except the slide draw itself, which stays one turn');
    expect(b).toContain('a known exception, Q142');
    expect(b).toContain(
      `a newly started or replaced worker is allowed ${C.FRESH_SILENT_MS} ms without a heartbeat until its first job ends, Q139, scaled with the window's pixels the same way, ${C.FRESH_SILENT_MS} x max(1, w x h / (1920 x 1080)) (${C.freshSilentLimitMs(3840, 2160)} ms at 3840x2160), Q145`,
    );
    expect(b).toContain(
      `the ${C.HEARTBEAT_MISS_MS} ms is for a 1920x1080 window and scales with the window's pixels, ${C.HEARTBEAT_MISS_MS} x max(1, w x h / (1920 x 1080)), at most ${C.JOB_HARD_LIMIT_MS} ms (${C.silentLimitMs(3840, 2160)} ms at 3840x2160), Q143, Q144`,
    );
    expect(b).toContain(
      `before it acts on either verdict the link pings the worker and waits up to ${C.PING_CONFIRM_MS} ms: any message of the worker cancels a silent verdict, only progress of the live job (or a reply that names it running with recent progress) cancels a hung one, Q146`,
    );
    expect(b).toContain('the stand-in draw also stays one turn, Q147');
    expect(b).not.toContain('a job past');
    expect(b).toContain(`may exceed the ${C.PICTURE_FIRST_DRAW_MS} ms first-draw bound`);
  });

  it("design/29's constants block states Q143's scaled SILENT limit (Q144's base) and Q145's scaled grace with the code's numbers", () => {
    const doc = flat(constantsBlock());
    expect(doc).toContain(
      `SILENT limit of a warm generation is \`silentLimitMs(w, h)\`: ${C.HEARTBEAT_MISS_MS} x max(1, w x h / (1920 x 1080)), capped at ${C.JOB_HARD_LIMIT_MS}`,
    );
    expect(C.silentLimitMs(2560, 1440).toFixed(1)).toBe('284.4');
    expect(doc).toContain('2560x1440: 284.4 ms');
    expect(doc).toContain(
      `fresh grace of a generation is \`freshSilentLimitMs(w, h)\`: ${C.FRESH_SILENT_MS} x max(1, w x h / (1920 x 1080)), not capped`,
    );
    expect(C.freshSilentLimitMs(2560, 1440).toFixed(1)).toBe('711.1');
    expect(doc).toContain('2560x1440: 711.1 ms; 3840x2160: 1600 ms');
  });

  it("design/29's constants block states Q146's ping before a verdict with the code's numbers", () => {
    const doc = flat(constantsBlock());
    expect(doc).toContain(
      `A SILENT or HUNG verdict first posts \`{t:'ping', gen, seq}\` and waits up to PING_CONFIRM_MS (${C.PING_CONFIRM_MS} ms)`,
    );
    expect(doc).toContain('The respawn budget counts confirmed verdicts only');
    expect(doc).toContain("`{t:'pong', gen, seq, at, running}`");
  });

  it("design/29's constants block lists every constant with the code's value, and nothing else", () => {
    const table = contractTable();
    const code = new Map(numeric.filter(([k]) => !RANKS.has(k)).map(([k, v]) => [k, v]));
    expect([...table.keys()].sort()).toEqual([...code.keys()].sort());
    for (const [k, v] of code) {
      const written = table.get(k)!;
      const ok = Number.isInteger(v)
        ? Number(written) === v
        : written === v.toFixed(written.split('.')[1]?.length ?? 0);
      expect(ok, `${k}: code ${v}, design/29 ${written}`).toBe(true);
    }
  });

  it('the chain block cites every decision it applies, and ADR 0017', () => {
    const b = chainBlock();
    const decisions =
      'Q105 Q106 Q109 Q110 Q112 Q116 Q119 Q120 Q123 Q125 Q127 Q128 Q129 Q131 Q148 Q151 Q152 O21 O28'.split(
        ' ',
      );
    for (const q of decisions) {
      expect(b, q).toContain(q);
    }
    expect(b).toContain('ADR 0017');
  });

  it("ADR 0017 lists the seventh batch's decisions (Q148, Q151-Q153, O21-O26) and Q152 replacing Q76.a", () => {
    const adr = flat(readFileSync(`${ROOT}docs/adr/0017-b1-picture-chain.md`, 'utf8'));
    for (const id of 'Q148 Q151 Q152 Q153 O21 O22 O23 O24 O25 O26'.split(' '))
      expect(adr, id).toMatch(new RegExp(`\\| ${id}\\b`));
    expect(adr).toContain('replaces Q76.a');
  });

  it('ADR 0017 lists the answers to Q155-Q158 and O31 (O27-O31), O28 replacing the upscale at composite', () => {
    const adr = flat(readFileSync(`${ROOT}docs/adr/0017-b1-picture-chain.md`, 'utf8'));
    for (const id of 'O27 O28 O29 O30 O31'.split(' ')) expect(adr, id).toMatch(new RegExp(`\\| ${id}\\b`));
    expect(adr).toContain('replaces Q106 and Q110.c for the upscale');
  });

  it('ADR 0017 lists the answers to Q159 and Q160 (O32, O33) and the 3840 memory ceiling', () => {
    const adr = flat(readFileSync(`${ROOT}docs/adr/0017-b1-picture-chain.md`, 'utf8'));
    for (const id of 'O32 O33'.split(' ')) expect(adr, id).toMatch(new RegExp(`\\| ${id}\\b`));
    expect(adr).toContain(
      `memory ceiling at 3840 is ${C.MEMORY_CEILING_3840_MB} MB (the 1080 ceiling stays ${C.MEMORY_CEILING_1080_MB} MB)`,
    );
    expect(adr).toContain('report-only on every CPU count and hub');
  });

  it('ADR 0017 lists the answer to Q161 (O34): the 3840 memory ceiling and the observed range', () => {
    const adr = flat(readFileSync(`${ROOT}docs/adr/0017-b1-picture-chain.md`, 'utf8'));
    expect(adr).toMatch(/\| O34\b/);
    expect(adr).toContain(`3840 memory ceiling is ${C.MEMORY_CEILING_3840_MB} MB, replacing O33's 800 MB`);
    expect(adr).toContain('742-876 MB');
  });

  it('ADR 0017 holds the same pinned numbers', () => {
    const adr = flat(readFileSync(`${ROOT}docs/adr/0017-b1-picture-chain.md`, 'utf8'));
    expect(adr).toContain(`${C.PICTURE_FIRST_DRAW_MS} ms after the link received the GO`);
    expect(adr).toContain(`hold bound is ${C.HOLD_BOUND_MS.toFixed(1)} ms`);
    expect(adr).toContain(`SILENT after ${C.HEARTBEAT_MISS_MS} ms without a heartbeat`);
    expect(adr).toContain(`HUNG after ${C.JOB_HARD_LIMIT_MS} ms without progress`);
    expect(adr).toContain(`${C.FRESH_SILENT_MS} ms grace`);
    expect(adr).toContain(`waits up to ${C.PING_CONFIRM_MS} ms`);
    expect(adr).toContain(`about ${C.WATCHDOG_STANDIN_MS} ms from the stall`);
    expect(adr).toContain(`capped at ${C.SLICE_CAP_MS} ms`);
    expect(adr).toContain(`at most a ${C.PICTURE_MAX_WIDTH}-wide picture`);
  });

  it('the derived values keep their derivations', () => {
    // The stand-in flips after the hard limit plus at least a frame; the e2e limit tells it from the injected stall.
    // (WATCHDOG_STANDIN_MS is the worst case of HUNG: no-progress limit + a frame.)
    // Q146: plus the ping wait before the verdict acts.
    expect(C.WATCHDOG_STANDIN_MS).toBeGreaterThanOrEqual(
      C.JOB_HARD_LIMIT_MS + C.PING_CONFIRM_MS + C.FRAME_MS_60,
    );
    expect(C.WATCHDOG_E2E_LIMIT_MS).toBeGreaterThan(C.WATCHDOG_STANDIN_MS);
    expect(C.WATCHDOG_E2E_LIMIT_MS).toBeLessThan(C.WATCHDOG_E2E_STALL_MS / 2);
    // A capped slice plus a beat fit inside one miss window (50 + 40 < 160): an honest worker is never SILENT.
    expect(C.SLICE_CAP_MS + C.HEARTBEAT_MS).toBeLessThan(C.HEARTBEAT_MISS_MS);
    expect(C.HEARTBEAT_MISS_MS).toBeLessThan(C.JOB_HARD_LIMIT_MS);
    expect(C.ADMIT_WINDOW_MS).toBeGreaterThanOrEqual(C.ADMIT_WINDOW_MIN_MS);
    // Ring sizes cover arm N's window twice at the worst rates (Phase 0): 30 stall runs/s plus four records a GO
    // (the stand-in's go + flip and the picture's) at a GO every 150 ms.
    expect(C.FLIP_RING_RECORDS).toBeGreaterThanOrEqual(Math.ceil((30 + (1000 / 150) * 4) * 333 * 2));
    expect(C.LINK_TRACE_RECORDS).toBeGreaterThanOrEqual(
      C.LINK_TRACE_PER_GO * (1000 / C.PICTURE_FIRST_DRAW_MS) * 333 * 2,
    );
    expect(Math.log2(C.LINK_TRACE_RECORDS) % 1).toBe(0);
    expect(C.RING_STALL_MS).toBe(25);
  });

  it('TRACE_REQUIRED names every kind and only real fields', () => {
    const kinds = Object.keys(C.TRACE_REQUIRED);
    // go arm flip held gone giveup fbstart fbcancel pcancel jobstart jobend send rerank admit standin stall respawn
    // beatgap (O11: per generation, not per GO) slice ping (Q146: one record a ping, at its outcome)
    expect(kinds).toHaveLength(20);
    expect(C.TRACE_REQUIRED.ping).toEqual(['why', 'gen', 'outcome', 'waitMs']);
    for (const k of kinds) {
      const req: readonly string[] = C.TRACE_REQUIRED[k as C.LinkTraceKind];
      expect(new Set(req).size, k).toBe(req.length);
    }
    expect(C.LINK_TRACE_PER_GO).toBeGreaterThanOrEqual(kinds.length);
    // The two the hold verdict and Q127.a depend on.
    expect(C.TRACE_REQUIRED.giveup).toContain('lateness');
    expect(C.TRACE_REQUIRED.go).toEqual(['go']);
  });

  it('traceMissing reports a giveup without lateness; 0 and null are values', () => {
    const base: C.LinkTraceRecord = {
      seq: 1,
      t: 0,
      mono: 0,
      kind: 'giveup',
      key: 'k',
      cue: 3,
      go: 7,
      shown: 'none',
    };
    expect(C.traceMissing(base)).toEqual(['lateness']);
    expect(C.traceMissing({ ...base, lateness: 0 })).toEqual([]);
    expect(
      C.traceMissing({ seq: 2, t: 0, mono: 0, kind: 'admit', key: '', cue: -1, goAt: null, windowMs: 200 }),
    ).toEqual([]);
    expect(C.traceMissing({ seq: 3, t: 0, mono: 0, kind: 'send', key: 'p', cue: 1, job: 4 })).toEqual([
      'jobKind',
      'role',
    ]);
  });
});
