import { DEFAULT_FONT } from '@ordo/domain';
import { afterEach, describe, expect, it } from 'vitest';
import { currentFontEnv, FontResolver, installFontEnv, LEGACY_FONT_ENV, withFontScope } from './fonts.ts';
import type { FaceRequest } from './types.ts';

/*
 * B3 embedded fonts: a deck's embedded face (`FontFile.scope` = its presentation) draws only that presentation's
 * text, ahead of the library face of the same family (per glyph: a character the subset lacks falls through to the
 * library face), in the live and the bake profile alike. A drawer wraps a slide's synchronous measure and draw in
 * `withFontScope`.
 */

const req = (family: string, over: Partial<FaceRequest> = {}): FaceRequest => ({
  family,
  fallbacks: [],
  weight: 400,
  italic: false,
  smallCaps: false,
  sizePx: 40,
  script: '',
  ...over,
});
const families = (font: string) => font.replace(/^.*?\d+(?:\.\d+)?px /, '');

function resolver(options?: ConstructorParameters<typeof FontResolver>[1]): FontResolver {
  const r = new FontResolver(undefined, options);
  r.loaded({ family: 'Montserrat', internal: 'oLIBRARY1' });
  r.loaded({ family: 'Montserrat', internal: 'oEMBEDP1', scope: 'P' });
  r.loaded({ family: 'Deck Only', internal: 'oDECKONLY', scope: 'P' });
  r.loaded({ family: DEFAULT_FONT, internal: 'oDEFAULT1' });
  return r;
}

afterEach(() => installFontEnv(LEGACY_FONT_ENV));

describe('FontResolver.scoped (B3 embedded fonts)', () => {
  it('puts the scoped face first, then exactly what font() builds; other scopes and font() never see it', () => {
    const r = resolver();
    const lib = r.font(req('Montserrat'));
    expect(families(lib)).toMatch(/^"oLIBRARY1"/);
    expect(lib).not.toContain('oEMBEDP1');
    const p = r.scoped('P').font(req('Montserrat'));
    expect(families(p)).toBe(`"oEMBEDP1", ${families(lib)}`);
    expect(r.scoped('Q').font(req('Montserrat'))).toBe(lib);
    // A family only the deck has: its face, then today's string for the family.
    expect(families(r.scoped('P').font(req('Deck Only')))).toBe(
      `"oDECKONLY", ${families(r.font(req('Deck Only')))}`,
    );
    expect(r.font(req('Deck Only'))).not.toContain('oDECKONLY');
  });

  it('the bake profile: scoped face first, then the bake string; the report counts it as own', () => {
    const r = resolver({ profile: 'bake', blank: { family: '"o-blank"' } });
    const lib = r.font(req('Montserrat'));
    r.bakeReset();
    const p = r.scoped('P').font(req('Deck Only'));
    expect(families(p)).toBe('"oDECKONLY", "oDEFAULT1", "o-blank"');
    expect(r.bakeReport().standIns.has('deck only')).toBe(false);
    expect(families(r.scoped('P').font(req('Montserrat')))).toBe(`"oEMBEDP1", ${families(lib)}`);
  });

  it('is one stable object per scope sharing the resolver generation; scoped("") is the resolver', () => {
    const r = resolver();
    expect(r.scoped('')).toBe(r);
    const p = r.scoped('P');
    expect(r.scoped('P')).toBe(p);
    expect(p.generation).toBe(r.generation);
    r.loaded({ family: 'Late', internal: 'oLATE' });
    expect(p.generation).toBe(r.generation);
    expect(p.metricMatch?.('Deck Only', [])).toBe(true);
    expect(r.metricMatch('Deck Only', [])).toBe(false);
  });
});

describe('withFontScope', () => {
  it('installs the scoped view for the synchronous call only, and restores it on throw', () => {
    const r = resolver();
    installFontEnv(r);
    const seen = withFontScope('P', () => currentFontEnv());
    expect(seen).toBe(r.scoped('P'));
    expect(currentFontEnv()).toBe(r);
    expect(() =>
      withFontScope('P', () => {
        throw new Error('boom');
      }),
    ).toThrow('boom');
    expect(currentFontEnv()).toBe(r);
  });

  it('no scope, or an environment that is not a resolver: the call runs as it is', () => {
    const r = resolver();
    installFontEnv(r);
    expect(withFontScope(undefined, () => currentFontEnv())).toBe(r);
    expect(withFontScope('', () => currentFontEnv())).toBe(r);
    installFontEnv(LEGACY_FONT_ENV);
    expect(withFontScope('P', () => currentFontEnv())).toBe(LEGACY_FONT_ENV);
  });

  it('refuses a function that returns a promise (an async gap would leak the scope)', () => {
    installFontEnv(resolver());
    expect(() => withFontScope('P', () => Promise.resolve(1))).toThrow(/synchronous/);
  });
});
