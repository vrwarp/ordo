import { z } from 'zod';
import { storedText, withoutTypedNumber } from './dressed.ts';
import { withoutFitHold } from './fitHold.ts';
import { same } from './jsonEqual.ts';
import type { ResolvedPlaylist } from './live.ts';
import { decksOf, mapDecks } from './playlistDecks.ts';
import type { Playlist, PlaylistItem, Presentation } from './schemas.ts';
import { editText } from './textEdit.ts';

/*
 * What was changed in a running service (ADR 0015) and goes into the library when it ends: fixed words, and the items
 * skipped, arranged or with slides hidden. `LiveFixes` is what the service says, with the versions it went live with;
 * the library puts it into what it holds then. What somebody else changed since stays as they left it.
 */

const Key = z.string().min(1).max(200);
const Keys = z.array(Key).max(10_000);
const FixedText = z.object({
  slideId: Key,
  objectId: Key,
  text: z.string().max(1_000_000),
  /** The slide's number in the service: the live copy shows it where the library keeps a mark. */
  place: z.number().int().min(1),
  /**
   * What the box said before, as far as its service or an earlier one on the same computer knows (design/42 §5 step 1):
   * words the library may have had from us. Found there they are ours to replace, like those the service began with.
   */
  was: z.array(z.string().max(1_000_000)).max(50).optional(),
});
export type FixedText = z.infer<typeof FixedText>;
const ItemState = z.object({
  id: Key,
  kind: z.string().max(40),
  skipped: z.boolean(),
  decks: z.array(z.object({ id: Key, sections: Keys.optional(), hiddenSlides: Keys.optional() })).max(10_000),
});
export type ItemState = z.infer<typeof ItemState>;
export const LiveFixes = z.object({
  playlist: z
    .object({
      id: Key,
      rev: z.number().int(),
      items: z.array(ItemState).max(10_000),
      /** The items as earlier services on the same computer left them, as `FixedText.was`. */
      was: z.array(z.array(ItemState).max(10_000)).max(20).optional(),
    })
    .optional(),
  /** The hub's own service these were made in, when it was one: what is left out is noted there. */
  service: Key.optional(),
  decks: z
    .array(z.object({ id: Key, rev: z.number().int(), texts: z.array(FixedText).max(200_000) }))
    .max(10_000),
});
export type LiveFixes = z.infer<typeof LiveFixes>;

/** A box that was fixed live and that somebody else changed since: what each of them says. */
export type TextClash = Pick<FixedText, 'slideId' | 'objectId' | 'place'> & { ours: string; theirs: string };

const textsOf = (p: Presentation): FixedText[] =>
  p.sections
    .flatMap((s) => s.slides)
    .flatMap((sl, i) =>
      sl.objects.flatMap((o) =>
        o.type === 'text' ? [{ slideId: sl.id, objectId: o.id, text: o.text, place: i + 1 }] : [],
      ),
    );

const boxOf = (t: Pick<FixedText, 'slideId' | 'objectId'>): string => `${t.slideId}:${t.objectId}`;

/** `list` without repeats, the newest last and kept when there are too many; none: undefined. */
function latest<T>(list: readonly T[], most: number): T[] | undefined {
  const out = list.filter((x, i) => !list.slice(i + 1).some((y) => same(x, y)));
  return out.length ? out.slice(-most) : undefined;
}

/**
 * `waiting`, changes for the library with one deck or one playlist each, with those of a service that ended since. Of a
 * box, or of a playlist, only the newest waits, and it says all that was here before (`was`): it is taken whichever of
 * them the library has. `sent`: what the library took lately, for the same reason. What was made of another version of
 * the deck stays by itself, because it is worked out against that one.
 */
export function addFixes(
  waiting: readonly LiveFixes[],
  newer: LiveFixes,
  sent: readonly LiveFixes[] = [],
): LiveFixes[] {
  let out = [...waiting];
  const { service } = newer;
  for (const d of newer.decks) {
    const known = new Map<string, string[]>();
    for (const o of [...sent, ...out].flatMap((f) => f.decks))
      if (o.id === d.id)
        for (const t of o.texts)
          known.set(boxOf(t), [...(known.get(boxOf(t)) ?? []), ...(t.was ?? []), t.text]);
    const texts = d.texts.map((t) => {
      const was = latest([...(known.get(boxOf(t)) ?? []), ...(t.was ?? [])], 50);
      return { ...t, ...(was ? { was } : {}) };
    });
    const now = new Set(texts.map(boxOf));
    let at = -1;
    out = out.flatMap((f, i) => {
      const o = f.decks[0];
      if (o?.id !== d.id) return [f];
      const rest = o.texts.filter((t) => !now.has(boxOf(t)));
      if (o.rev === d.rev) {
        at = i;
        texts.unshift(...rest);
        return [f];
      }
      return rest.length ? [{ ...f, decks: [{ ...o, texts: rest }] }] : [];
    });
    const next: LiveFixes = { ...(service ? { service } : {}), decks: [{ ...d, texts }] };
    if (at >= 0 && out[at]?.decks[0]?.id === d.id) out[at] = next;
    else out.push(next);
  }
  if (newer.playlist) {
    const n = newer.playlist;
    const own = [...sent, ...out].flatMap((f) => (f.playlist?.id === n.id ? [f.playlist] : []));
    const was = latest([...own.flatMap((p) => [...(p.was ?? []), p.items]), ...(n.was ?? [])], 20);
    out = out.filter((f) => f.playlist?.id !== n.id);
    out.push({
      ...(service ? { service } : {}),
      playlist: { ...n, ...(was ? { was } : {}) },
      decks: [],
    });
  }
  return out;
}

/**
 * The deck as it is here: the library's, with the fixes that wait for it (design/42 §5). Of fixes made of an older
 * version only what the library has from us is replaced; it says itself what it makes of the rest.
 */
export function fixedDeck(stored: Presentation, waiting: readonly LiveFixes[]): Presentation {
  let out = stored;
  for (const d of waiting.flatMap((f) => f.decks)) {
    if (d.id !== stored.id) continue;
    const texts = d.rev === stored.rev ? d.texts : d.texts.filter((t) => t.was?.length);
    const base = d.rev === stored.rev ? stored : withWords(stored, texts);
    const { sections } = fixedTexts(out, texts, base);
    if (sections) out = { ...out, sections };
  }
  return out;
}

/** `p` with each of these boxes as it was before the fix: what `fixedTexts` takes for the words a service began with. */
function withWords(p: Presentation, texts: readonly FixedText[]): Presentation {
  const first = new Map(texts.map((t) => [boxOf(t), t.was![0]!]));
  return {
    ...p,
    sections: p.sections.map((s) => ({
      ...s,
      slides: s.slides.map((sl) => ({
        ...sl,
        objects: sl.objects.map((o) => {
          const text = first.get(boxOf({ slideId: sl.id, objectId: o.id }));
          return o.type === 'text' && text !== undefined ? { ...o, text } : o;
        }),
      })),
    })),
  };
}

/** The playlist as it is here, as `fixedDeck`. */
export function fixedPlaylist(stored: Playlist, waiting: readonly LiveFixes[]): Playlist {
  let out = stored;
  for (const { playlist: p } of waiting) {
    if (p?.id !== stored.id) continue;
    // Of another version only what it has from us is known.
    if (p.rev === stored.rev) out = adjustedPlaylist(out, p.items, stored, p.was) ?? out;
    else if (p.was?.length) out = adjustedPlaylist(out, p.items, asItems(stored, p.was[0]!), p.was) ?? out;
  }
  return out;
}

const asItems = (p: Playlist, was: readonly ItemState[]): Playlist => {
  const said = new Map(was.map((x) => [x.id, x]));
  return {
    ...p,
    items: p.items.map((it) => {
      const w = said.get(it.id);
      if (!w) return it;
      const next = { ...it, skipped: w.skipped } as PlaylistItem;
      return (
        mapDecks(next, (d) => {
          const x = w.decks.find((y) => y.id === d.id);
          return x ? { ...d, sections: x.sections, hiddenSlides: x.hiddenSlides } : d;
        }) ?? next
      );
    }),
  };
};

/**
 * What `now`, the live copy, may hold that it did not when it went live. `was`: a playlist and a deck as they were then;
 * where that is not known, all of it is said and the library finds what differs. Undefined: nothing was changed.
 */
export function liveFixesOf(
  now: ResolvedPlaylist,
  was: {
    playlist?: Playlist;
    deck: (id: string) => Presentation | undefined;
    /** Whether the deck is certainly as it was then, asked first: such a one is not read. */
    untouched?: (id: string) => boolean;
    /** It is a rehearsal: what was tried is offered to be kept (prd/16 REH-3), and not kept unasked. */
    rehearsal?: boolean;
  },
): LiveFixes | undefined {
  const { playlist } = now;
  const decks = Object.keys(now.presentations).flatMap((id) => {
    if (was.untouched?.(id)) return [];
    const p = now.presentations[id]!;
    const before = was.deck(p.id);
    if (before === p) return [];
    const texts = textsOf(p);
    const old = before && new Map(textsOf(before).map((t) => [`${t.slideId}:${t.objectId}`, t.text]));
    const changed = old ? texts.filter((t) => old.get(`${t.slideId}:${t.objectId}`) !== t.text) : texts;
    return changed.length ? [{ id: p.id, rev: p.rev, texts: changed }] : [];
  });
  const items = playlist.items.map(itemStateOf);
  const adjusted =
    !was.rehearsal &&
    was.playlist !== playlist &&
    (!was.playlist || !!adjustedPlaylist(was.playlist, items, was.playlist));
  if (!decks.length && !adjusted) return undefined;
  return { ...(adjusted ? { playlist: { id: playlist.id, rev: playlist.rev, items } } : {}), decks };
}

/**
 * `stored` with the words fixed live. Each text object whose words changed is edited as typing the change would edit it
 * (`editText`): its runs and paragraph styles follow, so a fix beside a coloured word leaves the colour on its word. It
 * loses its import mark (`fitHold`, 0.16.0 N4) as the live edit does. `base`: the deck as it went live; words the library
 * holds otherwise than it did, and not as this computer had them on the way (`FixedText.was`), were changed since and stay
 * (`kept`: the words that were fixed there). No `sections`: nothing to save.
 */
export function fixedTexts(
  stored: Presentation,
  texts: readonly FixedText[],
  base: Presentation,
): { sections?: Presentation['sections']; kept: string[]; clashes: TextClash[] } {
  const said = new Map(texts.map((t) => [`${t.slideId}:${t.objectId}`, t]));
  const fixes = new Map<string, { from: Set<string>; to: string }>();
  for (const sl of base.sections.flatMap((s) => s.slides))
    for (const o of sl.objects) {
      const key = `${sl.id}:${o.id}`;
      const t = said.get(key);
      if (!t || o.type !== 'text' || (t.text === o.text && !t.was?.length)) continue;
      const to = storedText(o, t.place, t.text);
      const from = new Set([o.text, ...(t.was ?? []).map((w) => storedText(o, t.place, w))]);
      from.delete(to);
      if (from.size) fixes.set(key, { from, to });
    }
  const kept: string[] = [];
  const clashes: TextClash[] = [];
  let changed = false;
  if (!fixes.size) return { kept, clashes };
  const sections = stored.sections.map((sec) => {
    let secChanged = false;
    const slides = sec.slides.map((sl) => {
      let slChanged = false;
      const objects = sl.objects.map((o) => {
        const fix = fixes.get(`${sl.id}:${o.id}`);
        if (!fix || o.type !== 'text' || o.text === fix.to) return o;
        if (!fix.from.has(o.text)) {
          kept.push(fix.to);
          const place = said.get(`${sl.id}:${o.id}`)!.place;
          clashes.push({ slideId: sl.id, objectId: o.id, place, ours: fix.to, theirs: o.text });
          return o;
        }
        slChanged = true;
        return withoutFitHold(withoutTypedNumber(o, editText(o, fix.to)));
      });
      if (!slChanged) return sl;
      secChanged = true;
      return { ...sl, objects };
    });
    if (!secChanged) return sec;
    changed = true;
    return { ...sec, slides };
  });
  return { ...(changed ? { sections } : {}), kept, clashes };
}

/** What a service may change of an item. */
export const itemStateOf = (it: PlaylistItem): ItemState => ({
  id: it.id,
  kind: it.kind,
  skipped: !!it.skipped,
  decks: decksOf(it).map((d) => ({
    id: d.id,
    ...(d.sections?.length ? { sections: d.sections } : {}),
    ...(d.hiddenSlides?.length ? { hiddenSlides: d.hiddenSlides } : {}),
  })),
});

/**
 * `stored` with what was skipped, arranged and hidden live, or undefined when that changes nothing; `base` as above, and
 * `before` what this computer made of it in earlier services (`LiveFixes.playlist.was`).
 */
export function adjustedPlaylist(
  stored: Playlist,
  live: readonly ItemState[],
  base: Playlist,
  before: readonly (readonly ItemState[])[] = [],
): Playlist | undefined {
  const said = new Map(live.map((it) => [it.id, it]));
  const ours = before.map((items) => new Map(items.map((it) => [it.id, it])));
  const was = new Map(base.items.map((it) => [it.id, itemStateOf(it)]));
  /** The live value where it was changed live, and nobody else changed the library's since. */
  const pick = <T>(b: T, l: T, now: T, own: readonly T[]): T =>
    (same(now, b) && !same(l, b)) || (!same(now, b) && own.some((x) => same(now, x))) ? l : now;
  let changed = false;
  const items = stored.items.map((it) => {
    const l = said.get(it.id);
    const b = was.get(it.id);
    if (!l || !b || l.kind !== it.kind || b.kind !== it.kind) return it;
    const now = itemStateOf(it);
    let next = it;
    const mine = ours.flatMap((m) => m.get(it.id) ?? []);
    const skipped = pick(
      b.skipped,
      l.skipped,
      now.skipped,
      mine.map((x) => x.skipped),
    );
    if (skipped !== now.skipped) {
      next = { ...it, skipped: true } as PlaylistItem;
      if (!skipped) delete next.skipped;
    }
    next = mapDecks(next, (d) => {
      const [ld, bd, nd] = [l, b, now].map((x) => x.decks.find((y) => y.id === d.id));
      if (!ld || !bd || !nd) return d;
      const own = mine.flatMap((x) => x.decks.find((y) => y.id === d.id) ?? []);
      const sections = pick(
        bd.sections,
        ld.sections,
        nd.sections,
        own.map((x) => x.sections),
      );
      const hiddenSlides = pick(
        bd.hiddenSlides,
        ld.hiddenSlides,
        nd.hiddenSlides,
        own.map((x) => x.hiddenSlides),
      );
      if (same(sections, nd.sections) && same(hiddenSlides, nd.hiddenSlides)) return d;
      const out = { ...d, sections, hiddenSlides };
      if (!sections) delete out.sections;
      if (!hiddenSlides) delete out.hiddenSlides;
      return out;
    })!;
    if (next !== it) changed = true;
    return next;
  });
  return changed ? { ...stored, items } : undefined;
}
