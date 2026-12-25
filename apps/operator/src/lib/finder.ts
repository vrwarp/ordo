/**
 * The rules of the finder (design/32 "Finding one"): what is on the screen, what an answer does to it, and the sentence
 * that says what came of the answers before. Pure; the page is views/editor/BackgroundFinder.tsx, the choosing itself
 * lib/explore.ts.
 */
import { GeneratedSpec } from '@ordo/domain';
import { PALETTE, PALETTE_GROUPS } from '@ordo/renderer/motion/palettes.ts';
import { motionScene, oklab } from '@ordo/renderer/motion/spec.ts';
import { propose, type Round, type Seen, type Vote } from './explore.ts';

/** How many pictures a set has. */
export const SET = 5;
/** How many liked ones are kept, the newest. */
export const LIKED = 24;

/** Where a search stands. Nothing changes it: every step makes a new one, and Back is the one before. */
export type Search = {
  /** The luck of this search: with it the same answers bring the same pictures. */
  seed: number;
  /** The last is the set on the screen; behind its five may stand a liked one that was answered again. */
  rounds: readonly Round[];
  /** The picture shown large: one of the set, or a liked one. */
  at: GeneratedSpec;
  /** What was liked, in this search and before it, the newest first. */
  liked: readonly GeneratedSpec[];
};

/** One recipe, one name, whatever the order it is written in. */
export const recipeKey = (spec: GeneratedSpec): string => JSON.stringify(Object.entries(spec).sort());
const same = (a: GeneratedSpec, b: GeneratedSpec) => a === b || recipeKey(a) === recipeKey(b);

/** The luck of a step: numbers from 0 to 1, always the same for the same search and step. */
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

/** A new search: five pictures as far apart as they come, whatever was liked before. */
export function begin(liked: readonly GeneratedSpec[], seed: number): Search {
  const set = propose([], SET, luck(seed, 0)).map((spec) => ({ spec }));
  return { seed, rounds: [set], at: set[0]!.spec, liked };
}

/** The next five, whether all of this set were answered or not. */
export function nextSet(s: Search): Search {
  const set = propose(s.rounds, SET, luck(s.seed, s.rounds.length)).map((spec) => ({ spec }));
  return { ...s, rounds: [...s.rounds, set], at: set[0]!.spec };
}

/**
 * The answer to the picture shown large, and on to the next one without an answer; after the last of the five comes the
 * next set. A liked one from before that is answered again counts as answered now.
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
  const liked = vote === 'more' ? [s.at, ...others].slice(0, LIKED) : others;
  const after: Search = { ...s, rounds, liked };
  const set = setOf(after);
  const next = [...set.slice(place + 1), ...set].find((p) => !p.vote);
  return next ? { ...after, at: next.spec } : nextSet(after);
}

/** The picture shown large is another one, of the set or of the liked ones. */
export const look = (s: Search, at: GeneratedSpec): Search => ({ ...s, at });

/** This computer cannot draw `spec`: another takes its place in the set, and it never counts as shown. */
export function replace(s: Search, spec: GeneratedSpec): Search {
  const [other] = propose(
    s.rounds,
    1,
    luck(s.seed ^ 0x5bd1e995, s.rounds.flat().length + hash(recipeKey(spec))),
  );
  const last = s.rounds.at(-1)!.map((p) => (same(p.spec, spec) ? { spec: other! } : p));
  return {
    ...s,
    rounds: [...s.rounds.slice(0, -1), last],
    at: same(s.at, spec) ? other! : s.at,
    liked: s.liked.filter((l) => !same(l, spec)),
  };
}
const hash = (text: string) => [...text].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) | 0, 7);

/** What comes after the last answer of the set, for either answer, to have it ready: none while more are to be said. */
export function ahead(s: Search): GeneratedSpec[] {
  const open = setOf(s).filter((p) => !p.vote);
  if (open.length !== 1) return [];
  const [more, less] = (['more', 'less'] as const).map((v) => answer(look(s, open[0]!.spec), v).at);
  return same(more!, less!) ? [more!] : [more!, less!];
}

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
const shows = (s: GeneratedSpec, part: (typeof PARTS)[number]) =>
  part === 'symbol' && !s.symbolStyle ? undefined : s[part];
const GROUP = new Map(PALETTE_GROUPS.flatMap(([name, ids]) => ids.map((id) => [PALETTE[id].join(), name])));
/** To the eye two recipes have the same colours: of one group and near, or very near. */
function sameColors(a: GeneratedSpec, b: GeneratedSpec): boolean {
  const lab = [a, b].map((s) => [...oklab(s.colors[1]), ...oklab(s.colors[2])]);
  const apart = Math.hypot(...lab[0]!.map((v, i) => v - lab[1]![i]!));
  return apart < (GROUP.get(a.colors.join()) === GROUP.get(b.colors.join()) ? 0.16 : 0.1);
}

/**
 * The sentence under the picture: what it has of the liked one it is most like, and what is new. It comes from the two
 * recipes, so that it never promises what the picture does not show.
 */
export function because(s: Search): string {
  const spec = s.at;
  const set = setOf(s);
  if (!set.some((p) => same(p.spec, spec))) return 'You liked this one.';
  if (s.rounds.length === 1) return 'Your answers shape the next five.';
  const before = s.rounds.slice(0, -1).flat();
  const liked = before.flatMap((p) => (p.vote === 'more' ? [p.spec] : [])).reverse();
  if (!liked.length) return 'Something different.';
  const kept = (l: GeneratedSpec) => PARTS.filter((p) => shows(l, p) && shows(l, p) === shows(spec, p));
  // The newest of those it has most in common with.
  const like = liked.reduce((a, b) => (kept(b).length > kept(a).length ? b : a));
  const parts: Part[] = kept(like);
  const colors = sameColors(like, spec);
  if (!parts.length)
    return liked.some((l) => sameColors(l, spec))
      ? 'Colours like those you liked, in a new picture.'
      : 'Something new.';
  if (colors) parts.splice(1, 0, 'colors');
  const said = `The ${parts
    .slice(0, 2)
    .map((p) => WORD[p])
    .join(' and ')} you liked`;
  // What has come is seen before what has gone.
  const now = PARTS.find((p) => shows(spec, p) && shows(spec, p) !== shows(like, p));
  if (!colors)
    return `${said}, in ${parts.length > 1 || !now || now === 'dust' ? 'new colours' : 'a new picture'}.`;
  const gone = PARTS.find((p) => shows(like, p) && !shows(spec, p));
  if (now === 'dust') return `${said}, with ${shows(like, now) ? 'other' : 'some'} particles.`;
  if (now) return `${said}, with ${shows(like, now) ? 'another' : 'a'} ${WORD[now]}.`;
  return gone ? `${said}, without the ${WORD[gone]}.` : `${said}, a little different.`;
}

/** The liked ones with their small stills (data URLs), kept in this browser: `localStorage`, or nothing where it is refused. */
export type Kept = { spec: GeneratedSpec; still?: string };
const KEY = 'ordo.finder.liked';
type Store = Pick<Storage, 'getItem' | 'setItem'>;

export function readLiked(store: Store | undefined): Kept[] {
  try {
    const all: unknown = JSON.parse(store?.getItem(KEY) ?? '[]');
    return (Array.isArray(all) ? all : []).slice(0, LIKED).flatMap((k: Partial<Kept> | null) => {
      const spec = GeneratedSpec.safeParse(k?.spec);
      // What this version cannot draw is left out.
      if (!spec.success || !motionScene(spec.data)) return [];
      return [
        { spec: spec.data, ...(/^data:image\/jpeg;/.test(String(k?.still)) ? { still: k!.still! } : {}) },
      ];
    });
  } catch {
    return [];
  }
}

export function writeLiked(store: Store | undefined, liked: readonly Kept[]): void {
  try {
    store?.setItem(KEY, JSON.stringify(liked));
  } catch {
    // Full, or refused: the liked ones are there until the page is closed.
  }
}
