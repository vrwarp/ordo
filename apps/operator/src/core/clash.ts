import {
  type BandClash,
  chartColumns,
  clashField,
  clashValue,
  dressedSlide,
  type Media,
  mergePlaylists,
  type Playlist,
  type PlaylistItem,
  type Presentation,
  type Section,
  sectionChart,
  type ShownLine,
  type Slide,
  withMine,
} from '@ordo/domain';
import { mergeThreeWay } from '../views/editor/merge.ts';
import type { SaveChange } from './waiting.ts';

/*
 * Two people changed the same thing, one at church and one here (design/42 step 9). What fits together is merged as two
 * editors' changes are. Where it does not, theirs stays, and what this computer has instead is kept beside it: whoever runs
 * Booth looks at both and may take it (`withOurs`). Loaded only when there is something to merge.
 */

type Any = Presentation | Playlist | Media;
type What = SaveChange['what'];

/** What one side has there: a slide to look at, or words. Neither: it has nothing there (it was deleted). */
export type ClashSide = { slide?: Slide; text?: string };
export type Clash = {
  /** Which place, as the merge names it; `*`: all of it. */
  key: string;
  level: 'presentation' | 'section' | 'slide' | 'object';
  slideId?: string;
  objectId?: string;
  /** "Slide 4: both changed the text box “Welcome”" */
  what: string;
  ours: ClashSide;
  theirs: ClashSide;
  /** Of a plan: both set the same thing of a song for the band. */
  band?: BandClash;
};

const ALL = '*';
const ROUNDS = 4;

/** Ours on top of theirs; where both changed the same, theirs, and `clashes` says what ours is. */
export function mergeTheirs(
  what: What,
  base: Any,
  ours: Any,
  theirs: Any,
  /** What people call an item of a playlist. */
  row: Row = (it) => it.kind,
): { merged: Any; clashes: Clash[] } {
  if (what === 'media') return { merged: ours, clashes: [] };
  if (what === 'playlist') {
    const { merged, lost, other, clashes } = mergePlaylists(
      base as Playlist,
      ours as Playlist,
      theirs as Playlist,
    );
    if (clashes.length && !other)
      return {
        merged,
        clashes: clashes.map((c) => {
          const it = merged.items.find((x) => x.id === c.item);
          return {
            key: `band ${c.item} ${c.field}`,
            level: 'presentation' as const,
            what: `${it ? row(it) : 'A song'}: both set ${clashField(c)}`,
            ours: { text: clashValue(c.mine) },
            theirs: { text: clashValue(c.theirs) },
            band: c,
          };
        }),
      };
    return {
      merged,
      clashes: lost ? [allOf(ours, theirs, 'Both changed the same items, or their order', row)] : [],
    };
  }
  const t = theirs as Presentation;
  const clashes = new Map<string, Clash>();
  let mine = ours as Presentation;
  for (let n = 0; n < ROUNDS; n++) {
    const r = mergeThreeWay(base as Presentation, mine, t);
    if (r.merged) return { merged: r.merged, clashes: [...clashes.values()] };
    for (const c of r.conflicts) {
      const id = `${c.level} ${c.slideId ?? ''} ${c.key}`;
      if (!clashes.has(id))
        clashes.set(id, { ...c, ours: sideOf(ours as Presentation, c, row), theirs: sideOf(t, c, row) });
      mine = placed(mine, t, c);
    }
  }
  // What was moved about on both sides so that no part of it fits.
  return { merged: theirs, clashes: [allOf(ours, theirs, 'The two versions do not fit together', row)] };
}

type Row = (it: PlaylistItem) => string;
/** All of it: ours and theirs. */
export const allOf = (ours: Any, theirs: Any | undefined, what: string, row: Row): Clash => ({
  key: ALL,
  level: 'presentation',
  what,
  ours: sideOf(ours, { key: ALL, level: 'presentation' }, row),
  theirs: theirs ? sideOf(theirs, { key: ALL, level: 'presentation' }, row) : {},
});

/** `now`, the hub's, with ours in the place of this clash. `base`: what ours was made from. */
export function withOurs(what: What, now: Any, ours: Any, base: Any | undefined, c: Clash): Any {
  if (c.band) return withMine(now as Playlist, [c.band]);
  if (what === 'playlist' && base)
    return mergePlaylists(base as Playlist, now as Playlist, ours as Playlist).merged;
  if (what === 'presentation') return placed(now as Presentation, ours as Presentation, c);
  return { ...ours, rev: now.rev };
}

type Place = Pick<Clash, 'key' | 'level' | 'slideId' | 'objectId'>;
const slidesOf = (p: Presentation) => p.sections.flatMap((s) => s.slides);

function sideOf(x: Any, c: Place, row: Row): ClashSide {
  if ('items' in x)
    return { text: x.items.map((it) => `${row(it)}${it.skipped ? ' (skipped)' : ''}`).join('\n') };
  if (!('sections' in x)) return {};
  if (!c.slideId) return { text: wordsAt(x, c) };
  const slide = slidesOf(x).find((s) => s.id === c.slideId);
  return slide ? { slide: dressedSlide(x, slide), text: textOf(slide) } : {};
}
const textOf = (s: Slide): string =>
  s.objects.flatMap((o) => (o.type === 'text' && o.text.trim() ? [o.text] : [])).join('\n');
const withChords = (l: ShownLine): string =>
  chartColumns(l)
    .map((x) => `${x.chord ? `[${x.chord.c}]` : ''}${x.words}`)
    .join('');
/** What a deck has at a place that is no slide, in words; the names of its parts when it is all of it. */
function wordsAt(p: Presentation, c: Place): string {
  if (c.level === 'section') {
    const [id, field] = c.key.split('.');
    const s = p.sections.find((x) => x.id === id);
    // A chord is compared like a word (docs/prd/15 W32.i): it stands before its syllable.
    return (field === 'chart' ? s && sectionChart(s).map(withChords).join('\n') : s?.label) ?? '';
  }
  const at = c.key.split('.').reduce<unknown>((v, k) => (v as Record<string, unknown> | undefined)?.[k], p);
  if (typeof at === 'string' || typeof at === 'number') return String(at);
  return p.sections.map((s) => `${s.label}: ${s.slides.length}`).join('\n');
}

/** `to` with what `from` has at this place, which may be nothing. */
function placed(to: Presentation, from: Presentation, c: Place): Presentation {
  if (c.key === ALL || c.key === '') return { ...from, rev: to.rev };
  if (c.objectId) return onSlide(to, from, c.slideId!, (a, b) => withObject(a, b, c.objectId!));
  if (c.slideId) {
    const field = c.key.slice(c.slideId.length + 1);
    if (field && field !== 'objects')
      return onSlide(to, from, c.slideId, (a, b) => withField(a, b, field.split('.')) as Slide);
    return withSlide(to, from, c.slideId);
  }
  if (c.level === 'section') return { ...to, sections: to.sections.map((s) => named(s, from)) };
  if (c.key.startsWith('arrangements')) return { ...to, arrangements: from.arrangements };
  // Another order of the parts of the deck, or a part that is not there on one side.
  if (c.key === 'sections') return { ...from, rev: to.rev };
  return withField(to, from, c.key.split('.')) as Presentation;
}

const named = (s: Section, from: Presentation): Section => {
  const other = from.sections.find((x) => x.id === s.id);
  return other ? { ...other, slides: s.slides } : s;
};

function onSlide(
  to: Presentation,
  from: Presentation,
  id: string,
  f: (a: Slide, b: Slide) => Slide,
): Presentation {
  const theirs = slidesOf(from).find((s) => s.id === id);
  if (!theirs || !slidesOf(to).some((s) => s.id === id)) return withSlide(to, from, id);
  return {
    ...to,
    sections: to.sections.map((sec) => ({
      ...sec,
      slides: sec.slides.map((s) => (s.id === id ? f(s, theirs) : s)),
    })),
  };
}

function withObject(a: Slide, b: Slide, id: string): Slide {
  const o = b.objects.find((x) => x.id === id);
  if (!o) return { ...a, objects: a.objects.filter((x) => x.id !== id) };
  return {
    ...a,
    objects: a.objects.some((x) => x.id === id)
      ? a.objects.map((x) => (x.id === id ? o : x))
      : [...a.objects, o],
  };
}

function withField(a: object, b: object | undefined, [k, ...rest]: string[]): object {
  const { [k!]: was, ...others } = a as Record<string, unknown>;
  const now = (b as Record<string, unknown> | undefined)?.[k!];
  const value = rest.length ? withField((was as object) ?? {}, now as object | undefined, rest) : now;
  return value === undefined ? others : { ...a, [k!]: value };
}

/** The whole slide: replaced, taken out, or put in where it is in `from`. */
function withSlide(to: Presentation, from: Presentation, id: string): Presentation {
  const sec = from.sections.find((s) => s.slides.some((x) => x.id === id));
  const slide = sec?.slides.find((s) => s.id === id);
  if (!sec || !slide)
    return {
      ...to,
      sections: to.sections.map((s) => ({ ...s, slides: s.slides.filter((x) => x.id !== id) })),
    };
  const here = to.sections.find((s) => s.slides.some((x) => x.id === id));
  if (here?.id === sec.id)
    return {
      ...to,
      sections: to.sections.map((s) => ({ ...s, slides: s.slides.map((x) => (x.id === id ? slide : x)) })),
    };
  const before = sec.slides[sec.slides.indexOf(slide) - 1]?.id;
  const put = (s: Section): Section => {
    const slides = s.slides.filter((x) => x.id !== id);
    if (s.id !== sec.id) return { ...s, slides };
    slides.splice(slides.findIndex((x) => x.id === before) + 1, 0, slide);
    return { ...s, slides };
  };
  if (to.sections.some((s) => s.id === sec.id)) return { ...to, sections: to.sections.map(put) };
  // Its part of the deck went too.
  const at = from.sections.indexOf(sec);
  const sections = to.sections.map(put);
  sections.splice(Math.min(at, sections.length), 0, { ...sec, slides: [slide] });
  return { ...to, sections };
}
