import { type BuildEffect, DEFAULT_THEME, lyricSlide, type Slide, type TextObject } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import {
  addRows,
  effectPatch,
  effectWord,
  motionRows,
  moveRow,
  patchRow,
  removeRow,
  setRowByPara,
} from '../src/views/editor/ops/motion.ts';
import { pickOf, TRANSITIONS, transitionFor } from '../src/lib/transitions.ts';

const text = (id: string, words: string): TextObject => ({
  ...(lyricSlide(words, DEFAULT_THEME).objects[0] as TextObject),
  id,
  text: words,
});
const slide: Slide = { id: 's', objects: [text('a', 'A'), text('b', 'One\n\nTwo\nThree')] };
const said = (s: Slide) => motionRows(s).map((r) => `${r.when} ${r.object?.id} ${effectWord(r.effect)}`);

describe('the Motion panel', () => {
  it('adds what is selected with one click, and lists a text by paragraph as one row', () => {
    let s = addRows(slide, ['a', 'b', 'gone']);
    expect(said(s)).toEqual(['1 a Fade in', 'with b Fade in']);
    s = addRows(slide, ['b']);
    s = setRowByPara(s, motionRows(s)[0]!, true);
    expect(s.build!.map((e: BuildEffect) => e.target!.paras)).toEqual([
      [0, 0],
      [2, 2],
      [3, 3],
    ]);
    expect(said(s)).toEqual(['1–3 b Fade in']);
    s = setRowByPara(s, motionRows(s)[0]!, false);
    expect(said(s)).toEqual(['1 b Fade in']);
  });
  it('changes, moves and removes a row with all its paragraphs', () => {
    let s = addRows(slide, ['b']);
    s = setRowByPara(s, motionRows(s)[0]!, true);
    s = addRows(s, ['a']);
    s = patchRow(s, motionRows(s)[0]!, effectPatch('out:fly'));
    expect(said(s)).toEqual(['1–3 b Fly out', '4 a Fade in']);
    s = moveRow(s, 1, -1);
    expect(said(s)).toEqual(['1 a Fade in', '2–4 b Fly out']);
    expect(moveRow(s, 0, -1)).toBe(s);
    s = removeRow(s, motionRows(s)[1]!);
    s = removeRow(s, motionRows(s)[0]!);
    expect('build' in s).toBe(false);
  });
  it('leaves nothing of an effect that the next one has not', () => {
    let s = addRows(slide, ['a']);
    s = patchRow(s, motionRows(s)[0]!, effectPatch('spin'));
    expect(s.build![0]).toMatchObject({ effect: 'spin', turnDeg: 360 });
    s = patchRow(s, motionRows(s)[0]!, effectPatch('fade'));
    expect(Object.keys(s.build![0]!).sort()).toEqual(['effect', 'ms', 'start', 'target']);
  });
});

describe('the choice of a transition', () => {
  it('reads back as what was picked, for every one', () => {
    for (const t of TRANSITIONS) expect(pickOf(transitionFor(t.value, undefined))).toBe(t.value);
  });
});
