/** 0.16.0 SO-3: a ProPresenter hot key of the live (else armed) item jumps to its slide or section. */
import {
  DEFAULT_KEYMAP,
  DEFAULT_THEME,
  type LiveState,
  lyricSlide,
  type Presentation,
  type ResolvedPlaylist,
  type Slide,
} from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { actionToEvent, hotKeyAction } from './actions.ts';
import { initialState, reduce, reduceAll } from './index.ts';

const sl = (id: string, over: Partial<Slide> = {}): Slide => ({
  ...lyricSlide(id, DEFAULT_THEME),
  id,
  ...over,
});
const pres: Presentation = {
  id: 'P',
  rev: 1,
  title: 'P',
  kind: 'song',
  meta: { tags: [] },
  sections: [
    { id: 'v', label: 'Verse', short: 'V', slides: [sl('v1'), sl('v2', { hotKey: 'Q' })] },
    { id: 'c', label: 'Chorus', short: 'C', hotKey: 'C', slides: [sl('c1'), sl('c2')] },
  ],
  arrangements: [],
  archived: false,
};
const plain: Presentation = {
  ...pres,
  id: 'X',
  sections: [{ id: 'x', label: 'X', short: 'X', slides: [sl('x1')] }],
};
function state(): LiveState {
  const resolved: ResolvedPlaylist = {
    playlist: {
      id: 'pl',
      rev: 1,
      name: 'x',
      items: [
        { id: 'a', kind: 'presentation', presentationId: 'P' },
        { id: 'b', kind: 'presentation', presentationId: 'X' },
      ],
    },
    presentations: { P: pres, X: plain },
    media: {},
    fonts: [],
    looks: [],
    files: [],
    manifestId: 'm',
  };
  return reduceAll(initialState(), [{ k: 'goLive', resolved }]);
}
const slideOf = (s: LiveState) => (s.live === undefined ? undefined : s.cues[s.live]?.slideId);

describe('hotKeyAction', () => {
  it('a slide hot key of the live item goes to that slide', () => {
    let s = reduce(state(), { k: 'go', cueIndex: 0, at: 1 });
    const a = hotKeyAction(s, 'Q', DEFAULT_KEYMAP);
    expect(a).toEqual({ id: 'goToSlideItem', arg: 2 });
    s = reduce(s, actionToEvent(s, a!, 2)!);
    expect(slideOf(s)).toBe('v2');
  });
  it('a section hot key goes to that section', () => {
    let s = reduce(state(), { k: 'go', cueIndex: 0, at: 1 });
    const a = hotKeyAction(s, 'C', DEFAULT_KEYMAP);
    expect(a).toEqual({ id: 'goToSection', arg: 1 });
    s = reduce(s, actionToEvent(s, a!, 2)!);
    expect(slideOf(s)).toBe('c1');
  });
  it('the armed item when nothing is live', () => {
    expect(hotKeyAction(state(), 'C', DEFAULT_KEYMAP)).toEqual({ id: 'goToSection', arg: 1 });
  });
  it('nothing on an item without it; a keymap binding wins', () => {
    const s = reduce(state(), { k: 'go', cueIndex: 4, at: 1 });
    expect(s.cues[s.live!]?.itemId).toBe('b');
    expect(hotKeyAction(s, 'C', DEFAULT_KEYMAP)).toBeNull();
    const s0 = reduce(state(), { k: 'go', cueIndex: 0, at: 1 });
    expect(hotKeyAction(s0, 'C', { ...DEFAULT_KEYMAP, C: { id: 'logo' } })).toBeNull();
  });
});
