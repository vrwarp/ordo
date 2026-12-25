/**
 * PowerPoint's baselines and paragraph gaps (`FONT_ASCENT_ON`, `GAP_OF_LINE_ON`): an imported text box is marked
 * `TextStyle.fontAscent`, and a percentage gap is a share of the line (1.2 × the largest size), not of the size. Not
 * in the harness's LibreOffice policy (`loCompat`) and never in a table's cells. Synthetic decks only.
 */
import { Slide, type TextObject } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { convertDeck, type EmitOptions, emitSlides, parseDeck } from './index.ts';
import { body, buildDeck, run, sp, tableFrame } from './test-util.ts';

const IN = 914_400;
const gap = (side: string, how: string) =>
  `<a:p><a:pPr><a:spc${side}>${how}</a:spc${side}></a:pPr>${run('Words', 'sz="4000"')}</a:p>`;

function text(paras: string, opts: EmitOptions = {}): TextObject {
  const shapes = sp({ id: 2, x: IN, y: IN, cx: 6 * IN, cy: 2 * IN, txBody: body(paras) });
  const [s] = emitSlides(parseDeck(buildDeck({ slides: [{ shapes }] })), opts).slides;
  expect(Slide.parse(s!.slide)).toEqual(s!.slide);
  return s!.slide.objects.find((o): o is TextObject => o.type === 'text')!;
}
const PCT = '<a:spcPct val="20000"/>';
const paraOf = (t: TextObject) => t.paras?.[0] ?? {};

describe("an imported text box has PowerPoint's baselines and gaps", () => {
  it('is marked fontAscent, unless switched off or drawn as LibreOffice does', () => {
    const p = gap('Bef', PCT);
    expect(text(p).style.fontAscent).toBe(true);
    expect(text(p, { fontAscent: false }).style).not.toHaveProperty('fontAscent');
    expect(text(p, { loCompat: true }).style).not.toHaveProperty('fontAscent');
  });

  it('takes a percentage gap from the line, before and after a paragraph', () => {
    for (const [side, field] of [
      ['Bef', 'spaceBeforePx'],
      ['Aft', 'spaceAfterPx'],
    ] as const) {
      const p = gap(side, PCT);
      const t = text(p);
      expect(paraOf(t)[field]).toBeCloseTo(0.2 * 1.2 * t.style.fontSizePx, 3);
      const old = 0.2 * t.style.fontSizePx;
      expect(paraOf(text(p, { gapOfLine: false }))[field]).toBeCloseTo(old, 3);
      expect(paraOf(text(p, { loCompat: true }))[field]).toBeCloseTo(old, 3);
    }
  });

  it('leaves a gap in points as it is', () => {
    const p = gap('Bef', '<a:spcPts val="1000"/>');
    expect(paraOf(text(p))).toEqual(paraOf(text(p, { gapOfLine: false })));
  });

  it("changes nothing in a table, whose cells are fitted to LibreOffice's rows", () => {
    const cell = `<a:tc><a:txBody>${body(gap('Bef', PCT) + gap('Bef', PCT)).replace(/^<p:txBody>|<\/p:txBody>$/g, '')}</a:txBody><a:tcPr/></a:tc>`;
    const shapes = tableFrame({ id: 7, x: IN, y: IN, cols: [4 * IN], rows: [{ h: 2 * IN, cells: [cell] }] });
    const of = (o: EmitOptions) =>
      convertDeck(buildDeck({ slides: [{ shapes }] }), o).slides[0]!.slide.objects.map(
        ({ id: _, ...rest }) => rest,
      );
    const on = of({});
    expect(JSON.stringify(on)).toContain('Words');
    expect(on).toEqual(of({ fontAscent: false, gapOfLine: false }));
  });
});
