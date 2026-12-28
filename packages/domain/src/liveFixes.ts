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
});
export type FixedText = z.infer<typeof FixedText>;
const ItemState = z.object({
  id: Key,
  kind: z.string().max(40),
  skipped: z.boolean(),
  decks: z.array(z.object({ id: Key, sections: Keys.optional(), hiddenSlides: Keys.optional() })).max(10_000),
});
type ItemState = z.infer<typeof ItemState>;
export const LiveFixes = z.object({
  playlist: z.object({ id: Key, rev: z.number().int(), items: z.array(ItemState).max(10_000) }).optional(),
  decks: z
    .array(z.object({ id: Key, rev: z.number().int(), texts: z.array(FixedText).max(200_000) }))
    .max(10_000),
});
export type LiveFixes = z.infer<typeof LiveFixes>;

const textsOf = (p: Presentation): FixedText[] =>
  p.sections
    .flatMap((s) => s.slides)
    .flatMap((sl, i) =>
      sl.objects.flatMap((o) =>
        o.type === 'text' ? [{ slideId: sl.id, objectId: o.id, text: o.text, place: i + 1 }] : [],
      ),
    );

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
  const items = playlist.items.map(stateOf);
  const adjusted =
    was.playlist !== playlist && (!was.playlist || !!adjustedPlaylist(was.playlist, items, was.playlist));
  if (!decks.length && !adjusted) return undefined;
  return { ...(adjusted ? { playlist: { id: playlist.id, rev: playlist.rev, items } } : {}), decks };
}

/**
 * `stored` with the words fixed live. Each text object whose words changed is edited as typing the change would edit it
 * (`editText`): its runs and paragraph styles follow, so a fix beside a coloured word leaves the colour on its word. It
 * loses its import mark (`fitHold`, 0.16.0 N4) as the live edit does. `base`: the deck as it went live; words the library
 * holds otherwise than it did were changed since and stay (`kept`: the words that were fixed there). No `sections`: nothing to save.
 */
export function fixedTexts(
  stored: Presentation,
  texts: readonly FixedText[],
  base: Presentation,
): { sections?: Presentation['sections']; kept: string[] } {
  const said = new Map(texts.map((t) => [`${t.slideId}:${t.objectId}`, t]));
  const fixes = new Map<string, { from: string; to: string }>();
  for (const sl of base.sections.flatMap((s) => s.slides))
    for (const o of sl.objects) {
      const key = `${sl.id}:${o.id}`;
      const t = said.get(key);
      if (!t || o.type !== 'text' || t.text === o.text) continue;
      const to = storedText(o, t.place, t.text);
      if (to !== o.text) fixes.set(key, { from: o.text, to });
    }
  const kept: string[] = [];
  let changed = false;
  if (!fixes.size) return { kept };
  const sections = stored.sections.map((sec) => {
    let secChanged = false;
    const slides = sec.slides.map((sl) => {
      let slChanged = false;
      const objects = sl.objects.map((o) => {
        const fix = fixes.get(`${sl.id}:${o.id}`);
        if (!fix || o.type !== 'text' || o.text === fix.to) return o;
        if (o.text !== fix.from) {
          kept.push(fix.to);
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
  return changed ? { sections, kept } : { kept };
}

const stateOf = (it: PlaylistItem): ItemState => ({
  id: it.id,
  kind: it.kind,
  skipped: !!it.skipped,
  decks: decksOf(it).map((d) => ({
    id: d.id,
    ...(d.sections?.length ? { sections: d.sections } : {}),
    ...(d.hiddenSlides?.length ? { hiddenSlides: d.hiddenSlides } : {}),
  })),
});

/** `stored` with what was skipped, arranged and hidden live, or undefined when that changes nothing; `base` as above. */
export function adjustedPlaylist(
  stored: Playlist,
  live: readonly ItemState[],
  base: Playlist,
): Playlist | undefined {
  const said = new Map(live.map((it) => [it.id, it]));
  const was = new Map(base.items.map((it) => [it.id, stateOf(it)]));
  /** The live value where it was changed live, and nobody changed the library's since. */
  const pick = <T>(b: T, l: T, now: T): T => (!same(l, b) && same(now, b) ? l : now);
  let changed = false;
  const items = stored.items.map((it) => {
    const l = said.get(it.id);
    const b = was.get(it.id);
    if (!l || !b || l.kind !== it.kind || b.kind !== it.kind) return it;
    const now = stateOf(it);
    let next = it;
    const skipped = pick(b.skipped, l.skipped, now.skipped);
    if (skipped !== now.skipped) {
      next = { ...it, skipped: true } as PlaylistItem;
      if (!skipped) delete next.skipped;
    }
    next = mapDecks(next, (d) => {
      const [ld, bd, nd] = [l, b, now].map((x) => x.decks.find((y) => y.id === d.id));
      if (!ld || !bd || !nd) return d;
      const sections = pick(bd.sections, ld.sections, nd.sections);
      const hiddenSlides = pick(bd.hiddenSlides, ld.hiddenSlides, nd.hiddenSlides);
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
