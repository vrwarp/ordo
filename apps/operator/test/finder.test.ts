import type { GeneratedSpec } from '@ordo/domain';
import { motionScene } from '@ordo/renderer/motion/spec.ts';
import { describe, expect, it } from 'vitest';
import {
  ahead,
  answer,
  askFor,
  because,
  begin,
  choose,
  finish,
  goOn,
  isAnswered,
  type Kept,
  LIKED,
  likedWhen,
  look,
  moreLike,
  NEWEST,
  nextSet,
  others,
  readLiked,
  readSearch,
  recipeKey,
  replace,
  type Search,
  setOf,
  type Vote,
  writeLiked,
  writeSearch,
} from '../src/lib/finder.ts';
import { IDEAS, ideaOf, isAbout, readSong } from '../src/lib/ideas.ts';
import { NEW_MIX } from '../src/lib/mixer.ts';
import { THEMES, type Theme } from '../src/lib/themes.ts';

/* The rules of the finder's dialog (lib/finder.ts). What it chooses from is lib/ideas.ts and its test. */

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
    // The next set begins with another version of it.
    expect(ideaOf(nextSet(s).at)).toBe(ideaOf(old));
    expect(ideaOf(nextSet(start).at)).not.toBe(ideaOf(old));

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

describe('a search about a theme', () => {
  const isAll = (s: Search, theme: Theme) => setOf(s).every((p) => isAbout(ideaOf(p.spec)!, theme));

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

describe('five others, and five of one', () => {
  const ideas = (s: Search) => setOf(s).map((p) => ideaOf(p.spec)!);

  it('are five ideas that were not there before, whatever was liked', () => {
    let s = answers(begin([], 4), 'like', 'like');
    const seen = new Set(ideas(s));
    for (let i = 0; i < 6; i++) {
      s = others(s);
      for (const idea of ideas(s)) {
        expect(seen.has(idea), idea.name).toBe(false);
        seen.add(idea);
      }
    }
    expect(seen.size).toBe(35);
  });

  it('are five versions of the one shown large', () => {
    for (let seed = 0; seed < 20; seed++) {
      const s = begin([], seed);
      const five = moreLike(moreLike(s));
      expect(new Set(ideas(five))).toEqual(new Set([ideas(s)[0]]));
      expect(new Set(everyKey(five)).size).toBe(15);
      expect(because(five)).toBe('Five versions of this one.');
    }
  });

  it('have two versions of what was liked, and what was skipped counts against nothing', () => {
    let kind = 0;
    for (let seed = 0; seed < 20; seed++) {
      const start = begin([], seed);
      const s = answers(start, 'skip', 'like', 'skip', 'like', 'skip');
      const [, second, , fourth] = ideas(start);
      expect(ideas(s).slice(0, 2)).toEqual([fourth, second]);
      expect(because(s)).toBe('Another version of one you liked.');
      kind += ideas(s).filter((i) => i.kind === second!.kind || i.kind === fourth!.kind).length;
      const none = answers(start, 'skip', 'skip', 'skip', 'skip', 'skip');
      expect(ideas(none)).toEqual(ideas(others(start)));
    }
    expect(kind / 20).toBeGreaterThan(3);
  });
});

describe('a search in words', () => {
  it('finds what is named, without the model too, and is an answer in itself', () => {
    const s = askFor(begin([], 1), 'a lighthouse', undefined);
    expect(ideaOf(s.at)!.name).toBe('Lighthouse');
    expect(because(s)).toBe('Fits “a lighthouse”.');
    expect(isAnswered(s)).toBe(true);
    expect(isAnswered(begin([], 1))).toBe(false);
    const here = store();
    writeSearch(here, [s]);
    expect(readSearch(here)).toEqual(JSON.parse(JSON.stringify([s])));
    expect(choose(s, 'water').asked).toBeUndefined();
  });

  it('goes by what the model says, never brings a picture twice, and says when nothing is near', () => {
    const fits = IDEAS.map((_, i) => (i % 9 === 4 ? 0.6 : 0.1));
    let s = askFor(begin([], 1), 'qwertz', fits);
    for (let i = 0; i < 3; i++) {
      expect(setOf(s).every((p) => fits[IDEAS.indexOf(ideaOf(p.spec)!)] === 0.6)).toBe(true);
      expect(because(s)).toBe('Fits “qwertz”.');
      s = others(s);
    }
    expect(new Set(s.rounds.slice(1).flatMap((r) => r.map((p) => ideaOf(p.spec)))).size).toBe(20);
    for (const none of [undefined, IDEAS.map(() => 0.2)])
      expect(because(askFor(begin([], 1), 'qwertz', none))).toBe(
        'Nothing is close to “qwertz”. These are the nearest.',
      );
  });
});

describe('the sentence under the picture', () => {
  const read = (title: string, text: string) => begin([], 1, { song: 'a', read: readSong(title, text) });

  it('says what of the song it shows, or what it suits', () => {
    const river = read('It is well', 'When peace, like a river, attendeth my way');
    expect(setOf(river).map((p) => because(look(river, p.spec)))).toContain('Your song speaks of a river.');
    const cross = read('The Old Rugged Cross', 'On a hill far away stood an old rugged cross');
    expect(setOf(cross).map((p) => because(look(cross, p.spec)))).toContain(
      'One with the cross, for your song.',
    );
  });

  it('says what was asked for, and of a liked one that it is one', () => {
    expect(because(begin([], 1, { theme: 'water' }))).toBe('One with water.');
    const s = answer(begin([NEW_MIX], 1), 'like');
    expect(because(look(s, NEW_MIX))).toBe('You liked this one.');
    expect(because(look(s, s.liked[0]!))).toBe('You liked this one.');
  });
});

/** Somebody who looks, skips, answers again and has pictures refused, as it comes; each state is only ever read. */
it('stays whole and has something to say through long searches', () => {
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
      for (const { spec, vote } of setOf(s)) {
        const says = because(look(s, spec));
        expect(says === 'You liked this one.').toBe(vote === 'like');
        // It has to fit in one line of the dialog.
        expect(says.length).toBeLessThanOrEqual(60);
        expect(says).toMatch(/^[A-Z].+\.$/);
        forms.add(says);
      }
      const what = random();
      const any = Math.floor(random() * 100);
      if (what < 0.05) s = nextSet(s);
      else if (what < 0.08) s = others(s);
      else if (what < 0.1) s = moreLike(s);
      else if (what < 0.15) s = replace(s, setOf(s)[any % 5]!.spec);
      else {
        if (what < 0.25 && s.liked.length) s = look(s, s.liked[any % s.liked.length]!);
        s = answer(s, random() < 0.4 ? 'like' : 'skip');
      }
    }
  }
  expect(forms.size).toBeGreaterThan(10);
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
    const again = goOn(unanswered, [], 9);
    expect(again.slice(0, -1)).toEqual(steps);
    expect([again.at(-1)!.seed, isAnswered(again.at(-1)!)]).toEqual([9, false]);
  });

  it('begins a new one after a picture was used, on top of the old one', () => {
    const here = store();
    const steps = searched(4);
    writeSearch(here, finish(steps, 8));
    const again = goOn(readSearch(here), steps.at(-1)!.liked, 9);
    expect(again.slice(0, -1)).toEqual(JSON.parse(JSON.stringify(steps)));
    const last = again.at(-1)!;
    expect([last.seed, last.rounds.length, isAnswered(last)]).toEqual([9, 1, false]);
    expect(last.liked).toEqual(steps.at(-1)!.liked);
    // Not the ideas that were on the screen a moment ago.
    const were = setOf(steps.at(-1)!).map((p) => ideaOf(p.spec));
    expect(setOf(last).filter((p) => were.includes(ideaOf(p.spec)))).toEqual([]);
  });
});
