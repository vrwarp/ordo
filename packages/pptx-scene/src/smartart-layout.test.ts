/**
 * SmartArt without a saved drawing, laid out by ordo (`smartart-model.ts`, `smartart-layout.ts`, `smartart-draw.ts`):
 * synthetic layout definitions in the vocabulary of ECMA-376 21.4, a data model, a quick style and a colours part.
 */
import { Slide } from '@ordo/domain';
import { budgetMs, cpuMs } from '@ordo/domain/timing.test-util.ts';
import { describe, expect, it } from 'vitest';
import { emitSlides, parseDeck } from './index.ts';
import type { ShapeElement } from './ir.ts';
import { DGM_LIMITS } from './smartart-model.ts';
import { DIAGRAM_RELS, smartArtFrame } from './smartart.test-util.ts';
import { buildDeck, esc, NS_A, NS_R, withPart } from './test-util.ts';

const IN = 914_400;
const NS_DGM = 'http://schemas.openxmlformats.org/drawingml/2006/diagram';
const FRAME = { id: 7, x: IN, y: IN, cx: 8 * IN, cy: 4 * IN, dmId: 'rIdDm' };

type Tree = { t?: string; pr?: string; sp?: string; kids?: Tree[]; asst?: boolean };

/** A data model of nested nodes, with the transitions PowerPoint writes. */
function modelXml(top: Tree[], more = ''): string {
  let id = 0;
  const pts: string[] = [];
  const cxns: string[] = [];
  const add = (n: Tree, parent: number, ord: number) => {
    const me = ++id;
    const [par, sib] = [++id, ++id];
    pts.push(
      `<dgm:pt modelId="${me}"${n.asst ? ' type="asst"' : ''}><dgm:prSet>${n.pr ?? ''}</dgm:prSet><dgm:spPr>${n.sp ?? ''}</dgm:spPr><dgm:t><a:bodyPr/><a:lstStyle/><a:p>${n.t ? `<a:r><a:rPr lang="en-US"/><a:t>${esc(n.t)}</a:t></a:r>` : ''}</a:p></dgm:t></dgm:pt>`,
      ...(['parTrans', 'sibTrans'] as const).map(
        (t, i) =>
          `<dgm:pt modelId="${i ? sib : par}" type="${t}"><dgm:prSet/><dgm:spPr/><dgm:t><a:bodyPr/><a:p/></dgm:t></dgm:pt>`,
      ),
    );
    cxns.push(
      `<dgm:cxn modelId="${me + 100_000}" srcId="${parent}" destId="${me}" srcOrd="${ord}" destOrd="0" parTransId="${par}" sibTransId="${sib}"/>`,
    );
    n.kids?.forEach((k, i) => {
      add(k, me, i);
    });
  };
  top.forEach((n, i) => {
    add(n, 0, i);
  });
  return `<dgm:dataModel xmlns:dgm="${NS_DGM}" xmlns:a="${NS_A}" xmlns:r="${NS_R}"><dgm:ptLst><dgm:pt modelId="0" type="doc"><dgm:prSet/><dgm:spPr/><dgm:t><a:bodyPr/><a:p/></dgm:t></dgm:pt>${pts.join('')}${more}</dgm:ptLst><dgm:cxnLst>${cxns.join('')}</dgm:cxnLst><dgm:bg/><dgm:whole/></dgm:dataModel>`;
}

const layoutXml = (root: string) =>
  `<dgm:layoutDef xmlns:dgm="${NS_DGM}" xmlns:a="${NS_A}" xmlns:r="${NS_R}" uniqueId="urn:test">${root}</dgm:layoutDef>`;

const LABELS = ['node1', 'sibTrans2D1', 'parChTrans1D2'];
const styleXml = () =>
  `<dgm:styleDef xmlns:dgm="${NS_DGM}" xmlns:a="${NS_A}" uniqueId="urn:test">${LABELS.map(
    (l) =>
      `<dgm:styleLbl name="${l}"><dgm:txPr/><dgm:style><a:lnRef idx="1"><a:scrgbClr r="0" g="0" b="0"/></a:lnRef><a:fillRef idx="1"><a:scrgbClr r="0" g="0" b="0"/></a:fillRef><a:effectRef idx="0"><a:scrgbClr r="0" g="0" b="0"/></a:effectRef><a:fontRef idx="minor"><a:schemeClr val="lt1"/></a:fontRef></dgm:style></dgm:styleLbl>`,
  ).join('')}</dgm:styleDef>`;
const colorsXml = (fill = '<a:srgbClr val="336699"/>', meth = 'repeat') =>
  `<dgm:colorsDef xmlns:dgm="${NS_DGM}" xmlns:a="${NS_A}" uniqueId="urn:test">${LABELS.map(
    (l) =>
      `<dgm:styleLbl name="${l}"><dgm:fillClrLst meth="${meth}">${fill}</dgm:fillClrLst><dgm:linClrLst meth="repeat"><a:schemeClr val="lt1"/></dgm:linClrLst><dgm:effectClrLst/><dgm:txLinClrLst/><dgm:txFillClrLst/><dgm:txEffectClrLst/></dgm:styleLbl>`,
  ).join('')}</dgm:colorsDef>`;

type Parts = { data: string; layout?: string; style?: string; colors?: string };

function deckOf(p: Parts, slides = 1) {
  const files = {
    data: p.data,
    layout: p.layout,
    style: p.style ?? styleXml(),
    colors: p.colors ?? colorsXml(),
  };
  const ids = { data: 'rIdDm', layout: 'rIdLo', style: 'rIdQs', colors: 'rIdCs' };
  const kinds = (Object.keys(files) as (keyof typeof files)[]).filter((k) => files[k] !== undefined);
  const parts = buildDeck({
    slides: Array.from({ length: slides }, () => ({
      rels: kinds.map((k) => ({ id: ids[k], type: DIAGRAM_RELS[k], target: `../diagrams/${k}1.xml` })),
      shapes: smartArtFrame(FRAME),
    })),
  });
  for (const k of kinds) withPart(parts, `ppt/diagrams/${k}1.xml`, files[k]!, 'application/xml');
  return parts;
}

const slideOf = (p: Parts) => parseDeck(deckOf(p)).slides[0]!;
const shapesOf = (p: Parts) => slideOf(p).elements.filter((e): e is ShapeElement => e.kind === 'shape');
/** Boxes in inches from the frame's corner. */
const box = (e: ShapeElement) =>
  [e.xf[4] - IN, e.xf[5] - IN, e.xf[0], e.xf[3]].map((v) => Math.round((v / IN) * 1000) / 1000);
const residual = (p: Parts) => {
  const s = slideOf(p);
  expect(s.elements).toHaveLength(1);
  expect(s.elements[0]).toMatchObject({ kind: 'residual', what: 'smartart', support: 'residual' });
  return s.notes.join('\n');
};

const NODE = (shape = 'rect', rest = '') =>
  `<dgm:layoutNode name="node"><dgm:alg type="tx"/><dgm:shape type="${shape}"><dgm:adjLst/></dgm:shape><dgm:presOf axis="desOrSelf" ptType="node"/>${rest}<dgm:ruleLst><dgm:rule type="primFontSz" val="5" fact="NaN" max="NaN"/></dgm:ruleLst></dgm:layoutNode>`;
const SPACE =
  '<dgm:forEach axis="followSib" ptType="sibTrans" cnt="1"><dgm:layoutNode name="space"><dgm:alg type="sp"/><dgm:shape><dgm:adjLst/></dgm:shape><dgm:presOf/></dgm:layoutNode></dgm:forEach>';
const flow = (alg: string, constr: string, node = NODE(), between = SPACE) =>
  layoutXml(
    `<dgm:layoutNode name="root">${alg}<dgm:shape><dgm:adjLst/></dgm:shape><dgm:presOf/><dgm:constrLst>${constr}</dgm:constrLst><dgm:ruleLst/><dgm:forEach axis="ch" ptType="node">${node}${between}</dgm:forEach></dgm:layoutNode>`,
  );
const ROW = flow(
  '<dgm:alg type="lin"/>',
  '<dgm:constr type="w" for="ch" forName="node" refType="w"/><dgm:constr type="h" for="ch" forName="node" refType="w" refFor="ch" refForName="node" fact="0.5"/><dgm:constr type="w" for="ch" forName="space" refType="w" refFor="ch" refForName="node" fact="0.5"/><dgm:constr type="primFontSz" for="ch" forName="node" op="equ" val="65"/>',
);
const TEXTS = [{ t: 'One' }, { t: 'Two' }, { t: 'Three' }];

describe('SmartArt laid out from its layout definition', () => {
  it('a row: nodes and spaces scaled together until they fit, in the middle of the frame', () => {
    const s = shapesOf({ data: modelXml(TEXTS), layout: ROW });
    const nodes = s.filter((e) => e.fill.kind === 'solid').map(box);
    expect(nodes).toHaveLength(3);
    // Three nodes and two half-wide spaces are 4 node widths: 2 in each, 1 in high (to the scale's step).
    nodes.forEach(([x, y, w, h], i) => {
      expect(w).toBeGreaterThan(1.99);
      expect(w).toBeLessThanOrEqual(2);
      expect(h).toBeCloseTo(w! / 2, 2);
      expect(x).toBeCloseTo(3 * i, 1);
      expect(y! + h! / 2).toBeCloseTo(2, 2);
    });
    const sizes = s.flatMap((e) => e.text?.paras.flatMap((p) => p.runs.map((r) => r.style.sizePt)) ?? []);
    expect(sizes).toHaveLength(3);
    // One size for all, shrunk from 65 pt to what the longest text fits.
    expect(new Set(sizes).size).toBe(1);
    expect(sizes[0]).toBeLessThan(65);
    expect(sizes[0]).toBeGreaterThan(12);
    expect(slideOf({ data: modelXml(TEXTS), layout: ROW }).classification.class).toBe('native');
  });

  it('emits a locked group with editable text', () => {
    const out = emitSlides(parseDeck(deckOf({ data: modelXml(TEXTS), layout: ROW }))).slides[0]!;
    expect(out.art).toBeUndefined();
    expect(Slide.parse(out.slide)).toEqual(out.slide);
    const objects = out.slide.objects.filter((o) => o.origin?.role === 'diagram');
    expect(objects.flatMap((o) => (o.type === 'text' ? [o.text] : []))).toEqual(['One', 'Two', 'Three']);
    for (const o of objects) expect(o.locked).toBe(o.type === 'text' ? undefined : true);
  });

  it('a right-to-left row, and a column', () => {
    const at = (alg: string, constr: string) =>
      shapesOf({ data: modelXml(TEXTS), layout: flow(alg, constr) })
        .filter((e) => e.fill.kind === 'solid')
        .map(box);
    const back = at(
      '<dgm:alg type="lin"><dgm:param type="linDir" val="fromR"/></dgm:alg>',
      '<dgm:constr type="w" for="ch" forName="node" refType="w" fact="0.25"/><dgm:constr type="h" for="ch" forName="node" refType="h"/><dgm:constr type="w" for="ch" forName="space"/>',
    );
    expect(back).toEqual([
      [5, 0, 2, 4],
      [3, 0, 2, 4],
      [1, 0, 2, 4],
    ]);
    const down = at(
      '<dgm:alg type="lin"><dgm:param type="linDir" val="fromT"/></dgm:alg>',
      '<dgm:constr type="h" for="ch" forName="node" refType="h" fact="0.25"/><dgm:constr type="w" for="ch" forName="node" refType="w" fact="0.5"/><dgm:constr type="h" for="ch" forName="space"/>',
    );
    expect(down).toEqual([
      [2, 0.5, 4, 1],
      [2, 1.5, 4, 1],
      [2, 2.5, 4, 1],
    ]);
  });

  it('rows that break: the number of columns with the largest nodes, the last row in the middle', () => {
    const s = shapesOf({
      data: modelXml(TEXTS),
      layout: flow(
        '<dgm:alg type="snake"><dgm:param type="grDir" val="tL"/><dgm:param type="flowDir" val="row"/><dgm:param type="contDir" val="sameDir"/><dgm:param type="off" val="ctr"/></dgm:alg>',
        '<dgm:constr type="w" for="ch" forName="node" refType="w"/><dgm:constr type="h" for="ch" forName="node" refType="w" refFor="ch" refForName="node" fact="0.5"/><dgm:constr type="w" for="ch" forName="space"/>',
      ),
    });
    const [a, b, c] = s.filter((e) => e.fill.kind === 'solid').map(box);
    // Two columns of 4 x 2 in fill the frame.
    for (const n of [a!, b!, c!]) expect(n[2]).toBeCloseTo(4, 1);
    expect(b![1]).toBe(a![1]);
    expect(c![0]).toBeCloseTo(2, 1);
    expect(c![1]).toBeCloseTo(2, 1);
  });

  it('a composite places its children by their edges and centres, its own ratio in the middle of the frame', () => {
    const s = shapesOf({
      data: modelXml([{ t: 'One' }]),
      layout: layoutXml(
        `<dgm:layoutNode name="root"><dgm:alg type="composite"><dgm:param type="ar" val="1"/></dgm:alg><dgm:shape><dgm:adjLst/></dgm:shape><dgm:presOf/><dgm:constrLst><dgm:constr type="w" for="ch" forName="back" refType="w"/><dgm:constr type="h" for="ch" forName="back" refType="h"/><dgm:constr type="w" for="ch" forName="dot" refType="w" fact="0.25"/><dgm:constr type="h" for="ch" forName="dot" refType="h" fact="0.25"/><dgm:constr type="ctrX" for="ch" forName="dot" refType="w" fact="0.5"/><dgm:constr type="b" for="ch" forName="dot" refType="h"/></dgm:constrLst><dgm:ruleLst/><dgm:layoutNode name="back"><dgm:alg type="sp"/><dgm:shape type="ellipse"><dgm:adjLst/></dgm:shape><dgm:presOf/></dgm:layoutNode><dgm:layoutNode name="dot"><dgm:alg type="sp"/><dgm:shape type="rect"><dgm:adjLst/></dgm:shape><dgm:presOf/></dgm:layoutNode></dgm:layoutNode>`,
      ),
    });
    expect(s.map((e) => [e.geom, ...box(e)])).toEqual([
      ['ellipse', 2, 0, 4, 4],
      ['rect', 3.5, 3, 1, 1],
    ]);
  });

  const BRANCH = (kids: string) =>
    `<dgm:layoutNode name="branch"><dgm:alg type="hierRoot"/><dgm:shape><dgm:adjLst/></dgm:shape><dgm:presOf/>${NODE().replace('axis="desOrSelf"', 'axis="self"')}<dgm:layoutNode name="kids"><dgm:alg type="hierChild"/><dgm:shape><dgm:adjLst/></dgm:shape><dgm:presOf/>${kids}</dgm:layoutNode></dgm:layoutNode>`;
  const HIER = (conn: string) =>
    layoutXml(
      `<dgm:layoutNode name="root"><dgm:alg type="hierChild"/><dgm:shape><dgm:adjLst/></dgm:shape><dgm:presOf/><dgm:constrLst><dgm:constr type="w" for="des" forName="node" refType="w" fact="10"/><dgm:constr type="h" for="des" forName="node" refType="w" refFor="des" refForName="node" fact="0.5"/><dgm:constr type="sp" for="des" forName="branch" refType="w" refFor="des" refForName="node" fact="0.5"/><dgm:constr type="sibSp" for="des" forName="kids" refType="w" refFor="des" refForName="node" fact="0.5"/><dgm:constr type="primFontSz" for="des" forName="node" op="equ" val="65"/></dgm:constrLst><dgm:ruleLst/>` +
        `<dgm:forEach axis="ch" ptType="node">${BRANCH(`<dgm:forEach name="each" axis="ch"><dgm:forEach axis="self" ptType="parTrans">${conn}</dgm:forEach><dgm:forEach axis="self" ptType="node">${BRANCH('<dgm:forEach ref="each"/>')}</dgm:forEach></dgm:forEach>`)}</dgm:forEach></dgm:layoutNode>`,
    );
  const LINE = (extra: string) =>
    `<dgm:layoutNode name="line"><dgm:alg type="conn"><dgm:param type="dim" val="1D"/><dgm:param type="endSty" val="noArr"/><dgm:param type="begPts" val="bCtr"/>${extra}</dgm:alg><dgm:shape type="conn"><dgm:adjLst/></dgm:shape><dgm:presOf axis="self"/></dgm:layoutNode>`;
  const FAMILY = [{ t: 'A', kids: [{ t: 'B' }, { t: 'C' }] }];

  it('a hierarchy: a parent over the middle of its children, bent lines between them', () => {
    const s = shapesOf({
      data: modelXml(FAMILY),
      layout: HIER(LINE('<dgm:param type="connRout" val="bend"/><dgm:param type="endPts" val="tCtr"/>')),
    });
    const nodes = s.filter((e) => e.fill.kind === 'solid' && !e.custom).map(box);
    const lines = s.filter((e) => e.custom).map(box);
    expect(nodes).toHaveLength(3);
    expect(lines).toHaveLength(2);
    // A node, the space under it and the children, each half as high as a node is wide, fill the frame's height.
    const [a, b, c] = nodes as [number[], number[], number[]];
    expect(b[1]).toBe(c[1]);
    expect(a[0]! * 2).toBeCloseTo(b[0]! + c[0]!, 2);
    expect(c[0]! - b[0]!).toBeCloseTo(1.5 * b[2]!, 2);
    expect(b[1]! - a[1]!).toBeCloseTo(a[2]!, 2);
    // From the parent's bottom to the child's top.
    expect(lines[0]![1]).toBeCloseTo(a[1]! + a[3]!, 2);
    expect(lines[0]![3]).toBeCloseTo(b[1]! - a[1]! - a[3]!, 2);
  });

  it('colours spread over the nodes in hue, saturation, luminance and opacity', () => {
    const fills = shapesOf({
      data: modelXml(TEXTS),
      layout: ROW,
      colors: colorsXml('<a:srgbClr val="FF0000"/><a:srgbClr val="00FF00"/>', 'span'),
    }).flatMap((e) => (e.fill.kind === 'solid' ? [e.fill.color] : []));
    expect(fills).toEqual([
      { r: 255, g: 0, b: 0, a: 1 },
      { r: 255, g: 255, b: 0, a: 1 },
      { r: 0, g: 255, b: 0, a: 1 },
    ]);
  });

  it("takes the author's shape style and own fill of a node", () => {
    const ref = (n: string, c: string, idx = '1') => `<a:${n} idx="${idx}"><a:srgbClr val="${c}"/></a:${n}>`;
    const fills = shapesOf({
      data: modelXml([
        {
          t: 'One',
          pr: `<dgm:style>${ref('lnRef', '000000')}${ref('fillRef', '00AA00')}${ref('effectRef', '000000', '0')}${ref('fontRef', 'FFFFFF', 'minor')}</dgm:style>`,
        },
        { t: 'Two', sp: '<a:solidFill><a:srgbClr val="AA0000"/></a:solidFill>' },
        { t: 'Three' },
      ]),
      layout: ROW,
    }).flatMap((e) => (e.fill.kind === 'solid' ? [e.fill.color] : []));
    expect(fills.map((c) => [c.r, c.g, c.b])).toEqual([
      [0, 0xaa, 0],
      [0xaa, 0, 0],
      [0x33, 0x66, 0x99],
    ]);
  });

  it('a node too narrow for its longest word breaks it instead of shrinking every text to nothing', () => {
    const long = 'Counterrevolutionaries';
    const s = shapesOf({
      data: modelXml(Array.from({ length: 14 }, (_, i) => ({ t: i ? 'Go' : long }))),
      layout: ROW,
    });
    const sizes = s.flatMap((e) => e.text?.paras.flatMap((p) => p.runs.map((r) => r.style.sizePt)) ?? []);
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(5);
    expect(new Set(sizes).size).toBe(1);
  });
});

describe('SmartArt ordo does not lay out stays whole with LibreOffice', () => {
  const data = modelXml(TEXTS);
  it.each([
    ['an algorithm it does not know', flow('<dgm:alg type="cycle"/>', '')],
    [
      'a parameter it does not know',
      flow('<dgm:alg type="lin"><dgm:param type="stElem" val="node"/></dgm:alg>', ''),
    ],
    ['a shape it does not know', flow('<dgm:alg type="lin"/>', '', NODE('noSuchShape'))],
    [
      'a constraint it does not know',
      flow('<dgm:alg type="lin"/>', '<dgm:constr type="stemThick" for="ch"/>'),
    ],
    [
      'an axis it does not know',
      layoutXml(
        '<dgm:layoutNode name="r"><dgm:alg type="lin"/><dgm:forEach axis="sideways"/></dgm:layoutNode>',
      ),
    ],
    ['no layout node', layoutXml('')],
    ['not a layout', '<a:x xmlns:a="urn:x"/>'],
  ])('%s', (_name, layout) => {
    expect(residual({ data, layout })).toMatch(
      /SmartArt diagram without a drawing \(.+\): LibreOffice lays the diagram out/,
    );
  });

  it('no layout part, or colours that cannot be spread', () => {
    expect(residual({ data })).toContain('no layout, style or colours');
    const three = '<a:srgbClr val="FF0000"/><a:srgbClr val="00FF00"/><a:srgbClr val="0000FF"/>';
    expect(residual({ data, layout: ROW, colors: colorsXml(three, 'span') })).toContain('blended');
    expect(residual({ data, layout: ROW, colors: colorsXml(three, 'cycle') })).toContain('blended');
  });

  it('says nothing of a hostile name in its note but letters', () => {
    const notes = residual({ data, layout: flow('<dgm:alg type="&lt;b&gt;x&lt;/b&gt;"/>', '') });
    expect(notes).not.toMatch(/[<>]/);
  });
});

describe('a hostile SmartArt', () => {
  it('ends on every bound: points, a layout that repeats itself, constraints in a circle', () => {
    const data = modelXml(TEXTS);
    const many = modelXml(Array.from({ length: DGM_LIMITS.points }, () => ({ t: 'x' })));
    const loop = layoutXml(
      '<dgm:layoutNode name="root"><dgm:alg type="lin"/><dgm:forEach name="f" axis="self"><dgm:layoutNode name="n"><dgm:alg type="lin"/><dgm:forEach ref="f"/><dgm:forEach ref="f"/></dgm:layoutNode></dgm:forEach></dgm:layoutNode>',
    );
    const circle = flow(
      '<dgm:alg type="lin"/>',
      '<dgm:constr type="w" for="ch" forName="node" refType="h" refFor="ch" refForName="node"/><dgm:constr type="h" for="ch" forName="node" refType="w" refFor="ch" refForName="node"/>',
    );
    const start = cpuMs();
    residual({ data: many, layout: ROW });
    residual({ data, layout: loop });
    expect(() => slideOf({ data, layout: circle })).not.toThrow();
    expect(cpuMs() - start).toBeLessThan(budgetMs(6000));
  });

  it('a deck lays out so much and no more', () => {
    // One costly diagram on every slide: each costs its share of the deck's budget, then LibreOffice draws the rest.
    const kids = Array.from({ length: 12 }, (_, i) => ({ t: `Point ${i} of a longer list of words` }));
    const costly = {
      data: modelXml(Array.from({ length: 30 }, () => ({ t: 'Heading words', kids }))),
      layout: ROW,
    };
    const deck = deckOf(costly, 60);
    const start = cpuMs();
    const slides = parseDeck(deck).slides;
    const notes = slides.map((x) => x.notes.join());
    expect(notes[0]).toMatch(/SmartArt diagram without a drawing/);
    expect(notes.at(-1)).toMatch(/more SmartArt than an import lays out: LibreOffice draws the rest/);
    expect(slides).toHaveLength(60);
    expect(cpuMs() - start).toBeLessThan(budgetMs(25_000));
  });

  it('never throws: parts cut, swapped and with their attributes changed', () => {
    let seed = 7;
    const rnd = (n: number) => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed % n;
    };
    const junk = [
      '',
      '-1',
      '0',
      '1e9',
      'NaN',
      'INF',
      '99999999999',
      'des',
      'ch',
      'w',
      'h',
      'lin',
      'composite',
      'snake',
      'conn',
      'hierRoot',
      'equ',
      'gte',
      'node',
      'true',
    ];
    const change = (xml: string) => {
      let out = xml;
      for (let i = 0; i < 1 + rnd(4); i++) {
        const at = [...out.matchAll(/="([^"]*)"/g)].filter((m) => !m[1]!.startsWith('http'));
        const m = at[rnd(at.length)]!;
        out = `${out.slice(0, m.index)}="${junk[rnd(junk.length)]}"${out.slice(m.index + m[0].length)}`;
      }
      // Sometimes an element is gone or there twice.
      const els = [...out.matchAll(/<dgm:(constr|param|rule|pt|cxn|presOf|alg)\b[^>]*\/>/g)];
      if (els.length && rnd(2)) {
        const m = els[rnd(els.length)]!;
        out = out.slice(0, m.index) + (rnd(2) ? m[0] + m[0] : '') + out.slice(m.index + m[0].length);
      }
      return out;
    };
    const data = modelXml([{ t: 'A', kids: [{ t: 'B' }, { t: 'C', asst: true }] }, { t: 'D' }]);
    const layouts = [ROW, ROW.replaceAll('"lin"', '"snake"')];
    const start = cpuMs();
    for (let i = 0; i < 300; i++) {
      const base = { data, layout: layouts[i % 2]!, style: styleXml(), colors: colorsXml() };
      const k = (['data', 'layout', 'layout', 'style', 'colors'] as const)[rnd(5)]!;
      const s = slideOf({
        ...base,
        [k]: rnd(20) ? change(base[k]) : base[k].slice(0, rnd(base[k].length)),
      });
      for (const e of s.elements)
        if (e.kind === 'shape') for (const v of e.xf) expect(Number.isFinite(v)).toBe(true);
    }
    expect(cpuMs() - start).toBeLessThan(budgetMs(25_000));
  });
});
