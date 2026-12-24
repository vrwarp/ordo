import { objectSearchText, type Presentation, type Slide } from '@ordo/domain';
import { normalize, presentationDoc } from './search.ts';

export { normalize };

const slideWords = new WeakMap<Slide, string>();
function wordsOf(s: Slide): string {
  let w = slideWords.get(s);
  if (w === undefined) {
    w = normalize([...s.objects.map((o) => objectSearchText(o)), s.notes ?? ''].join(' '));
    slideWords.set(s, w);
  }
  return w;
}

const deckNotes = new WeakMap<Presentation, string>();
function notesOf(p: Presentation): string {
  let w = deckNotes.get(p);
  if (w === undefined) {
    w = normalize(p.sections.flatMap((x) => x.slides.map((s) => s.notes ?? '')).join(' '));
    deckNotes.set(p, w);
  }
  return w;
}

/** Every word of `words` (normalized) is somewhere in the deck's name, tags, slides or notes. */
export function matches(p: Presentation, words: string): boolean {
  const h = presentationDoc(p).h;
  return words.split(' ').every((w) => h.includes(w) || notesOf(p).includes(w));
}

export type SlideHit = { deck: Presentation; slide: Slide; n: number };

/**
 * Slides holding every word of `words`, the given decks' order kept ("Slide from another deck", design/31 W12). A
 * deck whose name holds all of them gives all its slides, after the slides that match by themselves. The same
 * slide standing in several decks is listed once, from the first.
 */
export function searchSlides(decks: readonly Presentation[], words: string, max = 60): SlideHit[] {
  const ws = words.split(' ').filter(Boolean);
  if (!ws.length) return [];
  const seen = new Set<string>();
  const own: SlideHit[] = [];
  const byName: SlideHit[] = [];
  for (const deck of decks) {
    const named = ws.every((w) => presentationDoc(deck).t.includes(w));
    let n = 0;
    for (const sec of deck.sections)
      for (const slide of sec.slides) {
        n++;
        if (slide.hidden) continue;
        const text = wordsOf(slide);
        const hit = ws.every((w) => text.includes(w));
        if (!hit && !named) continue;
        const pictures = slide.objects.flatMap((o) => (o.type === 'image' ? [o.mediaId] : []));
        const same = `${text}|${pictures.join()}|${slide.backgroundMediaId ?? ''}`;
        if (seen.has(same)) continue;
        seen.add(same);
        (hit ? own : byName).push({ deck, slide, n });
      }
    if (own.length >= max) break;
  }
  return [...own, ...byName].slice(0, max);
}
