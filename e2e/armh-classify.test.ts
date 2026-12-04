import { describe, expect, it } from 'vitest';
import type { LinkTraceRecord, RingRecord } from '../apps/output/src/picture-contract.ts';
import { armHGate, classifyGo, H7_TRANSIT_MS, pictureSpans } from './armh-classify.ts';

let seq = 0;
const tr = (o: Partial<LinkTraceRecord> & Pick<LinkTraceRecord, 'kind' | 'mono'>): LinkTraceRecord => ({
  seq: seq++,
  t: 0,
  key: '',
  cue: -1,
  ...o,
});
const rr = (o: Partial<RingRecord> & Pick<RingRecord, 'kind' | 'at'>): RingRecord => ({
  seq: seq++,
  cue: -1,
  flipSeq: 0,
  go: 0,
  what: 'other',
  drawn: true,
  frames: 0,
  maxDur: 0,
  totalDur: 0,
  ...o,
});
const GO = tr({ kind: 'go', mono: 1000, cue: 5, go: 7 });
const run = (
  trace: LinkTraceRecord[],
  ring: RingRecord[] = [],
  o: { hasRow?: boolean; clickAt?: number } = {},
) =>
  classifyGo(
    {
      go: GO,
      flipAt: 1200,
      hasRow: o.hasRow ?? false,
      ...(o.clickAt !== undefined ? { clickAt: o.clickAt } : {}),
    },
    { records: [GO, ...trace], dropped: 0 },
    { records: ring, dropped: 0 },
  );
const picStart = (at: number, key = 'pic|n') =>
  tr({ kind: 'jobstart', mono: at, key, job: 3, jobKind: 'picture' });
const picEnd = (at: number, key = 'pic|n') =>
  tr({ kind: 'jobend', mono: at, key, job: 3, jobKind: 'picture' });
const stallRun = (at: number) => rr({ kind: 'stall-run', at, frames: 3, maxDur: 60, totalDur: 120 });

describe('arm H attribution (guidance 18 Step 0, 79 section 3)', () => {
  it('a wrapped trace or ring is VOID, before anything else', () => {
    const r = classifyGo(
      { go: GO, flipAt: 1200, hasRow: false },
      { records: [GO], dropped: 1 },
      { records: [], dropped: 0 },
    );
    expect(r.cls).toBe('VOID');
    const q = classifyGo(
      { go: GO, flipAt: 1200, hasRow: false },
      { records: [GO], dropped: 0 },
      { records: [], dropped: 2 },
    );
    expect(q.cls).toBe('VOID');
  });
  it('a watchdog stall or respawn in the interval is W', () => {
    expect(run([tr({ kind: 'respawn', mono: 1050 }), picStart(1010)]).cls).toBe('W');
    expect(run([tr({ kind: 'stall', mono: 1300 }), picStart(1010), picEnd(1150)]).cls).toBe('H1');
  });
  it('a GO that reached the link late is H7', () => {
    expect(run([], [], { clickAt: 1000 - H7_TRANSIT_MS - 1 }).cls).toBe('H7');
    expect(run([], [], { clickAt: 1000 - H7_TRANSIT_MS }).cls).toBe('U');
  });
  it('a plain cue on the wait path is H3; a pictured one is not', () => {
    const t = [tr({ kind: 'giveup', mono: 1150, go: 7, cue: 5 })];
    expect(run(t).cls).toBe('H3');
    expect(run(t, [], { hasRow: true }).cls).toBe('U');
    expect(run([], [rr({ kind: 'flip', at: 1160, go: 7, what: 'standin' })]).cls).toBe('H3');
  });
  it('two live fallback jobs of one GO is H5', () => {
    const t = [tr({ kind: 'fbstart', mono: 1000, go: 7 }), tr({ kind: 'fbstart', mono: 1080, go: 7 })];
    expect(run(t, [], { hasRow: true }).cls).toBe('H5');
  });
  it('a render stall while a picture arrives is H4, ahead of H1', () => {
    const t = [picStart(990), picEnd(1100), tr({ kind: 'held', mono: 1101, what: 'picture', key: 'pic|n' })];
    expect(run(t, [stallRun(1090)]).cls).toBe('H4');
  });
  it('a picture span over the interval with no render stall is H1 (an open span counts)', () => {
    expect(run([picStart(990), picEnd(1100)]).cls).toBe('H1');
    expect(run([picStart(1100)]).cls).toBe('H1');
    expect(run([picStart(800), picEnd(990)]).cls).toBe('U');
  });
  it('a render stall with no picture span is H2; with a span but no arrival it is U', () => {
    expect(run([], [stallRun(1050)]).cls).toBe('H2');
    expect(run([picStart(990), picEnd(1100)], [stallRun(1050)]).cls).toBe('U');
  });
  it('pictureSpans pairs start and end by key and job', () => {
    const s = pictureSpans([
      picStart(1),
      picStart(2, 'pic|m'),
      picEnd(5),
      tr({ kind: 'jobstart', mono: 3, key: 'fb', jobKind: 'fallback' }),
    ]);
    expect(s.map((x) => [x.key, x.start, x.end])).toEqual([
      ['pic|n', 1, 5],
      ['pic|m', 2, Number.POSITIVE_INFINITY],
    ]);
  });
});

describe('armHGate (Q140): arm H blocks only on late plain GOs; the P50/P99 split is evidence', () => {
  const row = (cue: number, hold: number | null, pictured = false) => ({ idx: cue, cue, hold, pictured });
  it('a plain GO over 183.3 ms or never flipped blocks; at 183.3 it passes', () => {
    expect(armHGate([row(1, 183.3), row(2, 183.4), row(3, null)]).blocking).toEqual([
      '#2 cue 2: 183.4',
      '#3 cue 3: never',
    ]);
  });
  it('a late pictured GO never blocks (it may take the wait path by design)', () => {
    expect(armHGate([row(1, 400, true), row(2, null, true), row(3, 20)]).blocking).toEqual([]);
  });
  it('a slow tail that is not late never blocks: the split is printed, not judged (no off/on or A/A rule)', () => {
    const rows = Array.from({ length: 100 }, (_, i) => row(i, i === 99 ? 183 : 30 + (i % 50)));
    const g = armHGate(rows);
    expect(g.blocking).toEqual([]);
    expect(g.plainP50).toBe(54.5);
    expect(g.plainP99).toBeCloseTo(80.04, 2);
  });
});
