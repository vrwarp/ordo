import { afterEach, describe, expect, it } from 'vitest';
import { type BakeEnv, type BakeFailure, bakeSlide } from './bake.ts';
import { slideOf, square, textBox } from './frame.test-util.ts';
import { FontResolver, installFontEnv, LEGACY_FONT_ENV } from './text/fonts.ts';
import { PLAIN_PAINTER, registerGlyphPainter } from './text/paint.ts';
import { registerGlyphPainterLoader } from './text/painterLoaders.ts';
import { registerWordArtLoader } from './text/warpLoader.ts';

/*
 * B3 WordArt, the bake's stale-picture guard (spec-b3-wordart §5 risk (b)): a slide holding a warped text is never
 * baked flat. The bake loads the warp painter with the other drawers (`loadShapeDrawers`); when it cannot (a failed
 * chunk), the bake refuses the slide ('profile') and stores no picture under its key. With WordArt off (no loader,
 * `registerWordArtLoader(false)`) a warp draws flat everywhere, so the bake goes on. The switch is injected.
 */

const offs: (() => void)[] = [];
afterEach(() => {
  for (const off of offs.splice(0)) off();
  installFontEnv(LEGACY_FONT_ENV);
});

function stubEnv(): BakeEnv {
  const blank = { family: '"o-blank-00000000"', ready: true, loaded: Promise.resolve(true) };
  const fonts = new FontResolver(undefined, { profile: 'bake', blank: { family: blank.family } });
  installFontEnv(fonts);
  return { fonts, coverage: {} as never, blank, ready: async () => true, dispose: () => undefined };
}
const pictures = { acquire: async () => ({ lookup: () => undefined, release: () => undefined }) };
const warped = () => slideOf([square(0), { ...textBox('w', 'Rejoice'), warp: { preset: 'textArchUp' } }]);
const reasonOf = (r: Awaited<ReturnType<typeof bakeSlide>>) => (r.ok ? 'ok' : (r as BakeFailure).reason);

describe('a warped text and the bake', () => {
  it('refuses the slide when the warp painter cannot be loaded', async () => {
    offs.push(
      registerGlyphPainterLoader('warp', async () => {
        throw new Error('stale chunk');
      }),
    );
    const r = await bakeSlide(warped(), { env: stubEnv(), pictures });
    expect(reasonOf(r)).toBe('profile');
    expect((r as BakeFailure).detail).toMatch(/warp/);
  });

  it('goes on once the painter is loaded (to the first thing that needs a canvas in node)', async () => {
    offs.push(
      registerGlyphPainterLoader('warp', async () => {
        offs.push(registerGlyphPainter('warp', (o) => !!o.warp, PLAIN_PAINTER));
      }),
    );
    expect(reasonOf(await bakeSlide(warped(), { env: stubEnv(), pictures }))).toBe('canvas');
  });

  it('with WordArt off there is no loader and the warp draws flat: the bake goes on', async () => {
    offs.push(registerWordArtLoader(false));
    expect(reasonOf(await bakeSlide(warped(), { env: stubEnv(), pictures }))).toBe('canvas');
  });

  it('with WordArt on the loader is the painter module', async () => {
    offs.push(registerWordArtLoader(true));
    expect(reasonOf(await bakeSlide(warped(), { env: stubEnv(), pictures }))).toBe('canvas');
  });
});
