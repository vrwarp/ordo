/** 0.18 ES1: box select from empty space (`marqueeSelection`, MARQUEE_ON). */
import type { SlideObject } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { marqueeSelection, normRect } from '../src/views/editor/ops/group.ts';
import { B, backdrop, picture, rect, textBox } from './ed2Fixtures.test-util.ts';

const none = { ids: [] as string[] };
const slide = (): SlideObject[] => [
  backdrop(),
  textBox('a', B(100, 100, 200, 100)),
  textBox('b', B(400, 100, 200, 100)),
  rect('g1', B(100, 600, 100, 100), { origin: { src: 'pptx', group: 3 } }),
  textBox('g2', B(300, 600, 100, 100), { origin: { src: 'pptx', group: 3 } }),
  picture('art', B(1200, 100, 300, 300), { locked: true }),
  rect('turned', B(900, 600, 200, 200, 45)),
];

describe('marqueeSelection', () => {
  it('picks objects wholly inside, topmost primary', () => {
    expect(marqueeSelection(slide(), { x0: 50, y0: 50, x1: 650, y1: 250 }, none)).toEqual({
      ids: ['a', 'b'],
      primary: 'b',
    });
  });
  it('leaves out a partial overlap', () => {
    expect(marqueeSelection(slide(), { x0: 50, y0: 50, x1: 500, y1: 250 }, none)).toEqual({
      ids: ['a'],
      primary: 'a',
    });
  });
  it('a reverse-direction drag is the same box', () => {
    expect(marqueeSelection(slide(), { x0: 650, y0: 250, x1: 50, y1: 50 }, none)?.ids).toEqual(['a', 'b']);
    expect(normRect({ x0: 5, y0: 9, x1: 1, y1: 2 })).toEqual({ x0: 1, y0: 2, x1: 5, y1: 9 });
  });
  it('a turned box counts by its drawn bounds', () => {
    // 200x200 turned 45 degrees: about 283 wide about its centre (1000, 700).
    expect(marqueeSelection(slide(), { x0: 880, y0: 580, x1: 1120, y1: 820 }, none)).toBeUndefined();
    expect(marqueeSelection(slide(), { x0: 850, y0: 550, x1: 1150, y1: 850 }, none)?.ids).toEqual(['turned']);
  });
  it('a group only when all of it is inside, then all of it', () => {
    expect(marqueeSelection(slide(), { x0: 50, y0: 550, x1: 250, y1: 750 }, none)).toBeUndefined();
    expect(marqueeSelection(slide(), { x0: 50, y0: 550, x1: 450, y1: 750 }, none)).toEqual({
      ids: ['g1', 'g2'],
      primary: 'g2',
    });
  });
  it('skips a locked object alone and the backdrop', () => {
    expect(marqueeSelection(slide(), { x0: 0, y0: 0, x1: 1920, y1: 1080 }, none)?.ids).toEqual([
      'a',
      'b',
      'g1',
      'g2',
      'turned',
    ]);
  });
  it('touching (Decks): what the box meets, a turned box as drawn, a group by one member', () => {
    const pick = (x0: number, y0: number, x1: number, y1: number) =>
      marqueeSelection(slide(), { x0, y0, x1, y1 }, none, { touching: true })?.ids;
    expect(pick(50, 50, 500, 250)).toEqual(['a', 'b']);
    expect(pick(150, 120, 160, 130)).toEqual(['a']);
    expect(pick(310, 50, 390, 250)).toBeUndefined();
    expect(pick(50, 550, 150, 650)).toEqual(['g1', 'g2']);
    // The turned square's bounds start at 859, 559; its nearest corner is at 1000, 559.
    expect(pick(850, 550, 900, 600)).toBeUndefined();
    expect(pick(850, 550, 960, 660)).toEqual(['turned']);
    // Neither the backdrop nor a locked object alone.
    expect(pick(1250, 150, 1300, 200)).toBeUndefined();
  });
  it('Shift adds to the selection and keeps its primary', () => {
    expect(
      marqueeSelection(
        slide(),
        { x0: 350, y0: 50, x1: 650, y1: 250 },
        { ids: ['a'], primary: 'a' },
        { add: true },
      ),
    ).toEqual({ ids: ['a', 'b'], primary: 'a' });
    // Shift over nothing keeps what was selected.
    expect(
      marqueeSelection(
        slide(),
        { x0: 1700, y0: 900, x1: 1800, y1: 1000 },
        { ids: ['a'], primary: 'a' },
        { add: true },
      ),
    ).toEqual({ ids: ['a'], primary: 'a' });
  });
  it('a plain box over nothing selects nothing; a box of no area changes nothing', () => {
    expect(
      marqueeSelection(slide(), { x0: 1700, y0: 900, x1: 1800, y1: 1000 }, { ids: ['a'], primary: 'a' }),
    ).toBe(undefined);
    expect(
      marqueeSelection(slide(), { x0: 10, y0: 10, x1: 10, y1: 900 }, { ids: ['a'], primary: 'a' }),
    ).toEqual({
      ids: ['a'],
      primary: 'a',
    });
  });
  it('uses the drawn box when given (a table grown taller than its box)', () => {
    const objs = [textBox('t', B(100, 100, 200, 100))];
    const r = { x0: 50, y0: 50, x1: 350, y1: 250 };
    expect(marqueeSelection(objs, r, none)?.ids).toEqual(['t']);
    expect(marqueeSelection(objs, r, none, { boxOf: (o) => ({ ...o.box, h: 400 }) })).toBeUndefined();
  });
  it('1,000 objects in under 5 ms', () => {
    const many: SlideObject[] = [];
    for (let i = 0; i < 1000; i++)
      many.push(
        textBox(`o${i}`, B((i % 40) * 45, Math.floor(i / 40) * 40, 40, 30), {
          origin: i % 3 ? undefined : { src: 'ordo', group: i % 50 },
        }),
      );
    marqueeSelection(many, { x0: 0, y0: 0, x1: 900, y1: 500 }, none);
    const t0 = performance.now();
    const out = marqueeSelection(many, { x0: 0, y0: 0, x1: 900, y1: 500 }, none);
    expect(performance.now() - t0).toBeLessThan(5);
    expect(out?.ids.length).toBeGreaterThan(0);
  });
});

/** Follow-up 0.17.0 item 2 (`OBJECT_LOCK_ON`, injected): a box select skips Lock and Lock position only. Off: 0.16.1. */
describe('marqueeSelection with object locks', () => {
  const all = { x0: 0, y0: 0, x1: 1920, y1: 1080 };
  const objects = (): SlideObject[] => [
    textBox('a', B(100, 100, 200, 100)),
    textBox('L', B(400, 100, 200, 100), { lock: 'all' }),
    rect('P', B(700, 100, 200, 100), { lock: 'position' }),
    rect('g1', B(100, 600, 100, 100), { origin: { src: 'pptx', group: 3 } }),
    textBox('g2', B(300, 600, 100, 100), { lock: 'position', origin: { src: 'pptx', group: 3 } }),
  ];
  it('on: both kinds left out alone, a group picked by its other members', () => {
    expect(marqueeSelection(objects(), all, none, { tools: { objectLock: true } })).toEqual({
      ids: ['a', 'g1', 'g2'],
      primary: 'g2',
    });
    expect(
      marqueeSelection(objects(), { x0: 350, y0: 50, x1: 950, y1: 250 }, none, {
        tools: { objectLock: true },
      }),
    ).toBeUndefined();
  });
  it('on, with Shift: a locked object already selected stays selected', () => {
    expect(
      marqueeSelection(
        objects(),
        { x0: 50, y0: 50, x1: 350, y1: 250 },
        { ids: ['L'], primary: 'L' },
        { add: true, tools: { objectLock: true } },
      ),
    ).toEqual({ ids: ['a', 'L'], primary: 'L' });
  });
  it('off: as 0.16.1', () => {
    expect(marqueeSelection(objects(), all, none, { tools: { objectLock: false } })?.ids).toEqual([
      'a',
      'L',
      'P',
      'g1',
      'g2',
    ]);
  });
});
