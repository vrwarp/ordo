/**
 * The rules of the finder (design/32 "Finding one"): what is on the screen, what an answer does to it, and the sentence
 * that says why it is there. Pure; the page is views/editor/BackgroundFinder.tsx, the choosing itself lib/ideas.ts.
 */
import { GeneratedSpec } from '@ordo/domain';
import { sameWords } from './ideaAbout.ts';
import {
  chooseIdeas,
  IDEAS,
  type Idea,
  ideaOf,
  isAbout,
  NO_SONG,
  type Reading,
  showing,
  version,
} from './ideas.ts';
import { isKnown } from './mixer.ts';
import { THEMES, type Theme } from './themes.ts';

/** Like: more in this direction. Skip: on to the next one, and it counts against nothing. */
export type Vote = 'like' | 'skip';
export type Seen = { spec: GeneratedSpec; vote?: Vote };
/** The pictures of one set. */
export type Round = readonly Seen[];

/** How many pictures a set has. */
export const SET = 5;
/** How many liked ones are kept, the newest. */
export const LIKED = 200;
/** So many of them stand in the dialog's row, and only these keep their still too: it is far larger than a recipe. */
export const NEWEST = 24;

/** Words that were searched for, how near each idea is to them, and whether any is near at all. */
export type Asked = { text: string; fits: number[]; found: boolean };

/** Where a search stands. Nothing changes it: every step makes a new one, and Back is the one before. */
export type Search = {
  /** The luck of this search: with it the same answers bring the same pictures. */
  seed: number;
  /** The song it is for, if it is for one: another song gets a search of its own. */
  song?: string;
  /** What was read in the song. */
  read?: Reading;
  /** What the set on the screen is about; without it, anything. */
  theme?: Theme;
  /** What somebody typed that the set is to show; then `theme` is none. */
  asked?: Asked;
  /**
   * The last is the set on the screen, with one unanswered at least; behind its five may stand liked ones that were
   * answered again.
   */
  rounds: readonly Round[];
  /** The picture shown large: one of the set, or a liked one. */
  at: GeneratedSpec;
  /** What was liked, in this search and before it, the newest first. */
  liked: readonly GeneratedSpec[];
};

const keys = new WeakMap<GeneratedSpec, string>();
/** One recipe, one name, whatever the order it is written in. Kept: a long search asks some thousand times a step. */
export function recipeKey(spec: GeneratedSpec): string {
  let key = keys.get(spec);
  if (!key) keys.set(spec, (key = JSON.stringify(Object.entries(spec).sort())));
  return key;
}
const same = (a: GeneratedSpec, b: GeneratedSpec) => a === b || recipeKey(a) === recipeKey(b);

/** The luck of a step: numbers from 0 up to 1, always the same for the same search and step. */
function luck(seed: number, step: number): () => number {
  let a = (Math.imul(seed, 0x9e3779b1) ^ Math.imul(step + 1, 0x85ebca6b)) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The pictures of the set on the screen. */
export const setOf = (s: Search): Round => s.rounds.at(-1)!.slice(0, SET);

/** What a new search is for: a song, and what the pictures are to be about; `recent` are ideas songs before it got. */
type For = Pick<Search, 'song' | 'theme' | 'read'> & { recent?: ReadonlySet<Idea> };

/** Of a set after an answer that was liked, so many are other versions of the liked ones. */
const VERSIONS = 2;

/** The recipes of `count` new pictures. `own`: other versions of ideas that were liked are among them. */
function propose(
  s: Pick<Search, 'rounds' | 'theme' | 'read' | 'asked'>,
  count: number,
  luck: () => number,
  {
    own = false,
    have = [],
    recent,
  }: { own?: boolean; have?: readonly Idea[]; recent?: ReadonlySet<Idea> } = {},
): GeneratedSpec[] {
  const read = s.read ?? NO_SONG;
  const all = s.rounds.flat();
  const seen = new Map<Idea, number>();
  const shown = new Map<string, number>();
  for (const { spec } of all) {
    const idea = ideaOf(spec);
    if (idea) seen.set(idea, (seen.get(idea) ?? 0) + 1);
    shown.set(spec.colors[1], (shown.get(spec.colors[1]) ?? 0) + 1);
  }
  const ideas = (round: Round) =>
    round.flatMap((p) => (p.vote === 'like' ? [ideaOf(p.spec)] : [])).filter((i) => i !== undefined);
  const liked = ideas(all);
  // The liked ones of the last set, the newest first, and only what the theme still asks for.
  const again = own ? [...new Set(ideas(s.rounds.at(-1) ?? []).reverse())] : [];
  const more = again.filter((i) => !s.theme || isAbout(i, s.theme)).slice(0, VERSIONS);
  const first = !all.length;
  const next = chooseIdeas(
    { read, theme: s.theme, asked: s.asked?.fits, seen, recent, liked, first },
    count - more.length,
    luck,
    [...have, ...more],
  );
  const feel = read.feels[0]![0];
  return draw([...more.map((idea) => ({ idea, feel })), ...next], luck, all, shown);
}

/** A version of each, no colour twice and no recipe that was shown. */
function draw(
  list: ReturnType<typeof chooseIdeas>,
  luck: () => number,
  before: Round,
  shown: ReadonlyMap<string, number>,
): GeneratedSpec[] {
  const colors: string[] = [];
  const keys = new Set(before.map((p) => recipeKey(p.spec)));
  return list.map(({ idea, feel }) => {
    let spec = version(idea, feel, luck, colors, shown);
    while (keys.has(recipeKey(spec))) spec = version(idea, feel, luck, colors, shown);
    keys.add(recipeKey(spec));
    colors.push(spec.colors[1]);
    return spec;
  });
}

/** A new search: the five that suit the song best, each another idea. */
export function begin(liked: readonly GeneratedSpec[], seed: number, to: For = {}): Search {
  const { song, theme, read, recent } = to;
  const set = propose({ rounds: [], theme, read }, SET, luck(seed, 0), { recent }).map((spec) => ({ spec }));
  return { seed, song, read, theme, rounds: [set], at: set[0]!.spec, liked };
}

/** Whether anything was said in this search yet: an answer, or in words. */
export const isAnswered = (s: Search): boolean =>
  !!s.asked || s.rounds.some((round) => round.some((p) => p.vote));

/** The ideas that the searches before had on the screen at last. */
const shownIn = (steps: readonly Search[]): Set<Idea> =>
  new Set(steps.flatMap((s) => setOf(s).flatMap((p) => ideaOf(p.spec) ?? [])));

/**
 * The steps the finder opens with, after these ones of last time: it goes on where it was left. A search that got no
 * answer gives way to a new one, `seed` its luck; a finished one has such a search on top of it (`finish`), and so gets
 * one that was for another song. `liked` are the ones the browser kept by themselves: any that the search does not know,
 * from another window perhaps, join its own.
 */
export function goOn(
  steps: readonly Search[],
  liked: readonly GeneratedSpec[],
  seed: number,
  to: For = {},
): Search[] {
  const last = steps.at(-1);
  const own = last?.liked ?? [];
  const known = new Set(own.map(recipeKey));
  const all = [...own, ...liked.filter((l) => !known.has(recipeKey(l)))].slice(0, LIKED);
  const under = last && isAnswered(last) ? steps : steps.filter((s) => s.seed !== last?.seed);
  return last && under === steps && last.song === to.song
    ? [...steps.slice(0, -1), { ...last, liked: all }]
    : [...under, begin(all, seed, { ...to, recent: shownIn(steps) })];
}

/** The steps after a picture of the search was used: next time a new one begins, and Back returns to this one. */
export const finish = (steps: readonly Search[], seed: number): Search[] => [
  ...steps,
  begin(steps.at(-1)!.liked, seed, { ...steps.at(-1)!, theme: undefined, recent: shownIn(steps) }),
];

/** The liked ones: what was liked in this search, and what was liked before it; the newest first. */
export function likedWhen(s: Search): { now: GeneratedSpec[]; earlier: GeneratedSpec[] } {
  const said = new Set(s.rounds.flat().flatMap((p) => (p.vote === 'like' ? [recipeKey(p.spec)] : [])));
  const isNow = (l: GeneratedSpec) => said.has(recipeKey(l));
  return { now: s.liked.filter(isNow), earlier: s.liked.filter((l) => !isNow(l)) };
}

const withSet = (s: Search, specs: readonly GeneratedSpec[]): Search => ({
  ...s,
  rounds: [...s.rounds, specs.map((spec) => ({ spec }))],
  at: specs[0]!,
});

/** The five after this set: with something liked in it two are other versions of that, the rest lean the same way. */
export const nextSet = (s: Search): Search =>
  withSet(s, propose(s, SET, luck(s.seed, s.rounds.length), { own: true }));

/** Five other ideas, whatever was answered in this set. */
export const others = (s: Search): Search => withSet(s, propose(s, SET, luck(s.seed, s.rounds.length)));

/** Whether there are other versions of the picture shown large: not of one that was mixed by hand. */
export const hasMore = (s: Search): boolean => !!ideaOf(s.at);

/** Five other versions of the idea of the picture shown large. */
export function moreLike(s: Search): Search {
  const idea = ideaOf(s.at)!;
  const feels = (s.read ?? NO_SONG).feels.map(([f]) => f).filter((f) => idea.feels.includes(f));
  const list = Array.from({ length: SET }, (_, i) => ({
    idea,
    feel: feels[i % feels.length] ?? idea.feels[0]!,
  }));
  const all = s.rounds.flat();
  return withSet(s, draw(list, luck(s.seed ^ 0x2545f491, s.rounds.length), all, new Map()));
}

/** The next five are about `theme`, or without one about anything, and so are the sets after them. */
export const choose = (s: Search, theme: Theme | undefined): Search =>
  others({ ...s, theme, asked: undefined });

/** Under this the nearest idea has little to do with the words. */
const NEAR = 0.33;
/** The five that are nearest to what somebody typed; `fits` is what the model says, and it goes without. */
export function askFor(s: Search, text: string, fits: readonly number[] | undefined): Search {
  const same = sameWords(text);
  const all = IDEAS.map((_, k) => (fits?.[k] ?? 0) + 0.15 * same[k]!);
  const found = Math.max(...same) > 0 || Math.max(...(fits ?? [0])) >= NEAR;
  return others({
    ...s,
    theme: undefined,
    asked: { text, fits: all.map((n) => Math.round(n * 1000) / 1000), found },
  });
}

/**
 * The answer to the picture shown large, and on to the next one without an answer; after the last of the five comes the
 * next set. A liked one from before that is answered again counts as answered now: it leaves the set it was in.
 */
export function answer(s: Search, vote: Vote): Search {
  const said: Seen = { spec: s.at, vote };
  const place = setOf(s).findIndex((p) => same(p.spec, s.at));
  const rounds = s.rounds.map((round, i) => {
    const now = i === s.rounds.length - 1;
    if (now && place >= 0) return round.map((p, k) => (k === place ? said : p));
    const rest = round.filter((p) => !same(p.spec, s.at));
    return now ? [...rest, said] : rest;
  });
  const others = s.liked.filter((l) => !same(l, s.at));
  const liked = vote === 'like' ? [s.at, ...others].slice(0, LIKED) : others;
  const after: Search = { ...s, rounds, liked };
  const set = setOf(after);
  const next = [...set.slice(place + 1), ...set].find((p) => !p.vote);
  return next ? { ...after, at: next.spec } : nextSet(after);
}

/** The picture shown large is another one, of the set or of the liked ones. */
export const look = (s: Search, at: GeneratedSpec): Search => ({ ...s, at });

/** This computer cannot draw `spec`, one of the set: another takes its place, and it never counts as shown. */
export function replace(s: Search, spec: GeneratedSpec): Search {
  const [other] = propose(s, 1, luck(s.seed ^ 0x5bd1e995, s.rounds.flat().length + hash(recipeKey(spec))), {
    have: setOf(s).flatMap((p) => ideaOf(p.spec) ?? []),
  });
  const last = s.rounds.at(-1)!.map((p) => (same(p.spec, spec) ? { spec: other! } : p));
  return {
    ...s,
    rounds: [...s.rounds.slice(0, -1), last],
    at: same(s.at, spec) ? other! : s.at,
  };
}
const hash = (text: string) => [...text].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) | 0, 7);

/** What comes after the last answer of the set, for either answer, to have it ready: none while more are to be said. */
export function ahead(s: Search): GeneratedSpec[] {
  const open = setOf(s).filter((p) => !p.vote);
  if (open.length !== 1) return [];
  const [liked, skipped] = (['like', 'skip'] as const).map((v) => answer(look(s, open[0]!.spec), v).at);
  return same(liked!, skipped!) ? [liked!] : [liked!, skipped!];
}

/** The themes on the screen: the word on the button, what is in it, and how a sentence says it. */
export const THEME: Record<Theme, { name: string; holds: string; said: string }> = {
  cross: { name: 'Cross', holds: 'The cross, its hill, the crown of thorns', said: 'with the cross' },
  light: { name: 'Light', holds: 'Rays, dawn, glory', said: 'full of light' },
  water: { name: 'Water', holds: 'River, sea, rain, the deep', said: 'with water' },
  night: { name: 'Night', holds: 'Stars, the moon, a dark sky', said: 'at night' },
  fire: { name: 'Fire', holds: 'Flames, candles, lamps', said: 'with fire' },
  wind: { name: 'Wind', holds: 'Clouds, wings, birds, a dove', said: 'in the wind' },
  land: { name: 'Land', holds: 'Hills, a path, the desert, rock', said: 'with land' },
  growing: { name: 'Plants', holds: 'Leaves, a vine, the harvest, flowers', said: 'with plants' },
  church: { name: 'Church', holds: 'Windows, arches, a steeple, a city', said: 'about the church' },
  quiet: { name: 'Quiet', holds: 'Soft glows, nearly nothing', said: 'in the quiet' },
};

/** How a sentence says the subject of an idea that is no theme. */
const OTHER: Record<string, string> = { easter: 'of the resurrection', colour: 'in plain light and colour' };
const saidOf = (kind: string) => THEME[kind as Theme]?.said ?? OTHER[kind]!;
/** What a song that is read so is like. */
const LIKE = { quiet: 'a quiet', joy: 'a joyful', majesty: 'a majestic', sorrow: 'a sorrowful' };

/** Why the picture shown large is there. */
export function because(s: Search): string {
  const { at: spec, theme, read = NO_SONG } = s;
  const seen = setOf(s).find((p) => same(p.spec, spec));
  // Not of the set, it is from the row.
  if (!seen || seen.vote === 'like') return 'You liked this one.';
  const idea = ideaOf(spec);
  if (!idea) return '';
  const own = setOf(s).map((p) => ideaOf(p.spec));
  if (own.every((i) => i === idea)) return 'Five versions of this one.';
  const liked = s.rounds
    .slice(0, -1)
    .flat()
    .flatMap((p) => (p.vote === 'like' ? [ideaOf(p.spec)] : []));
  if (liked.includes(idea)) return 'Another version of one you liked.';
  if (s.asked)
    return s.asked.found
      ? `Fits “${s.asked.text}”.`
      : `Nothing is close to “${s.asked.text}”. These are the nearest.`;
  const picture = read.pictures.find((p) => showing(p).includes(idea));
  if (picture) return `Your song speaks of ${picture}.`;
  if (liked.some((l) => l?.kind === idea.kind)) return `Another one ${saidOf(idea.kind)}, as you liked.`;
  if (theme) return `One ${THEME[theme].said}.`;
  if (read.kinds.some(([k]) => k === idea.kind)) return `One ${saidOf(idea.kind)}, for your song.`;
  const feel = read.feels.length < 3 && read.feels.find(([f]) => idea.feels.includes(f));
  return feel ? `Suits ${LIKE[feel[0]]} song.` : 'Something different.';
}

/** The name of the idea shown large. */
export const ideaName = (spec: GeneratedSpec): string | undefined => ideaOf(spec)?.name;

/*
 * What stays in this browser: `localStorage`, or nothing where it is refused. What is broken in there, or not to be
 * drawn by this version, reads as if it were not there.
 */
type Store = Pick<Storage, 'getItem' | 'setItem'>;
const LIKED_KEY = 'ordo.finder.liked';
const SEARCH_KEY = 'ordo.finder.search';

function write(store: Store | undefined, key: string, value: unknown): void {
  try {
    store?.setItem(key, JSON.stringify(value));
  } catch {
    // Full, or refused: it is there until the page is closed.
  }
}

/** A liked one, with its small still (a data URL) if there is one. */
export type Kept = { spec: GeneratedSpec; still?: string };

export function readLiked(store: Store | undefined): Kept[] {
  try {
    const all: unknown = JSON.parse(store?.getItem(LIKED_KEY) ?? '[]');
    return (Array.isArray(all) ? all : []).slice(0, LIKED).flatMap((k: Partial<Kept> | null) => {
      const spec = GeneratedSpec.safeParse(k?.spec);
      if (!spec.success || !isKnown(spec.data)) return [];
      return [
        { spec: spec.data, ...(/^data:image\/jpeg;/.test(String(k?.still)) ? { still: k!.still! } : {}) },
      ];
    });
  } catch {
    return [];
  }
}

export const writeLiked = (store: Store | undefined, liked: readonly Kept[]): void =>
  write(
    store,
    LIKED_KEY,
    liked.map((k, i) => (i < NEWEST ? k : { spec: k.spec })),
  );

/**
 * The steps of a search as they are written: every recipe once, and in the steps its number, because they have nearly
 * all of them in common. In a round it is three times the number and the place of the answer in `SAID`.
 */
type Written = {
  recipes: unknown[];
  steps: {
    seed: number;
    song?: string;
    read?: Reading;
    theme?: Theme;
    asked?: Asked;
    rounds: number[][];
    at: number;
    liked: number[];
  }[];
};
const SAID = [undefined, 'like', 'skip'] as const;

export function writeSearch(store: Store | undefined, steps: readonly Search[]): void {
  const recipes = new Map<string, { spec: GeneratedSpec; nr: number }>();
  const nr = (spec: GeneratedSpec) => {
    const key = recipeKey(spec);
    let r = recipes.get(key);
    if (!r) recipes.set(key, (r = { spec, nr: recipes.size }));
    return r.nr;
  };
  const all = steps.map(({ seed, song, read, theme, asked, rounds, at, liked }) => ({
    seed,
    song,
    read,
    theme,
    asked,
    rounds: rounds.map((round) => round.map((p) => 3 * nr(p.spec) + SAID.indexOf(p.vote))),
    at: nr(at),
    liked: liked.map(nr),
  }));
  write(store, SEARCH_KEY, {
    recipes: [...recipes.values()].map((r) => r.spec),
    steps: all,
  } satisfies Written);
}

/** All of the steps, or none if anything about them is wrong: half a search would be a riddle. */
export function readSearch(store: Store | undefined): Search[] {
  try {
    const text = store?.getItem(SEARCH_KEY);
    if (!text) return [];
    const { recipes, steps } = JSON.parse(text) as Written;
    const broken = (): never => {
      throw new Error(`${SEARCH_KEY} is broken`);
    };
    const specs = recipes.map((r) => {
      const spec = GeneratedSpec.parse(r);
      return isKnown(spec) ? spec : broken();
    });
    const recipe = (nr: number) => specs[nr] ?? broken();
    return steps.map(({ seed, song, read, theme, asked, rounds, at, liked }) => {
      const shown = rounds.map((round) =>
        round.map((n): Seen => {
          const vote = SAID[n % 3];
          return { spec: recipe(Math.floor(n / 3)), ...(vote && { vote }) };
        }),
      );
      // The set on the screen is whole, and no picture is there twice.
      const all = shown.flat().map((p) => p.spec);
      if (!Number.isInteger(seed) || shown.at(-1)!.length < SET || new Set(all).size < all.length) broken();
      if (typeof (song ?? '') !== 'string' || (theme && !THEMES.includes(theme))) broken();
      if (read && !(read.feels?.length && read.kinds && read.pictures)) broken();
      if ([read?.fits, asked?.fits].some((f) => f && f.length !== IDEAS.length)) broken();
      return { seed, song, read, theme, asked, rounds: shown, at: recipe(at), liked: liked.map(recipe) };
    });
  } catch {
    return [];
  }
}
