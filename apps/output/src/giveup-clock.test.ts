import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { type GiveUpEntry, GiveUpClock } from './giveup-clock.ts';
import { ManualClock } from './picture-fakes.test-util.ts';

/** A clock whose `now` can step on its own (a stepped or early clock), and a timer that can be killed. */
function make(o: { deadTimer?: boolean } = {}) {
  const clock = new ManualClock();
  let skew = 0;
  const fired: { cue: number; at: number; lateness: number; due?: number }[] = [];
  const g = new GiveUpClock(
    {
      now: () => clock.now() + skew,
      after: (ms, fn) => (o.deadTimer ? () => {} : clock.after(ms, fn)),
    },
    (e: GiveUpEntry, at, lateness) => fired.push({ cue: e.cue, at, lateness, due: e.due }),
  );
  return {
    g,
    clock,
    fired,
    to: (t: number) => clock.advance(t - clock.now()),
    step: (ms: number) => {
      skew += ms;
    },
  };
}

describe('B1 give-up clock (guidance 58)', () => {
  it('due is max(receipt, sendAt) + 150', () => {
    const t = make();
    t.to(1000);
    t.g.go(3);
    t.to(1010);
    t.g.sent(3);
    expect(t.g.entry?.due).toBe(1160);
    const u = make();
    u.to(1000);
    u.g.go(3);
    u.g.sent(3);
    expect(u.g.entry?.due).toBe(1150);
  });

  it('a cue already live anchors at its first send, never gives up at once', () => {
    const t = make();
    t.to(1000);
    t.g.go(3);
    t.to(5000);
    t.g.sent(3);
    t.g.check();
    expect(t.fired).toEqual([]);
    expect(t.g.entry?.due).toBe(5150);
    t.to(5150);
    expect(t.fired).toEqual([{ cue: 3, at: 5150, lateness: 0, due: 5150 }]);
  });

  it('a scheduled GO: the wait until its start is not hold (due = start + 150)', () => {
    const t = make();
    t.to(1000);
    t.g.go(3);
    t.g.sent(3, 1500);
    expect(t.g.entry?.due).toBe(1650);
    t.to(1649);
    t.g.check();
    expect(t.fired).toEqual([]);
    t.to(1650);
    expect(t.fired).toEqual([{ cue: 3, at: 1650, lateness: 0, due: 1650 }]);
    // a start already past changes nothing
    const u = make();
    u.to(1000);
    u.g.go(3);
    u.g.sent(3, 900);
    expect(u.g.entry?.due).toBe(1150);
  });

  it('a duplicate GO keeps the first receipt', () => {
    const t = make();
    t.to(1000);
    t.g.go(3);
    t.g.sent(3);
    t.to(1080);
    expect(t.g.go(3)).toBe(false);
    t.g.sent(3);
    expect(t.g.entry?.due).toBe(1150);
    t.to(1300);
    expect(t.fired.map((f) => f.at)).toEqual([1150]);
  });

  it('sent twice never re-anchors (missing after the probe)', () => {
    const t = make();
    t.to(1000);
    t.g.go(3);
    t.g.sent(3);
    t.to(1100);
    t.g.sent(3);
    expect(t.g.entry?.due).toBe(1150);
  });

  it('fires once, with its own lateness', () => {
    const t = make({ deadTimer: true });
    t.to(1000);
    t.g.go(3);
    t.g.sent(3);
    t.to(1185);
    t.g.check();
    t.g.check();
    expect(t.fired).toEqual([{ cue: 3, at: 1185, lateness: 35, due: 1150 }]);
  });

  it('the timer alone fires it', () => {
    const t = make();
    t.to(1000);
    t.g.go(3);
    t.g.sent(3);
    t.to(1150);
    expect(t.fired).toEqual([{ cue: 3, at: 1150, lateness: 0, due: 1150 }]);
  });

  it('a check alone fires it when the timer is dead (the first tick after due)', () => {
    const t = make({ deadTimer: true });
    t.to(1000);
    t.g.go(3);
    t.g.sent(3);
    t.to(1149);
    t.g.check();
    expect(t.fired).toEqual([]);
    t.to(1160);
    t.g.check();
    expect(t.fired).toEqual([{ cue: 3, at: 1160, lateness: 10, due: 1150 }]);
  });

  it('presented disarms', () => {
    const t = make();
    t.to(1000);
    t.g.go(3);
    t.g.sent(3);
    t.to(1100);
    t.g.presented(3);
    t.to(1200);
    t.g.check();
    expect(t.fired).toEqual([]);
  });

  it('a new GO replaces the entry: the older cue never fires', () => {
    const t = make();
    t.to(1000);
    t.g.go(3);
    t.g.sent(3);
    t.to(1100);
    expect(t.g.go(4)).toBe(true);
    t.g.sent(4);
    t.to(2000);
    expect(t.fired).toEqual([{ cue: 4, at: 1250, lateness: 0, due: 1250 }]);
  });

  it('a render restart re-anchors at the new send, keeping the receipt', () => {
    const t = make();
    t.to(1000);
    t.g.go(3);
    t.g.sent(3);
    t.to(1100);
    t.g.resend(3);
    t.to(5000);
    expect(t.fired).toEqual([]);
    t.g.sent(3);
    expect(t.g.entry).toMatchObject({ receipt: 1000, due: 5150 });
  });

  it('is monotone: a clock stepped back does not fire early, due does not move', () => {
    const t = make({ deadTimer: true });
    t.to(1000);
    t.g.go(3);
    t.g.sent(3);
    t.step(-500);
    t.to(1160);
    t.g.check();
    expect(t.fired).toEqual([]);
    expect(t.g.entry?.due).toBe(1150);
  });

  it('never reads Date.now() (Q127.a: deadlines on the monotonic clock only)', () => {
    const src = readFileSync(new URL('./giveup-clock.ts', import.meta.url), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');
    expect(src).not.toMatch(/Date\.now|performance\.now|setTimeout/);
  });
});
