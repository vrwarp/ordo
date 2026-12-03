import { describe, expect, it } from 'vitest';
import {
  causalCheck,
  isPictureWork,
  jobSpans,
  liveWaits,
  permitWaitLine,
  type TraceRecord,
  type TraceSnapshot,
} from './causalcheck.ts';

/**
 * The Q115.a causal check on synthetic link traces (B1 Track E helpers; design/29 B1 §1.5). Each round-8 hole has a
 * case here that a committed mutation turns red (tools/mutations/e5, e6, e7), and the busy-loop case gives exactly
 * one offender (e8 turns it red by ignoring the coincidence in time).
 */

type Rec = Omit<TraceRecord, 'seq' | 't'>;

/** A trace of `recs` (sorted by mono), numbered from 0, never wrapped. */
function trace(recs: Rec[]): TraceSnapshot {
  const records = [...recs]
    .sort((a, b) => a.mono - b.mono)
    .map((r, i) => ({ ...r, seq: i, t: 1_700_000_000_000 + r.mono }));
  return { records, seq: records.length, dropped: 0, capacity: 65_536 };
}

const flip = (cue: number, mono: number): Rec => ({ kind: 'flip', key: '', cue, mono });
const send = (key: string, cue: number, mono: number, extra: Partial<Rec> = {}): Rec => ({
  kind: 'send',
  key,
  cue,
  mono,
  ...extra,
});
const fb = (key: string, cue: number, mono: number): Rec => ({ kind: 'fbstart', key, cue, mono });
const start = (key: string, mono: number, extra: Partial<Rec> = {}): Rec => ({
  kind: 'jobstart',
  key,
  cue: -1,
  mono,
  pool: 'general',
  lane: 'raster',
  gen: 1,
  ...extra,
});
const end = (key: string, mono: number, extra: Partial<Rec> = {}): Rec => ({
  kind: 'jobend',
  key,
  cue: -1,
  mono,
  gen: 1,
  ...extra,
});
/** A picture job's span in the picture pool. */
const pic = (key: string, a: number, b: number, extra: Partial<Rec> = {}): Rec[] => [
  start(key, a, { pool: 'picture', lane: 'picture', jobKind: 'picture', ...extra }),
  end(key, b, extra),
];
/** A live cue `cue` at `at`: flip, send of its slide job, the job starting `waitMs` later and running 10 ms. */
const liveCue = (cue: number, at: number, waitMs: number): Rec[] => [
  flip(cue, at),
  send(`s${cue}`, cue, at + 1),
  start(`s${cue}`, at + 1 + waitMs, { jobKind: 'slide' }),
  end(`s${cue}`, at + 11 + waitMs),
];

/** A window of `n` live cues 300 ms apart, each waiting `waitMs` (2 ms: under a frame). */
function window(n: number, waitMs = 2): Rec[] {
  const out: Rec[] = [];
  for (let i = 0; i < n; i++) out.push(...liveCue(i, 1000 + i * 300, waitMs));
  return out;
}

describe('liveWaits', () => {
  it('pairs each live send and fallback start with its job start; arm sends are not live', () => {
    const t = trace([
      flip(1, 100),
      send('a1', 1, 101), // live: cue 1 is the live cue
      send('p2', 2, 102), // the next cue's arm: not live
      start('a1', 110),
      start('p2', 115, { pool: 'picture' }),
      fb('f1', 1, 120),
      start('f1', 160),
      send('x1', 1, 200, { role: 'armed' }), // an explicit role wins over the derivation
      send('c1', 1, 210), // never starts
    ]);
    const { waits, unstarted } = liveWaits(t);
    expect(waits.map((w) => [w.key, w.waitMs, w.via])).toEqual([
      ['a1', 9, 'send'],
      ['f1', 40, 'fbstart'],
    ]);
    expect(unstarted.map((w) => w.key)).toEqual(['c1']);
  });
});

describe('jobSpans', () => {
  it('a cancelled in-flight decode keeps its span open until the worker settles it (hole 1)', () => {
    const t = trace([
      ...pic('p1', 100, 400, { cancelled: true }),
      { kind: 'fbcancel', key: 'p1', cue: 3, mono: 150 }, // the link cancelled it at 150
    ]);
    expect(jobSpans(t)).toMatchObject([
      { key: 'p1', start: 100, end: 400, endedBy: 'jobend', cancelled: true },
    ]);
  });

  it('a span with no settle runs on (open); a respawn ends every open span', () => {
    const open = jobSpans(trace([start('p1', 100, { pool: 'picture' })]));
    expect(open[0]!.end).toBe(Number.POSITIVE_INFINITY);
    const killed = jobSpans(
      trace([
        start('p1', 100, { pool: 'picture' }),
        { kind: 'respawn', key: '', cue: -1, mono: 300, gen: 2 },
      ]),
    );
    expect(killed[0]).toMatchObject({ end: 300, endedBy: 'respawn' });
  });

  it('pairs start and end by key and generation', () => {
    const s = jobSpans(
      trace([start('k', 10, { gen: 1 }), start('k', 20, { gen: 2 }), end('k', 30, { gen: 2 })]),
    );
    expect(s.map((x) => [x.gen, x.end])).toEqual([
      [1, Number.POSITIVE_INFINITY],
      [2, 30],
    ]);
  });
});

describe('isPictureWork (hole 2)', () => {
  it('recognises picture work by kind or pool, not by the lane name', () => {
    expect(isPictureWork({ kind: undefined, pool: 'picture', lane: 'raster 1' })).toBe(true);
    expect(isPictureWork({ kind: 'picture', pool: 'general', lane: 'raster' })).toBe(true);
    expect(isPictureWork({ kind: 'slide', pool: 'general', lane: 'picture-ish' })).toBe(false);
    expect(isPictureWork({ kind: undefined, pool: 'general', lane: 'raster' })).toBe(false);
  });
});

describe('causalCheck (Q115.a)', () => {
  it('passes a window of short waits and prints max and p99', () => {
    const r = causalCheck(trace(window(20)), { arm: 'arm I' });
    expect(r.ok).toBe(true);
    expect(r.checked).toHaveLength(19);
    expect(r.maxMs).toBe(2);
    expect(r.lines[0]).toBe(
      'arm I: causal check (Q115.a) ok: 19 live waits judged, max 2.0 ms, p99 2.0 ms, 0 with picture work running, pictureBlockedMs 0.0, 0 never started',
    );
  });

  it('busy loop in the picture lane: exactly one offender, the one wait it overlaps', () => {
    const recs = window(20);
    // Cue 7's job waits 120 ms behind a 130 ms busy loop of a picture job (start 1000 + 7 * 300 = 3100).
    const i = recs.findIndex((r) => r.kind === 'jobstart' && r.key === 's7');
    recs[i] = start('s7', 3101 + 120, { jobKind: 'slide' });
    recs.push(...pic('busy', 3095, 3225));
    // Cue 12 also waits 50 ms, behind a warm job only: long, but no picture work runs then.
    const j = recs.findIndex((r) => r.kind === 'jobstart' && r.key === 's12');
    recs[j] = start('s12', 4601 + 50, { jobKind: 'slide' });
    recs.push(start('warm', 4590, { jobKind: 'warm' }), end('warm', 4650));
    const r = causalCheck(trace(recs), { arm: 'arm I' });
    expect(r.ok).toBe(false);
    expect(r.unattributed.map((u) => u.wait.key)).toEqual(['s12']);
    expect(r.offenders).toHaveLength(1);
    expect(r.offenders[0]!.wait.key).toBe('s7');
    expect(r.offenders[0]!.overlapMs).toBe(120);
    expect(
      r.lines.some((l) => l.startsWith('  OFFENDER send s7 (cue 7) waited 120.0 ms during picture busy')),
    ).toBe(true);
  });

  it('a long wait with only non-picture work running is printed, not failed', () => {
    const recs = window(5);
    const i = recs.findIndex((r) => r.kind === 'jobstart' && r.key === 's3');
    recs[i] = start('s3', 1901 + 80, { jobKind: 'slide' });
    recs.push(start('warm9', 1890, { jobKind: 'warm' }), end('warm9', 1980));
    const r = causalCheck(trace(recs), { arm: 'arm I' });
    expect(r.ok).toBe(true);
    expect(r.unattributed.map((u) => u.wait.key)).toEqual(['s3']);
    expect(r.maxMs).toBe(80);
  });

  it('a wait of one frame or less is never an offender, whatever runs', () => {
    const recs = window(3, 16);
    recs.push(...pic('p', 1290, 1400));
    expect(causalCheck(trace(recs), { arm: 'arm I' }).ok).toBe(true);
  });

  it('skips the window first live send (Q113.a) but prints it; skipFirst false judges it', () => {
    const recs = window(3);
    const i = recs.findIndex((r) => r.kind === 'jobstart' && r.key === 's0');
    recs[i] = start('s0', 1001 + 200, { jobKind: 'slide' });
    recs.push(...pic('cold', 1000, 1300));
    const r = causalCheck(trace(recs), { arm: 'arm I' });
    expect(r.ok).toBe(true);
    expect(r.skipped?.key).toBe('s0');
    expect(r.lines[1]).toBe('  first live send skipped (Q113.a): send s0 (cue 0) waited 200.0 ms');
    expect(causalCheck(trace(recs), { arm: 'arm I', skipFirst: false }).offenders).toHaveLength(1);
  });

  it('hole 1: a picture decode the link cancelled before the wait still counts until its real settle', () => {
    const recs = window(5);
    const i = recs.findIndex((r) => r.kind === 'jobstart' && r.key === 's2');
    recs[i] = start('s2', 1601 + 100, { jobKind: 'slide' });
    recs.push(...pic('old', 1550, 1700, { cancelled: true }), {
      kind: 'fbcancel',
      key: 'old',
      cue: 1,
      mono: 1590,
    });
    const r = causalCheck(trace(recs), { arm: 'arm I' });
    expect(r.offenders.map((o) => o.wait.key)).toEqual(['s2']);
  });

  it('hole 2: a picture decode outside the picture lanes is attributed, and in the general pool it is blocking', () => {
    const recs = window(5);
    const i = recs.findIndex((r) => r.kind === 'jobstart' && r.key === 's2');
    recs[i] = start('s2', 1601 + 60, { jobKind: 'slide' });
    // A picture job (no kind on the record) in the picture pool on a lane named 'raster 1'.
    recs.push(start('p', 1590, { pool: 'picture', lane: 'raster 1' }), end('p', 1665));
    const r = causalCheck(trace(recs), { arm: 'arm I' });
    expect(r.offenders.map((o) => o.wait.key)).toEqual(['s2']);
    expect(r.pictureBlockedMs).toBe(0);
    // A picture job holding a GENERAL permit during a live wait (Q117): pictureBlockedMs > 0 fails even under a frame.
    const blocked = window(5);
    blocked.push(start('q', 1595, { pool: 'general', lane: 'raster', jobKind: 'picture' }), end('q', 1610));
    const b = causalCheck(trace(blocked), { arm: 'arm I' });
    expect(b.pictureBlockedMs).toBe(2);
    expect(b.ok).toBe(false);
  });

  it('hole 3: refuses a trace that wrapped or has a gap', () => {
    const t = trace(window(5));
    expect(() => causalCheck({ ...t, dropped: 3, seq: t.seq + 3 }, { arm: 'arm I' })).toThrow(
      /arm I: the link trace dropped 3 records/,
    );
    const gap = { ...t, records: t.records.filter((r) => r.seq !== 4) };
    expect(() => causalCheck(gap, { arm: 'arm I' })).toThrow(/link trace/);
  });
});

describe('permitWaitLine (Q117, print only)', () => {
  it('prints both maxima and p99s and asserts nothing', () => {
    expect(permitWaitLine('arm I', [0, 60, 18], [0, 0])).toBe(
      'arm I: permit wait max 60.0 ms with pictures, 0.0 ms off (p99 59.2 / 0.0; printed only, Q117)',
    );
    expect(permitWaitLine('arm I', [], [])).toContain('max 0.0 ms with pictures');
  });
});
