import { describe, expect, it } from 'vitest';
import { assertNoDrops } from '../../../e2e/flipring.ts';
import { LinkTrace, type TraceInput } from './link-trace.ts';
import { type LinkTraceKind, TRACE_REQUIRED } from './picture-contract.ts';

const clock = () => {
  let n = 0;
  return { now: () => 1_700_000_000_000 + n, mono: () => n++ };
};
const on = (capacity?: number, strict = true) => new LinkTrace(clock(), { enabled: true, strict, capacity });
const K = 'a'.repeat(64);
/** Every optional field, so each kind's requirements are met. */
const FULL: Omit<TraceInput, 'kind' | 'key' | 'cue'> = {
  go: 1,
  job: 2,
  jobKind: 'picture',
  role: 'live',
  rank: 1,
  what: 'picture',
  flipSeq: 3,
  why: 'giveup',
  slot: 'standIn',
  shown: 'standin',
  goAt: null,
  windowMs: 200,
  dup: false,
  lateness: 0,
  pool: 'picture',
  lane: 'live',
  gen: 0,
  cancelled: false,
  fresh: false,
  gapMs: 50,
  from: 10,
  to: 20,
  sliceOf: 'run',
  drawMs: 40,
  outcome: 'confirmed',
  by: 'beat',
  waitMs: 400,
};

describe('B1 link trace (guidance 62 T1, O9)', () => {
  it('holds the newest capacity records, oldest first, and counts what it overwrote', () => {
    const tr = on(4);
    for (let i = 0; i < 6; i++) tr.emit({ kind: 'arm', key: K, cue: i });
    const s = tr.snapshot();
    expect(s).toMatchObject({ seq: 6, dropped: 2, capacity: 4 });
    expect(s.records.map((r) => r.seq)).toEqual([2, 3, 4, 5]);
    expect(s.records.map((r) => r.cue)).toEqual([2, 3, 4, 5]);
    for (let i = 1; i < s.records.length; i++)
      expect(s.records[i]!.mono).toBeGreaterThan(s.records[i - 1]!.mono);
    expect(() => assertNoDrops(s, 'link trace', 'x')).toThrow(/dropped 2|2/);
  });

  it('never grows past its capacity, and allocates nothing while off', () => {
    const tr = on(8);
    for (let i = 0; i < 10_000; i++) tr.emit({ kind: 'arm', key: K, cue: i });
    expect((tr as unknown as { slots: unknown[] }).slots.length).toBe(8);
    expect(tr.snapshot().records).toHaveLength(8);
    const off = new LinkTrace(clock(), { enabled: false, strict: true });
    for (let i = 0; i < 100; i++) expect(off.emit({ kind: 'arm', key: K, cue: i })).toBe(-1);
    expect((off as unknown as { slots: unknown[] }).slots.length).toBe(0);
    expect(off.snapshot()).toMatchObject({ seq: 0, dropped: 0, records: [] });
  });

  it('refuses a record without a field TRACE_REQUIRED names, for every kind', () => {
    const kinds = Object.keys(TRACE_REQUIRED) as LinkTraceKind[];
    expect(kinds).toEqual(
      expect.arrayContaining([
        'go',
        'flip',
        'giveup',
        'standin',
        'stall',
        'send',
        'jobstart',
        'jobend',
        'pcancel',
        'slice',
        'ping',
        'gone',
      ]),
    );
    for (const kind of kinds) {
      expect(() => on().emit({ ...FULL, kind, key: K, cue: 1 }), kind).not.toThrow();
      for (const f of TRACE_REQUIRED[kind]) {
        const r: Record<string, unknown> = { ...FULL, kind, key: K, cue: 1 };
        delete r[f];
        expect(() => on().emit(r as TraceInput), `${kind}.${f}`).toThrow(new RegExp(`missing ${f}`));
      }
    }
  });

  it('counts, never throws, outside strict mode', () => {
    const tr = on(undefined, false);
    expect(() => tr.emit({ kind: 'flip', key: K, cue: 1 })).not.toThrow();
    expect(tr.snapshot()).toMatchObject({ invalid: 1, seq: 1 });
  });

  it('never stores a key that is not a cache key, nor quotes it in an error', () => {
    const url = 'https://hub/api/v1/files/ab?token=s3cret';
    const tr = on(undefined, false);
    tr.emit({ ...FULL, kind: 'send', key: url, cue: 3 });
    const s = tr.snapshot();
    expect(s.records[0]!.key).toBe('');
    expect(s.invalid).toBe(1);
    expect(JSON.stringify(s)).not.toMatch(/token|http|\//);
    let msg = '';
    try {
      on().emit({ ...FULL, kind: 'send', key: url, cue: 3 });
    } catch (e) {
      msg = (e as Error).message;
    }
    expect(msg).toMatch(/not a cache key/);
    expect(msg).not.toMatch(/token|s3cret/);
    for (const k of [K, `${K}:1920`, `si:sl|m1|${K}|3|s1|`, `pic|${K}`])
      expect(() => on().emit({ ...FULL, kind: 'send', key: k, cue: 1 }), k).not.toThrow();
  });

  it('stamps seq, t, mono itself (the extras cannot override them)', () => {
    const tr = on();
    tr.emit({ kind: 'arm', key: K, cue: 1, seq: 99, mono: -1, t: 5 } as unknown as TraceInput);
    expect(tr.snapshot().records[0]).toMatchObject({ seq: 0, mono: 0, t: 1_700_000_000_000 });
  });

  it('a snapshot is a copy, not a live view', () => {
    const tr = on();
    tr.emit({ kind: 'arm', key: K, cue: 1 });
    const a = tr.snapshot();
    tr.emit({ kind: 'arm', key: K, cue: 2 });
    expect(a.records).toHaveLength(1);
    expect(a.seq).toBe(1);
  });
});
