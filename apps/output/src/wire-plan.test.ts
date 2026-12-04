import { Supervisor, type SupervisorClock, type WorkerLike } from '@ordo/client';
import { describe, expect, it } from 'vitest';
import { shouldRestart } from './picture-gate.ts';
import { ASSET_REVIVE_MS, onGaveUp, planWire } from './wire-plan.ts';

describe('planWire (guidance 61 T1)', () => {
  it('an asset restart remakes only the two asset channels', () => {
    expect(planWire(new Set(['asset']))).toEqual(['ar', 'la']);
  });

  it('a render restart keeps link<->asset, a link restart keeps asset<->render', () => {
    expect(planWire(new Set(['render']))).toEqual(['ar', 'lr']);
    expect(planWire(new Set(['link']))).toEqual(['lr', 'la']);
  });

  it('two restarts in one turn take the union; startup remakes all three', () => {
    expect(planWire(new Set(['asset', 'link']))).toEqual(['ar', 'lr', 'la']);
    expect(planWire(new Set(['asset', 'render']))).toEqual(['ar', 'lr', 'la']);
    expect(planWire('all')).toEqual(['ar', 'lr', 'la']);
    expect(planWire(new Set())).toEqual([]);
  });
});

describe('onGaveUp (guidance 61 step 5, T6)', () => {
  function rig() {
    const logs: string[] = [];
    const fatal: string[] = [];
    const revived: string[] = [];
    const timers: { ms: number; fn: () => void }[] = [];
    const d = {
      log: (l: string) => logs.push(l),
      fatal: (n: string) => fatal.push(n),
      revive: (n: string) => revived.push(n),
      after: (ms: number, fn: () => void) => timers.push({ ms, fn }),
    };
    return { logs, fatal, revived, timers, d };
  }

  it('the asset worker is not fatal: pictures off, one revive a minute later', () => {
    const r = rig();
    onGaveUp('asset', 'crash', r.d);
    expect(r.fatal).toEqual([]);
    expect(r.logs.join('\n')).toMatch(/pictures and prepared slides are off/);
    expect(r.timers.map((t) => t.ms)).toEqual([ASSET_REVIVE_MS]);
    expect(ASSET_REVIVE_MS).toBe(60_000);
    expect(r.revived).toEqual([]);
    r.timers[0]!.fn();
    expect(r.revived).toEqual(['asset']);
  });

  it('the render and link workers are fatal and never revived by themselves', () => {
    for (const n of ['render', 'link'] as const) {
      const r = rig();
      onGaveUp(n, 'crash', r.d);
      expect(r.fatal).toEqual([n]);
      expect(r.timers).toEqual([]);
    }
  });
});

describe('two restart sources, one generation step (guidance 61 T5)', () => {
  it('a watchdog request about the generation the Supervisor already replaced spends no budget', () => {
    let now = 0;
    const checks: (() => void)[] = [];
    const clock: SupervisorClock = {
      now: () => now,
      setInterval: (fn) => checks.push(fn),
      clearInterval: () => undefined,
    };
    const worker = (): WorkerLike => ({
      postMessage: () => undefined,
      terminate: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    });
    const sup = new Supervisor(clock);
    const gens: number[] = [];
    sup.add({ name: 'asset', deadAfterMs: 5000, create: worker, start: (_w, gen) => gens.push(gen) });
    // a 10 s stall: the Supervisor's own heartbeat check restarts the worker first (generation 1) ...
    for (let t = 0; t < 5300; t += 250) {
      now += 250;
      for (const f of checks) f();
    }
    expect(gens).toEqual([0, 1]);
    // ... then the link's queued request about generation 0 arrives: the host's guard drops it
    const current = sup.stats().find((s) => s.name === 'asset')!.generation;
    if (shouldRestart(0, current)) sup.restart('asset', 'the asset worker stalled');
    expect(gens).toEqual([0, 1]);
    expect(sup.stats().find((s) => s.name === 'asset')!.restarts).toBe(1);
    // a request about the running generation acts
    if (shouldRestart(1, current)) sup.restart('asset', 'the asset worker stalled');
    expect(gens).toEqual([0, 1, 2]);
  });
});
