/** 0.18 ES4: a corner resize of a group scales its content (`scaleContent`, `transformGroup` scaleContent). */
import { m9Table } from '@ordo/domain/m9.test-util.ts';
import { Slide as SlideSchema, type ShapeObject, type SlideObject, type TextObject } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { transformGroup } from '../src/views/editor/ops/group.ts';
import {
  MIN_SCALED_FONT_PX,
  scaleContent,
  scaleLength,
  uniformScale,
} from '../src/views/editor/ops/groupScale.ts';
import { B, deckOf, objectsOf, picture, rect, textBox } from './ed2Fixtures.test-util.ts';

const ink = { r: 0, g: 0, b: 0, a: 1 };
const styled = (fontSizePx = 64): TextObject =>
  textBox('t', B(100, 100, 400, 200), {
    style: {
      ...textBox('x', B(0, 0, 1, 1)).style,
      fontSizePx,
      insets: { l: 20, t: 10, r: 20, b: 10 },
      outline: { width: 6, color: ink },
      shadow: { dx: 10, dy: 10, blur: 10, color: ink },
      glow: { radius: 8, color: ink },
    },
    origin: { src: 'ordo', group: 1 },
  });
const framed = (): ShapeObject =>
  rect('r', B(100, 400, 400, 200), {
    stroke: { width: 6, color: ink },
    radius: 20,
    shadow: { dx: 10, dy: -4, blur: 10, color: ink },
    softEdge: 4,
    origin: { src: 'ordo', group: 1 },
  });

describe('scaleContent', () => {
  it('k = 0.5 halves font, insets, outline, stroke and shadow', () => {
    const t = scaleContent(styled(), 0.5) as TextObject;
    expect(t.style.fontSizePx).toBe(32);
    expect(t.style.insets).toEqual({ l: 10, t: 5, r: 10, b: 5 });
    expect(t.style.outline?.width).toBe(3);
    expect(t.style.shadow).toMatchObject({ dx: 5, dy: 5, blur: 5 });
    expect(t.style.glow?.radius).toBe(4);
    const r = scaleContent(framed(), 0.5) as ShapeObject;
    expect(r.stroke?.width).toBe(3);
    expect(r.radius).toBe(10);
    expect(r.shadow).toMatchObject({ dx: 5, dy: -2, blur: 5 });
    expect(r.softEdge).toBe(2);
  });
  it('review editor-5: letter spacing, run spacing and shadow, and paragraph lengths scale too', () => {
    const o = styled();
    const src: TextObject = {
      ...o,
      text: 'One\nTwo',
      style: { ...o.style, letterSpacing: 8 },
      runs: [{ start: 0, end: 3, letterSpacing: -6, shadow: { dx: 4, dy: 4, blur: 6, color: ink } }],
      paras: [
        { indentPx: 40, firstLinePx: -20, spaceBeforePx: 20, spaceAfterPx: 10, lineSpacingPx: 60 },
        null,
      ],
    } as TextObject;
    const t = scaleContent(src, 0.5) as TextObject;
    expect(t.style.letterSpacing).toBe(4);
    expect(t.runs![0]).toMatchObject({ letterSpacing: -3, shadow: { dx: 2, dy: 2, blur: 3 } });
    expect(t.paras![0]).toEqual({
      indentPx: 20,
      firstLinePx: -10,
      spaceBeforePx: 10,
      spaceAfterPx: 5,
      lineSpacingPx: 30,
    });
    expect(t.paras![1]).toBeNull();
  });
  it('font sizes stop at the minimum; a smaller one stays', () => {
    expect((scaleContent(styled(14), 0.5) as TextObject).style.fontSizePx).toBe(MIN_SCALED_FONT_PX);
    expect((scaleContent(styled(10), 0.5) as TextObject).style.fontSizePx).toBe(10);
  });
  it('0.9 then back drifts at most 1 px', () => {
    for (const f of [13, 24, 37, 64, 99, 160]) {
      const a = scaleContent(styled(f), 0.9) as TextObject;
      const b = scaleContent(a, 1 / 0.9) as TextObject;
      expect(Math.abs(b.style.fontSizePx - f)).toBeLessThanOrEqual(1);
    }
  });
  it('k = 1 or a bad k: the object itself', () => {
    const t = styled();
    expect(scaleContent(t, 1)).toBe(t);
    expect(scaleContent(t, 0)).toBe(t);
    expect(scaleContent(t, Number.NaN)).toBe(t);
  });
  it('a picture: radius, shadow, soft edge', () => {
    const p = picture('p', B(0, 0, 10, 10), { radius: 8, softEdge: 6 });
    expect(scaleContent(p, 2)).toMatchObject({ radius: 16, softEdge: 12 });
  });
  it('a table: base and cell fonts, insets and lines', () => {
    const t = m9Table();
    const o = rect('tb', B(0, 0, 800, 300), { table: t }) as ShapeObject;
    const s = scaleContent(o, 0.5) as ShapeObject;
    expect(s.table!.base.fontSizePx).toBe(
      Math.max(Math.min(t.base.fontSizePx, 12), Math.round(t.base.fontSizePx / 2)),
    );
    expect(s.table!.base.fontSizePx).toBeLessThan(t.base.fontSizePx);
    if (t.lineStyles?.length)
      expect(s.table!.lineStyles![0]!.width).toBe(scaleLength(t.lineStyles[0]!.width, 0.5));
  });
  it("deepen 1 (review editor-5): a table cell's own paragraphs and the run styles' spacing scale too", () => {
    const t = m9Table();
    const table = {
      ...t,
      base: { ...t.base, letterSpacing: 4 },
      runStyles: [
        ...(t.runStyles ?? []),
        {
          letterSpacing: 6,
          outline: { width: 4, color: ink },
          shadow: { dx: 8, dy: -6, blur: 10, color: ink },
        },
      ],
      cells: t.cells.map((c, i) =>
        i === 0
          ? {
              ...c,
              paras: [
                { indentPx: 40, firstLinePx: -20, spaceBeforePx: 12, spaceAfterPx: 8, lineSpacingPx: 30 },
                null,
              ],
            }
          : c,
      ),
    };
    const o = rect('tb', B(0, 0, 800, 300), { table }) as ShapeObject;
    const s = scaleContent(o, 0.5) as ShapeObject;
    expect(s.table!.cells[0]!.paras).toEqual([
      { indentPx: 20, firstLinePx: -10, spaceBeforePx: 6, spaceAfterPx: 4, lineSpacingPx: 15 },
      null,
    ]);
    expect(s.table!.runStyles!.at(-1)).toEqual({
      letterSpacing: 3,
      outline: { width: 2, color: ink },
      shadow: { dx: 4, dy: -3, blur: 5, color: ink },
    });
    expect(s.table!.base.letterSpacing).toBe(2);
    // Cells without paras and run styles without spacing are left as they were (equal to their stored form).
    expect(s.table!.cells[1]).toEqual(table.cells[1]);
    for (let i = 0; i < (t.runStyles?.length ?? 0); i++)
      if (
        t.runStyles![i]!.letterSpacing === undefined &&
        !t.runStyles![i]!.outline &&
        !t.runStyles![i]!.shadow
      )
        expect(s.table!.runStyles![i]).toEqual(t.runStyles![i]);
    expect(SlideSchema.safeParse({ id: 's', objects: [s] }).success).toBe(true);
  });
  it('uniformScale: corner (uniform) only', () => {
    expect(uniformScale({ w: 100, h: 50 }, { w: 50, h: 25 })).toBe(0.5);
    expect(uniformScale({ w: 100, h: 50 }, { w: 50, h: 50 })).toBeUndefined();
  });
});

describe('transformGroup with scaleContent', () => {
  const p = () => deckOf([styled(), framed()]);
  const from = B(100, 100, 400, 500);
  it('a uniform corner scale scales the members and their content; the result parses', () => {
    const q = transformGroup(p(), 's1', ['t', 'r'], from, B(100, 100, 200, 250), { scaleContent: true });
    const [t, r] = objectsOf(q) as [TextObject, ShapeObject];
    expect(t.style.fontSizePx).toBe(32);
    expect(r.stroke?.width).toBe(3);
    expect(t.box.w).toBe(200);
    expect(SlideSchema.safeParse(q.sections[0]!.slides[0]).success).toBe(true);
  });
  it('a side drag (not uniform) leaves the content', () => {
    const q = transformGroup(p(), 's1', ['t', 'r'], from, B(100, 100, 200, 500), { scaleContent: true });
    expect((objectsOf(q)[0] as TextObject).style.fontSizePx).toBe(64);
  });
  it('off (no scaleContent): boxes only, as 0.15.0', () => {
    const q = transformGroup(p(), 's1', ['t', 'r'], from, B(100, 100, 200, 250));
    const objs = objectsOf(q) as SlideObject[];
    expect((objs[0] as TextObject).style.fontSizePx).toBe(64);
    expect((objs[1] as ShapeObject).stroke?.width).toBe(6);
  });
});
