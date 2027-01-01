import type { Cue, LivePassage, LiveState } from './live.ts';
import type { Presentation } from './schemas.ts';

/*
 * A Bible passage over what is live (design/49). It is no item of the playlist and no cue: it covers the words of the slide
 * on air, which stays as it is under it, and whoever draws the slide on air draws the passage while there is one.
 */

const decks = new WeakMap<object, Presentation>();

/** The passage as a deck, which is what slides are drawn from. */
export function passageDeck(p: LivePassage): Presentation {
  const had = decks.get(p.slides);
  if (had) return had;
  const deck: Presentation = {
    id: p.id,
    rev: 1,
    title: p.title,
    kind: 'slides',
    meta: { tags: [] },
    sections: [{ id: 'passage', label: 'Passage', short: 'P', slides: p.slides }],
    arrangements: [],
    archived: false,
  };
  decks.set(p.slides, deck);
  return deck;
}

/**
 * The state with the passage as all there is on the slide layer: its parts are the cues, the one on air is live and the
 * next one armed. `s` itself without a passage. The background, the banner, the props and what sounds are the service's.
 */
export function passageView(s: LiveState): LiveState {
  const p = s.passage;
  if (!p || s.mode !== 'live') return s;
  const deck = passageDeck(p);
  const cues = p.slides.map(
    (slide, index): Cue => ({
      index,
      itemId: p.id,
      itemIndex: 0,
      kind: 'slide',
      label: p.title,
      presentationId: p.id,
      slideId: slide.id,
    }),
  );
  const { held: _h, step: _s, back: _b, ...rest } = s;
  return {
    ...rest,
    cues,
    live: p.index,
    armed: p.index + 1 < cues.length ? p.index + 1 : undefined,
    layers: {
      ...s.layers,
      slide: {
        content: { kind: 'slide', cueIndex: p.index, presentationId: p.id, slideId: p.slides[p.index]!.id },
        at: p.at,
        seq: p.seq,
      },
      media: { content: null, at: p.at, seq: p.seq },
    },
    resolved: s.resolved && { ...s.resolved, presentations: { [p.id]: deck } },
  };
}
