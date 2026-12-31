import type { Cue } from './live.ts';
import type { Media, Slide } from './schemas.ts';

/*
 * "Same as next slide" (`Slide.backgroundFromNext`): a slide without a background of its own shows the one the slide
 * after it will show, so a lead-in brings the next background up a step early, wherever the operator comes from.
 * It is worked out from the order of the service, never from what is on the screens: a GO to the slide from anywhere,
 * a Prev back into it and every preview show the same.
 */

/**
 * Whether the cue has something to show a background behind, for the cues before it: no hidden slide, and nothing that
 * leaves the screens as they are (a trigger row, a sound).
 */
const shows = (c: Cue): boolean =>
  c.hidden !== true && c.kind !== 'trigger' && !(c.kind === 'media' && c.mediaKind === 'audio');

/**
 * What cue `c` shows when the cue after it is `next`: that one's background, without `c`'s own backdrops, or nothing
 * where that one clears it. `c` as it is when `next` brings nothing: it is no slide (a video, a picture, a timer), it
 * has no background, or its background is a drawn countdown, which belongs to the slide it is on.
 */
function borrowed(c: Cue, next: Cue | undefined, media: (id: string) => Media | undefined): Cue {
  if (next?.kind !== 'slide') return c;
  const { backgroundMediaId: _b, backgroundOverride: _o, clearBackground: _c, ...rest } = c;
  if (next.clearBackground) return { ...rest, clearBackground: true };
  const id = next.backgroundMediaId;
  if (!id || media(id)?.countdown) return c;
  return { ...rest, backgroundMediaId: id, backgroundOverride: true };
}

/**
 * The cues with the background of each "same as next slide" cue (`Cue.backgroundFromNext`) taken from the cue that
 * follows it: the next one Next would stop on, passing over hidden slides, skipped items, trigger rows and sounds, in
 * the next item too. One that follows such a cue shows what that one ends up showing. A slide of a skipped item looks
 * at the rest of its own item first: a GO to it takes the item back into the service (goTo.ts). A loop plays round, so
 * its last slide looks at its first; a loop of nothing but such slides shows what each would by itself. `cues` is
 * changed in place, its cues are not. One pass.
 */
export function withNextBackgrounds(cues: Cue[], media: (id: string) => Media | undefined): Cue[] {
  if (!cues.some((c) => c.backgroundFromNext)) return cues;
  // The loops first, each by itself: nothing in one looks outside it.
  for (let a = 0; a < cues.length; ) {
    let b = a + 1;
    while (b < cues.length && cues[b]!.itemId === cues[a]!.itemId) b++;
    if (cues[a]!.autoAdvanceMs !== undefined) round(cues, a, b, media);
    a = b;
  }
  /** The nearest cue after the one in hand that Next stops on, and the nearest of the skipped item in hand. */
  let next: number | undefined;
  let within: number | undefined;
  for (let i = cues.length - 1; i >= 0; i--) {
    const c = cues[i]!;
    if (within !== undefined && cues[within]!.itemId !== c.itemId) within = undefined;
    if (c.backgroundFromNext && c.autoAdvanceMs === undefined) {
      const at = c.skipped ? (within ?? next) : next;
      cues[i] = borrowed(c, at === undefined ? undefined : cues[at], media);
    }
    if (!shows(c)) continue;
    if (c.skipped) within = i;
    else next = i;
  }
  return cues;
}

/** The cues `a` to `b` (not included) of one loop. */
function round(cues: Cue[], a: number, b: number, media: (id: string) => Media | undefined): void {
  const ring: number[] = [];
  for (let i = a; i < b; i++) if (cues[i]!.hidden !== true) ring.push(i);
  // From a cue that says what it shows itself, backwards round the loop: each takes from the one after it.
  const from = ring.findIndex((i) => !cues[i]!.backgroundFromNext);
  if (from < 0) return;
  for (let k = 1; k < ring.length; k++) {
    const at = ring[(from - k + ring.length) % ring.length]!;
    const after = ring[(from - k + 1 + ring.length) % ring.length]!;
    if (cues[at]!.backgroundFromNext) cues[at] = borrowed(cues[at]!, cues[after], media);
  }
  // A hidden slide is not in the round: shown by a jump, it looks at the one that comes after it.
  let r = 0;
  for (let i = a; i < b; i++) {
    const c = cues[i]!;
    if (c.hidden !== true) continue;
    while (r < ring.length && ring[r]! < i) r++;
    if (c.backgroundFromNext) cues[i] = borrowed(c, cues[ring[r] ?? ring[0]!], media);
  }
}

type Shown = Pick<Slide, 'id' | 'backgroundMediaId' | 'backgroundFromNext' | 'clearBackground' | 'hidden'>;
/** A deck, or as much of one as a reader has: without its slides a slide shows what it says itself. */
type Deck = {
  sections?: readonly { slides?: readonly Shown[] }[] | undefined;
  backgroundMediaId?: string | undefined;
};

/**
 * The background a slide of a deck shows when the deck is looked at by itself (the editor, a card, a preview): its
 * own, else for a "same as next slide" slide what the next slide of the deck that is not hidden shows, else the
 * deck's, unless the slide clears it. The order is the deck's own; in a service it is the playlist's
 * (`withNextBackgrounds`), where the last slide of a deck looks at the item after it.
 */
export function shownBackground(p: Deck, slide: Shown): string | undefined {
  if (idOf(slide.backgroundMediaId)) return slide.backgroundMediaId;
  const own = slide.clearBackground === true ? undefined : idOf(p.backgroundMediaId);
  if (slide.backgroundFromNext !== true) return own;
  let after = false;
  for (const sec of p.sections ?? [])
    for (const s of sec?.slides ?? []) {
      if (!s) continue;
      if (!after) {
        after = s.id === slide.id;
        continue;
      }
      if (s.hidden === true) continue;
      if (idOf(s.backgroundMediaId)) return s.backgroundMediaId;
      // It shows what the one after it does.
      if (s.backgroundFromNext === true) continue;
      return s.clearBackground === true ? undefined : idOf(p.backgroundMediaId);
    }
  return own;
}

const idOf = (id: unknown): string | undefined => (typeof id === 'string' && id ? id : undefined);
