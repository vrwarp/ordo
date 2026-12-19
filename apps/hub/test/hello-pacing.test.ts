/**
 * d/svc item 10b (0.16.0 RB, `HELLO_PACING_ON`): a storm of screens saying hello at once held the live loop at p99
 * 9-13 ms (design/29 r2b.9; the gate is 5 ms). The states the hellos ask for are sent a few per loop turn; a socket
 * whose state is queued gets no delta before it (its state, built at send time, already has them), and none twice.
 */
import { describe, expect, it } from 'vitest';
import { HELLO_PACE_PER_TURN, HELLO_PACING_ON, StatePacer } from '../src/hello-pacing.ts';

type C = { id: number; open: boolean; paced?: boolean };

function rig() {
  const turns: (() => void)[] = [];
  const sent: { turn: number; id: number; kind: 'state' | 'delta'; seq: number }[] = [];
  let turn = 0;
  let seq = 10;
  const pacer = new StatePacer<C>(
    (c) => {
      sent.push({ turn, id: c.id, kind: 'state', seq });
      return true;
    },
    (c) => c.open,
    (fn) => turns.push(fn),
  );
  const runTurn = () => {
    turn++;
    const now = turns.splice(0);
    for (const f of now) f();
  };
  /** A delta to every socket, as ws.ts's broadcastDelta does: a paced socket is skipped. */
  const delta = (clients: C[]) => {
    seq++;
    for (const c of clients) if (!pacer.waiting(c)) sent.push({ turn, id: c.id, kind: 'delta', seq });
  };
  return { pacer, sent, runTurn, delta, turns };
}

describe('hello pacing (HELLO_PACING_ON)', () => {
  it('is on in this build, a few states a turn', () => {
    expect(HELLO_PACING_ON).toBe(true);
    expect(HELLO_PACE_PER_TURN).toBe(4);
  });

  it('20 hellos in one turn: none sent in that turn, at most K a turn after, all 20 within ceil(20/K) turns', () => {
    const r = rig();
    const clients = Array.from({ length: 20 }, (_, id) => ({ id, open: true }));
    for (const c of clients) r.pacer.enqueue(c);
    expect(r.sent).toHaveLength(0);
    for (let t = 1; t <= Math.ceil(20 / HELLO_PACE_PER_TURN); t++) {
      r.runTurn();
      const inTurn = r.sent.filter((s) => s.turn === t);
      expect(inTurn.length).toBeLessThanOrEqual(HELLO_PACE_PER_TURN);
    }
    expect(new Set(r.sent.map((s) => s.id)).size).toBe(20);
    expect(r.turns).toHaveLength(0);
  });

  it('a delta while states are queued reaches each socket after its state, never before, never twice', () => {
    const r = rig();
    const clients = Array.from({ length: 10 }, (_, id) => ({ id, open: true }));
    for (const c of clients) r.pacer.enqueue(c);
    r.runTurn();
    r.delta(clients); // a GO applied while 6 states are still queued
    r.runTurn();
    r.delta(clients);
    r.runTurn();
    for (const c of clients) {
      const mine = r.sent.filter((s) => s.id === c.id);
      const state = mine.findIndex((s) => s.kind === 'state');
      expect(state, `socket ${c.id} got its state`).toBeGreaterThanOrEqual(0);
      expect(
        mine.slice(0, state).filter((s) => s.kind === 'delta'),
        `socket ${c.id}: no delta before its state`,
      ).toEqual([]);
      // Every delta after the state has a newer seq than the state had (none repeated).
      const seqs = mine.slice(state + 1).map((s) => s.seq);
      for (const q of seqs) expect(q).toBeGreaterThan(mine[state]!.seq);
      expect(new Set(seqs).size).toBe(seqs.length);
    }
  });

  it('a socket queued twice (hello, then resync) gets one state; a closed one gets none', () => {
    const r = rig();
    const a = { id: 1, open: true };
    const b = { id: 2, open: true };
    r.pacer.enqueue(a);
    r.pacer.enqueue(a);
    r.pacer.enqueue(b);
    b.open = false;
    r.runTurn();
    expect(r.sent.map((s) => s.id)).toEqual([1]);
    expect(r.pacer.waiting(b)).toBe(false);
  });
});
