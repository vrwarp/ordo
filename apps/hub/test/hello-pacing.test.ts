/**
 * d/svc item 10b (0.16.0 RB, `HELLO_PACING_ON`): a storm of screens saying hello at once held the live loop at p99
 * 9-13 ms (design/29 r2b.9; the gate is 5 ms). The states hellos ask for are sent a few sockets per loop turn; every
 * message for a socket whose state is queued goes behind it, so each socket receives the frames 0.15.0 sent it, in
 * the same order, only later.
 */
import { describe, expect, it } from 'vitest';
import { HELLO_PACE_PER_TURN, HELLO_PACING_ON, StatePacer } from '../src/hello-pacing.ts';

type C = { id: number; open: boolean };

function rig() {
  const turns: (() => void)[] = [];
  const sent: { turn: number; id: number; m: string }[] = [];
  let turn = 0;
  const pacer = new StatePacer<C, string>(
    (c, m) => sent.push({ turn, id: c.id, m }),
    (c) => c.open,
    (fn) => turns.push(fn),
  );
  const runTurn = () => {
    turn++;
    for (const f of turns.splice(0)) f();
  };
  /** A delta to every socket, as ws.ts's broadcastDelta does. */
  const delta = (clients: C[], m: string) => {
    for (const c of clients) {
      if (pacer.waiting(c)) pacer.defer(c, m);
      else sent.push({ turn, id: c.id, m });
    }
  };
  return { pacer, sent, runTurn, delta, turns };
}

describe('hello pacing (HELLO_PACING_ON)', () => {
  it('is on in this build, a few sockets a turn', () => {
    expect(HELLO_PACING_ON).toBe(true);
    expect(HELLO_PACE_PER_TURN).toBe(4);
  });

  it('20 hellos in one turn: none sent in that turn, at most K sockets a turn after, all 20 within ceil(20/K) turns', () => {
    const r = rig();
    const clients = Array.from({ length: 20 }, (_, id) => ({ id, open: true }));
    for (const c of clients) r.pacer.enqueue(c, 'state@1');
    expect(r.sent).toHaveLength(0);
    for (let t = 1; t <= Math.ceil(20 / HELLO_PACE_PER_TURN); t++) {
      r.runTurn();
      expect(new Set(r.sent.filter((s) => s.turn === t).map((s) => s.id)).size).toBeLessThanOrEqual(
        HELLO_PACE_PER_TURN,
      );
    }
    expect(new Set(r.sent.map((s) => s.id)).size).toBe(20);
    expect(r.turns).toHaveLength(0);
  });

  it('a delta while states are queued reaches each socket after its state, each socket the same sequence as unpaced', () => {
    const r = rig();
    const clients = Array.from({ length: 10 }, (_, id) => ({ id, open: true }));
    for (const c of clients) r.pacer.enqueue(c, 'state@1');
    r.runTurn();
    r.delta(clients, 'delta@2');
    r.runTurn();
    r.delta(clients, 'delta@3');
    r.runTurn();
    r.runTurn();
    for (const c of clients)
      expect(r.sent.filter((s) => s.id === c.id).map((s) => s.m)).toEqual(['state@1', 'delta@2', 'delta@3']);
  });

  it('a socket that says hello and then resyncs gets both states in order; a closed one gets nothing', () => {
    const r = rig();
    const a = { id: 1, open: true };
    const b = { id: 2, open: true };
    r.pacer.enqueue(a, 'state@1');
    r.pacer.enqueue(a, 'state@1b');
    r.pacer.enqueue(b, 'state@1');
    b.open = false;
    r.runTurn();
    expect(r.sent.map((s) => [s.id, s.m])).toEqual([
      [1, 'state@1'],
      [1, 'state@1b'],
    ]);
    expect(r.pacer.waiting(b)).toBe(false);
  });
});
