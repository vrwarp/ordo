import { buildTimeline } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { convertDeck } from './index.ts';
import { buildDeck, CLRMAP_OVR, sp } from './test-util.ts';

/** One effect as PowerPoint nests it: a click opens a group of its own, the others follow in it. */
type Fx = {
  on: 'click' | 'with' | 'after';
  cls: string;
  id?: number;
  sub?: number;
  delay?: number;
  what: string;
};
const NODE = { click: 'clickEffect', with: 'withEffect', after: 'afterEffect' };
const effect = (f: Fx) =>
  `<p:par><p:cTn presetID="${f.id ?? 1}" presetClass="${f.cls}" presetSubtype="${f.sub ?? 0}" fill="hold" nodeType="${NODE[f.on]}">` +
  `<p:stCondLst><p:cond delay="${f.delay ?? 0}"/></p:stCondLst><p:childTnLst>${f.what}</p:childTnLst></p:cTn></p:par>`;
const timing = (list: Fx[]) => {
  const main = list
    .map(
      (f) =>
        `<p:par><p:cTn fill="hold"><p:stCondLst><p:cond delay="indefinite"/></p:stCondLst><p:childTnLst>${effect(f)}</p:childTnLst></p:cTn></p:par>`,
    )
    .join('');
  return `<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" nodeType="tmRoot"><p:childTnLst><p:seq><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst>${main}</p:childTnLst></p:cTn></p:seq></p:childTnLst></p:cTn></p:par></p:tnLst></p:timing>`;
};
const tgt = (spid: number, inner = '') => `<p:tgtEl><p:spTgt spid="${spid}">${inner}</p:spTgt></p:tgtEl>`;
const show = (spid: number, inner = '') =>
  `<p:set><p:cBhvr><p:cTn dur="1" fill="hold"/>${tgt(spid, inner)}<p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr><p:to><p:strVal val="visible"/></p:to></p:set>`;
const filter = (spid: number, name: string, dur = 500) =>
  `<p:animEffect transition="in" filter="${name}"><p:cBhvr><p:cTn dur="${dur}"/>${tgt(spid)}</p:cBhvr></p:animEffect>`;
const anim = (spid: number, attr: string, a: string, b: string, dur = 500) =>
  `<p:anim calcmode="lin" valueType="num"><p:cBhvr additive="base"><p:cTn dur="${dur}"/>${tgt(spid)}<p:attrNameLst><p:attrName>${attr}</p:attrName></p:attrNameLst></p:cBhvr><p:tavLst><p:tav tm="0"><p:val><p:strVal val="${a}"/></p:val></p:tav><p:tav tm="100000"><p:val><p:strVal val="${b}"/></p:val></p:tav></p:tavLst></p:anim>`;

const IN = 914_400;
const box = (id: number, x: number, txBody?: string) =>
  sp({
    id,
    x: x * IN,
    y: IN,
    cx: IN,
    cy: IN,
    fill: '<a:solidFill><a:srgbClr val="FF0000"/></a:solidFill>',
    ...(txBody ? { txBody } : {}),
  });
const slideOf = (shapes: string, list: Fx[]) => {
  const s = convertDeck(buildDeck({ slides: [{ shapes, after: `${CLRMAP_OVR}${timing(list)}` }] }))
    .slides[0]!;
  const at = (id: string) => s.slide.objects.find((o) => o.id === id)!;
  return { slide: s.slide, at, build: s.slide.build ?? [] };
};

describe('builds', () => {
  it('reads what each effect does from its behaviours, in order', () => {
    const { build, at } = slideOf(box(4, 1) + box(5, 3), [
      { on: 'click', cls: 'entr', what: show(4) },
      { on: 'with', cls: 'entr', delay: 250, what: show(5) + filter(5, 'wipe(left)', 700) },
      {
        on: 'after',
        cls: 'entr',
        id: 2,
        sub: 4,
        what: show(4) + anim(4, 'ppt_y', '1+#ppt_h/2', '#ppt_y', 900),
      },
      { on: 'click', cls: 'entr', id: 42, what: filter(4, 'fade') + anim(4, 'ppt_y', '#ppt_y+.1', '#ppt_y') },
      { on: 'click', cls: 'entr', id: 2, what: show(5) + anim(5, 'ppt_x', '#ppt_x-1', '#ppt_x', 1000) },
      {
        on: 'click',
        cls: 'exit',
        id: 23,
        what: anim(4, 'ppt_w', '#ppt_w', '0') + anim(4, 'ppt_h', '#ppt_h', '0'),
      },
      {
        on: 'click',
        cls: 'emph',
        id: 8,
        what: `<p:animRot by="-21600000"><p:cBhvr><p:cTn dur="2000"/>${tgt(5)}</p:cBhvr></p:animRot>`,
      },
    ]);
    expect(build.map(({ target: _, ...e }) => e)).toEqual([
      { start: 'click', effect: 'appear', ms: 0 },
      { start: 'with', delayMs: 250, effect: 'wipe', dir: 'l', ms: 700 },
      { start: 'after', effect: 'fly', dir: 'd', ms: 900 },
      { start: 'click', effect: 'float', dir: 'd', ms: 500 },
      { start: 'click', effect: 'fly', dir: 'l', ms: 1000 },
      { start: 'click', effect: 'zoom', dir: 'in', ms: 500, out: true },
      { start: 'click', effect: 'spin', turnDeg: -360, ms: 2000 },
    ]);
    expect(build.map((e) => at(e.target!.objectId).origin?.shapeId)).toEqual([4, 5, 4, 4, 5, 4, 5]);
  });

  it('keeps every click, also of what it cannot draw, and leaves out what starts a clip', () => {
    const color = `<p:animClr clrSpc="rgb"><p:cBhvr><p:cTn dur="500"/>${tgt(4)}</p:cBhvr></p:animClr>`;
    const { slide, build } = slideOf(box(4, 1), [
      { on: 'click', cls: 'emph', id: 3, what: color },
      { on: 'with', cls: 'emph', id: 3, what: color },
      {
        on: 'click',
        cls: 'path',
        what: `<p:animMotion path="M 0 0 L 1 1"><p:cBhvr><p:cTn dur="500"/>${tgt(4)}</p:cBhvr></p:animMotion>`,
      },
      { on: 'click', cls: 'entr', what: show(99) },
      {
        on: 'click',
        cls: 'mediacall',
        what: `<p:cmd type="call" cmd="playFrom(0.0)"><p:cBhvr><p:cTn dur="1"/>${tgt(4)}</p:cBhvr></p:cmd>`,
      },
      { on: 'with', cls: 'entr', what: show(4) },
    ]);
    expect(buildTimeline(slide).clicks).toBe(4);
    expect(build.map((e) => [e.start, !!e.target])).toEqual([
      ['click', false],
      ['click', false],
      ['click', false],
      ['click', true],
    ]);
  });

  it("names lines by their place in the text, a paragraph's own breaks with it, and the shape under them apart", () => {
    const p = (t: string) => `<a:p><a:r><a:rPr lang="en-US"/><a:t>${t}</a:t></a:r></a:p>`;
    const body = `<p:txBody><a:bodyPr/><a:lstStyle/>${p('One')}<a:p><a:r><a:rPr lang="en-US"/><a:t>Two</a:t></a:r><a:br/><a:r><a:rPr lang="en-US"/><a:t>and a half</a:t></a:r></a:p>${p('Three')}</p:txBody>`;
    const para = (i: number) => `<p:txEl><p:pRg st="${i}" end="${i}"/></p:txEl>`;
    const { build, at } = slideOf(box(4, 1, body), [
      { on: 'click', cls: 'entr', what: show(4, '<p:bg/>') },
      { on: 'click', cls: 'entr', what: show(4, para(0)) },
      { on: 'click', cls: 'entr', what: show(4, para(1)) },
      { on: 'click', cls: 'entr', what: show(4, para(2)) },
    ]);
    expect(build.map((e) => [at(e.target!.objectId).type, e.target!.paras])).toEqual([
      ['shape', undefined],
      ['text', [0, 0]],
      ['text', [1, 2]],
      ['text', [3, 3]],
    ]);
  });

  it('brings a group in together, each of its shapes an object of its own', () => {
    const group = `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="9" name="Group"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${9 * IN}" cy="${5 * IN}"/><a:chOff x="0" y="0"/><a:chExt cx="${9 * IN}" cy="${5 * IN}"/></a:xfrm></p:grpSpPr>${box(4, 1)}${box(5, 3)}${box(6, 5)}</p:grpSp>`;
    const { build, slide } = slideOf(group, [
      { on: 'click', cls: 'entr', what: show(9) + filter(9, 'fade') },
    ]);
    expect(slide.objects.filter((o) => o.origin?.shapeId)).toHaveLength(3);
    expect(build.map((e) => [e.start, e.effect])).toEqual([
      ['click', 'fade'],
      ['with', 'fade'],
      ['with', 'fade'],
    ]);
  });
});
