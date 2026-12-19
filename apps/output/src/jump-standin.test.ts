import { describe, expect, it } from 'vitest';
import { REFRESH_FADE_MS } from './late.ts';
import { JUMP_STANDIN_ON, jumpFullCopy, jumpStandIn } from './jump-standin.ts';
import { outputSwitches } from './switches.ts';

/*
 * d/svc item 4b (0.16.0 SS, `JUMP_STANDIN_ON`): a GO to a cue that is neither armed nor warmed (a jump: the live
 * job of a cold slide) sends a text-and-colours stand-in first, then its full copy as a refresh that fades in over
 * it (design/14 "Late units"). Off, or `?jump=whole`: the live job draws once, whole (0.15.0).
 */
const base = { kind: 'slide' as const, refresh: false, composite: false, fallback: false };

describe('jump stand-in (JUMP_STANDIN_ON)', () => {
  it('is on in this build', () => {
    expect(JUMP_STANDIN_ON).toBe(true);
  });

  it('a cold live slide job sends a stand-in first; with the switch off, ?jump=whole, warm or not live, it does not', () => {
    expect(jumpStandIn({ ...base, role: 'live', cold: true }, {}, true)).toBe(true);
    expect(jumpStandIn({ ...base, role: 'live', cold: true }, {}, false)).toBe(false);
    expect(jumpStandIn({ ...base, role: 'live', cold: true }, { jump: 'whole' }, true)).toBe(false);
    expect(jumpStandIn({ ...base, role: 'live', cold: false }, {}, true)).toBe(false);
    expect(jumpStandIn({ ...base, role: 'armed', cold: true }, {}, true)).toBe(false);
    expect(jumpStandIn({ ...base, role: undefined, cold: true }, {}, true)).toBe(false);
    expect(jumpStandIn({ ...base, role: 'late', cold: true }, {}, true)).toBe(false);
    // A re-draw, a composite or a B1 fallback is drawn as it is.
    expect(jumpStandIn({ ...base, role: 'live', cold: true, refresh: true }, {}, true)).toBe(false);
    expect(jumpStandIn({ ...base, role: 'live', cold: true, composite: true }, {}, true)).toBe(false);
    expect(jumpStandIn({ ...base, role: 'live', cold: true, fallback: true }, {}, true)).toBe(false);
    expect(jumpStandIn({ ...base, kind: 'image', role: 'live', cold: true }, {}, true)).toBe(false);
  });

  it('the full copy after a stand-in is a refresh that fades in (the late parts fade)', () => {
    const job = { key: 'k', refresh: undefined as boolean | undefined };
    expect(jumpFullCopy(job)).toEqual({ key: 'k', refresh: true, refreshFadeMs: REFRESH_FADE_MS });
    // The job itself is not changed (its late job and its key bookkeeping read it).
    expect(job.refresh).toBeUndefined();
  });

  it('?jump=whole is carried to the asset worker; any other value is refused and named', () => {
    const q = (s: string) => new URLSearchParams(s);
    expect(outputSwitches(q('jump=whole'), false).drawing).toEqual({ jump: 'whole' });
    const bad = outputSwitches(q('jump=split'), false);
    expect(bad.drawing).toEqual({});
    expect(bad.refusedValues).toEqual(['jump=split']);
  });
});
