import type { ShapeObject, Slide, TextObject } from '@ordo/domain';
import { type DeckScene, emitSlides, M9_FIELDS, parseDeck } from '@ordo/pptx-scene';
import {
  body,
  buildDeck,
  type DeckSpec,
  imageRel,
  para,
  pic,
  run,
  solid,
  sp,
  tableFrame,
  tc,
} from '@ordo/pptx-scene/test-util.ts';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { STORED_FIT_HOLD_ON } from '@ordo/domain/pptxWeb016.ts';
import { describe, expect, it } from 'vitest';
import { COMPAT_REGISTRY, COMPAT_RULE_TEXT, COMPAT_RULES, compatRules, drawingKey } from './index.ts';

const SHADOW =
  '<a:effectLst><a:outerShdw blurRad="38100" dist="38100" dir="2700000"><a:srgbClr val="000000"/></a:outerShdw></a:effectLst>';
const OUTLINE = `<a:ln w="25400">${solid('000000')}</a:ln>`;
const box = { x: 914400, y: 914400, cx: 6_000_000, cy: 1_000_000 };
const fitted = (txBody: string, bodyPr: string) => txBody.replace('<a:bodyPr/>', bodyPr);

/** One slide per text box; slide 7 is a body placeholder inheriting the master's normAutofit. */
function deck(...shapes: string[]): DeckScene {
  const spec: DeckSpec = {
    master: {
      shapes: sp({
        id: 9,
        ph: 'type="body" idx="1"',
        ...box,
        txBody:
          '<p:txBody><a:bodyPr><a:normAutofit/></a:bodyPr><a:lstStyle/><a:p><a:endParaRPr/></a:p></p:txBody>',
      }),
    },
    slides: shapes.map((s) => ({ shapes: s })),
  };
  return parseDeck(buildDeck(spec));
}

const texts = (s: Slide) => s.objects.filter((o): o is TextObject => o.type === 'text');

describe('the compat registry', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const ruleFiles = readdirSync(here).filter(
    (f) => /^[a-z]\w*\.ts$/i.test(f) && !/^(index|rule)\.ts$/.test(f),
  );

  it('rules register from their own files and hit as before', () => {
    // The rules of M2, M6 and r2a (escZero), in report order; each its own file exporting one rule under its key.
    expect(COMPAT_RULES).toEqual([
      'runShadow',
      'textOutline',
      'refit',
      'inheritedFit',
      'cellRows',
      'escZero',
      'pictureFxLo',
      'textPlace',
    ]);
    expect(new Set(COMPAT_RULES).size).toBe(COMPAT_RULES.length);
    expect(ruleFiles.map((f) => f.replace(/\.ts$/, '')).sort()).toEqual([...COMPAT_RULES].sort());
    for (const f of ruleFiles) {
      const src = readFileSync(join(here, f), 'utf8');
      const key = f.replace(/\.ts$/, '');
      expect(src, f).toContain(`export const ${key} = compatRule({`);
      expect(src, f).toContain(`key: '${key}'`);
    }
    for (const r of COMPAT_REGISTRY) expect(COMPAT_RULE_TEXT[r.key]).toBe(r.text);
    // The hits are those of the single-file rules they replace (the cases below, unchanged).
  });
});

describe('compatRules', () => {
  const scene = deck(
    // 0: a run's own shadow
    sp({ id: 2, ...box, txBody: body(para(run('Shadowed', 'sz="4000"', `${solid('FFFFFF')}${SHADOW}`))) }),
    // 1: an outline on filled text
    sp({ id: 2, ...box, txBody: body(para(run('Outlined', 'sz="4000"', `${OUTLINE}${solid('FFFFFF')}`))) }),
    // 2: hollow text keeps its outline
    sp({ id: 2, ...box, txBody: body(para(run('Hollow', 'sz="4000"', `${OUTLINE}<a:noFill/>`))) }),
    // 3: an unfilled shape casts its shadow on the text: the shape's, not the run's
    sp({
      id: 2,
      ...box,
      fill: '<a:noFill/>',
      ln: SHADOW,
      txBody: body(para(run('Cast', 'sz="4000"', solid('FFFFFF')))),
    }),
    // 4: nothing to change
    sp({ id: 2, ...box, txBody: body(para(run('Plain', 'sz="4000"', solid('FFFFFF')))) }),
    // 5: the shape's own normAutofit with PowerPoint's stored scale
    sp({
      id: 2,
      ...box,
      txBody: fitted(
        body(para(run('Fitted', 'sz="4000"'))),
        '<a:bodyPr><a:normAutofit fontScale="80000" lnSpcReduction="10000"/></a:bodyPr>',
      ),
    }),
    // 6: an own normAutofit without a stored scale: nothing before 0.16.0 N4, `refit` with it (ordo holds full size)
    sp({
      id: 2,
      ...box,
      txBody: fitted(body(para(run('Fits', 'sz="4000"'))), '<a:bodyPr><a:normAutofit/></a:bodyPr>'),
    }),
    // 7: normAutofit inherited from the master's body placeholder
    sp({ id: 3, ph: 'type="body" idx="1"', txBody: body(para(run('Inherited', 'sz="4000"'))) }),
    // 8: picture-filled text is filled (the text colour): its outline goes, as on LibreOffice's copy
    sp({
      id: 2,
      ...box,
      txBody: body(
        para(
          run('AMOR', 'sz="4000"', `${OUTLINE}<a:blipFill><a:blip r:embed="rId9"/><a:stretch/></a:blipFill>`),
        ),
      ),
    }),
    // 9: baseline 0 under a non-zero inherited baseline: LibreOffice reads the 0 as unset
    sp({
      id: 2,
      ...box,
      txBody: body(
        para(run('Jeshua', 'sz="4000" baseline="0"')),
        '',
        '<a:lvl1pPr><a:defRPr baseline="-25000"/></a:lvl1pPr>',
      ),
    }),
  );

  it("names the rules each slide's text hits", () => {
    expect([...compatRules(scene)].map(([i, h]) => [i, [...h]])).toEqual([
      [0, ['runShadow', 'textPlace']],
      [1, ['textOutline', 'textPlace']],
      // Every text box is placed otherwise (`textPlace`).
      [2, ['textPlace']],
      [3, ['textPlace']],
      [4, ['textPlace']],
      [5, ['refit', 'textPlace']],
      // 0.16.0 N4: ordo draws an own normAutofit without a stored scale at full size, LibreOffice fits it again.
      ...(STORED_FIT_HOLD_ON ? [[6, ['refit', 'textPlace']]] : []),
      [7, ['inheritedFit', 'textPlace']],
      [8, ['textOutline', 'textPlace']],
      [9, ['escZero', 'textPlace']],
    ]);
  });

  it('matches what the converter writes with loCompat; a shape-cast shadow stays', () => {
    const ordo = emitSlides(scene).slides.map((s) => s.slide);
    const lo = emitSlides(scene, { loCompat: true }).slides.map((s) => s.slide);
    expect(texts(ordo[0]!)[0]!.style.shadow).toBeDefined();
    expect(texts(lo[0]!)[0]!.style.shadow).toBeUndefined();
    expect(texts(ordo[1]!)[0]!.style.outline).toBeDefined();
    expect(texts(lo[1]!)[0]!.style.outline).toBeUndefined();
    expect(texts(lo[2]!)[0]!.style.outline).toBeDefined();
    expect(texts(lo[3]!)[0]!.style.shadow).toBeDefined();
    expect(texts(ordo[5]!)[0]!.style).toMatchObject({ autofit: 'shrink', fitScale: { font: 0.8 } });
    expect(texts(lo[5]!)[0]!.style.autofit).toBe('shrink');
    expect(texts(lo[5]!)[0]!.style.fitScale).toBeUndefined();
    expect(texts(ordo[7]!)[0]!.style.autofit).toBe('shrink');
    expect(texts(lo[7]!)[0]!.style.autofit).toBeUndefined();
    expect(texts(ordo[8]!)[0]!.style).toMatchObject({ color: { a: 1 }, outline: { width: 2 } });
    expect(texts(lo[8]!)[0]!.style).toMatchObject({ color: { a: 1 } });
    expect(texts(lo[8]!)[0]!.style.outline).toBeUndefined();
    expect(texts(ordo[9]!)[0]!.runs).toBeUndefined();
    expect(texts(lo[9]!)[0]!.runs).toEqual([{ start: 0, end: 6, baseline: -0.25 }]);
    // The slides no rule names draw alike; the others do not.
    const hit = compatRules(scene);
    for (const [k, s] of ordo.entries())
      expect(drawingKey(lo[k]!) !== drawingKey(s), `slide ${k}`).toBe(hit.has(k));
  });

  it("names cellRows on a slide whose table LibreOffice sizes otherwise, and draws it LibreOffice's way", () => {
    const table = tableFrame({
      id: 4,
      x: 914_400,
      y: 914_400,
      cols: [3 * 914_400],
      rows: [{ h: 0, cells: [tc('One line\nand another', { rPr: 'sz="1400"', tcPr: ' anchor="ctr"' })] }],
    });
    const scene = parseDeck(buildDeck({ slides: [{ shapes: table }] }), {
      fontFace: () => ({
        advance: () => 0.5,
        lineHeight: 2500 / 2048,
        ascent: 1950 / 2048,
        descent: 550 / 2048,
      }),
    });
    expect([...compatRules(scene)].map(([i, h]) => [i, [...h]])).toEqual([[0, ['cellRows']]]);
    // The M6 group (the table object off: `m9Writes` without 'table'), a text box per cell.
    const group = new Set(M9_FIELDS.filter((f) => f !== 'table'));
    const cell = (lo: boolean) =>
      texts(emitSlides(scene, { ...(lo ? { loCompat: true } : {}), m9Writes: group }).slides[0]!.slide).find(
        (t) => t.origin?.role === 'cell',
      )!;
    // Two lines of 14 pt: ordo's rows at the face's 1.2207 × the size; LibreOffice's at its 600 dpi metrics
    // (601/100 mm a line, 14 pt being 117 px), its text at 14.04 pt and moved up to the face's ascent.
    expect(cell(false).box.h).toBeCloseTo(2 * (2500 / 2048) * 28 + 14.4, 6);
    expect(cell(true).box.h).toBeCloseTo(((2 * 601 + 255) * 360) / 6350, 6);
    expect(cell(true).style.fontSizePx).toBeCloseTo(28.08, 6);
    expect(cell(true).style.insets!.t).toBeLessThan(cell(false).style.insets!.t);
    // The table object (M9 tables-conv; 1b tables-form): LibreOffice's row, fixed, on every hub, with and
    // without the rule; the rule is harness-only for the M6 group above (the kill switch), and a slide whose
    // table is the table object draws alike either way (the harness keeps no rule for it, `drawingKey`).
    const slideOf = (lo: boolean) => emitSlides(scene, lo ? { loCompat: true } : {}).slides[0]!.slide;
    const tableOf = (lo: boolean) =>
      (slideOf(lo).objects.find((o) => o.type === 'shape' && o.table) as ShapeObject).table!;
    for (const lo of [true, false]) {
      expect(tableOf(lo).rowRule).toBe('fixed');
      expect(tableOf(lo).rows[0]).toBeCloseTo(((2 * 601 + 255) * 360) / 6350, 6);
    }
    expect(drawingKey(slideOf(false))).toBe(drawingKey(slideOf(true)));
  });

  it("names the run-text rules a table's cells hit, as a text box's: the only drawing they change", () => {
    // One table a slide, one cell each: an outline on filled text, a run's own shadow, baseline 0 under an
    // inherited baseline, and plain text. The table object stores LibreOffice's layout either way (cellRows
    // changes the M6 group only), so the plain cell's slide draws alike and the others differ by their run.
    const cell = (r: string, lst = '') =>
      `<a:tc><a:txBody><a:bodyPr/><a:lstStyle>${lst}</a:lstStyle>${para(r)}</a:txBody><a:tcPr/></a:tc>`;
    const one = (c: string) => ({
      shapes: tableFrame({
        id: 4,
        x: 914_400,
        y: 914_400,
        cols: [3 * 914_400],
        rows: [{ h: 457_200, cells: [c] }],
      }),
    });
    const scene = parseDeck(
      buildDeck({
        slides: [
          one(cell(run('Outlined', 'sz="2000"', `${OUTLINE}${solid('FFFFFF')}`))),
          one(cell(run('Shadowed', 'sz="2000"', `${solid('FFFFFF')}${SHADOW}`))),
          one(
            cell(
              run('Jeshua', 'sz="2000" baseline="0"'),
              '<a:lvl1pPr><a:defRPr baseline="-25000"/></a:lvl1pPr>',
            ),
          ),
          one(cell(run('Plain', 'sz="2000"'))),
        ],
      }),
    );
    expect([...compatRules(scene)].map(([i, h]) => [i, [...h]])).toEqual([
      [0, ['textOutline', 'cellRows']],
      [1, ['runShadow', 'cellRows']],
      [2, ['cellRows', 'escZero']],
      [3, ['cellRows']],
    ]);
    const ordo = emitSlides(scene).slides.map((s) => s.slide);
    const lo = emitSlides(scene, { loCompat: true }).slides.map((s) => s.slide);
    expect(ordo.map((s, k) => drawingKey(lo[k]!) !== drawingKey(s))).toEqual([true, true, true, false]);
  });

  it('leaves a scene without text or anything else to change without rules', () => {
    expect(compatRules(deck(sp({ id: 2, ...box }))).size).toBe(0);
  });
});

describe('drawingKey', () => {
  const text = (style: Partial<TextObject['style']>): TextObject => ({
    id: 't',
    type: 'text',
    box: { x: 0, y: 0, w: 100, h: 100, rotation: 0 },
    text: 'x',
    style: {
      fontFamily: 'Calibri',
      fontWeight: 400,
      fontStyle: 'normal',
      fontSizePx: 40,
      color: { r: 0, g: 0, b: 0, a: 1 },
      align: 'left',
      valign: 'top',
      lineHeight: 1.2,
      letterSpacing: 0,
      padding: 0,
      transform: 'none',
      ...style,
    },
    opacity: 1,
  });

  it('compares drawings without object ids', () => {
    const a: Slide = { id: 'a', objects: [text({})], lyricObjectId: 't' };
    const b: Slide = { ...a, id: 'b', objects: [{ ...text({}), id: 'u' }], lyricObjectId: 'u' };
    expect(drawingKey(a)).toBe(drawingKey(b));
    expect(drawingKey(a)).not.toBe(drawingKey({ ...a, objects: [text({ fontSizePx: 41 })] }));
  });
});

describe('pictureFxLo (B5 Part B, owner OQ6): LibreOffice draws no picture reflection nor inner shadow', () => {
  const fx =
    '<a:effectLst><a:innerShdw blurRad="101600" dist="76200" dir="5400000"><a:srgbClr val="000000"/></a:innerShdw>' +
    '<a:reflection stA="50000" endPos="35000" dir="5400000" sy="-100000" algn="bl" rotWithShape="0"/></a:effectLst>';
  const photo = (effects: string) =>
    pic({ id: 2, x: 914400, y: 914400, cx: 5_486_400, cy: 2_743_200, rId: 'rIdPic' }).replace(
      '</a:prstGeom></p:spPr>',
      `</a:prstGeom>${effects}</p:spPr>`,
    );
  const src = buildDeck({
    slides: [
      { shapes: photo(fx), rels: [imageRel('rIdPic', 'photo.png')] },
      { shapes: photo(''), rels: [imageRel('rIdPic', 'photo.png')] },
    ],
  });
  const writes = new Set(M9_FIELDS);
  const scene = parseDeck(src, { m9Writes: writes });

  it('hits a picture whose reflection or inner shadow is written, not a plain one', () => {
    expect([...compatRules(scene)].map(([i, h]) => [i, [...h]])).toEqual([[0, ['pictureFxLo']]]);
  });

  it('matches what the converter writes with loCompat: the picture plain', () => {
    const img = (lo: boolean) =>
      emitSlides(scene, {
        m9Writes: writes,
        ...(lo ? { loCompat: true } : {}),
      }).slides[0]!.slide.objects.find((o) => o.type === 'image')!;
    expect(img(false)).toHaveProperty('reflection');
    expect(img(false)).toHaveProperty('innerShadow');
    expect(img(true)).not.toHaveProperty('reflection');
    expect(img(true)).not.toHaveProperty('innerShadow');
  });
});
