import { describe, expect, it } from 'vitest';
import { type ArmName, gatedWith, reportOnlyFor } from './reportonly.ts';

/** Which arms are report-only (Q108, Q114, Q109.b exactly), and the gate's blocking-hang-fails rule. */

const ALL: ArmName[] = ['E', 'E4k', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'P1', 'Q', 'S7', 'stall', 'standin'];

describe('reportOnlyFor', () => {
  it('is report-only for J, K, L and N at 3840 on the LO hub, and for nothing else at any size or hub', () => {
    for (const arm of ALL) {
      for (const lo of [false, true]) {
        for (const res of ['1920x1080', '3840x2160', { w: 3840, h: 2160 }] as const) {
          const big = (typeof res === 'string' ? res : `${res.w}x${res.h}`) === '3840x2160';
          const expected = lo && big && ['J', 'K', 'L', 'N'].includes(arm);
          expect(reportOnlyFor(arm, lo, res) !== null, `${arm} lo=${lo} ${JSON.stringify(res)}`).toBe(
            expected,
          );
        }
      }
    }
    expect(reportOnlyFor('N', true, '3840x2160')).toBe(
      'Q108/Q114: 3840 on the 2-CPU LibreOffice hub, known gap shipped',
    );
  });

  it('is report-only for rapid GOs (L) on WebGPU over SwiftShader only (Q109.b)', () => {
    expect(reportOnlyFor('L', false, '1920x1080', { compositor: 'webgpu', swiftshader: true })).toMatch(
      /^Q109.b/,
    );
    expect(reportOnlyFor('L', false, '1920x1080', { compositor: 'webgpu', swiftshader: false })).toBeNull();
    expect(reportOnlyFor('L', false, '1920x1080', { compositor: 'canvas2d', swiftshader: true })).toBeNull();
    expect(reportOnlyFor('J', false, '1920x1080', { compositor: 'webgpu', swiftshader: true })).toBeNull();
  });

  it('O27 (Q155): arm L at 3840 on a hub without LibreOffice is report-only below 4 CPUs, blocking at 4; J, K and N block', () => {
    for (const arm of ALL) {
      for (const cpus of [1, 2, 3, 4, 8, undefined]) {
        for (const res of ['1920x1080', '3840x2160'] as const) {
          const expected = res === '3840x2160' && arm === 'L' && cpus !== undefined && cpus < 4;
          expect(reportOnlyFor(arm, false, res, { cpus }) !== null, `${arm} cpus=${cpus} ${res}`).toBe(
            expected,
          );
        }
      }
    }
    expect(reportOnlyFor('L', false, '3840x2160', { cpus: 2 })).toMatch(/^O27 \(Q155\)/);
    expect(reportOnlyFor('J', false, '3840x2160', { cpus: 2 })).toBeNull();
    // the LibreOffice hub keeps its own reason (Q108/Q114) at any CPU count
    expect(reportOnlyFor('J', true, '3840x2160', { cpus: 4 })).toMatch(/^Q108\/Q114/);
    expect(reportOnlyFor('J', true, '3840x2160', { cpus: 2 })).toMatch(/^Q108\/Q114/);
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
