/**
 * 0.16.0 N5 (pptweb findings): a run whose symbol face (its `a:sym` typeface, else its Latin one) is a symbol font
 * (Symbol, Wingdings, Webdings, ...) has its private-use characters U+F020-U+F0FF mapped to Unicode through the symbol
 * table, as bullets are, so the output font draws them: general#97/7 shows `U+F0DE` with `a:sym` Symbol, which
 * PowerPoint draws as a double arrow and native drew as a box. A Symbol bullet's double arrows (0xDB-0xDF) are mapped
 * too. Off (`ParseOptions.symbolRuns: false`): 0.15.0, the characters stay as they are. Synthetic decks only.
 */
import { createHash } from 'node:crypto';
import { Slide, type TextObject } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { emitSlides, type ParseOptions, parseDeck } from './index.ts';
import { body, buildDeck, type DeckSpec, para, run, sp } from './test-util.ts';

const IN = 914_400;

const box = (txBody: string, id = 2) => sp({ id, x: IN, y: IN, cx: 6 * IN, cy: 3 * IN, txBody });
const deck = (txBody: string): DeckSpec => ({ slides: [{ shapes: box(txBody) }] });

function text(spec: DeckSpec, opts: ParseOptions = {}): TextObject {
  const out = emitSlides(parseDeck(buildDeck(spec), opts));
  for (const s of out.slides) expect(Slide.parse(s.slide)).toEqual(s.slide);
  return out.slides[0]!.slide.objects.find((o): o is TextObject => o.type === 'text')!;
}

/** The families the runs covering `[start, end)` name, and the box's. */
function familiesAt(t: TextObject, start: number, end: number): string[] {
  const out = new Set<string>();
  for (let i = start; i < end; i++) {
    const r = t.runs?.find((x) => x.start <= i && i < x.end);
    out.add(r?.fontFamily ?? t.style.fontFamily);
  }
  return [...out];
}

const SYM = '<a:sym typeface="Symbol" pitchFamily="18" charset="2"/>';
const latin = (face: string) => `<a:latin typeface="${face}" pitchFamily="2" charset="2"/>`;

/** A paragraph with a character bullet in `font`. */
const bulletPara = (font: string, ch: string, words: string) =>
  `<a:p><a:pPr marL="342900" indent="-342900"><a:buFont typeface="${font}"/><a:buChar char="${ch}"/></a:pPr>${run(words)}</a:p>`;

describe('N5: symbol-font characters in runs (switch on, the default)', () => {
  it("maps a run's U+F0DE with a:sym Symbol to the double arrow, drawn in the run's Latin face", () => {
    const t = text(
      deck(
        body(para(run('Law ', 'sz="2400"') + run('\u{f0de}', 'sz="2400"', SYM) + run(' grace', 'sz="2400"'))),
      ),
    );
    expect(t.text).toBe('Law \u{21d2} grace');
    expect(familiesAt(t, 4, 5)).not.toContain('Symbol');
  });

  it('maps the five Symbol double arrows 0xDB-0xDF', () => {
    const t = text(deck(body(para(run('\u{f0db}\u{f0dc}\u{f0dd}\u{f0de}\u{f0df}', '', SYM)))));
    expect(t.text).toBe('\u{21d4}\u{21d0}\u{21d1}\u{21d2}\u{21d3}');
  });

  it('maps a run whose Latin face is a symbol font, and draws the mapped characters in another face', () => {
    const t = text(
      deck(
        body(
          para(
            run('see ', 'sz="2400"') +
              run('\u{f061}\u{f0ae}', 'sz="2400"', latin('Symbol')) +
              run(' done', 'sz="2400"', latin('Wingdings')) +
              run('\u{f0fc}', 'sz="2400"', latin('Wingdings')),
          ),
        ),
      ),
    );
    expect(t.text).toBe('see \u{3b1}\u{2192} done\u{2713}');
    expect(familiesAt(t, 4, 6)).not.toContain('Symbol');
    expect(familiesAt(t, 11, 12)).not.toContain('Wingdings');
  });

  it('keeps a code the table does not know, a character outside U+F020-U+F0FF, and a run in a text face', () => {
    const t = text(
      deck(
        body(
          para(
            run('\u{f0ad}', '', latin('Wingdings 3')) +
              run('\u{f075}', '', latin('Monotype Sorts')) +
              run('ab', '', SYM) +
              run('\u{f0de}', '', latin('Calibri')),
          ),
        ),
      ),
    );
    expect(t.text).toBe('\u{f0ad}\u{f075}ab\u{f0de}');
  });

  it('maps the same characters in a field', () => {
    const fld = `<a:fld id="{00000000-0000-0000-0000-000000000001}" type="slidenum"><a:rPr lang="en-US">${SYM}</a:rPr><a:t>\u{f0de}</a:t></a:fld>`;
    const t = text(deck(body(`<a:p>${run('x ')}${fld}</a:p>`)));
    expect(t.text).toBe('x \u{21d2}');
  });

  it('maps a Symbol bullet U+F0DE to the double arrow', () => {
    const t = text(deck(body(bulletPara('Symbol', '\u{f0de}', 'therefore'))));
    expect(t.paras?.[0]?.bullet).toEqual({ char: '\u{21d2}' });
  });
});

describe('N5 switched off (symbolRuns: false)', () => {
  it('keeps the characters as 0.15.0 did', () => {
    const t = text(deck(body(para(run('\u{f0de}', '', SYM) + run('\u{f061}', '', latin('Symbol'))))), {
      symbolRuns: false,
    });
    expect(t.text).toBe('\u{f0de}\u{f061}');
    const b = text(deck(body(bulletPara('Symbol', '\u{f0de}', 'therefore'))), { symbolRuns: false });
    expect(b.paras?.[0]?.bullet).toEqual({ char: '\u{2022}' });
  });

  /** The emitted deck as stored JSON, each slide's conversion time left out. */
  const stored = (spec: DeckSpec, opts: ParseOptions) => {
    const out = JSON.parse(
      JSON.stringify(emitSlides(parseDeck(buildDeck(spec), opts), { fontAscent: false, gapOfLine: false })),
    );
    for (const s of out.slides) delete s.ms;
    return JSON.stringify(out);
  };
  const all: DeckSpec = {
    slides: [
      {
        shapes: box(
          body(
            para(run('Law ') + run('\u{f0de}', '', SYM) + run('\u{f061}\u{f0ae}', '', latin('Symbol'))) +
              para(run('\u{f0fc}', '', latin('Wingdings'))) +
              bulletPara('Symbol', '\u{f0de}', 'therefore'),
          ),
        ),
      },
    ],
  };
  const hash = (s: string) => ({ sha256: createHash('sha256').update(s).digest('hex'), length: s.length });

  /** sha256 and length of `stored(all)` at 209092c0 (before N5). */
  const BEFORE = { sha256: 'f9207cea712159e63225e81bbbbd0d85a99441b933dc2f94db3f14bd4437d53f', length: 1399 };

  it("stores exactly 0.15.0's output", () => {
    expect(hash(stored(all, { symbolRuns: false }))).toEqual(BEFORE);
  });

  it('on (the default), the stored output differs', () => {
    expect(stored(all, {})).not.toBe(stored(all, { symbolRuns: false }));
  });
});
