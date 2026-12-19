import { DEFAULT_LYRIC_STYLE, type TextObject, type TextWarpPreset } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { clearWarpMemo } from '../geom/textwarp.ts';
import { traceCtx, traceDigest } from '../trace.test-util.ts';
import { LEGACY_FONT_ENV } from './fonts.ts';
import { paintRich } from './paint.ts';
import { clampTextObject, layoutRich } from './rich.ts';
import { testMeasurer } from './test-util.ts';
import { WARP_PAINTER } from './warp.ts';

/*
 * The warp painter's calls pinned (track H, H1-2): WARP_CASES drawn through WARP_PAINTER on a recording context
 * (every call and state set, numbers to 1e-9), digested as recorded at 2dfdd8f (0.14.0) BEFORE the warp code was
 * split into self-contained core modules for one shared chunk. Same calls, same pixels: the digests stay.
 */

const BOX = { x: 200, y: 100, w: 1200, h: 450, rotation: 0 };
function obj(text: string, preset: TextWarpPreset, extra: Partial<TextObject> = {}, box = BOX): TextObject {
  return clampTextObject({
    id: 't',
    type: 'text',
    box,
    text,
    style: { ...DEFAULT_LYRIC_STYLE, fontFamily: 'Golden', fontSizePx: 120 },
    opacity: 1,
    warp: { preset },
    ...extra,
  });
}

const WARP_CASES: readonly [name: string, o: TextObject, scale: number, digest: string][] = [
  [
    'affine (Plain), two lines',
    obj('Amazing grace\nhow sweet', 'textPlain'),
    1,
    'b8ba3867e3feba6c:107:false',
  ],
  ['path (Arch Up)', obj('Rejoice', 'textArchUp'), 2, 'b2bd80b27fd71c5e:116:true'],
  ['envelope (Triangle)', obj('HHHHHH', 'textTriangle'), 1, 'da66d146448d555b:3080:true'],
  [
    'envelope (Wave 2) with an adjust value',
    obj('Warm', 'textWave2', { warp: { preset: 'textWave2', adj: [['adj1', 9000]] } }),
    1,
    'b77e32b81b4fc90f:776:true',
  ],
  ['multi-line Button', obj('Grace\nand\npeace', 'textButton'), 1, 'ce9322aae859938c:206:true'],
  [
    '2,000-grapheme clamp (Wave 1)',
    obj('Alleluia '.repeat(400), 'textWave1', {}, { ...BOX, w: 1800, h: 1000 }),
    1,
    '5289756d41f1dc41:23304:true',
  ],
];

function draw(o: TextObject, scale: number): string {
  clearWarpMemo();
  const ctx = traceCtx(3840, 2160);
  const l = layoutRich(testMeasurer(), o, LEGACY_FONT_ENV);
  WARP_PAINTER.warm?.(o);
  paintRich(ctx, o, l, scale, LEGACY_FONT_ENV, { painter: WARP_PAINTER });
  const pictured = WARP_PAINTER.pictured?.(WARP_PAINTER.plan!(o, l));
  return `${traceDigest(ctx.trace)}:${ctx.trace.length}:${pictured}`;
}

describe('the warp painter’s calls, pinned', () => {
  for (const [name, o, scale, digest] of WARP_CASES)
    it(`${name}: the call log equals the one recorded at 0.14.0`, () => {
      expect(draw(o, scale)).toBe(digest);
    });
});
