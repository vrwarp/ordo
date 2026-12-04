import { describe, expect, it } from 'vitest';
import { armIOutcome, Q118_WAIT_LIMIT_MS } from './armhelpers.ts';

/** Arm I's verdict (Q115.a, Q118, Q130.a): the LibreOffice hub's accepted form and nothing else. */
describe('armIOutcome (Q130.a)', () => {
  const off = (waitMs: number, extra: { neverStarted?: true } = {}) => ({
    wait: { key: 'f9', waitMs },
    overlapMs: 30,
    ...extra,
  });
  const fail = { ok: false, judgedShort: false, pictureBlockedMs: 0 };

  it('ok is a pass on either hub', () => {
    expect(armIOutcome({ ...fail, ok: true, offenders: [] }, { lo: false, arm: 'I' }).verdict).toBe('pass');
  });

  it('the Q118 form on the LibreOffice hub within the wait limit is a stated outcome', () => {
    const o = armIOutcome(
      { ...fail, offenders: [off(120), off(Q118_WAIT_LIMIT_MS)] },
      { lo: true, arm: 'I' },
    );
    expect(o.verdict).toBe('q118');
    expect(o.lines[1]).toBe('I-Q118 form=causal wait=120.0ms overlap=30.0ms key=f9 limit=156ms');
  });

  it('the same failure on the hub without LibreOffice fails (no allowance there)', () => {
    expect(armIOutcome({ ...fail, offenders: [off(120)] }, { lo: false, arm: 'I' }).verdict).toBe('fail');
  });

  it('a wait over the limit, a never-started job, a picture-held permit or too few waits fail', () => {
    const lo = { lo: true, arm: 'I' };
    expect(armIOutcome({ ...fail, offenders: [off(Q118_WAIT_LIMIT_MS + 0.1)] }, lo).verdict).toBe('fail');
    expect(armIOutcome({ ...fail, offenders: [off(50, { neverStarted: true })] }, lo).verdict).toBe('fail');
    expect(armIOutcome({ ...fail, pictureBlockedMs: 2, offenders: [off(50)] }, lo).verdict).toBe('fail');
    expect(armIOutcome({ ...fail, judgedShort: true, offenders: [off(50)] }, lo).verdict).toBe('fail');
    expect(armIOutcome({ ...fail, judgedShort: true, offenders: [] }, lo).verdict).toBe('fail');
  });
});
