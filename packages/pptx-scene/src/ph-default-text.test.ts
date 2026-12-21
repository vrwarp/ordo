/**
 * 0.16.0 N3 (pptweb findings): the presentation's `p:defaultTextStyle` is the list style of text that is not in a
 * placeholder. A placeholder's paragraph chain stops at the master's titleStyle, bodyStyle or otherStyle, then the
 * theme's defaults (`text.ts` `runStyle`: 18 pt, the major or minor font, tx1), as PowerPoint and LibreOffice draw
 * general#98, whose defaultTextStyle sets italics on every level. Text boxes and table cells keep it. Off
 * (`ParseOptions.placeholderNoDefaultText: false`): 0.15.0, placeholders read it after the master's style too.
 */
import { describe, expect, it } from 'vitest';
import { type ParseOptions, parseDeck } from './index.ts';
import type { ShapeElement, TextBody } from './ir.ts';
import { body, buildDeck, type DeckSpec, para, run, sp, themeXml } from './test-util.ts';

/** general#98's shape: every level of defaultTextStyle italic (and a size, a face and a left margin of its own). */
const DTS = [1, 2, 3]
  .map(
    (l) =>
      `<a:lvl${l}pPr marL="${l * 100_000}"><a:defRPr sz="${3000 + l * 100}" i="1"><a:latin typeface="Courier New"/></a:defRPr></a:lvl${l}pPr>`,
  )
  .join('');

/** A master whose text styles set sizes but no italics, no face and no margins. */
const STYLES =
  '<p:titleStyle><a:lvl1pPr><a:defRPr sz="4400"/></a:lvl1pPr></p:titleStyle>' +
  '<p:bodyStyle><a:lvl1pPr><a:defRPr sz="2800"/></a:lvl1pPr><a:lvl2pPr><a:defRPr sz="2400"/></a:lvl2pPr></p:bodyStyle>' +
  '<p:otherStyle><a:defPPr><a:defRPr/></a:defPPr></p:otherStyle>';

const MASTER =
  sp({ id: 2, ph: 'type="title"', x: 0, y: 0, cx: 9_000_000, cy: 1_000_000, txBody: body(para('')) }) +
  sp({
    id: 3,
    ph: 'type="body" idx="1"',
    x: 0,
    y: 1_200_000,
    cx: 9_000_000,
    cy: 4_000_000,
    txBody: body(para('')),
  });

function deck(shapes: string, txStyles = STYLES): DeckSpec {
  return {
    theme: themeXml({ major: 'Major Face', minor: 'Minor Face' }),
    master: { shapes: MASTER, txStyles },
    defaultTextStyle: DTS,
    slides: [{ shapes }],
  };
}

const BODY = sp({
  id: 3,
  ph: 'idx="1"',
  txBody: body(para(run('level one')) + para(run('level two'), 'lvl="1"')),
});
const TITLE = sp({ id: 2, ph: 'type="title"', txBody: body(para(run('title'))) });
const TEXT_BOX = sp({
  id: 4,
  x: 0,
  y: 5_500_000,
  cx: 9_000_000,
  cy: 900_000,
  txBox: true,
  txBody: body(para(run('box one')) + para(run('box two'), 'lvl="1"')),
});

function texts(spec: DeckSpec, opts: ParseOptions = {}): TextBody[] {
  const s = parseDeck(buildDeck(spec), opts).slides[0]!;
  expect(s.error).toBeUndefined();
  return (s.elements as ShapeElement[]).map((e) => e.text!);
}

describe("N3: defaultTextStyle is not a placeholder's", () => {
  it('a body placeholder draws upright at the master bodyStyle sizes (switch on, the default)', () => {
    const [b] = texts(deck(BODY));
    const [one, two] = b!.paras;
    expect(one!.runs[0]!.style).toMatchObject({ italic: false, sizePt: 28, latin: 'Minor Face' });
    expect(two!.runs[0]!.style).toMatchObject({ italic: false, sizePt: 24, latin: 'Minor Face' });
    expect(two!.marL ?? 0).toBe(0);
  });

  it('a title reads titleStyle and then the theme: upright, the major font', () => {
    const [t] = texts(deck(TITLE));
    expect(t!.paras[0]!.runs[0]!.style).toMatchObject({ italic: false, sizePt: 44, latin: 'Major Face' });
  });

  it('when the master sets no size, a placeholder falls back to 18 pt (not defaultTextStyle)', () => {
    const [b] = texts(deck(BODY, '<p:titleStyle/><p:bodyStyle/><p:otherStyle/>'));
    expect(b!.paras[0]!.runs[0]!.style).toMatchObject({ italic: false, sizePt: 18, latin: 'Minor Face' });
  });

  it('a text box keeps defaultTextStyle, both ways', () => {
    for (const placeholderNoDefaultText of [true, false]) {
      const [box] = texts(deck(TEXT_BOX), { placeholderNoDefaultText });
      expect(box!.paras[0]!.runs[0]!.style).toMatchObject({ italic: true, sizePt: 31, latin: 'Courier New' });
      expect(box!.paras[1]!.runs[0]!.style).toMatchObject({ italic: true, sizePt: 32 });
    }
  });

  it('switch off: 0.15.0, placeholders read defaultTextStyle after the master style', () => {
    const [b] = texts(deck(BODY), { placeholderNoDefaultText: false });
    expect(b!.paras[0]!.runs[0]!.style).toMatchObject({ italic: true, sizePt: 28, latin: 'Courier New' });
    expect(b!.paras[1]!.runs[0]!.style).toMatchObject({ italic: true, sizePt: 24 });
    const [t] = texts(deck(TITLE), { placeholderNoDefaultText: false });
    expect(t!.paras[0]!.runs[0]!.style).toMatchObject({ italic: true, sizePt: 44 });
  });

  it('an explicit true is the default', () => {
    expect(texts(deck(BODY + TITLE + TEXT_BOX), { placeholderNoDefaultText: true })).toEqual(
      texts(deck(BODY + TITLE + TEXT_BOX)),
    );
  });
});
