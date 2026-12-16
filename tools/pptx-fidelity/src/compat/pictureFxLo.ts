import { compatRule } from './rule.ts';

/**
 * LibreOffice 24.2 draws neither a picture's reflection nor its inner shadow (B5 Part B; owner OQ6: scored by
 * `--lo-compat`, the plain difference reported as `policy`). The converter writes the picture without them under
 * `loCompat` (`emit.ts` `emitPicture`).
 */
export const pictureFxLo = compatRule({
  key: 'pictureFxLo',
  text: 'no picture reflection nor inner shadow (LibreOffice draws neither)',
  hits(e) {
    return e.kind === 'picture' && (e.reflection !== undefined || e.innerShadow !== undefined);
  },
});
