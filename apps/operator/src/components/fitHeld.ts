import type { TextStyle } from '@ordo/domain';
import { currentFontEnv } from '@ordo/renderer/text/fonts.ts';
import { clampTextObject, storedFitHolds } from '@ordo/renderer/text/rich.ts';
import type { FontEnv } from '@ordo/renderer/text/types.ts';
import { fitSwitches } from '@ordo/renderer/text/fitSwitches.ts';

/*
 * Shared by the Text box options (`TextStyleEditor`) and the editor's overflow note (`views/editor/textFit.ts`
 * `fitMessage`), so the two say the same about an unedited imported box (design/27 §11 "Unedited imported boxes").
 */

/**
 * Whether a shrink-to-fit box with `style` is drawn at the fit PowerPoint stored (its stored scale, else full size)
 * on this screen, as the drawers draw it: an unedited imported box (`fitHold`, 0.16.0 N4 on) whose mark holds with
 * the faces of `env` (rich.ts `storedFitHolds`). With `FIT_HOLD_SUBSTITUTES_ON` off (0.16.0, owner answer "Turn it
 * off") the mark holds only on the box's own face or a metric clone; on a stand-in the engine fits the box again from
 * full size, as an unmarked one.
 */
export function heldAtStoredFit(style: TextStyle, env: FontEnv = currentFontEnv()): boolean {
  if (style.autofit !== 'shrink' || style.fitHold !== true || !fitSwitches().fitHold) return false;
  // Only the style counts (family, fallbacks, mark, scale); clamped as the drawers clamp it.
  return storedFitHolds(
    clampTextObject({ id: '', type: 'text', text: '', box: STYLE_BOX, style, opacity: 1 }),
    env,
  );
}
const STYLE_BOX = { x: 0, y: 0, w: 1, h: 1, rotation: 0 };
