/**
 * The rules of the finder (design/32 "Finding one"): what is on the screen, what an answer does to it, and the sentence
 * that says what came of the answers before. Pure; the page is views/editor/BackgroundFinder.tsx, the choosing itself
 * lib/explore.ts.
 */
import { GeneratedSpec } from '@ordo/domain';
import { oklab } from '@ordo/renderer/motion/oklab.ts';
import { groupOf, propose, type Round, type Seen, type Vote } from './explore.ts';
import { isKnown, shows } from './mixer.ts';
import { hasTheme, THEMES, type Theme } from './themes.ts';

/** How many pictures a set has. */
export const SET = 5;
/** How many liked ones are kept, the newest. */
export const LIKED = 200;
/** So many of them stand in the dialog's row, and only these keep their still too: it is far larger than a recipe. */
export const NEWEST = 24;

/** Where a search stands. Nothing changes it: every step makes a new one, and Back is the one before. */
export type Search = {
  /** The luck of this search: with it the same answers bring the same pictures. */
  seed: number;
  /** The song it is for, if it is for one: another song gets a search of its own. */
  song?: string;
  /** What the set on the screen is about; without it, anything. */
  theme?: Theme;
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

/** What a new search is for: a song, and what the pictures are to be about. */
type For = Pick<Search, 'song' | 'theme'>;

/** A new search: five pictures as far apart as they come, whatever was liked before. */
export function begin(liked: readonly GeneratedSpec[], seed: number, { song, theme }: For = {}): Search {
  const set = propose([], SET, luck(seed, 0), theme).map((spec) => ({ spec }));
  return { seed, song, theme, rounds: [set], at: set[0]!.spec, liked };
}

/** Whether anything was said in this search yet. */
export const isAnswered = (s: Search): boolean => s.rounds.some((round) => round.some((p) => p.vote));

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
    : [...under, begin(all, seed, to)];
}

/** The steps after a picture of the search was used: next time a new one begins, and Back returns to this one. */
export const finish = (steps: readonly Search[], seed: number): Search[] => [
  ...steps,
  begin(steps.at(-1)!.liked, seed),
];

/** The liked ones: what was liked in this search, and what was liked before it; the newest first. */
export function likedWhen(s: Search): { now: GeneratedSpec[]; earlier: GeneratedSpec[] } {
  const said = new Set(s.rounds.flat().flatMap((p) => (p.vote === 'like' ? [recipeKey(p.spec)] : [])));
  const isNow = (l: GeneratedSpec) => said.has(recipeKey(l));
  return { now: s.liked.filter(isNow), earlier: s.liked.filter((l) => !isNow(l)) };
}

/** The next five, whether all of this set are answered or not. */
export function nextSet(s: Search): Search {
  const set = propose(s.rounds, SET, luck(s.seed, s.rounds.length), s.theme).map((spec) => ({ spec }));
  return { ...s, rounds: [...s.rounds, set], at: set[0]!.spec };
}

/** The next five are about `theme`, or without one about anything, and so are the sets after them. */
export const choose = (s: Search, theme: Theme | undefined): Search => nextSet({ ...s, theme });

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
  const [other] = propose(
    s.rounds,
    1,
    luck(s.seed ^ 0x5bd1e995, s.rounds.flat().length + hash(recipeKey(spec))),
    s.theme,
  );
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

/** The parts a sentence can name, the most telling first, and their names as the mixer has them. */
const PARTS = ['light', 'symbol', 'shade', 'shape', 'dust'] as const;
const WORD = {
  colors: 'colours',
  light: 'light',
  symbol: 'symbol',
  shade: 'shadow',
  shape: 'pattern',
  dust: 'particles',
};
type Part = keyof typeof WORD;
/** To the eye two recipes have the same colours: of one group and near, or very near. */
function sameColors(a: GeneratedSpec, b: GeneratedSpec): boolean {
  const lab = [a, b].map((s) => [...oklab(s.colors[1]), ...oklab(s.colors[2])]);
  const apart = Math.hypot(...lab[0]!.map((v, i) => v - lab[1]![i]!));
  return apart < (groupOf(a.colors) === groupOf(b.colors) ? 0.16 : 0.1);
}

/**
 * The sentence under the picture: what it has of the liked one it is most like, and what is new. It comes from the two
 * recipes, so that it never promises what the picture does not show. `sung` are the themes of the song.
 */
export function because(s: Search, sung: readonly Theme[] = []): string {
  const { at: spec, theme } = s;
  const seen = setOf(s).find((p) => same(p.spec, spec));
  // Not of the set, it is from the row.
  if (!seen || seen.vote === 'like') return 'You liked this one.';
  const before = s.rounds.slice(0, -1).flat();
  const about = theme && THEME[theme].said;
  if (about && !before.some((p) => p.vote))
    return `Five ${about}${sung.includes(theme) ? ', because your song speaks of it' : ''}.`;
  if (s.rounds.length === 1) return 'What you like shapes the next five.';
  const liked = before.flatMap((p) => (p.vote === 'like' ? [p.spec] : [])).reverse();
  if (!liked.length) return about ? `Something different, ${about}.` : 'Something different.';
  const kept = (l: GeneratedSpec) => PARTS.filter((p) => shows(l, p) && shows(l, p) === shows(spec, p));
  // The newest of those it has most in common with.
  const like = liked.reduce((a, b) => (kept(b).length > kept(a).length ? b : a));
  const parts: Part[] = kept(like);
  const colors = sameColors(like, spec);
  // The theme is what is new.
  const turned = theme && !hasTheme(like, theme) && about;
  if (!parts.length)
    return liked.some((l) => sameColors(l, spec))
      ? `Colours like those you liked, ${turned || 'in a new picture'}.`
      : `Something new${turned ? `, ${turned}` : ''}.`;
  if (colors) parts.splice(1, 0, 'colors');
  const said = `The ${parts
    .slice(0, 2)
    .map((p) => WORD[p])
    .join(' and ')} you liked`;
  if (turned) return `${said}, ${turned}.`;
  // What has come is seen before what has gone.
  const now = PARTS.find((p) => shows(spec, p) && shows(spec, p) !== shows(like, p));
  if (!colors)
    return `${said}, in ${parts.length > 1 || !now || now === 'dust' ? 'new colours' : 'a new picture'}.`;
  const gone = PARTS.find((p) => shows(like, p) && !shows(spec, p));
  if (now === 'dust') return `${said}, with ${shows(like, now) ? 'other' : 'some'} particles.`;
  if (now) return `${said}, with ${shows(like, now) ? 'another' : 'a'} ${WORD[now]}.`;
  return gone ? `${said}, without the ${WORD[gone]}.` : `${said}, a little different.`;
}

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
  steps: { seed: number; song?: string; theme?: Theme; rounds: number[][]; at: number; liked: number[] }[];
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
  const all = steps.map(({ seed, song, theme, rounds, at, liked }) => ({
    seed,
    song,
    theme,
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
    return steps.map(({ seed, song, theme, rounds, at, liked }) => {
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
      return { seed, song, theme, rounds: shown, at: recipe(at), liked: liked.map(recipe) };
    });
  } catch {
    return [];
  }
}
