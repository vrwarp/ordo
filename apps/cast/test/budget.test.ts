import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { Budget, bytesOf, type Hold, SHARES, type Share } from '../src/budget.ts';

const MB = 1024 * 1024;
const NAMES = Object.keys(SHARES) as Share[];
const FRAME = bytesOf(1920, 1080);

describe("the TV's memory", () => {
  it('is 96 MB, and holds the screen, the slide that is up and the next one', () => {
    expect(NAMES.reduce((n, s) => n + SHARES[s], 0)).toBe(96 * MB);
    const b = new Budget();
    for (let i = 0; i < 3; i++) expect(b.ask('slides', FRAME)).toBeDefined();
    expect(b.ask('slides', FRAME)).toBeUndefined();
    expect(b.used()).toBe(3 * FRAME);
  });

  it('lets go of what is spare first, the oldest first, and never in vain', () => {
    const b = new Budget();
    const gone: string[] = [];
    b.ask('photos', 8 * MB, () => gone.push('a'));
    b.ask('photos', 8 * MB, () => gone.push('b'));
    const kept = b.ask('photos', 8 * MB)!;
    // Not even both would be enough.
    expect(b.ask('photos', 17 * MB)).toBeUndefined();
    expect(gone).toEqual([]);
    expect(b.ask('photos', 5 * MB)).toBeDefined();
    expect(gone).toEqual(['a']);
    // Another share has nothing to do with it.
    expect(b.ask('slides', 24 * MB)).toBeDefined();
    expect(gone).toEqual(['a']);
    kept.close();
    kept.close();
    expect(b.used('photos')).toBe(13 * MB);
  });

  it('keeps what was spare and is needed now', () => {
    const b = new Budget();
    let gone = false;
    const next = b.ask('slides', FRAME, () => {
      gone = true;
    })!;
    next.keep();
    b.ask('slides', FRAME);
    b.ask('slides', FRAME);
    expect(b.ask('slides', FRAME)).toBeUndefined();
    expect(gone).toBe(false);
    next.close();
    expect(b.ask('slides', FRAME)).toBeDefined();
  });

  it('may let go of a whole slide by one of its pictures', () => {
    const b = new Budget();
    const holds: Hold[] = [];
    let times = 0;
    const all = () => {
      times++;
      for (const h of holds) h.close();
    };
    for (let i = 0; i < 4; i++) holds.push(b.ask('pieces', 6 * MB, all)!);
    expect(b.ask('pieces', 20 * MB)).toBeDefined();
    expect(times).toBe(1);
    expect(b.used('pieces')).toBe(20 * MB);
  });

  it('makes a picture smaller where there is no room, and none below the least', () => {
    const b = new Budget();
    b.ask('pieces', 20 * MB);
    const p = b.picture('pieces', 1920, 1080, { least: 0.3 })!;
    expect(p.w).toBeLessThan(1920);
    expect(p.w / p.h).toBeCloseTo(16 / 9, 1);
    expect(p.hold.bytes).toBe(bytesOf(p.w, p.h));
    expect(b.used('pieces')).toBeLessThanOrEqual(24 * MB);
    expect(b.picture('pieces', 1920, 1080, { least: 0.3 })).toBeUndefined();
    expect(b.picture('slides', 1920, 1080)).toMatchObject({ w: 1920, h: 1080 });
    expect(b.picture('slides', 1920, 1080, { most: 2 * MB })).toBeUndefined();
  });

  it('is never over, in any order of asking, giving back and letting go', () => {
    const size = fc.integer({ min: 0, max: 4000 });
    const step = fc.oneof(
      fc.record({
        t: fc.constant('ask' as const),
        share: fc.constantFrom(...NAMES),
        w: size,
        h: size,
        spare: fc.boolean(),
      }),
      fc.record({
        t: fc.constant('picture' as const),
        share: fc.constantFrom(...NAMES),
        w: size,
        h: size,
        spare: fc.boolean(),
        least: fc.double({ min: 0, max: 1, noNaN: true }),
      }),
      fc.record({ t: fc.constant('close' as const), at: fc.nat() }),
    );
    fc.assert(
      fc.property(fc.array(step, { maxLength: 80 }), (steps) => {
        const b = new Budget();
        // What a page really holds: every picture that was made and not closed.
        const real = new Map<number, { share: Share; bytes: number; hold: Hold }>();
        let n = 0;
        const sum = (s?: Share) =>
          [...real.values()].reduce((k, x) => k + (!s || x.share === s ? x.bytes : 0), 0);
        const check = () => {
          for (const s of NAMES) {
            expect(b.used(s)).toBe(sum(s));
            expect(sum(s)).toBeLessThanOrEqual(SHARES[s]);
          }
          expect(sum()).toBeLessThanOrEqual(96 * MB);
        };
        for (const s of steps) {
          if (s.t === 'close') {
            const id = [...real.keys()][s.at % Math.max(1, real.size)];
            if (id !== undefined) {
              const was = real.get(id)!;
              was.hold.close();
              was.hold.close();
              real.delete(id);
            }
          } else {
            const id = n++;
            let gone = false;
            const letGo = () => {
              expect(gone).toBe(false);
              gone = true;
              real.delete(id);
            };
            const spare = s.spare ? { letGo } : {};
            const got =
              s.t === 'ask'
                ? b.ask(s.share, bytesOf(s.w, s.h), spare.letGo)
                : b.picture(s.share, s.w, s.h, { least: s.least, ...spare })?.hold;
            if (got) real.set(id, { share: s.share, bytes: got.bytes, hold: got });
          }
          check();
        }
      }),
      { numRuns: 300 },
    );
  });
});
