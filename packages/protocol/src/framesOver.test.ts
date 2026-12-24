import { describe, expect, it } from 'vitest';
import { OutputHealth } from './index.ts';

/*
 * d/svc item 7 (0.16.0 SS, W46): an output's health may say how many frames past their time budget it dropped and the
 * cue the last one was on (`framesOver`, `framesOverCue`, both optional: an older output sends neither, an older hub's
 * parse strips them, ADR 0006).
 */
const base = { presented: 1, missed: 0, longTasks: 0, cache: { ready: 1, total: 1 } };

describe('OutputHealth framesOver (W46)', () => {
  it('parses with and without the two fields', () => {
    expect(OutputHealth.parse({ ...base, framesOver: 2, framesOverCue: 11 })).toMatchObject({
      framesOver: 2,
      framesOverCue: 11,
    });
    const without = OutputHealth.parse(base);
    expect(without.framesOver).toBeUndefined();
    expect(without.framesOverCue).toBeUndefined();
  });

  it('refuses values out of range', () => {
    for (const bad of [
      { framesOver: -1 },
      { framesOver: 1.5 },
      { framesOverCue: -1 },
      { framesOverCue: 2e6 },
      { framesOver: 'many' },
    ])
      expect(OutputHealth.safeParse({ ...base, ...bad }).success, JSON.stringify(bad)).toBe(false);
  });
});
