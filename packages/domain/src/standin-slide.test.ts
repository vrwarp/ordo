import { describe, expect, it } from 'vitest';
import type { Slide, SlideObject } from './schemas.ts';
import { standInSlide } from './size.ts';

/** B1 stand-in (Q129 a, Q131 a; guidance 55): the slide a stand-in draws, and whether it shows any text. */

const box = { x: 100, y: 100, w: 800, h: 200, rotation: 0 };
const text = (id: string, t: string, extra: Record<string, unknown> = {}) =>
  ({ id, type: 'text', box, text: t, style: {}, opacity: 1, ...extra }) as unknown as SlideObject;
const image = (id: string) =>
  ({ id, type: 'image', box, mediaId: 'm1', fit: 'cover' }) as unknown as SlideObject;
const table = (id: string, cells: { text?: string }[]) =>
  ({
    id,
    type: 'shape',
    box,
    shape: 'rect',
    table: { rows: [10], cols: [10], cells, base: {} },
  }) as unknown as SlideObject;
const slide = (objects: SlideObject[], extra: Record<string, unknown> = {}) =>
  ({ id: 's1', objects, ...extra }) as unknown as Slide;

describe('standInSlide', () => {
  it('a slide with text is not empty; its pictures, its background picture and the bend of its text are left out', () => {
    const r = standInSlide(
      slide([image('p'), text('t', 'Synthetic line', { warp: { preset: 'arch' }, runs: [] })], {
        backgroundMediaId: 'bg',
      }),
    );
    expect(r.empty).toBe(false);
    expect(r.slide.objects.map((o) => o.id)).toEqual(['t']);
    expect(r.slide.objects[0]).not.toHaveProperty('warp');
    expect(r.slide.objects[0]).not.toHaveProperty('runs');
    expect(r.slide).not.toHaveProperty('backgroundMediaId');
  });

  it.each([
    ['photo only', slide([image('p')])],
    ['blank text', slide([text('t', '   \n ')])],
    ['transparent text', slide([text('t', 'Synthetic line', { opacity: 0 })])],
    ['an empty table', slide([table('tb', [{}, { text: ' ' }])])],
    ['no objects', slide([])],
  ])('%s is empty', (_name, s) => {
    expect(standInSlide(s).empty).toBe(true);
  });

  it('a table with a cell of text is not empty', () => {
    expect(standInSlide(slide([table('tb', [{}, { text: 'Synthetic cell' }])])).empty).toBe(false);
  });
});
