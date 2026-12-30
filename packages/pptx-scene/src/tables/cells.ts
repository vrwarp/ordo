import type { ElementBase, TextBody } from '../ir.ts';
import type { SlideCtx } from '../context.ts';
import { child, type XNode } from '../xml.ts';
import { el } from './styles.ts';
import { readTextBody } from '../text.ts';
import { CELL_MARGINS, emu } from './units.ts';

/*
 * The text of a cell.
 */

const ANCHOR: Readonly<Record<string, TextBody['anchor']>> = Object.assign(Object.create(null), {
  t: 'top',
  ctr: 'middle',
  b: 'bottom',
  just: 'top',
  dist: 'top',
});

/** A cell's text body: the text chain with the style's text, the cell's margins and anchor, shrinking. */
export function cellText(
  ctx: SlideCtx,
  base: ElementBase,
  tc: XNode | undefined,
  tcPr: XNode | undefined,
  styled: XNode | undefined,
  rtl = false,
): TextBody {
  const own = child(tc, 'a:txBody');
  // The cell's body as a shape's, so the text chain reads its list style and paragraphs; as a cell's
  // (`Chain.cell`), the master's otherStyle before the presentation's defaultTextStyle, as LibreOffice reads it.
  const txBody = el('p:txBody', {}, own?.children.length ? own.children : [el('a:p', {})]);
  const body = readTextBody(ctx, { own: el('p:sp', {}, [txBody]), from: base.from, cell: true }, styled) ?? {
    paras: [],
    insets: { ...CELL_MARGINS },
    anchor: 'top',
    wrap: true,
    autofit: { kind: 'none' },
  };
  if (rtl) {
    // A right-to-left table (`a:tblPr rtl="1"`): its paragraphs run right to left, and one that sets no
    // alignment of its own starts at the right, as LibreOffice and PowerPoint draw it.
    const ps = (own?.children ?? []).filter((n) => n.name === 'a:p');
    body.paras.forEach((p, i) => {
      p.rtl = true;
      if (child(ps[i], 'a:pPr')?.attrs.algn === undefined && p.align === 'left') p.align = 'right';
    });
  }
  return {
    paras: body.paras,
    insets: {
      l: emu(tcPr?.attrs.marL, CELL_MARGINS.l),
      t: emu(tcPr?.attrs.marT, CELL_MARGINS.t),
      r: emu(tcPr?.attrs.marR, CELL_MARGINS.r),
      b: emu(tcPr?.attrs.marB, CELL_MARGINS.b),
    },
    anchor: ANCHOR[tcPr?.attrs.anchor ?? 't'] ?? 'top',
    wrap: true,
    autofit: { kind: 'shrink', fontScale: 1, lnSpcReduction: 0, own: true },
  };
}
