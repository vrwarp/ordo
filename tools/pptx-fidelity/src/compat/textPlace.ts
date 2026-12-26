import { compatRule, shapeText } from './rule.ts';

/**
 * Every text box: LibreOffice's font-independent spacing puts a baseline a whole size below the line's top, and takes
 * a percentage gap between paragraphs from the size. PowerPoint and ordo (`FONT_ASCENT_ON`, `GAP_OF_LINE_ON`) share the
 * line by the font's own ascent and descent, and take the gap from the line.
 */
export const textPlace = compatRule({
  key: 'textPlace',
  text: "a text box's baselines a whole size below the line's top, percentage gaps of the size (LibreOffice's spacing)",
  hits(e) {
    return shapeText(e) !== undefined;
  },
});
