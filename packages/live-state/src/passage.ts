import type { LiveEvent, LivePassage, LiveState } from '@ordo/domain';
import { setBlackout } from './screen.ts';

/*
 * A Bible passage over what is live (design/49; part of the reducer, reduce.ts). What is under it goes on, and is there
 * again when the passage goes. Going to a slide takes it off; only what turns by itself leaves it.
 */

/** The passage goes on the screens, in the place of the one that is there. */
export function showPassage(s: LiveState, e: Extract<LiveEvent, { k: 'passage.show' }>): LiveState {
  if (s.mode !== 'live') return s;
  const { id, title, slides, at } = e;
  const passage: LivePassage = { id, title, slides, index: inside(slides, e.index), at, seq: s.seq };
  return {
    ...setBlackout(s, false),
    black: false,
    props: s.props.logo ? { ...s.props, logo: false, at, seq: s.seq } : s.props,
    passage,
  };
}

/** Another of its parts; past the last and before the first it stays. */
export function turnPassage(s: LiveState, index: number, at: number): LiveState {
  const p = s.passage;
  if (!p) return s;
  const to = inside(p.slides, index);
  return to === p.index ? s : { ...s, passage: { ...p, index: to, at, seq: s.seq } };
}

const inside = (slides: readonly unknown[], index: number) => Math.min(slides.length - 1, Math.max(0, index));

/** What was under it is there again; its time on the screens begins now. */
export function endPassage(s: LiveState, at: number): LiveState {
  if (!s.passage) return s;
  return { ...withoutPassage(s), layers: { ...s.layers, slide: { ...s.layers.slide, at } } };
}

export function withoutPassage(s: LiveState): LiveState {
  if (!s.passage) return s;
  const { passage: _, ...rest } = s;
  return rest;
}

/** `out`, which nobody asked for, under what covers the screens in `s`. */
export function covered(s: LiveState, out: LiveState): LiveState {
  const dark = setBlackout(out, !!s.blackout);
  return s.passage ? { ...dark, passage: s.passage } : dark;
}
