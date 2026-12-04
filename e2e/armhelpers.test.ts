import { describe, expect, it } from 'vitest';
import type { LinkTraceRecord, LinkTraceSnapshot } from '../apps/output/src/picture-contract.ts';
import { checkSnap, goRecords } from './armhelpers.ts';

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
