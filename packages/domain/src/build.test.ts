import { describe, expect, it } from 'vitest';
import {
  buildAfterEdit,
  buildFollows,
  buildFor,
  buildOf,
  buildTimeline,
  buildWithIds,
  slideAtStep,
} from './build.ts';
import { expandCues } from './cues.ts';
import type { ResolvedPlaylist } from './live.ts';
import { lyricSlide } from './lyrics.ts';
import { DEFAULT_THEME } from './defaults.ts';
import { type BuildEffect, type Presentation, Slide, type TextObject } from './schemas.ts';

const text = (id: string, words: string): TextObject => ({
  ...(lyricSlide(words, DEFAULT_THEME).objects[0] as TextObject),
  id,
  text: words,
});
const fx = (id: string, e: Partial<BuildEffect> = {}, line?: number): BuildEffect => ({
  start: 'click',
  ms: 500,
  effect: 'fade',
  ...e,
  target: { objectId: id, ...(line === undefined ? {} : { paras: [line, line] }) },
});
const slide = (objects: TextObject[], build?: BuildEffect[]): Slide => ({ id: 's', objects, build });
const shown = (s: Slide) =>
  s.objects.map((o) =>
    o.type === 'text'
      ? o.text
          .split('\n')
          .filter((_, i) => !o.paras?.[i]?.hidden)
          .join('|')
      : '',
  );

describe('the times of a build', () => {
  it('opens a step for each click; with and after count from the effect before', () => {
    const t = buildTimeline(
      slide(
        [text('a', 'A')],
        [
          fx('a', { start: 'after', ms: 300 }),
          fx('a', { start: 'click', ms: 500 }),
          fx('a', { start: 'with', ms: 200, delayMs: 100 }),
          fx('a', { start: 'after', ms: 400, delayMs: 50 }),
          fx('a', { start: 'with', ms: 100 }),
          fx('a'),
        ],
      ),
    );
    expect(t.clicks).toBe(2);
    expect(t.effects.map((e) => [e.step, e.from])).toEqual([
      [0, 0],
      [1, 0],
      [1, 100],
      [1, 550],
      [1, 500],
      [2, 0],
    ]);
    expect(t.stepMs).toEqual([300, 950, 500]);
  });
  it('has no effects on a slide that shows its PowerPoint picture, or with a damaged build', () => {
    const s = slide([text('a', 'A')], [fx('a')]);
    expect(buildOf({ ...s, build: 'x' as never })).toEqual([]);
    expect(buildTimeline({ ...s, build: undefined }).clicks).toBe(0);
  });
});

describe('a slide at a step', () => {
  const s = slide(
    [text('t', 'Title'), text('b', 'One\nTwo\nThree'), text('c', 'Leaves')],
    [fx('b', {}, 0), fx('b', {}, 1), fx('b', {}, 2), fx('c', { out: true })],
  );
  it('shows what has come and not what has left', () => {
    expect(shown(slideAtStep(s, 0))).toEqual(['Title', '', 'Leaves']);
    expect(shown(slideAtStep(s, 2))).toEqual(['Title', 'One|Two', 'Leaves']);
    expect(shown(slideAtStep(s, 4))).toEqual(['Title', 'One|Two|Three']);
  });
  it('is the slide itself without a build', () => {
    const plain = slide(s.objects as TextObject[]);
    expect(slideAtStep(plain, 0)).toBe(plain);
  });
  it('keeps a thing that only turns', () => {
    const t = slide([text('a', 'A')], [fx('a', { effect: 'spin' })]);
    expect(slideAtStep(t, 0)).toBe(t);
  });
});

describe('a blank line among lines that come in one at a time', () => {
  const words = 'One\nTwo\n\nThree';
  const own = [0, 1, 2, 3].map((i) => fx('b', {}, i));

  it('takes no click, and the lines around it keep theirs', () => {
    const s = slide([text('b', words)], own);
    expect(buildTimeline(s).clicks).toBe(3);
    expect([0, 1, 2, 3].map((n) => shown(slideAtStep(s, n))[0])).toEqual([
      '',
      'One',
      'One|Two|',
      'One|Two||Three',
    ]);
    // Spaces are not seen either.
    expect(buildTimeline(slide([text('b', 'One\n \nThree')], own.slice(0, 3))).clicks).toBe(2);
  });
  it('hands its click to what plays with it, and no second one where the next has its own', () => {
    const objects = [text('a', 'A'), text('b', 'One\n')];
    const along = buildTimeline(slide(objects, [fx('b', {}, 0), fx('b', {}, 1), fx('a', { start: 'with' })]));
    expect([along.clicks, along.effects.map((e) => e.step)]).toEqual([2, [1, 1, 2]]);
    const after = buildTimeline(slide(objects, [fx('b', {}, 1), fx('a')]));
    expect(after.clicks).toBe(1);
  });
  it('comes in by itself once something is typed on it', () => {
    const was = slide([text('b', 'One')], [fx('b', {}, 0)]);
    const typed = ['One\n', 'One\n\n', 'One\n\nT', 'One\n\nTwo'];
    let s = was;
    const clicks = typed.map((t) => {
      s = buildFollows(s, { ...s, objects: [text('b', t)] });
      return buildTimeline(s).clicks;
    });
    expect(clicks).toEqual([1, 1, 2, 2]);
  });
});

describe('a build follows what is edited', () => {
  it('drops the effects of what is gone and hands its click on', () => {
    const s = slide([text('b', 'B')], [fx('a'), fx('b', { start: 'with' }), fx('b')]);
    expect(buildFor(s)!.map((e) => e.start)).toEqual(['click', 'click']);
    expect(buildFor(slide([], [fx('a')]))).toBeUndefined();
    const fine = slide([text('b', 'B')], [fx('b')]);
    expect(buildFor(fine)).toBe(fine.build);
  });
  it('keeps effects with their lines when one is typed above, taken out, or changed', () => {
    const b = [fx('b', {}, 0), fx('b', { effect: 'zoom' }, 1)];
    const lines = (x: Slide['build']) => x!.map((e) => [e.effect, e.target!.paras![0]]);
    expect(lines(buildAfterEdit(b, 'b', 'One\nTwo', 'New\nOne\nTwo'))).toEqual([
      ['fade', 1],
      ['zoom', 2],
    ]);
    expect(buildAfterEdit(b, 'b', 'One\nTwo', 'One\nTwo!')).toBe(b);
    const was = slide([text('b', 'One\nTwo')], b);
    const now = buildFollows(was, { ...was, objects: [text('b', 'Two')] });
    expect(lines(now.build)).toEqual([['zoom', 0]]);
  });
  it('gives a line typed after one with a click a click of its own', () => {
    const b = [fx('b', {}, 0), fx('b', {}, 1)];
    const out = buildAfterEdit(b, 'b', 'One\nTwo', 'One\nTwo\nThree')!;
    expect(out.map((e) => [e.start, e.target!.paras![0]])).toEqual([
      ['click', 0],
      ['click', 1],
      ['click', 2],
    ]);
  });
  it('points copies at the copies', () => {
    expect(buildWithIds([fx('a')], new Map([['a', 'z']]))![0]!.target).toEqual({ objectId: 'z' });
  });
  it('is stored, and a damaged one costs only itself', () => {
    const s = slide([text('a', 'A')], [fx('a', { effect: 'spin', turnDeg: 90 })]);
    expect(Slide.parse(s).build).toEqual(s.build);
    expect(Slide.parse({ ...s, build: 5 }).build).toBeUndefined();
  });
});

describe('the clicks of a cue', () => {
  const p: Presentation = {
    id: 'p',
    rev: 1,
    title: 'P',
    kind: 'slides',
    meta: { tags: [] },
    sections: [
      {
        id: 's',
        label: 'S',
        short: 'S',
        slides: [{ ...slide([text('a', 'A')], [fx('a')]), durationMs: 4000 }],
      },
    ],
    arrangements: [],
    archived: false,
  };
  const resolved = (item: object, kind: Presentation['kind'] = 'slides') =>
    ({
      playlist: {
        id: 'l',
        rev: 1,
        name: 'L',
        items: [{ id: 'i', kind: 'presentation', presentationId: 'p', ...item }],
      },
      presentations: { p: { ...p, kind } },
      media: {},
      fonts: [],
      looks: [],
      files: [],
      manifestId: 'm',
    }) as unknown as ResolvedPlaylist;
  it('are there only for an item that plays them, and never in a loop', () => {
    expect(expandCues(resolved({ clicks: true }))[0]).toMatchObject({
      clicks: 1,
      stepMs: [0, 500],
      advanceMs: 4000,
    });
    expect(expandCues(resolved({}))[0]!.clicks).toBeUndefined();
    expect(expandCues(resolved({ clicks: true }, 'loop'))[0]!.clicks).toBeUndefined();
  });
});
