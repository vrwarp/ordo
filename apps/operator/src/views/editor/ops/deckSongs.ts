import {
  arrangedSections,
  backgroundOf,
  formatSongCredits,
  isTitleSectionId,
  newId,
  type Presentation,
  type Slide,
  type SlideObject,
  type SongSlide,
  type TextObject,
} from '@ordo/domain';
import { parseArrangement, sectionCode } from '../../../lib/arrangement.ts';
import { cloneSlide, lyricObject } from '../ops.ts';
import { deckThemeOf, inThemeOf } from './deckLook.ts';
import { slideOf } from './layouts.ts';
import { CREDITS_ROLE, cutSection, isCredits, type LinesLeft, type LinesWhy, wordsBox } from './deckLines.ts';

/*
 * Songs in a deck (design/31 W14). A song is put in as ordinary slides that carry `Slide.song`. What a song is in the
 * deck (its parts, their order) is always read from the slides themselves, so any way of editing them holds. Pure.
 */

export { CREDITS_ROLE };
export type SongLookKind = 'song' | 'deck';

type Tagged = Slide & { song: SongSlide };
/** Someone else's version of a slide, kept beside it after a clash (W4), is no part of the song until it is chosen. */
const isTagged = (s: Slide | undefined): s is Tagged => !!s?.song && !s.secondOf;

/** One singing of a section. */
export type SongPart = {
  part: string;
  code: string;
  label: string;
  n: number;
  /** Next passes over all of it: the order leaves it out. */
  hidden: boolean;
  slides: Tagged[];
};
export type DeckSong = { use: string; of: string; title: string; parts: SongPart[] };

const allSlides = (p: Pick<Presentation, 'sections'>): Slide[] => p.sections.flatMap((s) => s.slides);
export const hasSongs = (p: Pick<Presentation, 'sections'>): boolean =>
  p.sections.some((s) => s.slides.some(isTagged));

function partsIn(slides: readonly Slide[], use?: string): SongPart[] {
  const byId = new Map<string, SongPart>();
  for (const s of slides) {
    if (!isTagged(s) || (use !== undefined && s.song.use !== use)) continue;
    const { part, code, label, n } = s.song;
    const had = byId.get(part);
    if (had) {
      had.slides.push(s);
      had.hidden &&= !!s.hidden;
    } else byId.set(part, { part, code, label, n, hidden: !!s.hidden, slides: [s] });
  }
  return [...byId.values()];
}

/** A contiguous run of slides that move as one: a single slide, or every slide of one stanza (`song.part`). */
export type SlideUnit = {
  /** Leading slide id (the first slide in the unit). */
  id: string;
  /** The stanza id when this unit is a tagged song stanza. */
  part?: string;
  slides: Slide[];
};

/** Partition a section's slides into movable units, locking adjacent slides of the same stanza together. */
export function slideUnits(slides: readonly Slide[]): SlideUnit[] {
  const out: SlideUnit[] = [];
  for (const s of slides) {
    const part = isTagged(s) ? s.song.part : undefined;
    const prev = out.at(-1);
    if (part && prev?.part === part) prev.slides.push(s);
    else out.push({ id: s.id, ...(part ? { part } : {}), slides: [s] });
  }
  return out;
}

/** All tagged slides of `slideId`'s stanza in deck order, or empty when `slideId` is not a tagged song slide. */
export function stanzaSlides(p: Pick<Presentation, 'sections'>, slideId: string): Slide[] {
  const all = allSlides(p);
  const own = all.find((s) => s.id === slideId);
  if (!isTagged(own)) return [];
  return all.filter((s) => isTagged(s) && s.song.part === own.song.part);
}

/** `ids` expanded with every other slide of each stanza they touch, in the deck's order. */
export function expandStanzas(p: Pick<Presentation, 'sections'>, ids: readonly string[]): string[] {
  if (!ids.length || !hasSongs(p)) return [...ids];
  const wanted = new Set(ids);
  const parts = new Set<string>();
  const all = allSlides(p);
  for (const s of all) if (wanted.has(s.id) && isTagged(s)) parts.add(s.song.part);
  if (!parts.size) return [...ids];
  return all.filter((s) => wanted.has(s.id) || (isTagged(s) && parts.has(s.song.part))).map((s) => s.id);
}

/** The song slide `slideId` belongs to, as it stands in the deck. */
export function songAt(
  p: Pick<Presentation, 'sections'>,
  slideId: string | undefined,
): { song: DeckSong; part: SongPart } | undefined {
  const slides = allSlides(p);
  const s = slides.find((x) => x.id === slideId);
  if (!isTagged(s)) return undefined;
  const parts = partsIn(slides, s.song.use);
  return {
    song: { use: s.song.use, of: s.song.of, title: s.song.title, parts },
    part: parts.find((x) => x.part === s.song.part)!,
  };
}

/** "V1 C V2 C B": the parts Next shows. */
export const orderText = (song: Pick<DeckSong, 'parts'>): string =>
  song.parts
    .filter((x) => !x.hidden)
    .map((x) => x.code)
    .join(' ');

/** Which singing of its section `part` is, and of how many; a part left out is none of them. */
export function repeatOf(song: Pick<DeckSong, 'parts'>, part: SongPart): { at: number; of: number } {
  const same = song.parts.filter((x) => x.code === part.code && !x.hidden);
  return { at: same.findIndex((x) => x.part === part.part) + 1, of: same.length };
}

/** The other slides that show the same as slide `id`, and change with it. */
export function repeatSlides(p: Pick<Presentation, 'sections'>, id: string): string[] {
  const all = allSlides(p);
  const own = all.find((s) => s.id === id);
  if (!isTagged(own)) return [];
  const it = own.song;
  return all
    .filter(
      (s) =>
        s.id !== id &&
        isTagged(s) &&
        s.song.use === it.use &&
        s.song.code === it.code &&
        s.song.key === it.key,
    )
    .map((s) => s.id);
}

export type SongTag = { text: string; part: string; use: string; code: string; hidden: boolean };
/** What the tile of each song slide says: "Chorus · 1 of 3". */
export function songTags(p: Pick<Presentation, 'sections'>): Map<string, SongTag> {
  const out = new Map<string, SongTag>();
  if (!hasSongs(p)) return out;
  const parts = partsIn(allSlides(p));
  for (const x of parts) {
    const { use } = x.slides[0]!.song;
    const { at, of } = repeatOf({ parts: parts.filter((y) => y.slides[0]!.song.use === use) }, x);
    const text = at && of > 1 ? `${x.label} · ${at} of ${of}` : x.label;
    for (const s of x.slides) out.set(s.id, { text, part: x.part, use, code: x.code, hidden: x.hidden });
  }
  return out;
}

/** "Changing all 3 choruses". */
export function changingText(label: string, n: number): string {
  const all = n === 2 ? 'both' : `all ${n}`;
  if (!/^(chorus|bridge|verse|pre-?chorus|tag|refrain|intro|outro|ending|interlude)$/i.test(label))
    return `Changing “${label}” in ${all} places`;
  const word = label.toLowerCase();
  return `Changing ${all} ${word}${word.endsWith('s') ? 'es' : 's'}`;
}

// ---- one slide shown in several parts ----

const contents = new WeakMap<Slide, string>();
/** What a slide shows, without what each singing has of its own: whether it is hidden, its notes, the credits. */
function contentOf(s: Slide): string {
  let c = contents.get(s);
  if (c === undefined) {
    const { id: _i, song: _s, hidden: _h, notes: _n, secondOf: _o, objects, ...rest } = s;
    c = JSON.stringify([objects.filter((o) => !isCredits(o)), Object.entries(rest).sort()]);
    contents.set(s, c);
  }
  return c;
}

/** `own` showing what `from` shows. Objects keep their ids, as the steps of a split reveal do. */
function showing(own: Tagged, from: Slide): Tagged {
  const { id: _i, song: _s, hidden: _h, notes: _n, secondOf: _o, objects, ...rest } = from;
  return {
    ...rest,
    id: own.id,
    song: own.song,
    objects: [...objects.filter((o) => !isCredits(o)), ...own.objects.filter(isCredits)],
    ...(own.hidden ? { hidden: true } : {}),
    ...(own.notes ? { notes: own.notes } : {}),
    ...(own.secondOf ? { secondOf: own.secondOf } : {}),
  };
}

const hide = (s: Tagged, hidden: boolean): Tagged => {
  if (!!s.hidden === hidden) return s;
  const { hidden: _h, ...rest } = s;
  return hidden ? { ...rest, hidden: true } : rest;
};

/** `from`'s slides as those of `part`, which keeps the slides it has: by their key, else (`byPlace`) by their place. */
function repeated(from: readonly Tagged[], part: SongPart, byPlace = false): Tagged[] {
  return from.map((s, i) => {
    const own = byPlace ? part.slides[i] : part.slides.find((x) => x.song.key === s.song.key);
    const song: SongSlide = {
      ...s.song,
      part: part.part,
      code: part.code,
      label: part.label,
      n: part.n,
    };
    const mine = part.slides[0]?.song;
    const was = part.code === s.song.code ? s.song.was : mine?.code === part.code ? mine.was : undefined;
    if (was) song.was = was;
    else delete song.was;
    if (own) return { ...showing(own, s), song };
    const blank: Tagged = { id: newId(), objects: [], song, ...(part.hidden ? { hidden: true } : {}) };
    return showing(blank, s);
  });
}

const newPart = (like: SongPart): SongPart => {
  const to: SongPart = { ...like, part: newId(), hidden: false, slides: [] };
  return { ...to, slides: repeated(like.slides, to) };
};

// ---- order ----

/**
 * The parts in the order of `codes`: one for every code, the parts there are used first. A section no code names is kept
 * once, hidden, near its place in the song: after the shown part that comes before it there, but never last, because
 * Next from a hidden part goes on to the part after it and must stay in the song.
 */
function arrange(parts: readonly SongPart[], codes: readonly string[]): SongPart[] {
  const left = [...parts].sort((a, b) => Number(a.hidden) - Number(b.hidden));
  const firstOf = (code: string) =>
    parts.find((x) => x.code === code && !x.hidden) ?? parts.find((x) => x.code === code);
  const shown: SongPart[] = [];
  for (const code of codes) {
    const i = left.findIndex((x) => x.code === code);
    if (i >= 0) {
      const x = left.splice(i, 1)[0]!;
      // One slide a person hid in a part that is shown stays hidden.
      shown.push(x.hidden ? { ...x, hidden: false, slides: x.slides.map((s) => hide(s, false)) } : x);
      continue;
    }
    const like = firstOf(code);
    if (like) shown.push(newPart(like));
  }
  const out = [...shown];
  const spare = new Map<string, SongPart>();
  for (const x of left) if (!codes.includes(x.code) && !spare.has(x.code)) spare.set(x.code, x);
  for (const x of [...spare.values()].sort((a, b) => a.n - b.n)) {
    let after = -1;
    let n = -1;
    out.forEach((y, i) => {
      if (y.n <= x.n && y.n >= n) {
        after = i;
        n = y.n;
      }
    });
    const last = out.map((y) => !y.hidden).lastIndexOf(true);
    const at = Math.min(after + 1, Math.max(0, last));
    out.splice(at, 0, { ...x, hidden: true, slides: x.slides.map((s) => hide(s, true)) });
  }
  return withCredits(out);
}

/** The credits, where the song has them, on the first slide shown and nowhere else. */
function withCredits(parts: readonly SongPart[]): SongPart[] {
  const credits = parts.flatMap((x) => x.slides.flatMap((s) => s.objects.filter(isCredits)))[0];
  if (!credits) return [...parts];
  const first = parts.flatMap((x) => x.slides).find((s) => !s.hidden) ?? parts[0]!.slides[0]!;
  return parts.map((x) => ({
    ...x,
    slides: x.slides.map((s) => {
      const has = s.objects.some(isCredits);
      if (s.id !== first.id) return has ? { ...s, objects: s.objects.filter((o) => !isCredits(o)) } : s;
      return has ? s : { ...s, objects: [...s.objects, credits] };
    }),
  }));
}

/** The deck with song `use` made of `parts`, where its first slide was; other slides among them stay after their part. */
function withParts(p: Presentation, use: string, parts: readonly SongPart[]): Presentation {
  const ofUse = (s: Slide): s is Tagged => isTagged(s) && s.song.use === use;
  const si = p.sections.findIndex((sec) => sec.slides.some(ofUse));
  if (si < 0) return p;
  const guests = new Map<string, Slide[]>();
  const sections = p.sections.map((sec, i) => {
    if (i !== si)
      return sec.slides.some(ofUse) ? { ...sec, slides: sec.slides.filter((s) => !ofUse(s)) } : sec;
    const from = sec.slides.findIndex(ofUse);
    const to = sec.slides.map(ofUse).lastIndexOf(true);
    let part = '';
    for (const s of sec.slides.slice(from, to + 1)) {
      if (ofUse(s)) part = s.song.part;
      else guests.set(part, [...(guests.get(part) ?? []), s]);
    }
    const made = parts.flatMap((x): Slide[] => {
      const own = guests.get(x.part) ?? [];
      guests.delete(x.part);
      return [...x.slides, ...own];
    });
    const orphans = [...guests.values()].flat();
    return {
      ...sec,
      slides: [...sec.slides.slice(0, from), ...made, ...orphans, ...sec.slides.slice(to + 1)],
    };
  });
  return { ...p, sections };
}

const songParts = (p: Pick<Presentation, 'sections'>, use: string) => partsIn(allSlides(p), use);

/** What an order typed as "v1 c v2" means for these parts. */
export function readOrder(
  text: string,
  parts: readonly Pick<SongPart, 'code' | 'label'>[],
): { codes: string[]; unknown: string[] } {
  const sections = parts.map((x) => ({ id: x.code, short: x.code, label: x.label, slides: [] }));
  const { sectionIds, unknown } = parseArrangement(text, { sections });
  return { codes: sectionIds, unknown };
}

/** The song's slides put in the order typed; the deck itself when a code is unknown or none is given. */
export function setSongOrder(
  p: Presentation,
  use: string,
  text: string,
): { p: Presentation; unknown: string[] } {
  const parts = songParts(p, use);
  const { codes, unknown } = readOrder(text, parts);
  if (unknown.length || !codes.length || codes.join(' ') === orderText({ parts })) return { p, unknown };
  return { p: withParts(p, use, arrange(parts, codes)), unknown };
}

// ---- repeats that differ ----

/** The next free code beside `code`: "C" gives "C2", "V1" gives "V1b". */
export function freeSongCode(code: string, taken: Iterable<string>): string {
  const used = new Set([...taken].map((x) => x.toLowerCase()));
  const numbered = /\d$/.test(code);
  for (let i = 2; ; i++) {
    const next = numbered ? `${code}${i <= 26 ? String.fromCharCode(96 + i) : `x${i}`}` : `${code}${i}`;
    if (!used.has(next.toLowerCase())) return next;
  }
}

/**
 * "Only this one": part `part` becomes a section of its own, and the parts that changed along with it get back what they
 * showed in `before`.
 */
export function makeDifferent(
  p: Presentation,
  before: Presentation,
  use: string,
  part: string,
): Presentation {
  const parts = songParts(p, use);
  const it = parts.find((x) => x.part === part);
  if (!it) return p;
  const code = freeSongCode(
    it.code,
    parts.map((x) => x.code),
  );
  const label = `${it.label}${/\d$/.test(it.label) ? code.slice(it.code.length) : ` ${code.slice(it.code.length)}`}`;
  const was = new Map(songParts(before, use).map((x) => [x.part, x]));
  return withParts(
    p,
    use,
    withCredits(
      parts.map((x) => {
        if (x.part === part)
          return {
            ...x,
            code,
            label,
            slides: x.slides.map((s) => ({ ...s, song: { ...s.song, code, label, was: it.code } })),
          };
        const old = x.code === it.code ? was.get(x.part) : undefined;
        return old ? { ...x, slides: repeated(old.slides, x) } : x;
      }),
    ),
  );
}

/** "Make it match again": the part shows what its section shows elsewhere, and is a repeat of it again. */
export function makeSame(p: Presentation, use: string, part: string): Presentation {
  const parts = songParts(p, use);
  const it = parts.find((x) => x.part === part);
  const was = it?.slides[0]?.song.was;
  const like = parts.find((x) => x.code === was);
  if (!it || !like) return p;
  const to: SongPart = { ...it, code: like.code, label: like.label, n: like.n };
  return withParts(
    p,
    use,
    withCredits(parts.map((x) => (x === it ? { ...to, slides: repeated(like.slides, to, true) } : x))),
  );
}

// ---- every edit ----

export type Followed = {
  p: Presentation;
  /** Repeats that took a change over: of the section with this code. */
  synced?: { use: string; part: string; code: string };
};

/** New slides beside or within a song: a repeat, a slide more in a section, or no part of the song. */
function settleNew(prev: Presentation, next: Presentation): Presentation {
  const had = new Set(allSlides(prev).map((s) => s.id));
  if (allSlides(next).every((s) => had.has(s.id))) return next;
  const old = new Map(partsIn(allSlides(prev)).map((x) => [x.part, x]));
  const uses = new Map<string, string>();
  let changed = false;
  const sections = next.sections.map((sec) => {
    const out: Slide[] = [...sec.slides];
    const isNew = (i: number) => !!out[i] && !out[i].secondOf && !had.has(sec.slides[i]!.id);
    for (let i = 0; i < out.length; ) {
      if (!isNew(i)) {
        i++;
        continue;
      }
      const tag = out[i]!.song;
      let end = i + 1;
      while (isNew(end) && out[end]!.song?.part === tag?.part) end++;
      const before = out[i - 1]?.song;
      const after = out[end]?.song;
      if (!tag) {
        // Put in the middle of a section, it is one of its slides.
        if (before && before.part === after?.part) {
          for (let k = i; k < end; k++) out[k] = { ...out[k]!, song: { ...before, key: newId() } };
          changed = true;
        }
      } else {
        const from = old.get(tag.part);
        if (from) {
          changed = true;
          const run = out.slice(i, end) as Tagged[];
          const whole = from.slides.every((s) => run.some((x) => x.song.key === s.song.key));
          if (whole) {
            // What the whole pasted run stands beside: the same song's slides, or something else.
            let lo = i;
            while (isNew(lo - 1)) lo--;
            let hi = end;
            while (isNew(hi)) hi++;
            const near = sec.slides[lo - 1]?.song?.use === tag.use || sec.slides[hi]?.song?.use === tag.use;
            if (!near && !uses.has(tag.use)) uses.set(tag.use, newId());
            const use = near ? tag.use : uses.get(tag.use)!;
            const part = newId();
            for (let k = i; k < end; k++) out[k] = { ...out[k]!, song: { ...run[k - i]!.song, use, part } };
          } else if (before?.part === tag.part || after?.part === tag.part) {
            for (let k = i; k < end; k++)
              out[k] = { ...out[k]!, song: { ...run[k - i]!.song, key: newId() } };
          } else
            for (let k = i; k < end; k++) {
              const { song: _s, ...rest } = out[k]!;
              out[k] = rest;
            }
        }
      }
      i = end;
    }
    return out.some((s, i) => s !== sec.slides[i]) ? { ...sec, slides: out } : sec;
  });
  return changed ? { ...next, sections } : next;
}

const keysOf = (x: SongPart) => x.slides.map((s) => s.song.key).join(' ');

/**
 * `next` with a change of one singing of a section made to all of them; where two were changed at once, the one with the
 * open slide counts. A singing deleted whole is a change of the order and touches no other.
 */
export function followSongs(prev: Presentation, next: Presentation, openSlideId?: string): Followed {
  if (prev.sections === next.sections || !hasSongs(next)) return { p: next };
  let p = settleNew(prev, next);
  const were = new Map(allSlides(prev).map((s) => [s.id, s]));
  const keysWere = new Map(partsIn(allSlides(prev)).map((x) => [`${x.part} ${x.code}`, keysOf(x)]));
  const open = allSlides(p).find((s) => s.id === openSlideId)?.song?.part;
  const groups = new Map<string, SongPart[]>();
  for (const x of partsIn(allSlides(p))) {
    const g = `${x.slides[0]!.song.use} ${x.code}`;
    groups.set(g, [...(groups.get(g) ?? []), x]);
  }
  let synced: Followed['synced'];
  for (const parts of groups.values()) {
    if (parts.length < 2) continue;
    const first = [...parts].sort((a, b) => Number(b.part === open) - Number(a.part === open));
    const reshaped = first.find((x) => {
      const w = keysWere.get(`${x.part} ${x.code}`);
      return w !== undefined && w !== keysOf(x);
    });
    const source = new Map<string, Tagged>();
    for (const x of first)
      for (const s of x.slides) {
        const w = were.get(s.id);
        if (w && w !== s && !source.has(s.song.key) && contentOf(w) !== contentOf(s))
          source.set(s.song.key, s);
      }
    if (!reshaped && !source.size) continue;
    let took = false;
    const now = new Map<string, Tagged[]>();
    for (const x of parts) {
      const like = (reshaped ?? x).slides.map((s) => source.get(s.song.key) ?? s);
      const slides = x === reshaped || !reshaped ? x.slides : repeated(like, x);
      const made = slides.map((s, i) => {
        const from = like[i]!;
        return from.id === s.id || contentOf(from) === contentOf(s) ? s : showing(s, from);
      });
      if (made.length !== x.slides.length || made.some((s, i) => s !== x.slides[i])) {
        now.set(x.part, made);
        took = true;
      }
    }
    if (!took) continue;
    p = withSlidesOf(p, now);
    const it = first[0]!;
    if (it.part === open) synced = { use: it.slides[0]!.song.use, part: it.part, code: it.code };
  }
  return { p, synced };
}

/** Parts given new slides, each where its first slide was. */
function withSlidesOf(p: Presentation, now: ReadonlyMap<string, Tagged[]>): Presentation {
  const put = new Set<string>();
  const were = new Map(partsIn(allSlides(p)).map((x) => [x.part, x.slides.map((s) => s.id).join()]));
  const stays = (part: string, made: readonly Slide[]) => were.get(part) === made.map((s) => s.id).join();
  return {
    ...p,
    sections: p.sections.map((sec) => {
      if (!sec.slides.some((s) => isTagged(s) && now.has(s.song.part))) return sec;
      return {
        ...sec,
        slides: sec.slides.flatMap((s): Slide[] => {
          const made = isTagged(s) ? now.get(s.song.part) : undefined;
          if (!made) return [s];
          // The same slides as before stay where each was, whatever stands between them.
          if (stays(s.song!.part, made)) return made.filter((x) => x.id === s.id);
          if (put.has(s.song!.part)) return [];
          put.add(s.song!.part);
          return made;
        }),
      };
    }),
  };
}

// ---- lines, looks and backgrounds of a whole song ----

/** The words of a slide: its lyric box, then its other text boxes. */
export function songWords(s: Slide): string {
  const lyric = lyricObject(s);
  const texts = s.objects.filter((o): o is TextObject => o.type === 'text' && !isCredits(o));
  return [...(lyric && !isCredits(lyric) ? [lyric] : []), ...texts.filter((o) => o !== lyric)]
    .map((o) => o.text)
    .filter((t) => t.trim())
    .join('\n');
}

/** Each section once, as the first of its singings has it. */
function sectionsIn(parts: readonly SongPart[]): SongPart[] {
  const byCode = new Map<string, SongPart>();
  for (const x of parts) if (!byCode.has(x.code)) byCode.set(x.code, x);
  return [...byCode.values()];
}
const withoutCredits = (s: Slide): Slide =>
  s.objects.some(isCredits) ? { ...s, objects: s.objects.filter((o) => !isCredits(o)) } : s;
/** The slides of each section, for what the song's text boxes are (`deckLines.ts`). */
export const slidesBySection = (parts: readonly SongPart[]): Slide[][] =>
  sectionsIn(parts).map((x) => x.slides);

type CutOpts = {
  /** Over settings that a section's slides do not have in common, too: its first slide's are used. */
  anyway?: boolean;
  /** Only these sections. */
  codes?: ReadonlySet<string>;
};

const allHidden = (x: SongPart) => x.slides.every((s) => s.hidden);

/** Each section's words cut again every `n` lines, in every singing of it; those that cannot be stay (`left`). */
function cutParts(
  parts: readonly SongPart[],
  n: number,
  opts: CutOpts = {},
): { parts: readonly SongPart[]; left: LinesLeft[] } {
  const sections = sectionsIn(parts);
  const song = slidesBySection(parts);
  const left: LinesLeft[] = [];
  const now = new Map<string, { slide: Slide; key: string; at?: number; from: number[] }[]>();
  for (const x of sections) {
    if (opts.codes && !opts.codes.has(x.code)) continue;
    const cut = cutSection(x.slides.map(withoutCredits), n, song, opts.anyway);
    if (!cut) continue;
    // Words that are hidden would come on, or those that are sung would go.
    const mixed = parts.some((y) => y.code === x.code && y.slides.some((s) => s.hidden) && !allHidden(y));
    const why: LinesWhy | undefined = mixed ? 'hidden' : typeof cut === 'string' ? cut : undefined;
    if (why || typeof cut === 'string') left.push({ code: x.code, label: x.label, why: why! });
    else
      now.set(
        x.code,
        cut.map((c) => ({ ...c, key: c.at === undefined ? newId() : x.slides[c.at]!.song.key })),
      );
  }
  if (!now.size) return { parts, left };
  const credits = parts.flatMap((x) => x.slides.flatMap((s) => s.objects.filter(isCredits)))[0];
  const out = parts.map((x): SongPart => {
    const cut = now.get(x.code);
    if (!cut) return x;
    const slides = cut.map(({ slide, key, at, from }): Tagged => {
      const own = at === undefined ? undefined : x.slides[at];
      const { notes: _n, ...blank }: Tagged = own ?? {
        id: newId(),
        objects: [],
        song: x.slides[0]!.song,
        ...(allHidden(x) ? { hidden: true } : {}),
      };
      const notes = [...new Set(from.map((i) => x.slides[i]?.notes).filter((t) => t?.trim()))].join('\n');
      return showing({ ...blank, song: { ...blank.song, key }, ...(notes ? { notes } : {}) }, slide);
    });
    return { ...x, slides };
  });
  const first = out[0]?.slides[0];
  // The slide that had them may be gone.
  if (credits && first && !out.some((x) => x.slides.some((s) => s.objects.some(isCredits))))
    out[0] = {
      ...out[0]!,
      slides: [{ ...first, objects: [...first.objects, credits] }, ...out[0]!.slides.slice(1)],
    };
  return { parts: withCredits(out), left };
}

/** "Lines per slide" of a song: `left` are the sections it could not change. The deck itself when none changed. */
export function setSongLines(
  p: Presentation,
  use: string,
  n: number,
  opts: Pick<CutOpts, 'anyway'> = {},
): { p: Presentation; left: LinesLeft[] } {
  const were = songParts(p, use);
  const { parts, left } = cutParts(were, n, opts);
  return { p: parts === were ? p : withParts(p, use, parts), left };
}

const LYRIC_BOX = { x: 140, y: 110, w: 1640, h: 860, rotation: 0 };
const CREDITS_BOX = { x: 120, y: 1000, w: 1680, h: 56, rotation: 0 };

/** The words of `s` as a slide of the deck's theme. */
function inDeckLook(s: Slide, deck: Presentation): Slide {
  const words = songWords(s);
  const made = slideOf(deck, 'quote', { body: words });
  const texts = made.objects.filter((o): o is TextObject => o.type === 'text');
  const body = texts.find((o) => o.text === words && words) ?? texts.find((o) => o.origin?.ph !== 'body:ref');
  if (!body) return made;
  // The ready-made quote sits high and has room for a reference; lyrics fill the slide.
  const own = !deck.meta.layouts?.some((l) => l.id === 'quote');
  return {
    ...made,
    lyricObjectId: body.id,
    objects: made.objects.flatMap((o): SlideObject[] => {
      if (o !== body) return o.type === 'text' && !o.text ? [] : [o];
      return [
        {
          ...body,
          text: words,
          ...(own ? { box: LYRIC_BOX, style: { ...body.style, fontSizePx: 84 } } : {}),
        },
      ];
    }),
  };
}

const bgOf = (s: Slide, song: Presentation) =>
  s.backgroundMediaId ?? (s.clearBackground ? undefined : song.backgroundMediaId);

const MOST_LINES = 8;
const fullLines = (text: string) => text.split('\n').filter((l) => l.trim());

/** Whether the boxes of `x` hold just the lines of `words`, each in their order. */
function holds(x: Slide, words: string): boolean {
  const lines = fullLines(words);
  const boxes = x.objects.flatMap((o) => (o.type === 'text' && !isCredits(o) ? [fullLines(o.text)] : []));
  if (boxes.flat().sort().join('\n') !== [...lines].sort().join('\n')) return false;
  return boxes.every((box) => {
    let at = -1;
    return box.every((l) => (at = lines.indexOf(l, at + 1)) >= 0);
  });
}

/** The library's song as it would be put in with so many lines on a slide, made when first asked for. */
function cutOnDemand(song: Presentation): (n: number) => Slide[] {
  const made = new Map<number, Slide[]>();
  return (n) => {
    let slides = made.get(n);
    if (!slides) {
      // Nothing of a deck is in the song's own look.
      slides = songSlides(song, song, {
        look: 'song',
        lines: n,
        order: songSections(song)
          .map((x) => x.code)
          .join(' '),
      });
      made.set(n, slides);
    }
    return slides;
  };
}

/** The words of `s` as the library's song draws them; a slide not edited since is that song's slide again. */
function inSongLook(
  s: Slide,
  song: Presentation,
  code: string | undefined,
  cut: (n: number) => Slide[],
): Slide {
  const words = songWords(s);
  const sections = song.sections.filter((x) => x.slides.length);
  const sec = sections.find((x) => x.short === code) ?? sections[0];
  const all = sections.flatMap((x) => x.slides);
  const same = sec?.slides.find((x) => songWords(x) === words) ?? all.find((x) => songWords(x) === words);
  if (same) return asDeckSlide(same, song);
  // Cut anew since: that song's slides cut the same way, so that each language is in its own box again.
  for (let n = 1; words && n <= MOST_LINES; n++) {
    const like = cut(n).find((x) => x.song?.code === code && holds(x, words));
    if (like) {
      const { song: _s, notes: _n, hidden: _h, ...rest } = cloneSlide(like);
      return { ...rest, objects: rest.objects.filter((o) => !isCredits(o)) };
    }
  }
  const like = sec?.slides.find((x) => lyricObject(x)) ?? all.find((x) => lyricObject(x));
  if (!like) return s;
  const made = asDeckSlide(like, song);
  const lyric =
    wordsBox(
      made,
      sections.map((x) => x.slides),
    ) ?? lyricObject(made)!;
  const { runs: _r, paras: _p, ...plain } = lyric;
  return {
    ...made,
    lyricObjectId: lyric.id,
    objects: made.objects.flatMap((o): SlideObject[] =>
      o === lyric ? [{ ...plain, text: words }] : o.type === 'text' ? [] : [o],
    ),
  };
}

/** A song's slide without what only a service uses: the stream's text, sounds and hot keys. */
function asDeckSlide(s: Slide, song: Presentation): Slide {
  const {
    bottomThirdText: _b,
    audio: _a,
    hotKey: _k,
    overrides: _o,
    backgroundMediaId: _g,
    ...rest
  } = cloneSlide(s);
  const bg = bgOf(s, song);
  return { ...rest, ...(bg ? { backgroundMediaId: bg } : {}) };
}

function creditsIn(like: Slide, words: string, theme: boolean): TextObject | undefined {
  const lyric = lyricObject(like);
  if (!lyric) return undefined;
  return {
    id: newId(),
    type: 'text',
    text: words,
    box: CREDITS_BOX,
    opacity: 0.8,
    style: {
      ...lyric.style,
      fontSizePx: 26,
      align: 'center',
      valign: 'middle',
      transform: 'none',
      padding: 0,
      lineHeight: 1.2,
      autofit: 'shrink',
    },
    // A box of the theme changes with it; one in the song's look does not.
    origin: { src: 'ordo', role: CREDITS_ROLE, ...(theme ? { ph: 'body:credits' } : {}) },
  };
}

/** The whole song in another look: its own, as the library has it (`song`), or the deck's theme. */
export function setSongLook(
  p: Presentation,
  use: string,
  look: { kind: 'deck' } | { kind: 'song'; song: Presentation },
): Presentation {
  const made = new Map<string, Slide>();
  const cut = look.kind === 'song' ? cutOnDemand(look.song) : () => [];
  const all = allSlides(p);
  const before = all[all.findIndex((s) => s.song?.use === use) - 1];
  const around = before && !before.song ? before : all.find((s) => !s.song);
  const deck = inThemeOf(p, around);
  const theme = deckThemeOf(p, around)?.id;
  const themed = (s: Slide): Slide => ({ ...inDeckLook(s, deck), ...(theme ? { theme } : {}) });
  const parts = songParts(p, use).map((x) => ({
    ...x,
    slides: x.slides.map((s) => {
      const id = `${x.code} ${s.song.key}`;
      const to =
        made.get(id) ??
        (look.kind === 'deck' ? themed(s) : inSongLook(s, look.song, s.song.was ?? x.code, cut));
      made.set(id, to);
      const next = showing({ ...s, objects: [] }, to);
      const had = s.objects.find((o): o is TextObject => o.type === 'text' && isCredits(o));
      const credits = had && creditsIn(next, had.text, look.kind === 'deck');
      return credits ? { ...next, objects: [...next.objects, credits] } : next;
    }),
  }));
  return withParts(p, use, parts);
}

/** One background for every slide of the song. A plain colour under the words would cover it, so that goes. */
export function setSongBackground(p: Presentation, use: string, mediaId: string): Presentation {
  return withParts(
    p,
    use,
    songParts(p, use).map((x) => ({
      ...x,
      slides: x.slides.map((s) => {
        const { clearBackground: _c, backgroundFromNext: _n, ...rest } = s;
        return { ...rest, backgroundMediaId: mediaId, objects: s.objects.slice(backgroundOf(s).length) };
      }),
    })),
  );
}

/**
 * The multi-slide song that `slideId` belongs to, when changing its background could apply to either
 * this slide alone or every slide of the song: an embedded song in a deck (`deck-song`) or a standalone
 * song presentation (`song`). Undefined for non-song slides or single-slide songs.
 */
export type SongBackgroundTarget =
  | { kind: 'deck-song'; use: string; title: string; slides: number }
  | { kind: 'song'; title: string; slides: number };

export function songBackgroundTarget(
  p: Pick<Presentation, 'kind' | 'title' | 'sections'>,
  slideId: string | undefined,
): SongBackgroundTarget | undefined {
  if (!slideId) return undefined;
  const at = songAt(p, slideId);
  if (at) {
    const slides = at.song.parts.reduce((n, part) => n + part.slides.length, 0);
    if (slides > 1) return { kind: 'deck-song', use: at.song.use, title: at.song.title, slides };
    return undefined;
  }
  if (p.kind === 'song') {
    const slides = allSlides(p);
    if (slides.length > 1 && slides.some((s) => s.id === slideId))
      return { kind: 'song', title: p.title, slides: slides.length };
  }
  return undefined;
}

/**
 * One background for every slide of a standalone song: sets the song's default background and clears
 * per-slide overrides and bottom background shapes so every slide shows it.
 */
export function setStandaloneSongBackground(p: Presentation, mediaId: string): Presentation {
  return {
    ...p,
    backgroundMediaId: mediaId,
    sections: p.sections.map((sec) => ({
      ...sec,
      slides: sec.slides.map((s) => {
        const {
          backgroundMediaId: _bg,
          backgroundBefore: _before,
          clearBackground: _c,
          backgroundFromNext: _n,
          ...rest
        } = s;
        return { ...rest, objects: s.objects.slice(backgroundOf(s).length) };
      }),
    })),
  };
}

// ---- putting a song in ----

export type SongSection = { code: string; label: string; n: number };

function sectionsOf(song: Presentation): (SongSection & { id: string; slides: Slide[] })[] {
  const taken: string[] = [];
  return song.sections
    .filter((s) => s.slides.length && !isTitleSectionId(s.id))
    .map((s, n) => {
      const given = (s.short || sectionCode(s.label) || 'S').replace(/[\s,]+/g, '').slice(0, 20) || 'S';
      const code = taken.some((t) => t.toLowerCase() === given.toLowerCase())
        ? freeSongCode(given, taken)
        : given;
      taken.push(code);
      return { id: s.id, code, label: s.label.slice(0, 200) || code, n, slides: s.slides };
    });
}

export const songSections = (song: Presentation): SongSection[] =>
  sectionsOf(song).map(({ code, label, n }) => ({ code, label, n }));

/** The song's own order, or that of one of its arrangements, as it is typed. */
export function songOrder(song: Presentation, arrangementId?: string): string {
  const codes = new Map(sectionsOf(song).map((s) => [s.id, s.code]));
  const order = arrangedSections(song, arrangementId).flatMap((s) => codes.get(s.id) ?? []);
  return (order.length ? order : [...codes.values()]).join(' ');
}

export type AddSong = {
  look: SongLookKind;
  /** Typed; the song's own without one. An unknown code is passed over. */
  order?: string;
  /** Lines on a slide; the song's own slides without one. */
  lines?: number;
  license?: string;
};

/** What the deck's look leaves of a slide anyway: only words that do not go together still keep a section whole. */
const LOST_IN_DECK_LOOK: readonly LinesWhy[] = ['picture', 'video', 'shape', 'sound', 'other'];

/** The song as slides for `deck`: every section, those the order leaves out hidden. */
export const songSlides = (song: Presentation, deck: Presentation, opts: AddSong): Slide[] =>
  songToAdd(song, deck, opts).slides;

/** `songSlides`, and the sections that could not have the lines asked for. */
export function songToAdd(
  song: Presentation,
  deck: Presentation,
  opts: AddSong,
): { slides: Slide[]; left: LinesLeft[] } {
  const use = newId();
  let parts = sectionsOf(song).map((sec): SongPart => {
    const part = newId();
    const slides = sec.slides.map((s): Tagged => {
      const { hidden, notes, secondOf: _o, ...own } = asDeckSlide(s, song);
      const { code, label, n } = sec;
      return {
        ...own,
        ...(hidden ? { hidden } : {}),
        ...(notes ? { notes } : {}),
        song: { of: song.id, rev: song.rev, title: song.title, use, part, key: newId(), code, label, n },
      };
    });
    return { part, code: sec.code, label: sec.label, n: sec.n, hidden: false, slides };
  });
  if (!parts.length) return { slides: [], left: [] };
  let left: LinesLeft[] = [];
  // Cut while each language still has its own box. The deck's look takes none of the settings.
  const cut = (o: CutOpts) => {
    const r = cutParts(parts, opts.lines!, o);
    parts = [...r.parts];
    left = [...left.filter((x) => o.codes && !o.codes.has(x.code)), ...r.left];
  };
  if (opts.lines) cut({ anyway: opts.look === 'deck' });
  if (opts.look === 'deck')
    parts = parts.map((x) => ({
      ...x,
      slides: x.slides.map((s) => showing({ ...s, objects: [] }, inDeckLook(s, deck))),
    }));
  const codesLeft = left.filter((x) => LOST_IN_DECK_LOOK.includes(x.why)).map((x) => x.code);
  if (opts.look === 'deck' && codesLeft.length) cut({ codes: new Set(codesLeft) });
  const { codes } = readOrder(opts.order ?? songOrder(song), parts);
  const placed = arrange(parts, codes.length ? codes : parts.map((x) => x.code));
  const words = formatSongCredits(song.meta, opts.license).split('\n').join(' · ');
  const first = placed.flatMap((x) => x.slides).find((s) => !s.hidden);
  const credits = words && first ? creditsIn(first, words, opts.look === 'deck') : undefined;
  const slides = placed
    .flatMap((x) => x.slides)
    .map((s) => (credits && s === first ? { ...s, objects: [...s.objects, credits] } : s));
  return { slides, left };
}
