/**
 * 0.16.0 SO-4: stage paragraphs a slide marks right-to-left (`TextObject.paras[i].rtl`) draw `dir="rtl"` with
 * STAGE_RTL_ON; others keep `dir="auto"` (an explicit `false` included). Off: all 'auto', as 0.15.0. The golden
 * (`__golden__/stage-rtl.json`) is the paragraph list (text, dir) of six synthetic slides with the switch on.
 */
import { readFileSync } from 'node:fs';
import type { Slide, TextObject } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { paragraphDirs, slideRtl, slideText, stageParagraphs } from './model.ts';

const box = { x: 0, y: 0, w: 1, h: 1, rotation: 0 };
const slide = (id: string, text: string, paras: TextObject['paras']): Slide => ({
  id,
  objects: [
    {
      id: `${id}-t`,
      type: 'text',
      text,
      box,
      style: { fontFamily: 'Inter', fontSizePx: 40 },
      paras,
    } as TextObject,
  ],
  lyricObjectId: `${id}-t`,
});
const verse = (n: number) => ({ bullet: { auto: 'arabicPeriod' as const, startAt: n } });
const SLIDES: Slide[] = [
  slide('hebrew', 'שלום עליכם\nברוכים הבאים', [{ rtl: true }, { rtl: true }]),
  slide('arabic', 'السلام عليكم', [{ rtl: true }]),
  slide('english-rtl', 'Hello world!', [{ rtl: true }]),
  slide('mixed', 'Peace be with you\nשלום עליכם!\nAmen', [{ rtl: false }, { rtl: true }, null]),
  slide('verses', 'In the beginning\nבראשית ברא', [
    { ...verse(1), rtl: false },
    { ...verse(2), rtl: true },
  ]),
  slide('plain', 'No marks here\nNone', [null, null]),
];
const rows = (on: boolean) =>
  Object.fromEntries(
    SLIDES.map((s) => {
      const text = slideText(s);
      const dirs = paragraphDirs(text, slideRtl(s, on));
      return [s.id, stageParagraphs(text).map((t, i) => ({ text: t, dir: dirs[i] }))];
    }),
  );
const GOLDEN = new URL('./__golden__/stage-rtl.json', import.meta.url);

describe('stage explicit RTL paragraphs (SO-4)', () => {
  it('off: every paragraph auto (0.15.0)', () => {
    for (const r of Object.values(rows(false))) for (const p of r) expect(p.dir).toBe('auto');
  });
  it('on: marked paragraphs rtl, false and unmarked auto, verse numbers keep the index', () => {
    const r = rows(true);
    expect(r['english-rtl']).toEqual([{ text: 'Hello world!', dir: 'rtl' }]);
    expect(r.mixed!.map((p) => p.dir)).toEqual(['auto', 'rtl', 'auto']);
    expect(r.verses!.map((p) => p.dir)).toEqual(['auto', 'rtl']);
    expect(r.verses![1]!.text.startsWith('2.')).toBe(true);
    expect(r.plain!.map((p) => p.dir)).toEqual(['auto', 'auto']);
    expect(slideRtl(SLIDES[5], true)).toBeUndefined();
  });
  it('matches the golden', () => {
    expect(rows(true)).toEqual(JSON.parse(readFileSync(GOLDEN, 'utf8')));
  });
});
