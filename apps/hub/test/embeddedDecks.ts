/**
 * Decks with embedded faces for the C4 (track B) tests: a text box and, optionally, a table whose cells wrap text in
 * an embedded family (so the face measures the row heights), the deck listing each face in `p:embeddedFontLst`.
 */
import type { EmbeddedFontSlot } from '@ordo/pptx-scene/deck.ts';
import type { PartSource } from '@ordo/pptx-scene/opc.ts';
import { body, buildDeck, para, run, sp, tableFrame, tc } from '@ordo/pptx-scene/test-util.ts';

const FONT_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/font';
const enc = new TextEncoder();
const dec = new TextDecoder();
const IN = 914_400;

export type DeckFace = { typeface: string; slot: EmbeddedFontSlot; part: string; bytes: Uint8Array };

/** Long enough to wrap in a 2-inch cell at 18 pt, in any face. */
export const CELL_TEXT = 'iiii mmmm iiii mmmm iiii mmmm iiii mmmm iiii mmmm iiii';

/**
 * One slide: a text box in `faces[0]`'s typeface and, with `table`, a 2×2 table whose cells wrap `CELL_TEXT` in that
 * family. Every face is listed (one `p:embeddedFont` per typeface, its slots) and its part stored as given.
 */
export function embeddedFontsDeck(faces: readonly DeckFace[], o: { table?: string } = {}): PartSource {
  const family = o.table ?? faces[0]?.typeface ?? 'Ordo Embedded Test';
  const cell = () => tc(CELL_TEXT, { rPr: 'sz="1800"', rPrChildren: `<a:latin typeface="${family}"/>` });
  const shapes =
    sp({
      id: 2,
      x: IN,
      y: IN / 2,
      cx: 8 * IN,
      cy: IN,
      txBox: true,
      txBody: body(para(run('Embedded', 'sz="4000"', `<a:latin typeface="${family}"/>`))),
    }) +
    (o.table
      ? tableFrame({
          id: 3,
          x: IN,
          y: 2 * IN,
          cols: [2 * IN, 2 * IN],
          rows: [
            { h: IN / 4, cells: [cell(), cell()] },
            { h: IN / 4, cells: [cell(), cell()] },
          ],
        })
      : '');
  const parts = buildDeck({ slides: [{ shapes }] });
  const byFace = new Map<string, { slot: EmbeddedFontSlot; rid: string }[]>();
  const rels: string[] = [];
  faces.forEach((f, i) => {
    const rid = `rId${900 + i}`;
    byFace.set(f.typeface, [...(byFace.get(f.typeface) ?? []), { slot: f.slot, rid }]);
    rels.push(`<Relationship Id="${rid}" Type="${FONT_REL}" Target="${f.part.replace(/^ppt\//, '')}"/>`);
    parts.set(f.part, f.bytes);
  });
  const list = [...byFace]
    .map(
      ([typeface, slots]) =>
        `<p:embeddedFont><p:font typeface="${typeface}"/>${slots.map((s) => `<p:${s.slot} r:id="${s.rid}"/>`).join('')}</p:embeddedFont>`,
    )
    .join('');
  const edit = (k: string, f: (s: string) => string) => parts.set(k, enc.encode(f(dec.decode(parts.get(k)))));
  edit('ppt/presentation.xml', (x) =>
    x.replace(/(<p:sldSz)/, `<p:embeddedFontLst>${list}</p:embeddedFontLst>$1`),
  );
  edit('ppt/_rels/presentation.xml.rels', (x) =>
    x.replace('</Relationships>', `${rels.join('')}</Relationships>`),
  );
  edit('[Content_Types].xml', (x) =>
    x.replace(
      '</Types>',
      '<Default Extension="fntdata" ContentType="application/x-fontdata"/><Default Extension="odttf" ContentType="application/vnd.openxmlformats-officedocument.obfuscatedfont"/></Types>',
    ),
  );
  return parts;
}
