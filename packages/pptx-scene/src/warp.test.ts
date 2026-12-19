/**
 * B3 WordArt in the converter (spec-b3-wordart §3, §4, §7 tests 1-4): the warp's adjust values are read, a known
 * preset is native and written as `TextObject.warp` only when the import writes 'warp' (`m9Writes`, which the
 * switch `WORDART_ON` sets through `heldBack`), and an unknown preset stays residual either way. The switch is
 * injected (`m9Writes`, `heldBack({ wordart })`), never edited.
 */
import { type SlideObject, TEXT_WARPS, type TextObject } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { ALL_M9_FIELDS } from './emit-ctx.ts';
import { convertDeck, parseDeck } from './index.ts';
import type { ShapeElement } from './ir.ts';
import { body, buildDeck, para, run, sp } from './test-util.ts';
import { converterVersion, heldBack } from './version.ts';

const IN = 914_400;
const WITH = ALL_M9_FIELDS;
const WITHOUT = new Set([...ALL_M9_FIELDS].filter((f) => f !== 'warp'));

/** A one-slide deck of a text box whose `a:bodyPr` holds `warp` (an `a:prstTxWarp` element). */
function deckWith(warp: string) {
  const shape = sp({
    id: 2,
    x: 0,
    y: 0,
    cx: 6 * IN,
    cy: 2 * IN,
    txBox: true,
    txBody: body(para(run('Arch'))),
  });
  return buildDeck({ slides: [{ shapes: shape.replace('<a:bodyPr/>', `<a:bodyPr>${warp}</a:bodyPr>`) }] });
}
const prst = (name: string, gds = '') =>
  `<a:prstTxWarp prst="${name}"><a:avLst>${gds}</a:avLst></a:prstTxWarp>`;
const gd = (name: string, fmla: string) => `<a:gd name="${name}" fmla="${fmla}"/>`;

function bodyOf(warp: string) {
  const s = parseDeck(deckWith(warp)).slides[0]!;
  return s.elements.find((e): e is ShapeElement => e.kind === 'shape' && !!e.text)!.text!;
}

describe('reading a warp (text.ts)', () => {
  it("reads the preset's adjust values: val formulas only, at most 4, names cut to 16, values clamped", () => {
    expect(bodyOf(prst('textWave1', gd('adj1', 'val 6500') + gd('adj2', 'val -2000'))).warp).toEqual({
      preset: 'textWave1',
      adj: [
        ['adj1', 6500],
        ['adj2', -2000],
      ],
    });
    // A formula that is not a plain value is left out; no guides at all is no `adj`.
    expect(bodyOf(prst('textArchUp', gd('adj', '*/ w 1 2'))).warp).toEqual({ preset: 'textArchUp' });
    expect(bodyOf(prst('textArchUp')).warp).toEqual({ preset: 'textArchUp' });
    const six = [1, 2, 3, 4, 5, 6].map((i) => gd(`adj${i}`, `val ${i}`)).join('');
    expect(bodyOf(prst('textWave1', six)).warp!.adj).toHaveLength(4);
    const long = bodyOf(prst('textWave1', gd('a'.repeat(40), 'val 1000000000000')));
    expect(long.warp!.adj).toEqual([['a'.repeat(16), 21_600_000]]);
    expect(bodyOf(prst('textWave1', gd('adj', 'val -99999999999'))).warp!.adj).toEqual([
      ['adj', -21_600_000],
    ]);
  });
});

describe('a warp is native only when the import writes it (m9Writes)', () => {
  const support = (warp: string, m9Writes: typeof WITH) => {
    const s = parseDeck(deckWith(warp), { m9Writes }).slides[0]!;
    const e = s.elements.find((x) => x.kind === 'shape')!;
    return { support: e.support, reasons: e.reasons ?? [], class: s.classification.class };
  };

  it("is native with 'warp' written, residual without (today's behaviour)", () => {
    expect(support(prst('textArchUp'), WITH)).toMatchObject({
      support: 'native',
      reasons: [],
      class: 'native',
    });
    expect(support(prst('textArchUp'), WITHOUT)).toMatchObject({ support: 'residual', reasons: ['warp'] });
    expect(support(prst('textArchUp'), WITHOUT).class).not.toBe('native');
  });

  it('keeps an unknown preset residual either way', () => {
    for (const m of [WITH, WITHOUT])
      expect(support(prst('textFoo'), m)).toMatchObject({ support: 'residual', reasons: ['warp'] });
  });

  it('textNoShape is no warp either way', () => {
    for (const m of [WITH, WITHOUT])
      expect(support(prst('textNoShape'), m)).toMatchObject({ support: 'native' });
  });
});

describe('writing TextObject.warp (emit-text.ts warpOf)', () => {
  const textOf = (warp: string, m9Writes: typeof WITH, libreoffice = false): TextObject | undefined => {
    const out = convertDeck(deckWith(warp), { m9Writes, libreoffice });
    return out.slides[0]!.slide.objects.find((o: SlideObject): o is TextObject => o.type === 'text');
  };

  it("writes the preset and its adjust values with 'warp', nothing without", () => {
    expect(textOf(prst('textWave1', gd('adj1', 'val 6500')), WITH)?.warp).toEqual({
      preset: 'textWave1',
      adj: [['adj1', 6500]],
    });
    expect(textOf(prst('textArchUp'), WITH)?.warp).toEqual({ preset: 'textArchUp' });
    expect(textOf(prst('textArchUp'), WITHOUT)?.warp).toBeUndefined();
  });

  it('writes no warp for an unknown preset (it stays residual, drawn plain without LibreOffice)', () => {
    expect(textOf(prst('textFoo'), WITH)?.warp).toBeUndefined();
  });

  it('every one of the 40 presets is written', () => {
    for (const name of TEXT_WARPS) expect(textOf(prst(name), WITH)?.warp, name).toEqual({ preset: name });
  });
});

describe('the switch in the version and the held-back fields', () => {
  it("holds 'warp' back and keeps the version without WordArt while off; writes it with WordArt on", () => {
    expect(heldBack({ wordart: false, pictureFx: false, pictureShadow: false }).has('warp')).toBe(true);
    expect(heldBack({ wordart: true, pictureFx: false, pictureShadow: false }).has('warp')).toBe(false);
    expect(heldBack({ wordart: true, pictureFx: true, pictureShadow: false }).has('warp')).toBe(false);
    expect(
      converterVersion({
        wordart: true,
        songTools: false,
        pictureFx: false,
        pictureShadow: false,
        charts: false,
      }),
    ).toBe(4);
    expect(
      converterVersion({
        wordart: false,
        songTools: false,
        pictureFx: false,
        pictureShadow: false,
        charts: false,
      }),
    ).toBe(3);
  });
});
