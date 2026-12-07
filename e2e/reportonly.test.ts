import { describe, expect, it } from 'vitest';
import {
  type ArmName,
  gatedWith,
  type HoldGo,
  hookedStandinHoldBlocks,
  hookedStandinHolds,
  mainAt3840,
  O32_REASON,
  O37_REASON,
  reportOnlyFor,
} from './reportonly.ts';

/** Which arms are report-only (O32, Q109.b exactly), and the gate's blocking-hang-fails rule. */

const ALL: ArmName[] = ['E', 'E4k', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'P1', 'Q', 'S7', 'stall', 'standin'];

describe('reportOnlyFor', () => {
  it('O32 (Q159): J, K, L and N at 3840 are report-only on every CPU count and hub, and nothing else at any size', () => {
    for (const arm of ALL) {
      for (const lo of [false, true]) {
        for (const cpus of [1, 2, 3, 4, 8, undefined]) {
          for (const res of ['1920x1080', '3840x2160', { w: 3840, h: 2160 }] as const) {
            const big = (typeof res === 'string' ? res : `${res.w}x${res.h}`) === '3840x2160';
            const expected = big && ['J', 'K', 'L', 'N'].includes(arm);
            expect(
              reportOnlyFor(arm, lo, res, { cpus }) !== null,
              `${arm} lo=${lo} cpus=${cpus} ${JSON.stringify(res)}`,
            ).toBe(expected);
          }
        }
      }
    }
    // One reason on every hub and CPU count (it replaces O27's 4-CPU rule and Q108/Q114's LibreOffice-hub one).
    for (const lo of [false, true])
      for (const cpus of [2, 4, undefined])
        expect(reportOnlyFor('J', lo, '3840x2160', { cpus })).toBe(O32_REASON);
  });

  it('is report-only for rapid GOs (L) on WebGPU over SwiftShader only (Q109.b)', () => {
    expect(reportOnlyFor('L', false, '1920x1080', { compositor: 'webgpu', swiftshader: true })).toMatch(
      /^Q109.b/,
    );
    expect(reportOnlyFor('L', false, '1920x1080', { compositor: 'webgpu', swiftshader: false })).toBeNull();
    expect(reportOnlyFor('L', false, '1920x1080', { compositor: 'canvas2d', swiftshader: true })).toBeNull();
    expect(reportOnlyFor('J', false, '1920x1080', { compositor: 'webgpu', swiftshader: true })).toBeNull();
  });

  it("mainAt3840 prints main 4c712d2's counts for each 3840 timing arm (notes/Answers7.md section 2)", () => {
    expect(mainAt3840('J')).toBe(
      'main 4c712d2 at 3840, 2 CPUs, no LibreOffice (Answers7, 3 runs): arm J 0/30 0/30 0/30 lost; the hooked window not run (main has no chaos hooks)',
    );
    expect(mainAt3840('K')).toBe(
      'main 4c712d2 at 3840, 2 CPUs, no LibreOffice (Answers7, 3 runs): arm K 0/25 0/25 0/25 lost; the hooked window not run (main has no chaos hooks)',
    );
    expect(mainAt3840('L')).toContain('w0 3/13 3/13 1/13');
    expect(mainAt3840('L')).toContain('the hooked window not run');
    expect(mainAt3840('N')).toContain('not measured on main (no bitmap counters)');
    expect(() => mainAt3840('Q')).toThrow(/not a 3840 timing arm/);
  });

  it('refuses a resolution it cannot read', () => {
    expect(() => reportOnlyFor('J', true, '4k')).toThrow(/not a resolution/);
  });
});

describe('gatedWith', () => {
  const run = (reportOnly: string | null, judge: Parameters<typeof gatedWith>[2], deadlineMs = 200) => {
    const lines: string[] = [];
    const p = gatedWith('arm X', reportOnly, judge, { deadlineMs, log: (l) => lines.push(l) });
    return { p, lines };
  };

  it('a blocking pass returns and prints', async () => {
    const { p, lines } = run(null, async () => ({ ok: true, lines: ['3 GOs ok'] }));
    await expect(p).resolves.toMatchObject({ outcome: 'pass' });
    expect(lines).toEqual(['arm X: pass', '  3 GOs ok']);
  });

  it('a blocking failure throws with its lines', async () => {
    const { p } = run(null, async () => ({ ok: false, lines: ['GO 4 late'] }));
    await expect(p).rejects.toThrow('arm X: FAIL (fail)\n  GO 4 late');
  });

  it('a blocking arm that hangs FAILS at the deadline, and its signal is aborted', async () => {
    let aborted = false;
    const { p } = run(
      null,
      (signal) =>
        new Promise(() => {
          signal.addEventListener('abort', () => {
            aborted = true;
          });
        }),
      50,
    );
    await expect(p).rejects.toThrow('arm X: FAIL (deadline)\n  no verdict within the 50 ms deadline');
    expect(aborted).toBe(true);
  });

  it('a blocking arm whose judging throws fails', async () => {
    const { p } = run(null, async () => {
      throw new Error('arm X: the flip ring dropped 9 records');
    });
    await expect(p).rejects.toThrow(/FAIL \(error\)\n {2}arm X: the flip ring dropped 9 records/);
  });

  it('a report-only arm prints a failed verdict and a hang as its outcome and does not throw', async () => {
    const why = 'Q108/Q114: 3840 on the 2-CPU LibreOffice hub, known gap shipped';
    const fail = run(why, async () => ({ ok: false, lines: ['GO 4 late'] }));
    await expect(fail.p).resolves.toMatchObject({ outcome: 'fail', reportOnly: why });
    expect(fail.lines).toEqual([`arm X: REPORT-ONLY (${why}): fail`, '  GO 4 late']);
    let aborted = false;
    const hang = run(
      why,
      (signal) =>
        new Promise(() => {
          signal.addEventListener('abort', () => {
            aborted = true;
          });
        }),
      20,
    );
    await expect(hang.p).resolves.toMatchObject({ outcome: 'deadline' });
    expect(hang.lines[0]).toBe(`arm X: REPORT-ONLY (${why}): deadline`);
    expect(hang.lines).toContain('  judging was still running at the deadline; errors after it are not seen');
    expect(aborted).toBe(true);
  });

  it('a report-only arm whose judging THROWS fails (dropped records, a crash)', async () => {
    const why = 'Q108';
    const err = run(why, async () => {
      throw new Error('the flip ring dropped 9 records');
    });
    await expect(err.p).rejects.toThrow(/FAIL \(error.*\n {2}the flip ring dropped 9 records/);
    expect(err.lines[0]).toContain('(Q108)');
    const sync = run(why, (() => {
      throw new Error('the flip ring dropped 9 records');
    }) as unknown as Parameters<typeof gatedWith>[2]);
    await expect(sync.p).rejects.toThrow(/FAIL \(error.*\n {2}the flip ring dropped 9 records/);
  });
});

describe("O37 (Q164): arm L's hooked window, the stand-in hold blocks on 4 CPUs only", () => {
  const B = 183.3;
  const v = (holdMs: number, extra: string[] = []) => {
    const over = holdMs > B ? [`hold ${holdMs} ms - 0.0 ms (none) = ${holdMs} ms > ${B} ms`] : [];
    const reasons = [...over, ...extra];
    return {
      ok: reasons.length === 0,
      effectiveMs: holdMs,
      reasons,
      line: `hold ${holdMs} ms: ${holdMs} vs ${B} ms`,
    };
  };
  const go = (index: number, cls: string, what: string | undefined, hold?: HoldGo['hold']): HoldGo => ({
    index,
    cue: index + 2,
    cls,
    lost: cls === 'late' || cls === 'stale' || cls === 'unseen',
    ...(what ? { what } : {}),
    ...(hold ? { hold } : {}),
  });
  // GateFix2's two clean-run forms (189.6 and 185.0 over 183.3), a stand-in in bound, and the GOs that always block.
  const gos: HoldGo[] = [
    go(0, 'ok', 'standin', v(167.0)),
    go(1, 'late', 'standin', v(189.6)),
    go(2, 'late', 'standin', v(185.0)),
    go(3, 'late', 'standin', v(186.0, ['the give-up timer fired 151.0 ms late (> 150 ms)'])),
    go(4, 'late', 'picture', v(190.0)),
    go(5, 'stale', 'standin'),
    go(6, 'unseen', undefined),
  ];

  it('blocks at 4 CPUs and more, and is report-only below', () => {
    expect([1, 2, 3, 4, 8].map(hookedStandinHoldBlocks)).toEqual([false, false, false, true, true]);
  });

  it('on 4 CPUs every lost GO blocks, the stand-in holds over the bound included', () => {
    const r = hookedStandinHolds('arm L hook', gos, 4, B);
    expect(r.reported).toEqual([]);
    expect(r.blocking.map((g) => g.index)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(r.lines[0]).toBe(
      'arm L hook: stand-in holds against 183.3 ms on 4 CPUs: BLOCKING; 3 of 4 over, 0 reported only',
    );
  });

  it('on 2 CPUs only a stand-in hold over the bound and nothing else is report-only; each hold is printed', () => {
    const r = hookedStandinHolds('arm L hook', gos, 2, B);
    expect(r.reported.map((g) => g.index)).toEqual([1, 2]);
    // a late timer, a late picture, stale (O38) and unseen GOs still block
    expect(r.blocking.map((g) => g.index)).toEqual([3, 4, 5, 6]);
    expect(r.lines).toEqual([
      `arm L hook: stand-in holds against 183.3 ms on 2 CPUs: REPORT-ONLY (${O37_REASON}); 3 of 4 over, 2 reported only`,
      '  arm L hook GO 0 cue 2: hold 167 ms: 167 vs 183.3 ms',
      '  arm L hook GO 1 cue 3: hold 189.6 ms: 189.6 vs 183.3 ms [report-only, O37]',
      '  arm L hook GO 2 cue 4: hold 185 ms: 185 vs 183.3 ms [report-only, O37]',
      '  arm L hook GO 3 cue 5: hold 186 ms: 186 vs 183.3 ms',
    ]);
  });
});
