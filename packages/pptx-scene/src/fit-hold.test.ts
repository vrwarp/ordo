/**
 * 0.16.0 N4 (owner decision "Match PowerPoint fully"): every shrink-to-fit text box an import writes is marked
 * `TextStyle.fitHold`, so an output draws it at the file's stored `normAutofit` scale (else full size) until the box is
 * edited, as PowerPoint draws the file (church#31/9, edge-cases#95/34). Not in the harness's LibreOffice policy
 * (`loCompat`), not on a box without `normAutofit`, never in a table cell. Off (`EmitOptions.fitHold: false`): 0.16.0's
 * import before N4, pinned by the stored output's sha256. Synthetic decks only.
 */
import { createHash } from 'node:crypto';
import { Slide, type TextObject } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { type EmitOptions, emitSlides, parseDeck } from './index.ts';
import { body, buildDeck, type DeckSpec, para, run, sp } from './test-util.ts';

const IN = 914_400;

/** A text box whose `a:bodyPr` holds `fit`. */
const box = (fit: string, id = 2) =>
  sp({
    id,
    x: IN,
    y: IN,
    cx: 6 * IN,
    cy: 2 * IN,
    txBody: body(para(run('Shrunk words', 'sz="4000"'))).replace(
      '<a:bodyPr/>',
      `<a:bodyPr>${fit}</a:bodyPr>`,
    ),
  });

function texts(spec: DeckSpec, opts: EmitOptions = {}): TextObject[] {
  const out = emitSlides(parseDeck(buildDeck(spec)), opts);
  for (const s of out.slides) expect(Slide.parse(s.slide)).toEqual(s.slide);
  return out.slides[0]!.slide.objects.filter((o): o is TextObject => o.type === 'text');
}
const one = (fit: string, opts: EmitOptions = {}) => texts({ slides: [{ shapes: box(fit) }] }, opts)[0]!;

const SCALED = '<a:normAutofit fontScale="62500" lnSpcReduction="20000"/>';

describe('N4: an imported shrink-to-fit box is marked fitHold (switch on, the default)', () => {
  it('marks a box with a stored scale, keeping the scale', () => {
    const t = one(SCALED);
    expect(t.style).toMatchObject({
      autofit: 'shrink',
      fitScale: { font: 0.625, spacing: 0.8 },
      fitHold: true,
    });
  });

  it('marks a box with normAutofit and no stored scale (drawn at full size until edited)', () => {
    const t = one('<a:normAutofit/>');
    expect(t.style.autofit).toBe('shrink');
    expect(t.style.fitScale).toBeUndefined();
    expect(t.style.fitHold).toBe(true);
  });

  it('leaves a box without normAutofit unmarked (spAutoFit, noAutofit, none)', () => {
    for (const fit of ['<a:spAutoFit/>', '<a:noAutofit/>', ''])
      expect(one(fit).style.fitHold, fit || 'none').toBeUndefined();
  });

  it("never marks LibreOffice's policy (the harness's loCompat), which re-fits every box", () => {
    const t = one(SCALED, { loCompat: true });
    expect(t.style.autofit).toBe('shrink');
    expect(t.style.fitScale).toBeUndefined();
    expect(t.style.fitHold).toBeUndefined();
  });
});

describe('N4 switched off (fitHold: false)', () => {
  it('writes no mark', () => {
    expect(one(SCALED, { fitHold: false }).style.fitHold).toBeUndefined();
    expect(one('<a:normAutofit/>', { fitHold: false }).style.fitHold).toBeUndefined();
  });

  /** The emitted deck as stored JSON, each slide's conversion time left out. */
  const stored = (spec: DeckSpec, opts: EmitOptions) => {
    const out = JSON.parse(JSON.stringify(emitSlides(parseDeck(buildDeck(spec)), opts)));
    for (const s of out.slides) delete s.ms;
    return JSON.stringify(out);
  };
  const all: DeckSpec = {
    slides: [{ shapes: box(SCALED, 2) + box('<a:normAutofit/>', 3) + box('<a:spAutoFit/>', 4) }],
  };
  const hash = (s: string) => ({ sha256: createHash('sha256').update(s).digest('hex'), length: s.length });

  /** sha256 and length of `stored(all)` at 9430caa5 (before N4). */
  const BEFORE = { sha256: '27bbdacf407a1b19166f61a83aee33dd58dc7f20cc42ed50661d52df9453c1a9', length: 2391 };

  it('stores exactly the output of before N4', () => {
    // The later switches of text boxes off too.
    expect(hash(stored(all, { fitHold: false, fontAscent: false, gapOfLine: false }))).toEqual(BEFORE);
  });

  it('on (the default), the stored output differs', () => {
    expect(stored(all, {})).not.toBe(stored(all, { fitHold: false }));
  });
});
