import { type GeneratedSpec, GeneratedSpec as SpecSchema } from '@ordo/domain';
import { PALETTE_GROUPS } from '@ordo/renderer/motion/palettes.ts';
import { motionScene } from '@ordo/renderer/motion/spec.ts';
import { describe, expect, it } from 'vitest';
import { CHANCE, groupOf, propose, type Round, type Vote } from '../src/lib/explore.ts';
import { sameRecipe } from '../src/lib/generated.ts';
import { families, type OptionLayer, shows, surprise } from '../src/lib/mixer.ts';

/*
 * What the finder shows next (lib/explore.ts): five good recipes, never one twice, and closer to what was liked. The
 * people in here answer by one rule each; how well it learns from others is measured in design/32 "Finding one".
 */

const OVER = ['shade', 'shape', 'dust', 'symbol'] as const;
const LARGE = ['light', ...OVER] as const;
const over = (spec: GeneratedSpec) => OVER.filter((l) => shows(spec, l));

/** Numbers from 0 to 1, the same each run. */
function numbers(seed: number): () => number {
  let a = Math.imul(seed, 2654435761);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The hub keeps it as it is, and the screens know every option. */
function good(spec: GeneratedSpec): void {
  const parsed = SpecSchema.safeParse(JSON.parse(JSON.stringify(spec)));
  expect(parsed.success && sameRecipe(parsed.data, spec), JSON.stringify(spec)).toBe(true);
  expect(motionScene(spec), JSON.stringify(spec)).toBeDefined();
}

type Says = (spec: GeneratedSpec) => Vote | undefined;
/** The sets somebody sees who answers every picture by `says`. */
function search(seed: number, sets: number, says: Says): Round[] {
  const rounds: Round[] = [];
  for (let k = 0; k < sets; k++)
    rounds.push(
      propose(rounds, 5, numbers(seed * 100 + k)).map((spec) => {
        const vote = says(spec);
        return vote ? { spec, vote } : { spec };
      }),
    );
  return rounds;
}
/** Somebody who answers by the toss of a coin, and not always. */
function coin(seed: number): Says {
  const random = numbers(seed + 5000);
  return () => (['like', 'skip', undefined] as const)[Math.floor(random() * 3)];
}
/** Of so many people, each with a rule of their own: the share of the pictures the rule is about, from the fourth set on. */
function share(people: number, rule: (i: number) => { isSo: (spec: GeneratedSpec) => boolean; says: Says }) {
  let so = 0;
  for (let i = 0; i < people; i++) {
    const { isSo, says } = rule(i);
    const later = search(i + 1, 6, says)
      .slice(3)
      .flat();
    so += later.filter((p) => isSo(p.spec)).length / later.length;
  }
  return so / people;
}

describe('the pictures of a set', () => {
  it('are good recipes, none twice and none crowded, whatever was answered', () => {
    let relatives = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const rounds = search(seed, 8, coin(seed));
      const all = rounds.flat().map((p) => p.spec);
      expect(all).toHaveLength(40);
      for (const spec of all) good(spec);
      expect(new Set(all.map((s) => JSON.stringify(s))).size).toBe(40);
      // To a person it is the same picture with all large parts and the kind of colours the same.
      expect(new Set(all.map((s) => [groupOf(s.colors), ...LARGE.map((l) => shows(s, l))].join())).size).toBe(
        40,
      );
      rounds.slice(1).forEach((round, k) => {
        const liked = rounds
          .slice(Math.max(0, k - 1), k + 1)
          .flatMap((r) => r.filter((p) => p.vote === 'like'));
        const parents = Math.min(3, liked.length);
        relatives += parents;
        // A new picture has large parts nobody has seen yet, and not too many.
        const before = rounds.slice(0, k + 1).flat();
        for (const p of round.slice(parents, 4)) {
          expect(over(p.spec).length).toBeLessThanOrEqual(2);
          for (const l of LARGE)
            if (shows(p.spec, l))
              expect(before.filter((b) => shows(b.spec, l) === shows(p.spec, l))).toHaveLength(0);
        }
        const grounds = round.slice(0, 4).flatMap((p) => (p.spec.field === 'haze' ? [] : [p.spec.field]));
        for (const g of grounds) expect(grounds.filter((x) => x === g).length).toBeLessThanOrEqual(2);
      });
    }
    expect(relatives).toBeGreaterThan(400);
  });

  it('are the same for the same answers and luck', () => {
    const rounds = search(7, 5, coin(7));
    expect(search(7, 5, coin(7))).toEqual(rounds);
    expect(propose(rounds, 5, numbers(1))).not.toEqual(propose(rounds, 5, numbers(2)));
  });

  it('are as many as were asked for, also where luck always says the same', () => {
    const later = search(3, 3, coin(3));
    for (const rounds of [[], later])
      for (const count of [0, 1, 5, 8]) {
        expect(propose(rounds, count, numbers(4))).toHaveLength(count);
        for (const always of [0, 0.5, 1 - 1e-9]) {
          let left = 100_000;
          const stuck = () => {
            // A loop without an end would stop the whole run, not only this test.
            if (!left--) throw new Error('it does not end');
            return always;
          };
          const set = propose(rounds, count, stuck);
          expect(set).toHaveLength(count);
          for (const spec of set) good(spec);
        }
      }
  });

  it('go from a light alone to a full picture in the first set, each unlike the others', () => {
    let groups = 0;
    for (let seed = 1; seed <= 100; seed++) {
      const set = propose([], 5, numbers(seed));
      expect(set.slice(0, 4).map(over)).toEqual([[], ['shade'], ['dust'], ['shape']]);
      expect(set.slice(0, 4).some((s) => s.mirror)).toBe(false);
      expect(over(set[4]!).length).toBeLessThanOrEqual(2);
      groups += new Set(set.map((s) => groupOf(s.colors))).size;
    }
    // Five by chance have colours of 3.6 of the six groups; measured 4.8.
    expect(groups / 100).toBeGreaterThan(4.3);
  });
});

describe('the answers', () => {
  it('bring more of a kind of light that is liked', () => {
    const kinds = families('light').map(([, list]) => new Set(list.map(([key]) => key)));
    // By chance it is one of eight; measured .86.
    expect(kinds).toHaveLength(8);
    const liked = share(48, (i) => {
      const isSo = (s: GeneratedSpec) => kinds[i % 8]!.has(s.light!);
      return { isSo, says: (s) => (isSo(s) ? 'like' : 'skip') };
    });
    expect(liked).toBeGreaterThan(3 / 8);
  });

  it('bring less of the colours that are refused', () => {
    // By chance it is one of six; measured under .01.
    expect(PALETTE_GROUPS).toHaveLength(6);
    const refused = share(48, (i) => {
      const isSo = (s: GeneratedSpec) => groupOf(s.colors) === PALETTE_GROUPS[i % 6]![0];
      return { isSo, says: (s) => (isSo(s) ? 'skip' : 'like') };
    });
    expect(refused).toBeLessThan(0.05);
  });

  it('take a skip for no verdict: what is only skipped goes on coming', () => {
    // Surprise me has particles in .65 of its pictures; measured .60.
    const isSo = (s: GeneratedSpec) => Boolean(s.dust);
    const skipped = share(20, () => ({ isSo, says: (s) => (isSo(s) ? 'skip' : undefined) }));
    expect(skipped).toBeGreaterThan(CHANCE.dust / 2);
  });

  it('bring a relative of each picture just liked, of the newest first', () => {
    let kept = 0;
    let all = 0;
    for (let seed = 1; seed <= 40; seed++) {
      let n = 0;
      const [first] = search(seed, 1, () => (n++ % 2 ? 'like' : undefined));
      const parents = [first![3]!.spec, first![1]!.spec];
      const set = propose([first!], 5, numbers(seed + 900));
      parents.forEach((parent, i) => {
        const parts = LARGE.filter((l) => shows(parent, l));
        all += parts.length + 1;
        kept += parts.filter((l) => shows(set[i]!, l) === shows(parent, l)).length;
        kept += Number(set[i]!.colors.join() === parent.colors.join());
      });
    }
    // Four parts of five are to stay, but a relative too like its parent is passed over; measured .63.
    expect(kept / all).toBeGreaterThan(0.5);
  });

  it('do not pull the last picture of a set: it is from outside', () => {
    const [liked] = families('light').map(([, list]) => new Set(list.map(([key]) => key)));
    const isLiked = (s: GeneratedSpec) => liked!.has(s.light!);
    let sets = 0;
    let far = 0;
    let last = 0;
    let others = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const rounds = search(seed, 6, (s) => (isLiked(s) ? 'like' : 'skip'));
      rounds.slice(1).forEach((round, k) => {
        const set = round.map((p) => p.spec);
        const outside = set.pop()!;
        const before = [...rounds.slice(0, k + 1).flatMap((r) => r.map((p) => p.spec)), ...set];
        sets++;
        if (!LARGE.some((l) => shows(outside, l) && before.some((s) => shows(s, l) === shows(outside, l))))
          far++;
        if (isLiked(outside)) last++;
        others += set.filter(isLiked).length / 4;
        expect(set.filter((s) => groupOf(s.colors) === groupOf(outside.colors)).length).toBeLessThan(2);
      });
    }
    // Measured .83 with nothing large seen before.
    expect(far / sets).toBeGreaterThan(0.7);
    // Measured .12 with a light that is liked, as chance has it, and .94 of the other four.
    expect(last / sets).toBeLessThan(0.25);
    expect(others / sets).toBeGreaterThan(0.8);
  });

  it('do no harm on a recipe this version does not know, or on colours of one’s own', () => {
    const colors: GeneratedSpec['colors'] = ['#101020', '#405060', '#f0f0e0'];
    const spec = surprise(numbers(1));
    const later: GeneratedSpec = { ...spec, light: 'from-a-later-version' };
    for (let seed = 1; seed <= 20; seed++) {
      const rounds: Round[] = [
        [],
        [{ spec: { ...spec, colors }, vote: 'like' }],
        [{ spec: later, vote: 'like' }, { spec: { ...later, colors }, vote: 'skip' }, { spec }],
      ];
      const set = propose(rounds, 5, numbers(seed));
      expect(set).toHaveLength(5);
      for (const s of set) good(s);
    }
  });
});

it('knows how often Surprise me takes each layer', () => {
  const random = numbers(5);
  const many = Array.from({ length: 20_000 }, () => surprise(random));
  for (const layer of Object.keys(CHANCE) as OptionLayer[]) {
    const often = many.filter((s) => shows(s, layer)).length / many.length;
    expect(Math.abs(often - CHANCE[layer]), `${layer}: ${often}`).toBeLessThan(0.03);
  }
});
