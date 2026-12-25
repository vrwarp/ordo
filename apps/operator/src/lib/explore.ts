/**
 * More like this, less like this (design/32 "Finding one"): Surprise me with odds that learn.
 *
 * Surprise me draws every part of a recipe by fixed odds. Here the votes change the odds of each choice by its traits: the
 * option itself, its family, that there is such a layer at all, how many layers there are. So a vote on one candle counts
 * a little for every fire too: nobody meets the same of 107 lights twice by chance.
 *
 * The first set goes from one light alone to a fuller picture, each unlike the others. Every set after it has a relative of
 * each picture just liked (up to RELATIVES), new pictures by the learned odds, and, last, one from outside: a plain
 * surprise, of some the one least like all that was shown and without what got "less", in colours of which the set has
 * not two already. After only "less" the odds of what was in those pictures fall, so the next set is of other things.
 * Pure: the same rounds and the same `random` give the same set.
 */
import type { GeneratedSpec } from '@ordo/domain';
import { PALETTE, PALETTE_GROUPS } from '@ordo/renderer/motion/palettes.ts';
import { oklab } from '@ordo/renderer/motion/oklab.ts';
import {
  FINISHES,
  families,
  GROUNDS,
  isKnown,
  LAYER_BLEND,
  MIRRORS,
  type OptionLayer,
  SAFE,
  shows,
  surprise,
  withBlend,
  withOption,
} from './mixer.ts';

export type Vote = 'more' | 'less';
/** A picture that was shown; without a vote it was not judged. */
export type Seen = { spec: GeneratedSpec; vote?: Vote };
export type Round = readonly Seen[];

/** How strongly the odds follow the votes. */
const PULL = 40;
/** At most so many relatives in a set, and how surely a relative keeps each part of its parent. */
const RELATIVES = 3;
const KEEP = 0.8;
/** Pictures with more than this in common (1 is all) are too alike to show both. */
const ALIKE = 0.8;
/** So many recipes are made for a place in the set before the least alike of them has to do. */
const TRIES = 12;
/** The most of shadow, pattern, particles and symbol in a new picture, and the most when grace note and mirror count too. */
const MOST = 2;
const MOST_OF_ALL = 3;
/** So many sets are the beginning, where new pictures try more colours than the votes ask for. */
const EARLY = 4;
/** Votes older than so many sets are not asked any more: it would take ever longer, and people change. */
const MEMORY = 16;

/** What a picture is, as the votes see it: how much it has of each trait. */
type Traits = Map<string, number>;
type Choice<V> = { value: V; odds: number; traits: Traits };
const NONE: Traits = new Map();

/** The parts of a picture, and how much each catches the eye: so much of a vote is about it. */
const WEIGHT = {
  field: 0.6,
  light: 1,
  shade: 1,
  shape: 1,
  dust: 0.6,
  symbol: 0.8,
  grace: 0.3,
  mirror: 0.5,
  finish: 0.4,
};
const LAYERS = Object.keys(WEIGHT) as OptionLayer[];
/** What may lie over the light, and all that is large enough to know a picture by. */
const OVER = ['shade', 'shape', 'dust', 'symbol'] as const;
const LARGE = ['light', ...OVER] as const;
/** What the pictures of the first set have over their light, one thing each: then an answer tells what it was about. */
const FIRST = [undefined, 'shade', 'dust', 'shape'] as const;

const OPTION = new Map<string, Traits>();
for (const layer of LAYERS)
  for (const [family, list] of families(layer))
    for (const [key] of list) {
      const traits: Traits = new Map([
        [`${layer} ${key}`, 0.6 * WEIGHT[layer]],
        [`${layer}: ${family}`, 0.7 * WEIGHT[layer]],
      ]);
      if (layer !== 'field' && layer !== 'light') traits.set(layer, 0.6 * WEIGHT[layer]).set('layers', 0.3);
      OPTION.set(`${layer} ${key}`, traits);
    }

/** The choices of a layer; one named twice has twice the odds. */
const choices = (layer: string, keys: readonly string[]): Choice<string>[] =>
  [...new Set(keys)].map((value) => ({
    value,
    odds: keys.filter((k) => k === value).length / keys.length,
    traits: OPTION.get(`${layer} ${value}`) ?? NONE,
  }));
const all = (layer: OptionLayer) =>
  choices(
    layer,
    families(layer).flatMap(([, list]) => list.map(([key]) => key)),
  );

/** What Surprise me chooses from. */
const FROM: Record<OptionLayer, Choice<string>[]> = {
  field: choices('field', GROUNDS),
  light: all('light'),
  shade: all('shade'),
  shape: all('shape'),
  dust: all('dust'),
  symbol: all('symbol'),
  grace: all('grace'),
  mirror: choices('mirror', MIRRORS),
  finish: choices('finish', FINISHES),
};
/** How often Surprise me takes a layer at all, as measured: the odds are in `surprise` itself, not in a list. */
export const CHANCE: Record<OptionLayer, number> = {
  field: 1,
  light: 1,
  shade: 0.55,
  shape: 0.33,
  dust: 0.65,
  symbol: 0.1,
  grace: 0.5,
  mirror: 0.1,
  finish: 0.25,
};
const BLENDS: Partial<Record<OptionLayer, Choice<string>[]>> = {
  shade: choices('blend', SAFE.shade),
  shape: choices('blend', SAFE.shape),
  dust: choices('blend', SAFE.dust),
};

const GROUP = new Map(PALETTE_GROUPS.flatMap(([name, ids]) => ids.map((id) => [PALETTE[id].join(), name])));
/** The group of a palette; colours of one's own are a group of their own. */
export const groupOf = (colors: GeneratedSpec['colors']): string => GROUP.get(colors.join()) ?? colors.join();
/** The middle of all palettes in Oklab: the body's lightness, red and yellow, then the light's. */
const MIDDLE = [0.44, 0.03, 0, 0.87, 0.02, 0.04];
/** Of colours: the palette, its group, and how light, how red and how yellow they are. */
function ofColors(colors: GeneratedSpec['colors']): Traits {
  const [, body, light] = colors.map(oklab);
  const traits: Traits = new Map([...body!, ...light!].map((v, i) => [`tone ${i}`, (v - MIDDLE[i]!) * 5]));
  if (GROUP.has(colors.join())) traits.set(`palette ${colors}`, 0.3).set(`palette: ${groupOf(colors)}`, 0.7);
  return traits;
}
const COLORS: Choice<GeneratedSpec['colors']>[] = PALETTE_GROUPS.flatMap(([, ids]) =>
  ids.map((id) => ({
    value: PALETTE[id],
    odds: 1 / Object.keys(PALETTE).length,
    traits: ofColors(PALETTE[id]),
  })),
);
const listed = new Map(COLORS.map((c) => [c.value.join(), c]));
const ofEnergy = (energy: number): Traits =>
  new Map([
    ['energy', (energy - 0.33) * 2.5],
    [energy < 0.2 ? 'still' : energy < 0.45 ? 'slow' : 'lively', 0.3],
  ]);

const optionsOf = (spec: GeneratedSpec, layers: readonly OptionLayer[]) =>
  layers.flatMap((l) => OPTION.get(`${l} ${shows(spec, l)}`) ?? []);
const largeOptions = (spec: GeneratedSpec) => optionsOf(spec, LARGE);
const colorsOf = (spec: GeneratedSpec) => listed.get(spec.colors.join())?.traits ?? ofColors(spec.colors);

function traitsOf(spec: GeneratedSpec): Traits {
  const sum: Traits = new Map();
  for (const part of [colorsOf(spec), ofEnergy(spec.energy), ...optionsOf(spec, LAYERS)])
    for (const [k, v] of part) sum.set(k, (sum.get(k) ?? 0) + v);
  return sum;
}
/** The traits of the average surprise; the rare ones are left out, they would only cost time. */
const USUAL: Traits = new Map();
for (const layer of LAYERS)
  for (const c of FROM[layer])
    for (const [k, v] of c.traits) USUAL.set(k, (USUAL.get(k) ?? 0) + v * c.odds * CHANCE[layer]);
for (const c of COLORS) for (const [k, v] of c.traits) USUAL.set(k, (USUAL.get(k) ?? 0) + v * c.odds);
for (const [k, v] of USUAL) if (Math.abs(v) < 0.03) USUAL.delete(k);

/** How much two pictures have in common, or what a picture is worth by the `taste` that was learned. */
function common(a: Traits, b: Traits): number {
  let sum = 0;
  for (const [k, v] of a) sum += v * (b.get(k) ?? 0);
  return sum;
}

/**
 * The worth of every trait, as likely as the votes make it (ridge regression, solved by votes, of which there are far
 * fewer than traits). A vote is about what its picture has more of than others: the traits count from half way between
 * the average of its set and the average surprise. The 1 added to what two votes have in common stands for how this person
 * votes as a rule, so that somebody who says "less" to nearly all does not make every trait bad.
 * To pass over a picture beside one that got a vote is a weak answer between the two: of someone who only ever says
 * "less" it is the only good word there is.
 */
function learn(rounds: readonly Round[]): Traits {
  const judged = rounds.filter((round) => round.some((s) => s.vote)).slice(-MEMORY);
  const votes = judged.flatMap((round) => {
    const set = round.map((s) => traitsOf(s.spec));
    return round.map((s, i) => {
      const traits = new Map(set[i]);
      for (const other of set)
        for (const [k, v] of other) traits.set(k, (traits.get(k) ?? 0) - v / 2 / set.length);
      for (const [k, v] of USUAL) traits.set(k, (traits.get(k) ?? 0) - v / 2);
      return { traits, says: s.vote === 'more' ? 1 : s.vote ? -1 : 0, noise: s.vote ? 1 : 2 };
    });
  });
  const shares = solve(
    votes.map((a, i) =>
      votes.map((b, j) => (j < i ? 0 : common(a.traits, b.traits) + 1 + (i === j ? a.noise : 0))),
    ),
    votes.map((v) => v.says),
  );
  const worth: Traits = new Map();
  votes.forEach(({ traits }, i) => {
    for (const [k, v] of traits) worth.set(k, (worth.get(k) ?? 0) + shares[i]! * v);
  });
  return worth;
}

/** The x with a x = b, for a symmetric positive `a` of which only the upper half is read. Changes both. */
function solve(a: number[][], b: number[]): number[] {
  const n = b.length;
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) {
      const f = a[i]![j]! / a[i]![i]!;
      for (let k = j; k < n; k++) a[j]![k]! -= f * a[i]![k]!;
      b[j]! -= f * b[i]!;
    }
  for (let i = n - 1; i >= 0; i--) {
    for (let k = i + 1; k < n; k++) b[i]! -= a[i]![k]! * b[k]!;
    b[i]! /= a[i]![i]!;
  }
  return b;
}

const two = (n: number) => Math.round(n * 100) / 100;
/** The kind of colours and the large options: two recipes that share them all are the same picture to a person. */
const gist = (spec: GeneratedSpec) => [groupOf(spec.colors), ...LARGE.map((l) => shows(spec, l))].join();

/** The next `count` pictures after these rounds. `random` gives numbers from 0 up to 1, as Math.random does. */
export function propose(rounds: readonly Round[], count: number, random: () => number): GeneratedSpec[] {
  const taste = learn(rounds);
  const past = rounds.flat().map((s) => s.spec);
  const set: GeneratedSpec[] = [];
  const pulls = new Map<Traits, number>();
  /** How many times as likely the votes make a choice: 1 if they say nothing about it. */
  const pull = (traits: Traits) => {
    let p = pulls.get(traits);
    if (p === undefined) pulls.set(traits, (p = Math.exp(PULL * common(traits, taste))));
    return p;
  };
  /** The colours and large options in this set: it has none of them twice. */
  const inSet = new Set<Traits>();
  /** Those, and the large options of every set before: a picture that is no relative has none of them. */
  const seen = new Set<Traits>(rounds.flat().flatMap((s) => largeOptions(s.spec)));

  /** How many pictures of the set have colours of the same group. */
  const withGroupOf = (colors: GeneratedSpec['colors']) =>
    set.filter((s) => groupOf(s.colors) === groupOf(colors)).length;

  /** Surprise me by the learned odds. With a `parent`, a relative of it: most of its parts stay. */
  function mix(parent?: GeneratedSpec, force = false): GeneratedSpec {
    // With `force` one of these is not as the parent has it, whatever the odds say; a new picture surely gets a shadow
    // or particles.
    const parts = (['colors', ...LARGE] as const).filter(
      (p) =>
        (p === 'colors' ? parent : shows(parent, p)) || p === 'dust' || (p === 'shade' && !parent?.shape),
    );
    const changed = force && parts[Math.floor(random() * parts.length)];
    /** One of the list by odds and votes, or none if `chance` is under 1; `old`, what the parent has, comes first. */
    const pick = <V>(part: string, list: readonly Choice<V>[], old: V | undefined, chance = 1) => {
      const free = list.filter((c) => !(parent ? inSet : seen).has(c.traits));
      const from: Choice<V | undefined>[] = free.length ? free : [...list];
      // A recipe made by hand may have what Surprise me never takes.
      if (old !== undefined && !list.some((c) => c.value === old))
        from.push({ value: old, odds: 0, traits: NONE });
      if (chance < 1) from.push({ value: undefined, odds: 1 / chance - 1, traits: NONE });
      const total = from.reduce((sum, c) => sum + c.odds, 0);
      const keep = parent && part !== changed && from.some((c) => c.value === old) ? KEEP : 0;
      const odds = from.map((c) => {
        if (part === changed && c.value === old) return 0;
        return (((1 - keep) * c.odds) / total + (c.value === old ? keep : 0)) * pull(c.traits);
      });
      let at = random() * odds.reduce((sum, o) => sum + o, 0);
      const hit = odds.findIndex((o) => (at -= o) < 0);
      return from[Math.max(hit, 0)]!.value;
    };

    const light = pick('light', FROM.light, parent?.light)!;
    // The plain and the limb of a world belong to their lights. A ground that two of the set have is enough of it: it
    // fills the picture, and five with the same look like one. The haze is no more than a glow.
    const isFree = (field: string) => field === 'haze' || set.filter((s) => s.field === field).length < 2;
    const ground =
      parent && !['plain', 'limb'].includes(parent.field) && isFree(parent.field) ? parent.field : undefined;
    // At first two of a colour group are enough, and a new picture goes elsewhere: nobody knows yet if the colour was
    // liked or what was drawn in it. Later the votes have said.
    const others = COLORS.filter((c) => rounds.length >= EARLY || withGroupOf(c.value) < 2);
    const paces = Array.from({ length: 12 }, () => two(0.05 + random() * 0.55));
    let spec: GeneratedSpec = {
      v: 1,
      field:
        light === 'horizon'
          ? 'limb'
          : pick(
              'field',
              FROM.field.filter((c) => isFree(c.value)),
              ground,
            )!,
      colors: pick(
        'colors',
        parent || !others.length ? COLORS : others,
        parent && (listed.get(parent.colors.join())?.value ?? parent.colors),
      )!,
      energy: pick(
        'energy',
        paces.map((value) => ({ value, odds: 1 / 12, traits: ofEnergy(value) })),
        parent?.energy,
      )!,
      sun: parent?.sun ?? two(0.1 + random() * 0.8),
      x: parent?.x ?? two(random() * 0.6 - 0.3),
      seed: parent?.seed ?? Math.floor(random() * 10_000),
    };
    spec = withOption(spec, 'light', light);
    // A relative may have one layer more than its parent, but no more than MOST unless the parent has: under two new ones
    // nobody would know the parent again.
    const its = OVER.filter((l) => shows(parent, l)).length;
    let room = parent ? Math.max(Math.min(its + 1, MOST), its) : MOST;
    const addLayer = (layer: OptionLayer, chance: number) => {
      const key = pick(layer, FROM[layer], shows(parent, layer), chance);
      if (!key) return;
      spec = withOption(spec, layer, key);
      if (layer === 'symbol' && parent?.symbol === key && (parent.light === 'hill') === (light === 'hill'))
        for (const k of ['symbolStyle', 'shadow', 'y', 'height'] as const)
          if (parent[k] !== undefined) spec = { ...spec, [k]: parent[k] };
      const blend = LAYER_BLEND[layer];
      if (!blend) return;
      const old = parent?.[layer] === key ? (parent[blend.field] ?? blend.plain) : undefined;
      spec = withBlend(spec, layer, pick('blend', BLENDS[layer]!, old)!);
    };
    // What the parent has comes first, before a new layer takes its room.
    for (const layer of [...OVER].sort((a, b) => Number(!shows(parent, a)) - Number(!shows(parent, b)))) {
      // A pattern with a shadow or a symbol is often too much: only where the parent has both.
      const over = layer === 'shape' ? spec.shade || spec.symbol : layer !== 'dust' && spec.shape;
      if (!room || (over && !shows(parent, layer))) continue;
      addLayer(layer, layer === 'symbol' ? (light === 'hill' ? 0.6 : 0.15) : layer === 'dust' ? 0.65 : 0.55);
      if (spec[layer]) room--;
    }
    const many = () => [...OVER, 'grace' as const].filter((l) => spec[l]).length;
    if (parent?.grace || many() < MOST_OF_ALL) addLayer('grace', 0.5);
    if (parent?.mirror || many() < MOST_OF_ALL) addLayer('mirror', 0.1);
    addLayer('finish', 0.25);
    return spec;
  }

  const shown = past.map(traitsOf);
  const gists = new Set(past.map(gist));
  /** Into the set: the first recipe with less than `enough` in common with all shown, or else the best of the tries. */
  function addPicture(enough: number, make: (force: boolean) => GeneratedSpec) {
    let best: { spec: GeneratedSpec; traits: Traits; cost: number } | undefined;
    for (let i = 0; i < TRIES || !best; i++) {
      const spec = i < 2 * TRIES ? make(i >= TRIES / 2) : surprise(random);
      // The end of the patience is for a `random` that always says the same.
      if (gists.has(gist(spec)) && i < 9 * TRIES) continue;
      const traits = traitsOf(spec);
      const size = Math.sqrt(common(traits, traits));
      const near = Math.max(...shown.map((s) => common(s, traits) / size / Math.sqrt(common(s, s))));
      const worth = common(traits, taste);
      // The best is the least alike and the best liked. One from outside only has to be free of what was not liked:
      // chosen by what was, it would be a fifth of the same.
      const cost = near - (enough < 0 ? Math.min(0, worth) : worth);
      if (!best || near < enough || cost < best.cost) best = { spec, traits, cost };
      if (near < enough) break;
    }
    set.push(best!.spec);
    shown.push(best!.traits);
    gists.add(gist(best!.spec));
    for (const part of [colorsOf(best!.spec), ...largeOptions(best!.spec)]) {
      inSet.add(part);
      seen.add(part);
    }
  }

  // An option this build does not know cannot be drawn, nor its relatives.
  const liked = (round: Round) =>
    round.filter((s) => s.vote === 'more' && isKnown(s.spec)).map((s) => s.spec);
  const outside = rounds.length ? Math.floor(count / 5) : count;
  const parents = rounds
    .slice(-2)
    .flatMap(liked)
    .reverse()
    .slice(0, Math.min(RELATIVES, count - outside));
  for (const parent of parents) addPicture(ALIKE, (force) => mix(parent, force));
  while (set.length < count - outside) addPicture(ALIKE, () => mix());
  /** One from outside or, before there are votes, one of the first set. */
  const elsewhere = () => {
    const at = set.length % 5;
    const isWrong = (spec: GeneratedSpec) =>
      rounds.length
        ? withGroupOf(spec.colors) > 1
        : // The fifth is as Surprise me makes it, but not a crowded one.
          at === FIRST.length && OVER.filter((l) => shows(spec, l)).length > MOST;
    let spec = surprise(random);
    for (let i = 0; i < TRIES && isWrong(spec); i++) spec = surprise(random);
    if (rounds.length || at === FIRST.length) return spec;
    const its = FIRST[at];
    for (const l of [...OVER, 'mirror'] as const) if (l !== its) spec = withOption(spec, l, undefined);
    if (its && !spec[its])
      spec = withOption(spec, its, FROM[its][Math.floor(random() * FROM[its].length)]!.value);
    return spec;
  };
  // No two pictures are less alike than -1, so every try is made and the best of them wins.
  while (set.length < count) addPicture(-1, elsewhere);
  return set;
}
