import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_FONT, SCRIPT_FALLBACK_FONTS } from './defaults.ts';
import type { Font } from './schemas.ts';
import {
  ALREADY_CLOSEST,
  closestFor,
  drawnWithItself,
  FONT_MATCHES,
  fontRowKey,
  matchComplete,
  matchFor,
  matchIncluded,
  matchIsFont,
  matchNames,
  realFonts,
  standInNames,
  standInsFor,
  visibleFonts,
} from './standins.ts';

const row = (family: string, over: Partial<Font> = {}): Font => ({
  id: `${family}-${over.weight ?? 400}`,
  family,
  weight: 400,
  style: 'normal',
  file: { hash: 'h1', bytes: 1, mime: 'font/woff2', path: 'fonts/h1.woff2' },
  source: 'google',
  ...over,
});
const geom = row('Avenir', { standIn: { family: 'Geom', weight: 300 } });
const nunito = row('Avenir', { weight: 900, standIn: { family: 'Nunito Sans', weight: 800 } });

describe('the table of font matches', () => {
  it('is this one: a label that changes with the same face needs PRERENDER_VERSION raised (the picture key holds no labels)', () => {
    const flat = Object.entries(FONT_MATCHES).flatMap(([missing, faces]) =>
      faces.map(
        (f) =>
          `${missing} ${f.weight}${f.style ? ' italic' : ''} <- ${f.family} ${f.faceWeight}${f.scale ? ` x${f.scale}` : ''}`,
      ),
    );
    expect(flat).toEqual([
      'Avenir 400 <- Geom 300',
      'Avenir 900 <- Nunito Sans 800',
      'Futura 500 <- Jost 500',
      'Futura 700 <- Poppins 800',
      'Comic Sans MS 400 <- Comic Relief 400',
      'Comic Sans MS 700 <- Comic Relief 700',
      'Apple SD Gothic Neo 400 <- Asta Sans 400',
      'Apple SD Gothic Neo 700 <- Asta Sans 700',
      'Georgia 400 <- Gelasio 400',
      'Georgia 700 <- Gelasio 700',
      'Georgia 400 italic <- Gelasio 400 x1.02',
      'Georgia 700 italic <- Gelasio 700 x1.02',
      'Century Gothic 400 <- TeX Gyre Adventor 400',
      'Century Gothic 700 <- TeX Gyre Adventor 700',
      'TeX Gyre Adventor 400 <- TeX Gyre Adventor 400',
      'TeX Gyre Adventor 700 <- TeX Gyre Adventor 700',
      'Yu Gothic UI 400 <- Selawik 400',
      'Yu Gothic UI 700 <- Selawik 600',
      'Aptos 400 <- Geist 400 x0.94',
      'Aptos 700 <- Geist 700 x0.92',
      'Aptos 400 italic <- Geist 400 x0.94',
      'Aptos 700 italic <- Geist 700 x0.92',
      'Aptos Display 400 <- Source Sans 3 400 x0.96',
      'Aptos Display 700 <- Source Sans 3 700 x0.96',
      'Aptos Display 400 italic <- Source Sans 3 400 x0.96',
      'Aptos Display 700 italic <- Source Sans 3 700 x0.96',
      'Aptos ExtraBold 400 <- Hanken Grotesk 800',
      'Aptos ExtraBold 700 <- Hanken Grotesk 800',
      'Aptos ExtraBold 400 italic <- Hanken Grotesk 800',
      'Aptos ExtraBold 700 italic <- Hanken Grotesk 800',
      'Aptos Narrow 400 <- Roboto Condensed 400',
      'Aptos Narrow 700 <- Roboto Condensed 700',
      'Aptos Narrow 400 italic <- Roboto Condensed 400',
      'Aptos Narrow 700 italic <- Roboto Condensed 700',
      'Calibri Light 400 <- Carlito 400 x0.99',
      'Calibri Light 700 <- Carlito 400 x0.97',
      'Calibri Light 400 italic <- Carlito 400 x0.99',
      'Calibri Light 700 italic <- Carlito 400 x0.97',
      'Gill Sans MT 400 <- Quattrocento Sans 400 x0.94',
      'Gill Sans MT 700 <- Quattrocento Sans 700 x0.94',
      'Gill Sans MT 400 italic <- Quattrocento Sans 400 x0.94',
      'Gill Sans MT 700 italic <- Quattrocento Sans 700 x0.94',
      'Trebuchet MS 400 <- Ubuntu Sans 400',
      'Trebuchet MS 700 <- Ubuntu Sans 700',
      'Trebuchet MS 400 italic <- Ubuntu Sans 400 x1.04',
      'Trebuchet MS 700 italic <- Ubuntu Sans 700 x1.04',
      'Garamond 400 <- Crimson Text 400 x0.98',
      'Garamond 700 <- Crimson Text 700 x0.98',
      'Garamond 400 italic <- Crimson Text 400 x0.98',
      'Garamond 700 italic <- Crimson Text 700 x0.98',
      'Constantia 400 <- Vollkorn 400',
      'Constantia 700 <- Vollkorn 700',
      'Constantia 400 italic <- Vollkorn 400',
      'Constantia 700 italic <- Vollkorn 700',
      'Grandview Display 400 <- Funnel Sans 300 x0.98',
      'Grandview Display 700 <- Funnel Sans 300 x0.98',
      'Grandview Display 400 italic <- Funnel Sans 300 x0.98',
      'Grandview Display 700 italic <- Funnel Sans 300 x0.98',
      'Amasis MT Pro Black 400 <- Alfa Slab One 400 x0.96',
      'Amasis MT Pro Black 700 <- Alfa Slab One 400 x0.96',
      'Neue Haas Grotesk Text Pro 400 <- Libre Franklin 400 x1.01',
      'Neue Haas Grotesk Text Pro 700 <- Libre Franklin 700 x1.02',
      'Neue Haas Grotesk Text Pro 400 italic <- Libre Franklin 400 x1.01',
      'Neue Haas Grotesk Text Pro 700 italic <- Libre Franklin 700 x1.02',
      'Ink Free 400 <- Shadows Into Light Two 400',
      'Ink Free 700 <- Shadows Into Light Two 400',
      'Avenir Next LT Pro 400 <- Albert Sans 400 x0.98',
      'Avenir Next LT Pro 700 <- Albert Sans 700 x0.98',
      'Avenir Next LT Pro 400 italic <- Albert Sans 400 x0.98',
      'Avenir Next LT Pro 700 italic <- Albert Sans 700 x0.98',
      'Berlin Sans FB Demi 400 <- Carter One 400 x0.88',
      'Berlin Sans FB Demi 700 <- Carter One 400 x0.88',
      'Bookman Old Style 400 <- Gelasio 400 x1.02',
      'Bookman Old Style 700 <- Gelasio 700 x1.02',
      'Bookman Old Style 400 italic <- Gelasio 400 x1.02',
      'Bookman Old Style 700 italic <- Gelasio 700 x1.02',
      'Century 400 <- Old Standard TT 400 x1.02',
      'Century 700 <- Old Standard TT 700 x1.02',
      'Century 400 italic <- Old Standard TT 400 x1.02',
      'Sabon Next LT 400 <- Crimson Text 400 x1.06',
      'Sabon Next LT 700 <- Crimson Text 700 x1.06',
      'Sabon Next LT 400 italic <- Crimson Text 400 x1.06',
      'Sabon Next LT 700 italic <- Crimson Text 700 x1.06',
      'Book Antiqua 400 <- Ovo 400 x1.02',
      'Book Antiqua 700 <- Ovo 400 x1.02',
      'Lucida Sans Unicode 400 <- Open Sans 400 x1.02',
      'Lucida Sans Unicode 700 <- Open Sans 500 x1.02',
      'Lucida Sans Unicode 400 italic <- Open Sans 400 x1.02',
      'Lucida Sans Unicode 700 italic <- Open Sans 500 x1.02',
      'Poppins Medium 400 <- Poppins 500',
      'Poppins Medium 700 <- Poppins 700',
      'Poppins Medium 400 italic <- Poppins 500',
      'Poppins Medium 700 italic <- Poppins 700',
      'Poppins Light 400 <- Poppins 300',
      'Poppins Light 700 <- Poppins 600',
      'Poppins Light 400 italic <- Poppins 300',
      'Poppins Light 700 italic <- Poppins 600',
      'Poppins SemiBold 400 <- Poppins 600',
      'Poppins SemiBold 700 <- Poppins 800',
      'Poppins SemiBold 400 italic <- Poppins 600',
      'Poppins SemiBold 700 italic <- Poppins 800',
      'Gill Sans 400 <- Quattrocento Sans 400 x0.94',
      'Gill Sans 700 <- Quattrocento Sans 700 x0.94',
      'Gill Sans 400 italic <- Quattrocento Sans 400 x0.94',
      'Gill Sans 700 italic <- Quattrocento Sans 700 x0.94',
      'Oh Now! 400 <- Reenie Beanie 400 x0.91',
      'Oh Now! 700 <- Reenie Beanie 400 x0.91',
      'Fave Script Bold Pro 400 <- Cookie 400 x0.82',
      'Fave Script Bold Pro 700 <- Cookie 400 x0.82',
      'Boucherie Block 400 <- Fjalla One 400 x0.94',
      'Boucherie Block 700 <- Fjalla One 400 x0.94',
      'Bebas Neue Book 400 <- Bebas Neue Book 400',
      'Bebas Neue Book 700 <- Bebas Neue Book 400',
    ]);
    expect(ALREADY_CLOSEST).toEqual({ 'Helvetica Neue': 'Liberation Sans' });
  });

  it('never names a font ordo already has: the default, a bundled family or a script fallback', () => {
    // The hub's list by its source: a package cannot import an app.
    const bundled = readFileSync(new URL('../../../apps/hub/src/fonts/bundled.ts', import.meta.url), 'utf8');
    const families = [...bundled.matchAll(/\.\.\.faces\('([^']+)'/g)].map((m) => m[1]!);
    expect(families).toContain('Liberation Sans');
    expect(families).toContain('Inter');
    const taken = [DEFAULT_FONT, ...families, ...Object.values(SCRIPT_FALLBACK_FONTS).flat()].map((f) =>
      f.toLowerCase(),
    );
    for (const missing of [...Object.keys(FONT_MATCHES), ...Object.keys(ALREADY_CLOSEST)])
      expect(taken, missing).not.toContain(missing.toLowerCase());
    for (const face of Object.values(ALREADY_CLOSEST)) expect(families).toContain(face);
  });

  it('has each family once, each label once, and nothing both matched and already closest', () => {
    const keys = [...Object.keys(FONT_MATCHES), ...Object.keys(ALREADY_CLOSEST)].map((k) => k.toLowerCase());
    expect(new Set(keys).size).toBe(keys.length);
    for (const [missing, faces] of Object.entries(FONT_MATCHES)) {
      expect(faces.length, missing).toBeGreaterThan(0);
      expect(new Set(faces.map((f) => `${f.weight}${f.style ?? ''}`)).size, missing).toBe(faces.length);
    }
  });

  it('is asked by any spelling of the family, and answers with its own', () => {
    expect(matchFor('  aVENIR ')).toEqual({ missing: 'Avenir', faces: FONT_MATCHES.Avenir });
    expect(matchNames(matchFor('Avenir')!)).toEqual(['Geom', 'Nunito Sans']);
    expect(matchNames(matchFor('georgia')!)).toEqual(['Gelasio']);
    expect(closestFor('helvetica neue')).toBe('Liberation Sans');
    for (const none of ['', 'Bebas Neue', 'Avenir Next', 'Helvetica Neue', '__proto__', 'constructor'])
      expect(matchFor(none), none).toBeUndefined();
    expect(closestFor('constructor')).toBeUndefined();
  });

  it('says which matches come with ordo whole, and which of them are the font itself', () => {
    const all = Object.keys(FONT_MATCHES).map((k) => matchFor(k)!);
    expect(all.filter(matchIncluded).map((m) => m.missing)).toEqual([
      'Century Gothic',
      'TeX Gyre Adventor',
      'Yu Gothic UI',
      'Bebas Neue Book',
    ]);
    expect(all.filter(matchIsFont).map((m) => m.missing)).toEqual(['TeX Gyre Adventor', 'Bebas Neue Book']);
    // the same rule over the names a list of rows gives
    expect(drawnWithItself(' bebas neue BOOK ', ['Bebas Neue Book'])).toBe(true);
    expect(drawnWithItself('Bebas Neue Book', ['Bebas Neue'])).toBe(false);
    expect(drawnWithItself('Avenir', ['Avenir', 'Geom'])).toBe(false);
    expect(drawnWithItself('Avenir', [])).toBe(false);
    // no match mixes the two sources
    for (const m of all)
      expect(
        m.faces.some((f) => f.included),
        m.missing,
      ).toBe(matchIncluded(m));
  });
});

describe('the rows a list shows', () => {
  it('a list without a match comes back as the same array', () => {
    const rows = [row('Inter'), row('Avenir', { scope: 'p1' })];
    expect(visibleFonts(rows)).toBe(rows);
    expect(realFonts(rows)).toBe(rows);
  });

  it('a real face hides the whole match, whatever its weight or spelling; the other families stay', () => {
    const futura = row('Futura', { standIn: { family: 'Jost', weight: 500 } });
    const real = row(' AVENIR', { weight: 300, source: 'upload' });
    expect(visibleFonts([geom, nunito, futura, real])).toEqual([futura, real]);
    expect(visibleFonts([geom, nunito, futura])).toEqual([geom, nunito, futura]);
    expect(realFonts([geom, futura, real])).toEqual([real]);
  });

  it("a deck's own face hides nothing: it draws only that deck", () => {
    const deck = row('Avenir', { scope: 'p1' });
    expect(visibleFonts([deck, geom])).toEqual([deck, geom]);
  });

  it("finds a family's match rows and what they are drawn with", () => {
    const rows = [row('Inter'), nunito, geom];
    expect(standInsFor(rows, 'avenir')).toEqual([nunito, geom]);
    expect(standInNames(rows, 'avenir')).toEqual(['Geom', 'Nunito Sans']);
    expect(standInNames(rows, 'Inter')).toEqual([]);
  });

  it('a match is complete only with its italics, each at the size the table gives', () => {
    const rows = (of: string) =>
      FONT_MATCHES[of]!.map((m) =>
        row(of, {
          weight: m.weight,
          style: m.style ?? 'normal',
          standIn: { family: m.family, weight: m.faceWeight, ...(m.scale ? { scale: m.scale } : {}) },
        }),
      );
    expect(matchComplete(rows('Aptos'), 'aptos')).toBe(true);
    expect(matchComplete(rows('Aptos').slice(0, 3), 'aptos')).toBe(false);
    const unsized = rows('Aptos').map((f) => ({ ...f, standIn: { family: 'Geist', weight: f.weight } }));
    expect(matchComplete(unsized, 'aptos')).toBe(false);
    // a size that changes is another face to a screen that already has the old one
    expect(fontRowKey(rows('Aptos')[0]!)).not.toBe(fontRowKey(unsized[0]!));
  });

  it('a match is complete with a row for every face of the table', () => {
    expect(matchComplete([geom, nunito], ' avenir')).toBe(true);
    expect(matchComplete([geom], 'Avenir')).toBe(false);
    const older = { ...nunito, standIn: { family: 'Nunito Sans', weight: 900 } };
    expect(matchComplete([geom, older], 'Avenir')).toBe(false);
    expect(matchComplete([row('Avenir'), row('Avenir', { weight: 900 })], 'Avenir')).toBe(false);
    expect(matchComplete([], 'Century Gothic')).toBe(false);
    expect(matchComplete([row('Papyrus')], 'Papyrus')).toBe(false);
  });
});

describe('fontRowKey', () => {
  it('tells two families on one file apart, matches and ordinary rows alike', () => {
    const next = row('Avenir Next', { standIn: { family: 'Geom', weight: 300 } });
    const keys = [geom, next, nunito, row('Geom', { weight: 300 })].map((f) => fontRowKey(f));
    expect(keys).toEqual([
      'h1|standin|avenir|400|normal',
      'h1|standin|avenir next|400|normal',
      'h1|standin|avenir|900|normal',
      'h1|geom',
    ]);
    expect(fontRowKey(row('Bebas Neue Book'))).not.toBe(fontRowKey(row('Bebas Neue')));
    expect(fontRowKey(row('Deck', { scope: 'p1' }), 'h1|p1')).toBe('h1|p1');
    expect(fontRowKey(geom, 'h1|p1')).toBe('h1|standin|avenir|400|normal');
  });
});
