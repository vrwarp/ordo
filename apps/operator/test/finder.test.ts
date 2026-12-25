import type { GeneratedSpec } from '@ordo/domain';
import { oklab } from '@ordo/renderer/motion/oklab.ts';
import { PALETTE } from '@ordo/renderer/motion/palettes.ts';
import { motionScene } from '@ordo/renderer/motion/spec.ts';
import { describe, expect, it } from 'vitest';
import type { Vote } from '../src/lib/explore.ts';
import {
  ahead,
  answer,
  because,
  begin,
  choose,
  finish,
  goOn,
  type Kept,
  LIKED,
  likedWhen,
  look,
  NEWEST,
  nextSet,
  readLiked,
  readSearch,
  recipeKey,
  replace,
  type Search,
  setOf,
  writeLiked,
  writeSearch,
} from '../src/lib/finder.ts';
import { NEW_MIX, shows, withOption } from '../src/lib/mixer.ts';
import { hasTheme, THEMES, type Theme } from '../src/lib/themes.ts';

/* The rules of the finder's dialog (lib/finder.ts). What the pictures are is lib/explore.ts and its test. */

/** The place in the set of the picture shown large, or -1. */
const place = (s: Search) => setOf(s).findIndex((p) => recipeKey(p.spec) === recipeKey(s.at));
const votes = (s: Search) => setOf(s).map((p) => p.vote);
const answers = (s: Search, ...all: Vote[]) => all.reduce(answer, s);
const everyKey = (s: Search) => s.rounds.flat().map((p) => recipeKey(p.spec));

describe('a search', () => {
  it('begins with five pictures, the same for the same seed whatever was liked before', () => {
    const s = begin([], 1);
    expect(setOf(s)).toHaveLength(5);
    expect(place(s)).toBe(0);
    expect(votes(s).some(Boolean)).toBe(false);
    expect(begin([], 1)).toEqual(s);
    expect(begin([NEW_MIX], 1)).toEqual({ ...s, liked: [NEW_MIX] });
    expect(begin([], 2).at).not.toEqual(s.at);
  });

  it('goes on to the next picture without an answer, and after the fifth to the next set', () => {
    let s = answers(begin([], 1), 'like', 'skip');
    expect(votes(s)).toEqual(['like', 'skip', undefined, undefined, undefined]);
    expect(place(s)).toBe(2);
    // Out of turn: on from there, then round to the ones left open.
    s = answer(look(s, setOf(s)[3]!.spec), 'like');
    expect(place(s)).toBe(4);
    s = answer(s, 'skip');
    expect(place(s)).toBe(2);
    // Another answer to one that has one takes its place.
    s = answer(look(s, setOf(s)[0]!.spec), 'skip');
    expect(votes(s)).toEqual(['skip', 'skip', undefined, 'like', 'skip']);
    expect(place(s)).toBe(2);
    s = answer(s, 'like');
    expect(s.rounds.map((r) => r.map((p) => p.vote))).toEqual([
      ['skip', 'skip', 'like', 'like', 'skip'],
      [undefined, undefined, undefined, undefined, undefined],
    ]);
    expect(place(s)).toBe(0);
  });

  it('goes to the next set at any time, and other answers bring another one', () => {
    const s = answer(begin([], 1), 'like');
    const next = nextSet(s);
    expect(next.rounds).toHaveLength(2);
    expect(next.rounds[0]).toEqual(s.rounds[0]);
    expect(place(next)).toBe(0);
    expect(nextSet(s)).toEqual(next);
    expect(nextSet(answer(begin([], 1), 'skip')).rounds[1]).not.toEqual(next.rounds[1]);
  });

  it('keeps what is liked, the newest first, until it is skipped', () => {
    let s = answers(begin([NEW_MIX], 1), 'like', 'skip', 'like');
    const [first, , third] = setOf(s).map((p) => p.spec);
    expect(s.liked).toEqual([third, first, NEW_MIX]);
    s = answer(look(s, first!), 'like');
    expect(s.liked).toEqual([first, third, NEW_MIX]);
    s = answer(look(s, third!), 'skip');
    expect(s.liked).toEqual([first, NEW_MIX]);
    s = { ...s, liked: [...s.liked, ...Array.from({ length: LIKED }, (_, seed) => ({ ...NEW_MIX, seed }))] };
    const oldest = s.liked[LIKED - 1];
    expect(s.liked).toContain(first);
    s = answer(s, 'like');
    expect(s.liked).toHaveLength(LIKED);
    expect(s.liked).toContain(first);
    expect(s.liked).not.toContain(oldest);
  });

  it('counts a liked one from before that is answered again as answered now', () => {
    const old = begin([], 999).at;
    const start = begin([old], 1);
    const s = answer(look(start, old), 'like');
    // It stands behind the five, which go on where they were.
    expect(setOf(s)).toEqual(setOf(start));
    expect(s.at).toEqual(start.at);
    expect(s.rounds[0]).toHaveLength(6);
    expect(s.rounds[0]![5]).toEqual({ spec: old, vote: 'like' });
    expect(s.liked).toEqual([old]);
    // The next set begins with a relative of it.
    expect(nextSet(s).at.light).toBe(old.light);
    expect(nextSet(start).at.light).not.toBe(old.light);

    // One of an earlier set leaves that set: it is one picture, answered once.
    let later = answers(begin([], 1), 'like', 'skip', 'skip', 'skip', 'skip');
    const [again] = later.liked;
    later = answer(look(later, again!), 'skip');
    expect(later.rounds.map((r) => r.length)).toEqual([4, 6]);
    expect(later.rounds[1]![5]).toEqual({ spec: again, vote: 'skip' });
    expect(place(later)).toBe(0);
  });

  it('knows the picture after the last answer beforehand, whichever answer it is', () => {
    let hits = 0;
    for (let seed = 0; seed < 10; seed++) {
      let s = begin([], seed);
      for (let i = 0; i < 4; i++) {
        expect(ahead(s)).toEqual([]);
        s = answer(s, i % 2 ? 'skip' : 'like');
      }
      const next = ahead(s);
      expect(new Set(next.map(recipeKey)).size).toBe(next.length);
      for (const vote of ['like', 'skip'] as const) expect(next).toContainEqual(answer(s, vote).at);
      // Also while another is looked at.
      expect(ahead(look(s, setOf(s)[0]!.spec))).toEqual(next);
      hits += next.length;
    }
    expect(hits).toBeGreaterThan(15);
  });

  it('puts another picture in the place of one this computer cannot draw', () => {
    const s = answers(begin([], 3), 'like', 'skip');
    const bad = s.at;
    const other = replace(s, bad);
    expect(everyKey(other)).toHaveLength(5);
    expect(everyKey(other)).not.toContain(recipeKey(bad));
    expect(place(other)).toBe(2);
    expect(votes(other)).toEqual(votes(s));
    expect(setOf(other).filter((_, i) => i !== 2)).toEqual(setOf(s).filter((_, i) => i !== 2));
    expect(motionScene(other.at)).toBeDefined();
    expect(replace(s, bad)).toEqual(other);
    // Refused again, and while another one is shown large.
    expect(replace(other, other.at).at).not.toEqual(other.at);
    const last = replace(s, setOf(s)[4]!.spec);
    expect(last.at).toEqual(s.at);
    expect(setOf(last)[4]!.spec).not.toEqual(other.at);
  });
});

/** The parts of a picture a sentence can name, by their name. */
const PART = {
  light: 'light',
  symbol: 'symbol',
  shadow: 'shade',
  pattern: 'shape',
  particles: 'dust',
} as const;
const named = (word: string) => PART[word as keyof typeof PART];
const apart = (a: GeneratedSpec, b: GeneratedSpec) => {
  const lab = [a, b].map((s) => [...oklab(s.colors[1]), ...oklab(s.colors[2])]);
  return Math.hypot(...lab[0]!.map((v, i) => v - lab[1]![i]!));
};

/** Whether a sentence is so, of the picture and of the ones liked before. */
function isTrue(said: string, spec: GeneratedSpec, liked: readonly GeneratedSpec[]): boolean {
  const both = (l: GeneratedSpec, word: string) =>
    shows(l, named(word)) !== undefined && shows(l, named(word)) === shows(spec, named(word));
  const shares = liked.some((l) => Object.keys(PART).some((word) => both(l, word)));
  if (said === 'Something different.') return !liked.length;
  if (said === 'Something new.')
    return liked.length > 0 && !shares && liked.every((l) => apart(l, spec) >= 0.1);
  if (said === 'Colours like those you liked, in a new picture.')
    return !shares && liked.some((l) => apart(l, spec) < 0.16);
  const [, parts, change] = /^The (.+) you liked, (.+)\.$/.exec(said) ?? [];
  if (!parts || !change) return false;
  return liked.some((l) => {
    if (!parts.split(' and ').every((w) => (w === 'colours' ? apart(l, spec) < 0.16 : both(l, w))))
      return false;
    if (/^in (new colours|a new picture)$/.test(change)) return apart(l, spec) >= 0.1;
    if (change === 'a little different')
      return Object.values(PART).every((part) => shows(l, part) === shows(spec, part));
    const [, how, word] = /^(with (?:another|other|an?|some)|without the) (\w+)$/.exec(change) ?? [];
    if (!how || !word) return false;
    const [was, is] = [shows(l, named(word)), shows(spec, named(word))];
    if (how === 'without the') return Boolean(was) && !is;
    return Boolean(is) && was !== is && Boolean(was) === how.endsWith('other');
  });
}

describe('a search about a theme', () => {
  const isAll = (s: Search, theme: Theme) => setOf(s).every((p) => hasTheme(p.spec, theme));

  it('has the theme in all five, from the beginning or from any step on, until another is chosen', () => {
    for (const theme of THEMES) expect(isAll(begin([], 3, { theme }), theme), theme).toBe(true);
    const some = answers(begin([], 1), 'like', 'skip');
    const water = choose(some, 'water');
    expect(isAll(water, 'water')).toBe(true);
    expect(place(water)).toBe(0);
    // The answers of before go on counting: they are there, and what was liked.
    expect(water.rounds[0]).toEqual(some.rounds[0]);
    expect(water.liked).toEqual(some.liked);
    // The next sets are about it too, however they come, and so is what takes the place of a refused one.
    const next = answers(water, 'like', 'skip', 'skip', 'skip', 'like');
    expect([next, nextSet(next), replace(next, setOf(next)[1]!.spec)].every((s) => isAll(s, 'water'))).toBe(
      true,
    );
    expect(choose(next, undefined).theme).toBeUndefined();
    expect(isAll(choose(next, 'cross'), 'cross')).toBe(true);
  });

  it('is kept with its song, and another song begins its own', () => {
    const here = store();
    const steps = [begin([], 1, { song: 'a', theme: 'water' })];
    steps.push(
      answer(steps[0]!, 'like'),
      choose(steps[0]!, 'fire'),
      choose(answer(steps[0]!, 'like'), 'cross'),
    );
    writeSearch(here, steps);
    const read = readSearch(here);
    expect(read.map((s) => [s.song, s.theme])).toEqual([
      ['a', 'water'],
      ['a', 'water'],
      ['a', 'fire'],
      ['a', 'cross'],
    ]);
    // The same song goes on with what was chosen last, whatever its words say.
    expect(goOn(read, [], 9, { song: 'a', theme: 'water' }).at(-1)).toEqual(read.at(-1));
    // For another, or for none, a new one stands on top, and Back returns.
    for (const to of [{ song: 'b', theme: 'night' as const }, {}]) {
      const other = goOn(read, [], 9, to);
      expect(other.slice(0, -1)).toEqual(read);
      expect(other.at(-1)).toEqual(begin(read.at(-1)!.liked, 9, to));
    }
  });
});

describe('the sentence under the picture', () => {
  const bare = withOption(NEW_MIX, 'dust', undefined);
  const beams = withOption(withOption(bare, 'light', 'beams'), 'shade', 'window');
  const red = PALETTE.ember;
  /** What is said of `spec` in the set after one in which these were liked. */
  const said = (spec: GeneratedSpec, ...liked: GeneratedSpec[]) =>
    because({
      seed: 1,
      rounds: [liked.map((l) => ({ spec: l, vote: 'like' })), [{ spec }]],
      at: spec,
      liked,
    });

  it('names what the picture has of a liked one, and what is new', () => {
    expect(said({ ...beams, colors: red }, beams)).toBe('The light and shadow you liked, in new colours.');
    expect(said({ ...bare, light: 'beams', colors: red }, beams)).toBe(
      'The light you liked, in new colours.',
    );
    expect(said({ ...beams, shade: 'gothic', colors: red }, beams)).toBe(
      'The light you liked, in a new picture.',
    );
    const same = 'The light and colours you liked';
    expect(said({ ...beams, shade: 'gothic' }, beams)).toBe(`${same}, with another shadow.`);
    expect(said({ ...beams, shape: 'rings' }, beams)).toBe(`${same}, with a pattern.`);
    expect(said({ ...beams, dust: 'snow' }, beams)).toBe(`${same}, with some particles.`);
    expect(said({ ...beams, dust: 'snow' }, { ...beams, dust: 'rain' })).toBe(
      `${same}, with other particles.`,
    );
    expect(said(beams, withOption(beams, 'symbol', 'dove'))).toBe(`${same}, without the symbol.`);
    expect(said({ ...beams, shape: 'rings' }, withOption(beams, 'symbol', 'dove'))).toBe(
      `${same}, with a pattern.`,
    );
    expect(said({ ...beams, energy: 0.5 }, beams)).toBe(`${same}, a little different.`);
  });

  it('says so when it has nothing of them, or only the colours', () => {
    const other: GeneratedSpec = { ...NEW_MIX, light: 'candle' };
    expect(said(other, beams)).toBe('Colours like those you liked, in a new picture.');
    // To the eye these two violets are the same.
    expect(said({ ...other, colors: PALETTE.murex }, { ...beams, colors: PALETTE.amethyst })).toBe(
      'Colours like those you liked, in a new picture.',
    );
    expect(said({ ...other, colors: red }, beams)).toBe('Something new.');
    expect(said(other)).toBe('Something different.');
  });

  it('is about the newest of the liked ones with most in common, and never a symbol that is not shown', () => {
    const shadow: GeneratedSpec = { ...bare, light: 'candle', shade: 'gothic' };
    const spec: GeneratedSpec = { ...beams, shade: 'gothic', colors: red };
    expect(said(spec, shadow, beams)).toBe('The light you liked, in a new picture.');
    expect(said(spec, beams, shadow)).toBe('The shadow you liked, in a new picture.');
    const near: GeneratedSpec = { ...beams, shape: 'rings', colors: red };
    expect(said({ ...near, colors: PALETTE.lapis }, near, { ...beams, colors: red })).toBe(
      'The light and shadow you liked, in new colours.',
    );
    expect(said({ ...near, seed: 5 }, near, { ...beams, shade: 'gothic' })).toBe(
      'The light and colours you liked, a little different.',
    );
    const plain = withOption(NEW_MIX, 'light', 'hill');
    expect(said({ ...beams, symbol: 'cross' }, { ...plain, symbol: 'cross' })).not.toContain('symbol');
  });

  it('says what the pictures are about, as long as that is news', () => {
    const water = begin([], 1, { theme: 'water' });
    expect(because(water)).toBe('Five with water.');
    expect(because(water, ['water', 'quiet'])).toBe('Five with water, because your song speaks of it.');
    expect(because(choose(water, 'quiet'), ['water', 'quiet'])).toBe(
      'Five in the quiet, because your song speaks of it.',
    );
    expect(because(choose(water, 'cross'), ['water', 'quiet'])).toBe('Five with the cross.');
    expect(because(choose(water, undefined), ['water', 'quiet'])).toBe('Something different.');
    const less = answers(begin([], 1), 'skip');
    expect(because(choose(less, 'night'))).toBe('Something different, at night.');
    const about = (theme: Theme, spec: GeneratedSpec, ...liked: GeneratedSpec[]) =>
      because({
        seed: 1,
        theme,
        rounds: [liked.map((l) => ({ spec: l, vote: 'like' })), [{ spec }]],
        at: spec,
        liked,
      });
    const window = withOption(withOption(bare, 'light', 'shafts'), 'shade', 'gothic');
    const cross = withOption(window, 'symbol', 'cross');
    expect(about('cross', cross, window)).toBe('The light and colours you liked, with the cross.');
    const other: GeneratedSpec = { ...cross, light: 'candle', shade: 'cloud' };
    expect(about('cross', other, window)).toBe('Colours like those you liked, with the cross.');
    expect(about('cross', { ...other, colors: red }, window)).toBe('Something new, with the cross.');
    // The liked one had it already.
    expect(about('cross', { ...cross, dust: 'snow' }, cross)).toBe(
      'The light and colours you liked, with some particles.',
    );
  });

  it('says of the first set what it is for, and of a liked one that it is one', () => {
    const s = answer(begin([NEW_MIX], 1), 'like');
    expect(because(s)).toBe('What you like shapes the next five.');
    expect(because(look(s, NEW_MIX))).toBe('You liked this one.');
    expect(because(look(s, s.liked[0]!))).toBe('You liked this one.');
  });
});

/** Somebody who looks, skips, answers again and has pictures refused, as it comes; each state is only ever read. */
it('stays whole and speaks the truth through long searches', () => {
  const frozen = <T>(value: T): T => {
    if (value && typeof value === 'object' && !Object.isFrozen(value)) {
      Object.freeze(value);
      Object.values(value).forEach(frozen);
    }
    return value;
  };
  const forms = new Set<string>();
  for (let seed = 1; seed <= 25; seed++) {
    let a = seed * 7919;
    const random = () => {
      a = (Math.imul(a ^ (a >>> 13), 1597334677) + 12345) >>> 0;
      return a / 2 ** 32;
    };
    let s = begin([], seed);
    for (let step = 0; step < 40; step++) {
      frozen(s);
      expect(setOf(s)).toHaveLength(5);
      expect(votes(s)).toContain(undefined);
      expect(new Set(everyKey(s)).size).toBe(everyKey(s).length);
      const before = s.rounds.slice(0, -1).flat();
      const liked = before.flatMap((p) => (p.vote === 'like' ? [p.spec] : []));
      if (before.length)
        for (const { spec, vote } of setOf(s)) {
          const says = because(look(s, spec));
          if (vote === 'like') {
            expect(says).toBe('You liked this one.');
            continue;
          }
          expect(isTrue(says, spec, liked), `${says} ${JSON.stringify(spec)}`).toBe(true);
          // It has to fit in one line of the dialog.
          expect(says.length).toBeLessThanOrEqual(60);
          forms.add(says.replace(/^The .+ you/, 'The … you'));
        }
      const what = random();
      const any = Math.floor(random() * 100);
      if (what < 0.1) s = nextSet(s);
      else if (what < 0.15) s = replace(s, setOf(s)[any % 5]!.spec);
      else {
        if (what < 0.25 && s.liked.length) s = look(s, s.liked[any % s.liked.length]!);
        s = answer(s, random() < 0.4 ? 'like' : 'skip');
      }
    }
  }
  expect(forms.size).toBeGreaterThan(15);
});

/** A browser's storage with this in it; `text` is what it has now. */
const store = (text?: string) => {
  const here = {
    text: text ?? null,
    getItem: () => here.text,
    setItem: (_: string, value: string) => {
      here.text = value;
    },
  };
  return here;
};
const refuse = () => {
  throw new Error('refused');
};

describe('the liked ones in this browser', () => {
  it('are read as they were written', () => {
    const here = store();
    expect(readLiked(here)).toEqual([]);
    const liked = [{ spec: NEW_MIX, still: 'data:image/jpeg;base64,AA' }, { spec: begin([], 1).at }];
    writeLiked(here, liked);
    expect(readLiked(here)).toEqual(liked);
  });

  it('are all kept, and the still of the newest only', () => {
    const here = store();
    const still = 'data:image/jpeg;base64,AA';
    const liked: Kept[] = Array.from({ length: LIKED }, (_, seed) => ({ spec: { ...NEW_MIX, seed }, still }));
    writeLiked(here, liked);
    expect([LIKED, NEWEST]).toEqual([200, 24]);
    expect(readLiked(here)).toEqual(liked.map((k, i) => (i < NEWEST ? k : { spec: k.spec })));
  });

  it('are left out where they are broken, or not to be drawn by this version', () => {
    for (const text of ['', '{', '{}', 'null', '[null,1,"x",{}]'])
      expect(readLiked(store(text)), text).toEqual([]);
    const later = { spec: { ...NEW_MIX, light: 'from-a-later-version' } };
    const far = { spec: NEW_MIX, still: 'https://example.org/a.jpg' };
    expect(readLiked(store(JSON.stringify([later, far])))).toEqual([{ spec: NEW_MIX }]);
    expect(readLiked(store(JSON.stringify(Array(LIKED + 9).fill(far))))).toHaveLength(LIKED);
  });

  it('do no harm where the browser refuses to keep anything', () => {
    for (const none of [undefined, { getItem: refuse, setItem: refuse }]) {
      expect(readLiked(none)).toEqual([]);
      expect(() => writeLiked(none, [{ spec: NEW_MIX }])).not.toThrow();
    }
  });

  it('are those of this search and those from before it', () => {
    const old = begin([], 999).at;
    let s = answers(begin([old, NEW_MIX], 1), 'like', 'skip', 'skip', 'skip', 'like', 'like');
    const [third, second, first] = s.liked;
    expect(likedWhen(s)).toEqual({ now: [third, second, first], earlier: [old, NEW_MIX] });
    // Liked again it is one of this search.
    s = answer(look(s, NEW_MIX), 'like');
    expect(likedWhen(s)).toEqual({ now: [NEW_MIX, third, second, first], earlier: [old] });
    expect(likedWhen(begin(s.liked, 2)).now).toEqual([]);
  });
});

/** The steps of somebody who answers so many times: two of five are liked, and now and then an old one again. */
function searched(count: number, liked: readonly GeneratedSpec[] = []): Search[] {
  const steps = [begin(liked, 7)];
  for (let i = 0; i < count; i++) {
    let s = steps.at(-1)!;
    if (i % 17 === 16) s = look(s, s.liked.at(-1)!);
    steps.push(i % 23 === 22 ? nextSet(s) : answer(s, i % 5 < 2 ? 'like' : 'skip'));
  }
  return steps;
}

describe('a search in this browser', () => {
  const old = Array.from({ length: LIKED }, (_, seed) => ({ ...NEW_MIX, seed }));

  it('is read as it was written, and goes on as if nothing had been', () => {
    const here = store();
    expect(readSearch(here)).toEqual([]);
    const steps = searched(60, old.slice(0, 3)).slice(-60);
    // Shown large is one of the liked, and one that was skipped has no answer.
    steps.push(look(steps.at(-1)!, old[0]!));
    writeSearch(here, steps);
    const read = readSearch(here);
    // As JSON: it has no -0.
    expect(read).toEqual(JSON.parse(JSON.stringify(steps)));
    expect(read).toHaveLength(61);
    const [was, is] = [steps, read].map((all) => answer(answer(all.at(-2)!, 'like'), 'skip'));
    expect(is!.rounds.map((r) => r.map((p) => recipeKey(p.spec)))).toEqual(
      was!.rounds.map((r) => r.map((p) => recipeKey(p.spec))),
    );
    expect(because(is!)).toBe(because(was!));
  });

  it('stays small: every recipe is written once', () => {
    const here = store();
    writeSearch(here, searched(20));
    expect(here.text!.length).toBeLessThan(10_000);
    const steps = searched(125, old).slice(-60);
    // The same recipes in other objects, as they are after a reload.
    const copy = JSON.parse(JSON.stringify(steps.at(-1)!)) as Search;
    writeSearch(here, [...steps, copy]);
    expect(here.text!.length).toBeLessThan(160_000);
    const { recipes } = JSON.parse(here.text!) as { recipes: GeneratedSpec[] };
    expect(new Set(recipes.map(recipeKey)).size).toBe(recipes.length);
    expect(readSearch(here)).toHaveLength(61);
  });

  it('is none where anything about it is broken', () => {
    const here = store();
    writeSearch(here, searched(8));
    type Stored = {
      recipes: Record<string, unknown>[];
      steps: { seed: unknown; rounds: unknown; at: unknown; liked: unknown }[];
    };
    const broken = (change: (all: Stored) => void) => {
      const all = JSON.parse(here.text!) as Stored;
      change(all);
      return readSearch(store(JSON.stringify(all)));
    };
    expect(broken(() => {})).toHaveLength(9);
    const changes: ((all: Stored) => void)[] = [
      // A recipe that is none, that is of a later version, that is not there.
      ({ recipes }) => delete recipes[3]!.colors,
      ({ recipes }) => (recipes[0]!.light = 'from-a-later-version'),
      ({ recipes }) => recipes.pop(),
      (all) => Object.assign(all, { recipes: {} }),
      // A step without all of its parts, or with one that is wrong.
      ({ steps }) => (steps[2]!.seed = 'one'),
      ({ steps }) => (steps[2]!.rounds = []),
      ({ steps }) => (steps[2]!.rounds = [[]]),
      ({ steps }) => (steps[2]!.rounds = [[0, 3, 6, 9]]),
      ({ steps }) => (steps[2]!.rounds = [[0, 3, 6, 9, 9]]),
      ({ steps }) => (steps[2]!.rounds = [[0, 3, 6, 9, 9000]]),
      ({ steps }) => (steps[2]!.rounds = [[0, 3, 6, 9, -3]]),
      ({ steps }) => (steps[2]!.rounds = [[0, 3, 6, 9, 'x']]),
      ({ steps }) => (steps[2]!.at = 9000),
      ({ steps }) => (steps[2]!.at = null),
      ({ steps }) => (steps[2]!.liked = [9000]),
      ({ steps }) => (steps[2]!.liked = undefined),
      ({ steps }) => Object.assign(steps[2]!, { theme: 'from-a-later-version' }),
      ({ steps }) => Object.assign(steps[2]!, { song: 5 }),
      ({ steps }) => (steps[2] = null!),
      (all) => Object.assign(all, { steps: 5 }),
    ];
    for (const change of changes) expect(broken(change), String(change)).toEqual([]);
    for (const text of ['', '{', '{}', 'null', '[]', '5', here.text!.slice(0, -9)])
      expect(readSearch(store(text)), text).toEqual([]);
  });

  it('does no harm where the browser refuses to keep anything', () => {
    for (const none of [undefined, { getItem: refuse, setItem: refuse }]) {
      expect(readSearch(none)).toEqual([]);
      expect(() => writeSearch(none, searched(2))).not.toThrow();
    }
  });
});

describe('the finder opened again', () => {
  it('goes on with a search that has an answer, and knows every liked one', () => {
    const steps = searched(7);
    const last = steps.at(-1)!;
    expect(goOn(steps, last.liked, 3)).toEqual(steps);
    // Another window has liked one more since.
    const again = goOn(steps, [NEW_MIX, ...last.liked], 3);
    expect(again.at(-1)).toEqual({ ...last, liked: [...last.liked, NEW_MIX] });
    expect(again.slice(0, -1)).toEqual(steps.slice(0, -1));
    // One that got its answers and was then taken back to its start has none.
    expect(goOn(steps.slice(0, 1), [], 3)).toEqual([begin([], 3)]);
  });

  it('begins a new one where there was none, or only one without an answer', () => {
    expect(goOn([], [NEW_MIX], 3)).toEqual([begin([NEW_MIX], 3)]);
    const steps = searched(4);
    const unanswered = [...steps, begin([], 8), nextSet(begin([], 8))];
    expect(goOn(unanswered, [], 9)).toEqual([...steps, begin([], 9)]);
  });

  it('begins a new one after a picture was used, on top of the old one', () => {
    const here = store();
    const steps = searched(4);
    writeSearch(here, finish(steps, 8));
    const again = goOn(readSearch(here), steps.at(-1)!.liked, 9);
    expect(again).toEqual(JSON.parse(JSON.stringify([...steps, begin(steps.at(-1)!.liked, 9)])));
  });
});
