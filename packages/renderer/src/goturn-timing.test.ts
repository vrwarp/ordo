import { describe, expect, it } from 'vitest';
import { runGo } from '../bench/goturn.timing.ts';

/**
 * bench:goturn's GO timing (review finding perf-claim-go-latency-unmeasured): a GO run as the asset worker runs it,
 * each picture-effect turn and the draw turn in a lane turn of its own (each after a yield to the lane scheduler),
 * reports its longest task AND the time from the GO to the picture sent (the draw turn's end): the warm turns, the
 * draw turn and every yield between them. A fake clock and a fake poster make the sums exact.
 */
describe('bench:goturn runGo: GO-to-sent wall time', () => {
  function fake() {
    let t = 0;
    const queue: (() => void)[] = [];
    const post = (fn: () => void) => {
      queue.push(fn);
    };
    // Each yield costs 2 ms of wall time (the scheduler's task hop), then the task runs.
    const flush = async () => {
      for (let idle = 0; idle < 3; ) {
        const fn = queue.shift();
        if (fn) {
          idle = 0;
          t += 2;
          fn();
        } else idle++;
        await new Promise((r) => setTimeout(r, 0));
      }
    };
    const spend = (ms: number) => () => {
      t += ms;
    };
    return { now: () => t, post, flush, spend };
  }

  it('one turn (the draft): sent is one yield plus the draw turn', async () => {
    const f = fake();
    const p = runGo({ turns: [], draw: f.spend(80), post: f.post, now: f.now });
    await f.flush();
    const r = await p;
    expect(r).toEqual({ longest: 80, draw: 80, longestTurn: 0, turns: 0, sent: 82 });
  });

  it('stepped: sent counts every warm turn, the draw turn and the yields between them', async () => {
    const f = fake();
    const p = runGo({
      turns: [f.spend(30), f.spend(10), f.spend(20)],
      draw: f.spend(40),
      post: f.post,
      now: f.now,
    });
    await f.flush();
    const r = await p;
    expect(r).toEqual({ longest: 40, draw: 40, longestTurn: 30, turns: 3, sent: 30 + 10 + 20 + 40 + 4 * 2 });
  });
});
