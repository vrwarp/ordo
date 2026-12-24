import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { faceMetrics, faceMetricsPx, naturalLineHeight } from './face-metrics.ts';
import { drawnWeight, fallbackFontsOf, fontNameOf, standInsOf } from './fontname.ts';
import { FontUsage, mergePro7Fonts } from './font-usage.ts';

describe('fontNameOf', () => {
  it.each([
    // [name in the file, family beside it, family, weight, italic]
    ['HelveticaNeue-Bold', 'Helvetica Neue', 'Helvetica Neue', 700, false],
    ['TimesNewRomanPS-BoldMT', '', 'Times New Roman', 700, false],
    ['Avenir-Book', undefined, 'Avenir', 400, false],
    ['FuturaBT-Medium', 'Futura', 'Futura BT', 500, false],
    ['TeXGyreAdventor-Bold', 'TeX Gyre Adventor', 'TeX Gyre Adventor', 700, false],
    ['Montserrat Black', undefined, 'Montserrat', 900, false],
    ['Open Sans Extra Bold Italic', undefined, 'Open Sans', 800, true],
    ['HelveticaNeue-UltraLight', undefined, 'Helvetica Neue', 200, false],
    // Windows stores the PostScript name as the family too.
    ['YuGothicUI-Bold', 'YuGothicUI-Bold', 'Yu Gothic UI', 700, false],
    ['ComicSansMS', '', 'Comic Sans MS', 400, false],
    // "BOLD" is part of the family's own name, and widths are families in CSS terms here.
    ['VMC-Builder-BoldRegular', 'VMC-Builder-BOLD', 'VMC-Builder-BOLD', 400, false],
    ['DINCondensed-Bold', undefined, 'DIN Condensed', 700, false],
    ['CooperBlack', undefined, 'Cooper Black', 400, false],
    // An instance of a variable font, by its file's default face or PostScript prefix.
    ['Montserrat-Thin_Bold', 'Montserrat', 'Montserrat', 700, false],
    ['Montserrat-Thin_Bold', undefined, 'Montserrat', 700, false],
    ['Montserrat-Thin_Bold', 'Montserrat Thin', 'Montserrat', 700, false],
    ['Raleway-Thin_SemiBold-Italic', 'Raleway', 'Raleway', 600, true],
    ['Raleway-ThinItalic_Bold', undefined, 'Raleway', 700, true],
    ['OpenSans-Light_ExtraBold', 'Open Sans', 'Open Sans', 800, false],
    ['Inter-Regular_Black', 'Inter', 'Inter', 900, false],
    ['MontserratRoman-Bold', 'Montserrat', 'Montserrat', 700, false],
    ['MontserratItalic-SemiBold', 'Montserrat', 'Montserrat', 600, true],
    ['Lato-Bold_Italic', undefined, 'Lato', 700, true],
  ])('%s', (name, stored, family, weight, italic) => {
    expect(fontNameOf(name, stored)).toEqual({ family, weight, italic });
  });

  it('gives a usable font for any name', () => {
    fc.assert(
      fc.property(
        fc.oneof(fc.string(), fc.string({ unit: 'binary', maxLength: 400 })),
        fc.option(fc.string({ maxLength: 400 }), { nil: undefined }),
        (name, stored) => {
          const f = fontNameOf(name, stored);
          expect(typeof f.family).toBe('string');
          expect(f.family.length).toBeLessThanOrEqual(400);
          expect(f.weight).toBeGreaterThanOrEqual(100);
          expect(f.weight).toBeLessThanOrEqual(900);
          const all = fallbackFontsOf(f.family, [name], name);
          expect(all.length).toBeLessThanOrEqual(8);
        },
      ),
      { numRuns: 500 },
    );
  });

  it('bold makes a face bold, not lighter', () => {
    expect(drawnWeight({ family: 'Arial', weight: 400, italic: false }, true)).toBe(700);
    expect(drawnWeight({ family: 'Avenir', weight: 900, italic: false }, true)).toBe(900);
    expect(drawnWeight({ family: 'Avenir', weight: 300, italic: false }, false)).toBe(300);
  });
});

describe('fallbackFontsOf', () => {
  it('names stand-ins of the same kind, then fonts for the scripts of the text', () => {
    expect(standInsOf('Avenir')).toEqual(['Liberation Sans']);
    expect(fallbackFontsOf('Georgia', ['Arial'], 'abc')).toEqual([
      'Gelasio',
      'Liberation Serif',
      'Liberation Sans',
    ]);
    expect(fallbackFontsOf('Georgia', [], 'שלום 하늘')).toEqual(
      expect.arrayContaining(['Noto Sans Hebrew', 'Noto Sans KR']),
    );
  });
});

describe('faceMetrics', () => {
  it('rounds each metric to whole pixels, as macOS does', () => {
    expect(faceMetricsPx('Times New Roman', 700, 70)).toEqual({ asc: 62, desc: 15, gap: 3 });
    expect(faceMetricsPx('Avenir', 400, 65)).toEqual({ asc: 68, desc: 21, gap: 0 });
  });

  it('reads any spelling, and takes Helvetica for faces it does not know', () => {
    expect(faceMetrics('TimesNewRomanPSMT')).toEqual(faceMetrics('Times New Roman'));
    expect(faceMetrics('Bison')).toEqual(faceMetrics('Helvetica'));
    expect(naturalLineHeight('Bison', 400)).toBeCloseTo(1.2);
  });

  it('knows that Helvetica Neue is spaced wider in bold', () => {
    expect(naturalLineHeight('Helvetica Neue', 700)).toBeGreaterThan(
      naturalLineHeight('Helvetica Neue', 400),
    );
  });
});

describe('FontUsage', () => {
  it('counts a box once per family, whatever the case and the faces', () => {
    const u = new FontUsage();
    u.element([
      ['Avenir', 'Avenir-Book'],
      ['avenir', 'Avenir-Heavy'],
      ['Georgia', 'Georgia'],
    ]);
    u.element([['Avenir', 'Avenir-Book']]);
    expect(u.list()).toEqual([
      { family: 'Avenir', names: ['Avenir-Book', 'Avenir-Heavy'], elements: 2, presentations: 1 },
      { family: 'Georgia', names: ['Georgia'], elements: 1, presentations: 1 },
    ]);
  });

  it('adds batches up and stays bounded', () => {
    const one = [{ family: 'Avenir', names: ['Avenir-Book'], elements: 3, presentations: 1 }];
    const two = [{ family: 'Avenir', names: ['Avenir-Heavy'], elements: 1, presentations: 2 }];
    expect(mergePro7Fonts([one, two])).toEqual([
      { family: 'Avenir', names: ['Avenir-Book', 'Avenir-Heavy'], elements: 4, presentations: 3 },
    ]);
    // A common family that comes after 200 rare ones is still the first.
    const rare = Array.from({ length: 250 }, (_, i) => [
      { family: `Rare ${i}`, names: [], elements: 1, presentations: 1 },
    ]);
    const common = { family: 'Church Sans', names: ['ChurchSans'], elements: 9000, presentations: 3000 };
    const cut = mergePro7Fonts([...rare, [common]]);
    expect(cut).toHaveLength(200);
    expect(cut[0]).toEqual(common);
    const many = Array.from({ length: 1000 }, (_, i) => ({
      family: `F${i}\n${'x'.repeat(500)}`,
      names: Array.from({ length: 50 }, (_, k) => `n${k}`),
      elements: 1,
      presentations: 1,
    }));
    const all = mergePro7Fonts([many]);
    expect(all).toHaveLength(200);
    for (const f of all) {
      expect(f.family).not.toMatch(/\n/);
      expect(f.family.length).toBeLessThanOrEqual(200);
      expect(f.names).toHaveLength(20);
    }
  });
});
