import { describe, expect, it } from 'vitest';
import type { LinkTraceRecord, LinkTraceSnapshot } from '../apps/output/src/picture-contract.ts';
import { beatGaps, checkSnap, goRecords, o11WarmLimit, watchdogVerdicts } from './armhelpers.ts';

const rec = (seq: number, o: Partial<LinkTraceRecord>): LinkTraceRecord => ({
  seq,
  t: 0,
  mono: seq,
  kind: 'go',
  key: '',
  cue: seq,
  go: seq,
  ...o,
});
const trace = (records: LinkTraceRecord[], dropped = 0): LinkTraceSnapshot => ({
  records,
  seq: records.length + dropped,
  dropped,
  capacity: 131_072,
});
const ring = (dropped = 0) => ({ records: [], seq: dropped, dropped, capacity: 65_536 });
const raw = (t: LinkTraceSnapshot, r = ring()) => ({
  trace: t,
  ring: r,
  compositor: '2d',
  res: { width: 1920, height: 1080 },
});

describe('e2e arm helpers (guidance 62 T4)', () => {
  it('goRecords keeps the first copy of each GO, in receipt order', () => {
    const t = trace([
      rec(0, { cue: 3, go: 1 }),
      rec(1, { kind: 'send', jobKind: 'fallback', job: 1, role: 'live' }),
      rec(2, { cue: 3, go: 1, dup: true }),
      rec(3, { cue: 4, go: 2 }),
    ]);
    expect(goRecords(t).map((r) => [r.cue, r.go])).toEqual([
      [3, 1],
      [4, 2],
    ]);
  });

  it('checkSnap throws on a wrapped trace or ring, or invalid trace records, naming the arm', () => {
    expect(() => checkSnap(raw(trace([rec(0, {})], 2)), 'arm L')).toThrow(/arm L/);
    expect(() => checkSnap(raw(trace([rec(0, {})]), ring(1)), 'arm N')).toThrow(/arm N/);
    expect(() =>
      checkSnap(raw({ ...trace([rec(0, {})]), invalid: 1 } as LinkTraceSnapshot), 'arm H'),
    ).toThrow(/arm H: the link trace has 1 invalid records/);
    expect(checkSnap(raw(trace([rec(0, {})])), 'arm E').gos).toHaveLength(1);
  });
});

describe('beatGaps (O11): the longest beat gap of a run, warm and fresh generations apart', () => {
  const gap = (seq: number, gen: number, gapMs: number, fresh: boolean) =>
    rec(seq, { kind: 'beatgap', gen, gapMs, fresh, go: undefined, cue: -1 });
  it('takes the largest record of each kind over every generation, and names its generation', () => {
    const g = beatGaps(
      trace([
        gap(0, 0, 60, true),
        gap(1, 0, 230, true),
        gap(2, 0, 45, false),
        gap(3, 1, 70, false),
        gap(4, 1, 140, true),
      ]),
    );
    expect(g).toEqual({ fresh: { ms: 230, gen: 0 }, warm: { ms: 70, gen: 1 }, gens: [0, 1] });
  });
  it('a run with no record: both 0 (a generation that never beat twice), the line says so', () => {
    expect(beatGaps(trace([rec(0, {})]))).toEqual({
      fresh: { ms: 0, gen: -1 },
      warm: { ms: 0, gen: -1 },
      gens: [],
    });
  });
  it('EFix2: watchdogVerdicts lists every stall verdict and respawn of a run (fresh ones too), nothing else', () => {
    const t = trace([
      rec(0, { kind: 'beatgap', gen: 0, gapMs: 300, fresh: true }),
      rec(1, {}),
      rec(2, { kind: 'stall', why: 'silent', gen: 0, fresh: true, cue: 4 }),
      rec(3, { kind: 'respawn', gen: 1, cue: 4 }),
      rec(4, { kind: 'stall', why: 'hung', gen: 1, fresh: false, cue: 5 }),
    ]);
    expect(watchdogVerdicts(t)).toEqual([
      ['stall', 'silent', 0, true, 4],
      ['respawn', '', 1, '', 4],
      ['stall', 'hung', 1, false, 5],
    ]);
    expect(watchdogVerdicts(trace([rec(0, {}), rec(1, { kind: 'beatgap', gen: 0, gapMs: 90 })]))).toEqual([]);
  });
  it("Q143, Q144: O11's warm-gap limit is the window's scaled SILENT limit (160 at 1920x1080, 400 at 3840x2160)", () => {
    expect(o11WarmLimit({ width: 1920, height: 1080 })).toBe(160);
    expect(o11WarmLimit({ width: 3840, height: 2160 })).toBe(400);
    expect(o11WarmLimit({ width: 2560, height: 1440 }).toFixed(1)).toBe('284.4');
  });
});
