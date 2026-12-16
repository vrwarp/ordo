/**
 * Cross-track (B2 x B4; plan.md 4.2.3 and 4.2.4, orchestrator default "reveal sibling"): a slide made by B4's Split
 * reveal (`splitReveal`, whose later steps are `revealCopy`s: a new slide id, the same object ids in the same order, no
 * pre-render record) is a reveal sibling for B2's save re-plan (`replanOnSave`): a slide with no record whose object-id
 * list equals, in order, a recorded slide's. So the save gives every step a record (the one its own content is due, a
 * live set that fits it), and every step shares one still picture (the same key: the stepped text is in the live set;
 * the last step, every line shown, takes its siblings' live set, deepen round 2).
 */
import { DEFAULT_LYRIC_STYLE, type Presentation, type Slide } from '@ordo/domain';
import { liveSetHolds, pictureSource, planRecord, prerenderKey } from '@ordo/domain/prerender.ts';
import { describe, expect, it } from 'vitest';
import { splitReveal } from '../../operator/src/views/editor/ops/song.ts';
import { replanOnSave } from '../src/prerenderplan.ts';

const box = (x: number, y: number, w: number, h: number) => ({ x, y, w, h, rotation: 0 });
// Past the picture threshold (as prerender-replan.test.ts): the still part is pictured, the stepped text is live.
const rects = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    id: `r${i}`,
    type: 'shape' as const,
    box: box((i % 40) * 40, Math.floor(i / 40) * 40, 30, 30),
    shape: 'rect' as const,
    fill: { r: 200, g: 0, b: 0, a: 1 },
    opacity: 1,
    radius: 0,
  }));
const lyric = {
  id: 'steps',
  type: 'text' as const,
  box: box(100, 700, 1200, 300),
  text: 'one\ntwo\nthree',
  paras: [{}, { hidden: true }, { hidden: true }],
  style: { ...DEFAULT_LYRIC_STYLE },
  opacity: 1,
};
const pres = (slides: Slide[]): Presentation =>
  ({
    id: 'p',
    rev: 1,
    title: 'Deck',
    kind: 'slides',
    meta: { tags: [] },
    sections: [{ id: 's', label: 'Slides', short: 'S', slides }],
    arrangements: [],
    archived: false,
  }) as unknown as Presentation;
const slidesOf = (p: Presentation) => p.sections.flatMap((s) => s.slides);
const opts = { moving: true, isMotion: () => undefined };
const inputs = { mediaFile: () => undefined, fonts: [] };

describe('B4 Split reveal x B2 save re-plan', () => {
  it('every step made by revealCopy is a reveal sibling: the save plans its record; the stepping ones share a picture', () => {
    const first = planRecord({ id: 'a', objects: [...rects(300), lyric] } as Slide, { anchored: true });
    expect(first.prerender?.live).toEqual(['steps']);
    const split = splitReveal(pres([first]), 'a', 'steps');
    expect(split.ids).toHaveLength(2);
    const before = slidesOf(split.p);
    // The copies carry no record and keep the ids, in order (B4's side of the definition).
    for (const s of before.slice(1)) {
      expect(s.prerender).toBeUndefined();
      expect(s.objects.map((o) => o.id)).toEqual(first.objects.map((o) => o.id));
    }
    const saved = slidesOf(replanOnSave(split.p, opts));
    expect(saved.map((s) => s.id)).toEqual(before.map((s) => s.id));
    // Each step is recognised (it now has a record): the reasons its own content is due, and a live set that holds.
    for (const s of saved) {
      expect(s.prerender, `step ${s.id} has a record`).toBeDefined();
      const own = planRecord({ ...s, prerender: undefined }, { anchored: true }).prerender!;
      expect(s.prerender!.why).toEqual(own.why);
      expect(liveSetHolds(s, s.prerender!.live)).toBe(true);
    }
    // The steps that still hide lines get the record their own content is due.
    for (const s of saved.slice(0, -1))
      expect(s.prerender).toEqual(planRecord({ ...s, prerender: undefined }, { anchored: true }).prerender);
    // Deepen round 2 (one still picture per reveal): the last step shows every line, so nothing on it steps and alone
    // it would be pictured whole, a second picture. It takes its siblings' live set (its text drawn live with every
    // line), so EVERY step has the same still part: one key, one picture (two before this round).
    expect(
      planRecord({ ...saved.at(-1)!, prerender: undefined }, { anchored: true }).prerender!.live,
    ).toEqual([]);
    const keys = new Set<string>();
    for (const s of saved) {
      expect(s.prerender!.live).toEqual(['steps']);
      keys.add(prerenderKey(pictureSource(s, s.prerender!.live, inputs)));
    }
    expect(keys.size).toBe(1);
  });

  it('one picture per reveal for a song too, any number of steps; and the save is stable', () => {
    const many = { ...lyric, text: 'a\nb\nc\nd\ne', paras: [{}, {}, {}, {}, {}] };
    const first = planRecord({ id: 'a', objects: [...rects(300), many], lyricObjectId: 'steps' } as Slide, {
      anchored: true,
      kind: 'song',
    });
    const split = splitReveal({ ...pres([first]), kind: 'song' }, 'a', 'steps');
    expect(split.ids).toHaveLength(4);
    const once = replanOnSave(split.p, opts);
    const saved = slidesOf(once);
    expect(saved).toHaveLength(5);
    const keys = new Set(saved.map((s) => prerenderKey(pictureSource(s, s.prerender!.live, inputs))));
    expect(keys.size).toBe(1);
    for (const s of saved) expect(liveSetHolds(s, s.prerender!.live, { kind: 'song' })).toBe(true);
    // A second save changes nothing.
    expect(slidesOf(replanOnSave(once, opts))).toEqual(saved);
    // Off (B2 off): the save is the presentation as sent.
    expect(replanOnSave(split.p, { ...opts, moving: false })).toBe(split.p);
  });

  it('a slide whose object ids differ from every recorded slide (or are in another order) is not a sibling', () => {
    const first = planRecord({ id: 'a', objects: [...rects(300), lyric] } as Slide, { anchored: true });
    const reordered = { id: 'b', objects: [lyric, ...rects(300)] } as Slide;
    const other = { id: 'c', objects: [...rects(300), { ...lyric, id: 'other' }] } as Slide;
    const saved = slidesOf(replanOnSave(pres([first, reordered, other]), opts));
    expect(saved[1]!.prerender).toBeUndefined();
    expect(saved[2]!.prerender).toBeUndefined();
  });
});
