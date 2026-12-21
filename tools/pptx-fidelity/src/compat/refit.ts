import { STORED_FIT_HOLD_ON } from '@ordo/domain/pptxWeb016.ts';
import { compatRule, shapeText } from './rule.ts';

/**
 * LibreOffice ignores PowerPoint's stored `normAutofit` scale and fits the text again from full size; ordo
 * keeps the stored scale while the text fits at it, where the box is drawn with the face PowerPoint fitted it
 * with or a metric clone (design/27 §6 step 10). 0.16.0 N4 (`STORED_FIT_HOLD_ON`): ordo draws an imported box at its
 * stored scale, else at full size, even when the text overflows there, so every box with its own `normAutofit` is
 * drawn otherwise than LibreOffice's, a stored scale or not. A box drawn with a stand-in (Aptos with Inter here) is
 * fitted again in both drawings while `FIT_HOLD_SUBSTITUTES_ON` is off (0.16.0's default, owner answer "Turn it
 * off"); on (owner answer "Keep stored scale"), it keeps the stored scale on the stand-in too.
 */
export const refit = compatRule({
  key: 'refit',
  text: 'the stored autofit scale ignored: text fitted again from full size',
  hits(e) {
    const a = shapeText(e)?.autofit;
    return a?.kind === 'shrink' && !!a.own && (STORED_FIT_HOLD_ON || a.fontScale < 1 || a.lnSpcReduction > 0);
  },
});
