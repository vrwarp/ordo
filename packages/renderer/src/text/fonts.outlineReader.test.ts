import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { FaceRequest } from './types.ts';
import { type FaceLike, type FontFile, FontResolver } from './fonts.ts';

/*
 * Deepen 1 (H): the TrueType outline reader (`sfnt/glyf.ts`, C3 X2b) is warp code. The resolver no longer loads it
 * itself (that put assets/glyf-*.js in every build with a resolver, the phone's thumbnail worker and its precache
 * included): the warp painter's glue (`warp.ts`, loaded only where the painter is registered) installs it. With no
 * reader installed a font has no outlines, its file is not read again for them, and a warped text draws in slices
 * (0.14.0's painter); once the glue is imported the same resolver reads them.
 */
const SANS = readFileSync('/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf');
const H = 'H'.codePointAt(0)!;
const req: FaceRequest = {
  family: 'Golden',
  fallbacks: [],
  weight: 400,
  italic: false,
  smallCaps: false,
  sizePx: 100,
  script: '',
};
const file: FontFile = { family: 'Golden', weight: 400, style: 'normal', hash: 'sans' };

function resolver() {
  const reads: string[] = [];
  const r = new FontResolver({
    set: { add: () => undefined, delete: () => undefined },
    async data(f: FontFile) {
      reads.push(f.hash);
      const out = new Uint8Array(SANS.length);
      out.set(SANS);
      return out.buffer;
    },
    face: (): FaceLike => ({ load: () => Promise.resolve() }),
  });
  return { r, reads };
}

describe('the glyph outline reader comes with the warp painter (deepen 1, H)', () => {
  it('none installed (no warp painter in this build): no outlines, the file not read for them, settled', async () => {
    const { r, reads } = resolver();
    await r.sync([file]);
    const before = reads.length;
    const font = r.font(req);
    await r.outlines(font);
    expect(r.outlinesSettled(font)).toBe(true);
    expect(r.outlineFor(font, H)).toBeUndefined();
    expect(reads.length).toBe(before);
  });

  it('the warp painter’s glue installs it: a resolver then reads the outlines', async () => {
    await import('./warp.ts');
    const { r } = resolver();
    await r.sync([file]);
    const font = r.font(req);
    await r.outlines(font);
    expect(r.outlinesSettled(font)).toBe(true);
    expect(r.outlineFor(font, H)?.face.upm).toBe(2048);
  });
});
