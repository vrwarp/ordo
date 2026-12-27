import type { GeneratedSpec } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { MotionSlots, type MotionWant } from './motion-slots.ts';

const spec = (field: string): GeneratedSpec => ({
  v: 1,
  field,
  colors: ['#101820', '#203040', '#ffffff'],
  energy: 0.5,
  sun: 0.5,
  x: 0,
  seed: 1,
});
const want = (k: string, at = 0, fadeMs = 500): MotionWant => ({ key: `bg|${k}`, spec: spec(k), at, fadeMs });
/** An ordinary picture, or no background at all. */
const plain = (at: number, fadeMs = 500): MotionWant => ({ key: 'bg|photo', at, fadeMs });

describe('the slots of the generated backgrounds', () => {
  it('holds the next one on its first picture and starts it at the GO, in the same slot', () => {
    const s = new MotionSlots();
    s.assign(want('a', 1000), want('b'), 1000, 0);
    const [a, b] = s.list();
    expect(a).toMatchObject({ spec: { field: 'a' }, at: 1000 });
    expect(b).toMatchObject({ spec: { field: 'b' } });
    expect(b).not.toHaveProperty('at');
    s.assign(want('b', 9000), undefined, 9000, 0);
    const now = s.list();
    expect(now[0]).toMatchObject({ slot: b!.slot, gen: b!.gen, at: 9000 });
    // The one that left moves on, on its own time, until its fade ends.
    expect(now[1]).toMatchObject({ slot: a!.slot, gen: a!.gen, at: 1000 });
  });

  it('says when a fading one frees its slot, and frees it then', () => {
    const s = new MotionSlots();
    s.assign(want('a', 1000), undefined, 1000, 0);
    expect(s.assign(plain(5000), undefined, 5000, 0)).toBe(5600);
    expect(s.list()).toHaveLength(1);
    expect(s.assign(plain(5000), undefined, 5601, 0)).toBeUndefined();
    expect(s.list()).toEqual([]);
  });

  it('keeps the live one where it is when the same background goes on over the next cue', () => {
    const s = new MotionSlots();
    s.assign(want('a', 1000), want('a'), 1000, 0);
    expect(s.list()).toHaveLength(1);
    const first = s.list()[0]!;
    s.assign(want('a', 1000), want('a'), 60_000, 0);
    expect(s.list()).toEqual([first]);
  });

  it('gives a picture with no start of its own the moment it was first shown', () => {
    const s = new MotionSlots();
    s.assign(want('a', 0), undefined, 7000, 0);
    s.assign(want('a', 0), undefined, 9000, 0);
    expect(s.list()[0]!.at).toBe(7000);
  });

  it('goes back to the first picture when the one that left is armed again, once its fade is over', () => {
    const s = new MotionSlots();
    s.assign(want('a', 1000), want('b'), 1000, 0);
    s.assign(want('b', 5000), want('a'), 5000, 0);
    expect(s.list().find((x) => x.spec!.field === 'a')).toHaveProperty('at', 1000);
    s.assign(want('b', 5000), want('a'), 5700, 0);
    expect(s.list().find((x) => x.spec!.field === 'a')).not.toHaveProperty('at');
  });

  it('always has a slot for the live one: the armed one keeps its own, a fading one gives way', () => {
    const s = new MotionSlots();
    // Three quick GOs, each before the last fade ends.
    s.assign(want('a', 1000, 5000), want('b'), 1000, 0);
    s.assign(want('b', 1100, 5000), want('c'), 1100, 0);
    s.assign(want('c', 1200, 5000), want('d'), 1200, 0);
    expect(s.find('bg|d')).toBeUndefined();
    s.assign(want('d', 1300, 5000), undefined, 1300, 0);
    expect(s.find('bg|d')).toMatchObject({ at: 1300 });
    expect(s.list()[0]!.spec!.field).toBe('d');
    expect(new Set(s.list().map((x) => x.slot)).size).toBe(3);
  });

  it('never uses a slot generation twice, nor one of the link worker before it', () => {
    const seen = new Set<number>();
    for (const linkGen of [0, 1]) {
      const s = new MotionSlots();
      for (let i = 0; i < 20; i++) {
        s.assign(want(`k${i % 5}`, 1000 * i, 0), undefined, 1000 * i, linkGen);
        const l = s.list()[0]!;
        expect(l.spec!.field).toBe(`k${i % 5}`);
        expect(seen.has(l.gen)).toBe(false);
        seen.add(l.gen);
      }
    }
    expect(Math.min(...seen)).toBeGreaterThanOrEqual(0);
  });

  it('updates swell level in place on the live slot without restarting time or changing generation', () => {
    const s = new MotionSlots();
    const swellSpec: GeneratedSpec = { ...spec('a'), swell: true };
    s.assign({ key: 'bg|a', spec: swellSpec, at: 1000, fadeMs: 500, level: 0.32 }, undefined, 1000, 0);
    const first = s.list()[0]!;
    expect(first.level).toBe(0.32);
    // Advancing from Verse to Chorus on the same background keeps slot, gen, and start time.
    s.assign({ key: 'bg|a', spec: swellSpec, at: 1000, fadeMs: 500, level: 0.78 }, undefined, 5000, 0);
    const second = s.list()[0]!;
    expect(second).toMatchObject({ slot: first.slot, gen: first.gen, at: 1000, level: 0.78 });
  });
});
