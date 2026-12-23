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
      faces.map((f) => `${missing} ${f.weight} <- ${f.family} ${f.faceWeight}`),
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
      'Century Gothic 400 <- TeX Gyre Adventor 400',
      'Century Gothic 700 <- TeX Gyre Adventor 700',
      'TeX Gyre Adventor 400 <- TeX Gyre Adventor 400',
      'TeX Gyre Adventor 700 <- TeX Gyre Adventor 700',
      'Yu Gothic UI 400 <- Selawik 400',
      'Yu Gothic UI 700 <- Selawik 600',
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
      expect(new Set(faces.map((f) => f.weight)).size, missing).toBe(faces.length);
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
