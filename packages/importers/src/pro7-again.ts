import {
  type Arrangement,
  type DeckUse,
  decksOf,
  mapDecks,
  mergePlaylists,
  newId,
  type Playlist,
  type PlaylistItem,
  type Presentation,
  Presentation as PresentationSchema,
  same,
  type Section,
  type Slide,
} from '@ordo/domain';
import { sha256Hex } from './sha256.ts';

/**
 * A ProPresenter import of what the library has already (design/40 §5). Pure: the hub and the browser demo save what it
 * says. The importer gives sections, slides and arrangements new ids each time, and playlists name them (the chosen
 * arrangement, hidden slides), so what is there is matched by what it shows, never by id.
 */

/**
 * `keep`: what is there stays as it is, and what the import has besides is added to it. `overwrite`: the import's
 * version replaces it, under the ids of what it replaces.
 */
export type Pro7Existing = 'keep' | 'overwrite';
export const PRO7_EXISTING: readonly Pro7Existing[] = ['keep', 'overwrite'];

/** What the last import brought of a presentation, kept beside it. */
export type Pro7Brought = {
  /** Of the import's content (`pro7Hash`): the same again means that nobody changed it in ProPresenter. */
  hash: string;
  /** `keep`: the presentation has something besides what the import brought. */
  how: 'import' | 'keep';
  /** The library's arrangement for each of the import's, in the import's order. */
  arrangements: string[];
  /** What its slides did to the music (`startsOf`). Absent: nothing, or an import before 0.43.0. */
  starts?: string;
};

/** What an import did with a presentation. */
export type Pro7Outcome =
  /** The library did not have it. */
  | 'new'
  /** It is there and the same, or only ordo changed it. */
  | 'here'
  /** A song got the imported version as an arrangement. */
  | 'arrangement'
  /** Another presentation beside the one that is there. */
  | 'copy'
  | 'overwritten';

export type Pro7Placed = {
  outcome: Pro7Outcome;
  /** To save: under the id it has, or for `new` and `copy` under one the caller gives it. Absent: nothing to save. */
  save?: Presentation;
  /** The presentation that the import's playlists show; absent for `new` and `copy`. */
  into?: Presentation;
  brought: Pro7Brought;
  /** Arrangements that a playlist uses and that lost a section (`overwritten`). */
  shortened: Arrangement[];
};

type Merged = {
  presentation: Presentation;
  arrangements: string[];
  changed: boolean;
  shortened: Arrangement[];
};

/** What a value says, whatever its ids: each `id` in it is its place, also where another field names it. */
function says(value: unknown): string {
  const ids = new Map<string, string>();
  const collect = (v: unknown): void => {
    if (!v || typeof v !== 'object') return;
    if (Array.isArray(v)) {
      for (const x of v) collect(x);
      return;
    }
    const { id } = v as { id?: unknown };
    if (typeof id === 'string' && !ids.has(id)) ids.set(id, `#${ids.size}`);
    for (const x of Object.values(v)) collect(x);
  };
  collect(value);
  return JSON.stringify(value, (k, v) => {
    // What a slide starts is no other slide: it is taken over beside the rest (`withStarts`).
    if (k === 'onShow') return undefined;
    if (typeof v === 'string') return ids.get(v) ?? v;
    if (!v || typeof v !== 'object' || Array.isArray(v)) return v;
    return Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  });
}

/** The slide with the background it shows, which can be its presentation's. */
const shown = (s: Slide, p: Presentation): Slide =>
  s.backgroundMediaId || s.clearBackground || !p.backgroundMediaId
    ? s
    : { ...s, backgroundMediaId: p.backgroundMediaId };

const slideSays = (s: Slide, p: Presentation): string => says(shown(s, p));
const ADDED = / \(imported\)$/;
const sectionSays = ({ slides, label, ...s }: Section, p: Presentation): string =>
  says([{ ...s, label: label.replace(ADDED, '') }, slides.map((x) => slideSays(x, p))]);

const sameOrder = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((x, i) => x === b[i]);
/** Without an arrangement every section is shown, in order. */
const asDefault = (p: Presentation): Arrangement => ({
  id: newId(),
  name: 'Default',
  sectionIds: p.sections.map((s) => s.id),
});
const parsed = (p: Presentation): Presentation => {
  const next = PresentationSchema.parse(p);
  return next.arrangements.length ? next : { ...next, arrangements: [asDefault(next)] };
};

/** Whether both show the same; where it is filed (folder, tags, archive) and what it is called do not count. */
export function samePro7Presentation(a: Presentation, b: Presentation): boolean {
  const content = (p: Presentation) => {
    const {
      id: _i,
      rev: _r,
      title: _t,
      createdAt: _c,
      updatedAt: _u,
      folderId: _f,
      archived: _a,
      meta: { tags: _g, ...meta },
      ...rest
    } = parsed(p);
    return says({ ...rest, meta });
  };
  return content(a) === content(b);
}

/** What an import has of a presentation, in short; its ids are not in it. */
export function pro7Hash(imported: Presentation): string {
  const { rev: _r, createdAt: _c, updatedAt: _u, ...rest } = PresentationSchema.parse(imported);
  return sha256Hex(says(rest));
}

/**
 * What becomes of an imported presentation. `ours`: what the library has of it from imports before, the first one made
 * first (a copy is one of them). `used`: whether a playlist names this arrangement of it.
 */
export function placePro7Presentation(
  imported: Presentation,
  ours: readonly { is: Presentation; brought?: Pro7Brought }[],
  how: Pro7Existing,
  day: string,
  used: (arrangementId: string) => boolean = () => true,
): Pro7Placed {
  const placed = placeContent(imported, ours, how, day, used);
  const starts = startsOf(imported);
  const { into, brought } = placed;
  const out = { ...placed, brought: starts ? { ...brought, starts } : withoutStarts(brought) };
  if (!into || placed.outcome === 'overwritten' || (brought.starts ?? '') === starts) return out;
  const save = withStarts(into, imported);
  return save === into ? out : { ...out, save, into: save };
}

const withoutStarts = ({ starts: _s, ...b }: Pro7Brought): Pro7Brought => b;

/** What the slides of an import do to the music, each by its place; '' when none does anything. */
function startsOf(p: Presentation): string {
  const acts = p.sections.flatMap((s, i) => s.slides.flatMap((x, j) => (x.onShow ? [[i, j, x.onShow]] : [])));
  return acts.length ? JSON.stringify(acts) : '';
}

/** `stored` with what the import's slides do to the music, on the sections that are still as imported. */
function withStarts(stored: Presentation, imported: Presentation): Presentation {
  const from = new Map(imported.sections.map((s) => [sectionSays(s, imported), s]));
  let any = false;
  const sections = stored.sections.map((s) => {
    const was = from.get(sectionSays(s, stored));
    if (!was || was.slides.every((x, i) => same(x.onShow, s.slides[i]?.onShow))) return s;
    any = true;
    return {
      ...s,
      slides: s.slides.map(({ onShow: _o, ...x }, i) => {
        const onShow = was.slides[i]?.onShow;
        return onShow ? { ...x, onShow } : x;
      }),
    };
  });
  return any ? { ...stored, sections } : stored;
}

function placeContent(
  imported: Presentation,
  ours: readonly { is: Presentation; brought?: Pro7Brought }[],
  how: Pro7Existing,
  day: string,
  used: (arrangementId: string) => boolean,
): Pro7Placed {
  const hash = pro7Hash(imported);
  const next = parsed(imported);
  const nextIds = next.arrangements.map((a) => a.id);
  const [main] = ours;
  if (!main)
    return {
      outcome: 'new',
      save: next,
      brought: { hash, how: 'import', arrangements: nextIds },
      shortened: [],
    };
  const again =
    how === 'keep'
      ? ours.find((o) => o.brought?.hash === hash)
      : main.brought?.hash === hash && main.brought.how === 'import'
        ? main
        : undefined;
  if (again) return { outcome: 'here', into: again.is, brought: again.brought!, shortened: [] };

  if (how === 'keep' && !(main.is.kind === 'song' && next.kind === 'song')) {
    const there = ours.find((o) => samePro7Presentation(o.is, next));
    if (there) {
      const arrangements = parsed(there.is).arrangements.map((a) => a.id);
      return {
        outcome: 'here',
        into: there.is,
        brought: { hash, how: 'import', arrangements },
        shortened: [],
      };
    }
    const save: Presentation = {
      ...next,
      title: `${next.title.slice(0, 400)} (imported ${day})`,
      ...(main.is.folderId ? { folderId: main.is.folderId } : {}),
    };
    return {
      outcome: 'copy',
      save,
      brought: { hash, how: 'import', arrangements: nextIds },
      shortened: [],
    };
  }

  const m = how === 'keep' ? added(main.is, next, day) : replaced(main.is, next, used);
  const { presentation: into } = m;
  return {
    outcome: !m.changed ? 'here' : how === 'keep' ? 'arrangement' : 'overwritten',
    ...(m.changed ? { save: into } : {}),
    into,
    brought: {
      hash,
      how: how === 'overwrite' || samePro7Presentation(into, next) ? 'import' : 'keep',
      arrangements: m.arrangements,
    },
    shortened: m.shortened,
  };
}

function added(stored: Presentation, next: Presentation, day: string): Merged {
  const says = new Map<string, string>();
  const here = new Map<string, string>();
  for (const s of stored.sections) {
    const k = sectionSays(s, stored);
    says.set(s.id, k);
    if (!here.has(k)) here.set(k, s.id);
  }
  const labels = new Set(stored.sections.map((s) => s.label));
  const sections = [...stored.sections];
  const nextSection = new Map(next.sections.map((s) => [s.id, s]));
  for (const s of next.sections) says.set(s.id, sectionSays(s, next));
  const order = (a: Arrangement) => a.sectionIds.map((id) => says.get(id) ?? id);
  /** The section of the presentation that shows this one: added when there is none. */
  const place = (id: string): string[] => {
    const s = nextSection.get(id);
    if (!s) return [];
    const k = says.get(id)!;
    const there = here.get(k);
    if (there) return [there];
    here.set(k, id);
    sections.push({
      ...s,
      label: labels.has(s.label) ? `${s.label.slice(0, 180)} (imported)` : s.label,
      slides:
        next.backgroundMediaId === stored.backgroundMediaId ? s.slides : s.slides.map((x) => shown(x, next)),
    });
    return [id];
  };
  // Without an arrangement every section is shown, in order: the added ones must not be.
  const arrangements = stored.arrangements.length ? [...stored.arrangements] : [asDefault(stored)];
  const had = arrangements.length;
  const ids = next.arrangements.map((a) => {
    const want = order(a);
    const alike = arrangements.filter((x) => sameOrder(order(x), want));
    const found = alike.find((x) => x.name === a.name) ?? alike[0];
    if (found) return found.id;
    const name = `${a.name.slice(0, 160)} (imported ${day})`;
    let called = name;
    for (let n = 2; arrangements.some((x) => x.name === called); n++) called = `${name} ${n}`;
    arrangements.push({ ...a, name: called, sectionIds: a.sectionIds.flatMap(place) });
    return a.id;
  });
  const changed = arrangements.length > had;
  return {
    presentation: changed ? { ...stored, sections, arrangements } : stored,
    arrangements: ids,
    changed,
    shortened: [],
  };
}

/** Pairs each of `next` with one of `was`, by the first rule that finds one; each of `was` is taken once. */
function paired<T>(next: readonly T[], was: readonly T[], rules: ((n: T, w: T) => boolean)[]): Map<T, T> {
  const left = new Set(was);
  const out = new Map<T, T>();
  for (const rule of rules)
    for (const n of next) {
      if (out.has(n)) continue;
      for (const w of left)
        if (rule(n, w)) {
          out.set(n, w);
          left.delete(w);
          break;
        }
    }
  return out;
}

function replaced(
  stored: Presentation,
  next: Presentation,
  used: (arrangementId: string) => boolean,
): Merged {
  const sec = new Map<Section, string>([
    ...stored.sections.map((s) => [s, sectionSays(s, stored)] as const),
    ...next.sections.map((s) => [s, sectionSays(s, next)] as const),
  ]);
  const wasSection = paired(next.sections, stored.sections, [
    (n, w) => sec.get(n) === sec.get(w),
    (n, w) => n.label === w.label,
  ]);
  const text = new Map<Slide, string>([
    ...stored.sections.flatMap((s) => s.slides.map((x) => [x, slideSays(x, stored)] as const)),
    ...next.sections.flatMap((s) => s.slides.map((x) => [x, slideSays(x, next)] as const)),
  ]);
  const sectionOf = new Map<string, string>();
  const sections = next.sections.map((s): Section => {
    const was = wasSection.get(s);
    sectionOf.set(s.id, was?.id ?? s.id);
    if (!was) return s;
    const at = (list: readonly Slide[]) => new Map(list.map((x, i) => [x, i]));
    const [nextAt, wasAt] = [at(s.slides), at(was.slides)];
    const slides = paired(s.slides, was.slides, [
      (n, w) => text.get(n) === text.get(w),
      // The same slide with other words, where the section has as many as it had.
      (n, w) => s.slides.length === was.slides.length && nextAt.get(n) === wasAt.get(w),
    ]);
    return { ...s, id: was.id, slides: s.slides.map((x) => ({ ...x, id: slides.get(x)?.id ?? x.id })) };
  });
  const arranged = next.arrangements.map((a) => ({
    ...a,
    sectionIds: a.sectionIds.map((id) => sectionOf.get(id) ?? id),
  }));
  const order = (n: Arrangement, w: Arrangement) => sameOrder(n.sectionIds, w.sectionIds);
  const wasArranged = paired<Arrangement>(arranged, stored.arrangements, [
    (n, w) => n.name === w.name && order(n, w),
    (n, w) => n.name === w.name,
    order,
  ]);
  const arrangements: Arrangement[] = arranged.map((a) => ({ ...a, id: wasArranged.get(a)?.id ?? a.id }));
  // One made in ordo stays while a playlist uses it: without it the playlist would show the song without its repeats.
  const now = new Set(sections.map((s) => s.id));
  const byLabel = new Map<string, string>();
  for (const s of sections) if (!byLabel.has(s.label)) byLabel.set(s.label, s.id);
  const labelOf = new Map(stored.sections.map((s) => [s.id, s.label.replace(ADDED, '')]));
  const kept = new Set(wasArranged.values());
  const shortened: Arrangement[] = [];
  for (const w of stored.arrangements) {
    if (kept.has(w) || !used(w.id)) continue;
    const sectionIds = w.sectionIds.flatMap((id) =>
      now.has(id) ? id : (byLabel.get(labelOf.get(id)!) ?? []),
    );
    if (sectionIds.length < w.sectionIds.length) shortened.push(w);
    if (sectionIds.length) arrangements.push({ ...w, sectionIds });
  }
  const { folderId: _f, ...rest } = next;
  const presentation: Presentation = {
    ...rest,
    id: stored.id,
    rev: stored.rev,
    // Where it is filed is the library's, not ProPresenter's.
    ...(stored.folderId ? { folderId: stored.folderId } : {}),
    archived: stored.archived,
    meta: { ...next.meta, tags: [...new Set([...stored.meta.tags, ...next.meta.tags])] },
    sections,
    arrangements,
  };
  const changed = stored.title !== next.title || !samePro7Presentation(stored, presentation);
  return {
    presentation: changed ? presentation : stored,
    arrangements: changed
      ? arrangements.slice(0, arranged.length).map((a) => a.id)
      : // The same content: the stored ones are in the import's order.
        parsed(stored)
          .arrangements.slice(0, arranged.length)
          .map((a) => a.id),
    changed,
    shortened: changed ? shortened : [],
  };
}

/**
 * The import's deck as the library has it. One that names no arrangement shows the import's first, which with `keep` need
 * not be the first of the song that is there.
 */
export function pro7DeckRef(
  deck: DeckUse,
  imported: Presentation,
  into: Presentation,
  arrangements: readonly string[],
): DeckUse {
  const { arrangementId: named, ...rest } = deck;
  const at = named === undefined ? 0 : imported.arrangements.findIndex((a) => a.id === named);
  const to = at < 0 ? undefined : arrangements[at];
  const there = to !== undefined && into.arrangements.some((a) => a.id === to);
  const first = named === undefined && into.arrangements[0]?.id === to;
  return { ...rest, presentationId: into.id, ...(there && !first ? { arrangementId: to } : {}) };
}

/** The slide of the library's deck that is this one of the import: the same content first, else the same place. */
export function pro7SlideRef(
  slideId: string,
  imported: Presentation,
  into: Presentation,
): string | undefined {
  const all = (p: Presentation) => p.sections.flatMap((s) => s.slides);
  const [from, there] = [all(imported), all(into)];
  if (there.some((s) => s.id === slideId)) return slideId;
  const at = from.findIndex((s) => s.id === slideId);
  if (at < 0) return undefined;
  const says = slideSays(from[at]!, imported);
  // The same words can be there more than once: the one as far along among them.
  const nth = from.slice(0, at).filter((s) => slideSays(s, imported) === says).length;
  const alike = there.filter((s) => slideSays(s, into) === says);
  return (alike[nth] ?? alike.at(-1) ?? there[at])?.id;
}

/** `pro7DeckRef` for each deck of an item, and `slide` for the one that starts its stage timer. */
export function pro7Item(
  it: PlaylistItem,
  deck: (d: DeckUse) => DeckUse,
  /** The library's slide for one of the import's (`pro7SlideRef`). */
  slide: (presentationId: string, slideId: string) => string | undefined = (_p, id) => id,
): PlaylistItem {
  const starts = it.kind === 'presentation' ? it.stageTimer?.startSlideId : undefined;
  if (it.kind === 'presentation' && starts !== undefined) {
    const { startSlideId: _s, ...timer } = it.stageTimer!;
    const id = slide(it.presentationId, starts);
    it = { ...it, stageTimer: { ...timer, ...(id !== undefined ? { startSlideId: id } : {}) } };
  }
  return mapDecks(it, (d) => {
    const { arrangementId: _a, ...rest } = d;
    return { ...rest, ...deck(d) } as typeof d;
  })!;
}

type Fields = Record<string, unknown>;
/** What belongs to the deck an item shows, and goes with it when another is shown. */
const OF_DECK = ['presentationId', 'arrangementId', 'sections', 'hiddenSlides'];

/** One item that both changed, field by field; `lost`: both changed the same field, and ordo's stays. */
function mergedItem(
  base: PlaylistItem,
  ordo: PlaylistItem,
  pro7: PlaylistItem,
): { it: PlaylistItem; lost: boolean } {
  if (base.kind !== ordo.kind || base.kind !== pro7.kind) return { it: ordo, lost: !same(base, pro7) };
  const [b, o, p] = [base, ordo, pro7] as unknown as [Fields, Fields, Fields];
  const out: Fields = {};
  let lost = false;
  const otherDeck = !same(b.presentationId, p.presentationId) && same(b.presentationId, o.presentationId);
  for (const k of new Set([...Object.keys(o), ...Object.keys(p)])) {
    let v = o[k];
    if (otherDeck && OF_DECK.includes(k)) v = p[k];
    else if (same(b[k], o[k])) v = p[k];
    else if (!same(b[k], p[k]) && !same(o[k], p[k])) lost = true;
    if (v !== undefined) out[k] = v;
  }
  return { it: out as unknown as PlaylistItem, lost };
}

/**
 * An imported playlist over the copy an earlier import made (design/40 §5.6). `base`: what that import brought. What only
 * one side changed is as that side has it; what both changed is as ordo has it, and `lost` says so. Without a base, what is
 * there stays and new items are added.
 */
export function updatedPro7Playlist(
  stored: Playlist,
  imported: Playlist,
  base?: Playlist,
): { playlist: Playlist; changed: boolean; lost: boolean } {
  const mine = new Map(stored.items.map((it) => [it.id, it]));
  const was =
    base ??
    ({ ...imported, name: imported.name, items: imported.items.filter((it) => mine.has(it.id)) } as Playlist);
  const before = new Map(was.items.map((it) => [it.id, it]));
  let lost = false;
  const both = new Map<string, PlaylistItem>();
  for (const it of imported.items) {
    const [b, o] = [before.get(it.id), mine.get(it.id)];
    if (!b || !o) continue;
    const m = mergedItem(b, o, it);
    lost ||= m.lost;
    both.set(it.id, m.it);
  }
  const over = (p: Playlist): Playlist => ({ ...p, items: p.items.map((it) => both.get(it.id) ?? it) });
  const r = mergePlaylists(was, over({ ...stored, ...imported, rev: stored.rev }), over(stored));
  // What was put in a loop here is there; one that changed in ProPresenter does not come a second time beside it.
  const looped = new Set(
    stored.items.flatMap((it) => (it.kind === 'loop' ? it.entries.map((e) => e.id) : [])),
  );
  const items = r.merged.items.filter((it) => !looped.has(it.id));
  const playlist = { ...r.merged, items, id: stored.id, rev: stored.rev };
  return { playlist, changed: !same(playlist, stored), lost: lost || r.lost };
}

/** The arrangements that the decks of these playlists name, by presentation. */
export function arrangementsUsed(playlists: readonly Playlist[]): Map<string, Map<string, string[]>> {
  const out = new Map<string, Map<string, string[]>>();
  for (const p of playlists)
    for (const it of p.items)
      for (const d of decksOf(it)) {
        if (!d.arrangementId) continue;
        const of = out.get(d.presentationId) ?? new Map<string, string[]>();
        const names = of.get(d.arrangementId) ?? [];
        if (!names.includes(p.name)) names.push(p.name);
        out.set(d.presentationId, of.set(d.arrangementId, names));
      }
  return out;
}
