/**
 * 0.16.0 pptweb findings N1 and N3, both switches off: the stored output of a deck that exercises both (a slide title
 * with only a p:style under a master title with noFill, a body placeholder whose layout carries the style, a
 * defaultTextStyle in italics and a text box) is byte for byte what 0.15.0's converter stored (recorded at 9dbe5fef,
 * the per-slide timing `ms` aside). On, it differs where the fixes say.
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { emitSlides, type ParseOptions, parseDeck } from './index.ts';
import { body, buildDeck, type DeckSpec, para, run, scheme, sp } from './test-util.ts';

const STYLE =
  `<p:style><a:lnRef idx="3">${scheme('lt1')}</a:lnRef><a:fillRef idx="1">${scheme('accent1')}</a:fillRef>` +
  `<a:effectRef idx="2">${scheme('accent1')}</a:effectRef><a:fontRef idx="minor">${scheme('lt1')}</a:fontRef></p:style>`;
const spec: DeckSpec = {
  master: {
    txStyles:
      '<p:titleStyle><a:lvl1pPr><a:defRPr sz="4400"/></a:lvl1pPr></p:titleStyle>' +
      '<p:bodyStyle><a:lvl1pPr><a:defRPr sz="2800"/></a:lvl1pPr><a:lvl2pPr><a:defRPr sz="2400"/></a:lvl2pPr></p:bodyStyle>' +
      '<p:otherStyle><a:defPPr><a:defRPr/></a:defPPr></p:otherStyle>',
    shapes:
      sp({
        id: 2,
        ph: 'type="title"',
        x: 457_200,
        y: 274_638,
        cx: 8_229_600,
        cy: 1_143_000,
        fill: '<a:noFill/>',
        ln: '<a:ln><a:noFill/></a:ln>',
        txBody: body(para('')),
      }) +
      sp({
        id: 3,
        ph: 'type="body" idx="1"',
        x: 457_200,
        y: 1_600_200,
        cx: 8_229_600,
        cy: 4_525_963,
        fill: '<a:noFill/>',
        txBody: body(para('')),
      }),
  },
  layouts: [{ shapes: sp({ id: 3, ph: 'type="body" idx="1"', style: STYLE, txBody: body(para('')) }) }],
  defaultTextStyle:
    '<a:lvl1pPr marL="100000"><a:defRPr sz="3100" i="1"/></a:lvl1pPr><a:lvl2pPr marL="200000"><a:defRPr sz="3200" i="1"/></a:lvl2pPr>',
  slides: [
    {
      shapes:
        sp({ id: 2, ph: 'type="title"', style: STYLE, txBody: body(para(run('Title'))) }) +
        sp({ id: 3, ph: 'idx="1"', txBody: body(para(run('one')) + para(run('two'), 'lvl="1"')) }) +
        sp({
          id: 4,
          x: 457_200,
          y: 6_000_000,
          cx: 8_229_600,
          cy: 600_000,
          txBox: true,
          txBody: body(para(run('box'))),
        }),
    },
  ],
};

/** The emitted deck as stored JSON, each slide's conversion time left out. */
function stored(opts: ParseOptions): string {
  const out = JSON.parse(
    JSON.stringify(emitSlides(parseDeck(buildDeck(spec), opts), { fontAscent: false, gapOfLine: false })),
  );
  for (const s of out.slides) delete s.ms;
  return JSON.stringify(out);
}

/** sha256 and length of `stored` at 9dbe5fef (before N1 and N3). */
const BEFORE = { sha256: '9cd6428dd39ddd2a2961614a31573aab396212470c75302392e4d55ad94623b2', length: 2862 };

describe('pptweb N1 and N3 switched off', () => {
  it("stores exactly 0.15.0's output", () => {
    const s = stored({ ownStyleFirst: false, placeholderNoDefaultText: false });
    expect({ sha256: createHash('sha256').update(s).digest('hex'), length: s.length }).toEqual(BEFORE);
  });

  it('on (the default), the title draws its box and the placeholders are upright; the text box stays italic', () => {
    const out = JSON.parse(stored({}));
    const objects = out.slides[0].slide.objects as {
      type: string;
      text?: string;
      style?: { fontStyle?: string };
    }[];
    expect(stored({})).not.toBe(stored({ ownStyleFirst: false, placeholderNoDefaultText: false }));
    const text = (t: string) => objects.find((o) => o.type === 'text' && o.text === t)!;
    expect(text('Title').style?.fontStyle).not.toBe('italic');
    expect(text('one\ntwo').style?.fontStyle).not.toBe('italic');
    expect(text('box').style?.fontStyle).toBe('italic');
    // Each switch alone changes the stored output.
    expect(stored({ placeholderNoDefaultText: false })).not.toBe(
      stored({ ownStyleFirst: false, placeholderNoDefaultText: false }),
    );
    expect(stored({ ownStyleFirst: false })).not.toBe(
      stored({ ownStyleFirst: false, placeholderNoDefaultText: false }),
    );
  });
});
