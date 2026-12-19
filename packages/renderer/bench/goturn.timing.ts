/**
 * bench:goturn's GO timing (goturn.page.ts; review finding perf-claim-go-latency-unmeasured). A GO as the asset worker
 * runs it: each picture-effect turn (`pictureEffectWarmers`, apps/output asset.worker.ts `slidePass`, lane label
 * 'picture-effects') and then the draw turn, each in a lane turn of its own, after a yield to the lane scheduler
 * (lanes.ts posts every granted slice as a task of its own). The draft's one-turn GO is the same with no warm turn.
 * Reported per GO: the longest task (what design/27 §13's 50 ms step bounds), the draw turn alone, the longest warm
 * turn, and `sent`: the wall time from the GO to the draw turn's end (the picture taken and sent), every yield
 * between the turns included. The bench runs one GO at a time, so a yield here is the scheduler's own task hop, never
 * another job's slice: on a busy worker the picture comes later by those slices.
 */

export type GoTiming = { longest: number; draw: number; longestTurn: number; turns: number; sent: number };

export async function runGo(go: {
  turns: readonly (() => void)[];
  draw: () => void;
  post: (fn: () => void) => void;
  now: () => number;
}): Promise<GoTiming> {
  const hop = () => new Promise<void>((resolve) => go.post(resolve));
  const t0 = go.now();
  let longestTurn = 0;
  for (const turn of go.turns) {
    await hop();
    const a = go.now();
    turn();
    longestTurn = Math.max(longestTurn, go.now() - a);
  }
  await hop();
  const a = go.now();
  go.draw();
  const draw = go.now() - a;
  return {
    longest: Math.max(longestTurn, draw),
    draw,
    longestTurn,
    turns: go.turns.length,
    sent: go.now() - t0,
  };
}

/** A task poster without timer clamping, as apps/output lanes.ts `defaultPost`: a message on a channel of its own. */
export function messagePost(): (fn: () => void) => void {
  const ch = new MessageChannel();
  const queue: (() => void)[] = [];
  ch.port1.onmessage = () => queue.shift()?.();
  return (fn) => {
    queue.push(fn);
    ch.port2.postMessage(0);
  };
}
