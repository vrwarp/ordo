import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Slide } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import {
  cssWeight,
  type FaceMatcher,
  facesNeeded,
  familyNames,
  fcWeight,
  glyphHash,
  missingEssentials,
  planFonts,
} from './fonts.ts';

const dir = mkdtempSync(join(tmpdir(), 'ordo-pro7-fonts-'));
/**
 * A machine with four faces of Liberation Sans, a Liberation Serif without italics, a few single faces (DejaVu Serif is what
 * fontconfig has for Georgia), and regular Inter for all else.
 */
const HAVE: Record<string, string> = {
  arial: 'Liberation Sans',
  helvetica: 'Liberation Sans',
  times: 'Liberation Serif',
  georgia: 'DejaVu Serif',
  'bebas neue': 'Bebas Neue',
  'noto sans hebrew': 'Noto Sans Hebrew',
};
const match: FaceMatcher = (family, weight, italic) => {
  const k = family.toLowerCase();
  const name = HAVE[k] ?? (k.startsWith('liberation') ? family : 'Inter');
  const bold = name !== 'Inter' && weight >= 600;
  const slanted = name === 'Liberation Sans' && italic;
  const file = join(dir, `${name.replace(/ /g, '')}-${bold ? 'b' : 'r'}${slanted ? 'i' : ''}.ttf`);
  writeFileSync(file, file);
  return { file, index: 0, variable: false, names: [name], weight: bold ? 700 : 400, italic: slanted };
};

const text = (style: object, runs?: object[]) =>
  ({
    id: 't',
    type: 'text',
    text: 'abc',
    box: { x: 0, y: 0, w: 1, h: 1, rotation: 0 },
    style: { fontFamily: 'Arial', fontWeight: 400, fontStyle: 'normal', ...style },
    ...(runs ? { runs } : {}),
  }) as unknown as Slide['objects'][number];
const slides = (...objects: Slide['objects']): Slide[] => [{ id: 's', objects }];
const list = (s: Slide[]) =>
  planFonts(s, match)
    .fonts.map((f) => `${f.family} ${f.weight} ${f.style} ${f.file.split('/').pop()}`)
    .sort();

/** Arial as the importer writes it. */
const SANS = { fallbackFonts: ['Liberation Sans'] };

describe('fonts', () => {
  it('maps CSS weights to fontconfig and back', () => {
    for (const w of [100, 200, 300, 400, 500, 600, 700, 800, 900]) expect(cssWeight(fcWeight(w))).toBe(w);
    expect(fcWeight(400)).toBe(80);
    expect(fcWeight(700)).toBe(200);
  });
  it('reads escaped family lists', () => {
    expect(familyNames('A\\, B,Unifont\\-JP')).toEqual(['A, B', 'Unifont-JP']);
  });
  it('asks for the weight, slope and family of every run', () => {
    const got = facesNeeded(
      slides(text({ fontWeight: 700 }, [{ fontFamily: 'Times', fontStyle: 'italic' }, { fontWeight: 300 }])),
    );
    expect(got).toEqual([
      { family: 'Arial', weight: 700, italic: false },
      { family: 'Times', weight: 700, italic: true },
      { family: 'Arial', weight: 300, italic: false },
    ]);
  });
  it('registers the real bold and italic files, not the regular one three times', () => {
    expect(
      list(
        slides(
          text(SANS),
          text({ ...SANS, fontWeight: 700 }),
          text({ ...SANS, fontWeight: 700, fontStyle: 'italic' }),
        ),
      ),
    ).toEqual([
      'Inter 400 normal Inter-r.ttf',
      'Liberation Sans 400 normal LiberationSans-r.ttf',
      'Liberation Sans 700 italic LiberationSans-bi.ttf',
      'Liberation Sans 700 normal LiberationSans-b.ttf',
    ]);
  });
  it('names a face by what the file is, so the browser slants a serif that has no italic file', () => {
    expect(
      list(slides(text({ fontFamily: 'Times', fontStyle: 'italic', fallbackFonts: ['Liberation Serif'] }))),
    ).toContain('Liberation Serif 400 normal LiberationSerif-r.ttf');
  });
  it('registers nothing under a family without a face, so the stand-ins the import names draw it', () => {
    const p = planFonts(
      slides(text({ fontFamily: 'BRONSON', fontWeight: 700, fallbackFonts: ['Liberation Sans'] })),
      match,
    );
    expect(p.fonts.map((f) => `${f.family} ${f.weight}`).sort()).toEqual([
      'Inter 400',
      'Liberation Sans 700',
    ]);
    // Helvetica is what ProPresenter drew it in.
    expect(p.substituted.size).toBe(0);
    expect(p.problems).toEqual([]);
  });
  it('never registers a metric twin under the family it stands in for, and reports a box that misses it', () => {
    const times = (fallbackFonts: string[]) =>
      planFonts(slides(text({ fontFamily: 'Times', fallbackFonts })), match);
    const good = times(['Liberation Serif']);
    expect(good.fonts.map((f) => f.family).sort()).toEqual(['Inter', 'Liberation Serif']);
    expect(good.substituted.size).toBe(0);
    expect(good.problems).toEqual([]);
    for (const wrong of [['Liberation Sans'], ['Liberation Sans', 'Liberation Serif']]) {
      const p = times(wrong);
      expect(p.fonts.some((f) => f.family === 'Times')).toBe(false);
      expect([...p.substituted]).toEqual([['Times', 'Liberation Sans']]);
      expect(p.problems).toEqual([
        '"Times" is drawn in Liberation Sans, not in its metric twin Liberation Serif',
      ]);
    }
    // A run is drawn through the fallbacks of its box.
    const run = text(SANS, [{ start: 0, end: 1, fontFamily: 'Times' }]);
    expect(planFonts(slides(run), match).problems).toHaveLength(1);
  });
  it('goes by the reference Mac, not this machine: Bebas Neue is installed here and was not there', () => {
    const p = planFonts(
      slides(text({ fontFamily: 'Bebas Neue', fallbackFonts: ['Liberation Sans'] })),
      match,
    );
    expect(p.fonts.some((f) => f.family === 'Bebas Neue')).toBe(false);
    expect(p.substituted.size).toBe(0);
  });
  it('reports the stand-in that draws a macOS face of other widths, and never the wrong face as the family', () => {
    const p = planFonts(
      slides(
        text({ fontFamily: 'Futura', fallbackFonts: ['Liberation Sans'] }),
        text({ fontFamily: 'Century Gothic', fallbackFonts: ['Gelasio', 'Liberation Sans'] }),
        text({ fontFamily: 'Georgia', fallbackFonts: ['Gelasio', 'Liberation Serif'] }),
        text({ fontFamily: 'Futura BT', fallbackFonts: ['Liberation Sans'] }),
      ),
      match,
    );
    expect([...p.substituted]).toEqual([
      ['Futura', 'Liberation Sans'],
      ['Century Gothic', 'Liberation Sans'],
      ['Georgia', 'Liberation Serif'],
    ]);
    expect(p.problems).toEqual([]);
    expect(new Set(p.fonts.map((f) => f.family))).toEqual(
      new Set(['Inter', 'Liberation Sans', 'Liberation Serif']),
    );
  });
  it('reports a serif stand-in where ProPresenter drew Helvetica', () => {
    const p = planFonts(slides(text({ fontFamily: 'Bison', fallbackFonts: ['Liberation Serif'] })), match);
    expect([...p.substituted]).toEqual([['Bison', 'Liberation Serif']]);
  });
  it('does not hide an import without stand-ins or with a garbled family name', () => {
    const p = planFonts(
      slides(
        text({ fontFamily: 'Avenir' }),
        text({ fontFamily: 'Times New RomanPS', fallbackFonts: ['Liberation Serif'] }),
        text({ fontFamily: 'Inter' }),
      ),
      match,
    );
    expect([...p.substituted]).toEqual([
      ['Avenir', 'Inter'],
      ['Times New RomanPS', 'Liberation Serif'],
      ['Inter', 'Inter'],
    ]);
    expect(p.problems).toEqual([
      '"Avenir" has no stand-in among its fallback fonts',
      expect.stringMatching(/^"Times New RomanPS" is not a family of the corpus/),
    ]);
  });
  it('keeps a script face the style names to its script', () => {
    const p = planFonts(
      slides(text({ fontFamily: 'Bison', fallbackFonts: ['Noto Sans Hebrew', 'Liberation Sans'] })),
      match,
    );
    expect(p.fonts.find((f) => f.family === 'Noto Sans Hebrew')?.unicodeRange).toMatch(/^U\+0590/);
    expect(p.substituted.size).toBe(0);
  });
  it('fingerprints the files drawn with, whatever the order of the slides', () => {
    const a = text({});
    const b = text({ fontFamily: 'Times' });
    const f = (s: Slide[]) => planFonts(s, match).fingerprint;
    expect(f(slides(a, b))).toBe(f(slides(b, a)));
    expect(f(slides(a))).not.toBe(f(slides(a, b)));
  });
  it('fingerprints what a family is drawn with', () => {
    const f = (fallback: string) =>
      planFonts(
        slides(
          text({ fontFamily: 'Avenir', fallbackFonts: [fallback] }),
          text({ fontFamily: 'Avenir Next', fallbackFonts: ['Liberation Sans', 'Liberation Serif'] }),
        ),
        match,
      ).fingerprint;
    expect(f('Liberation Sans')).not.toBe(f('Liberation Serif'));
  });
  it('hashes the shapes and widths of a font, not its dates and names', () => {
    const sfnt = (tables: Record<string, number[]>) => {
      const tags = Object.keys(tables);
      const out = Buffer.alloc(12 + tags.length * 16);
      out.writeUInt16BE(tags.length, 4);
      const parts: Buffer[] = [out];
      let at = out.length;
      tags.forEach((t, i) => {
        const data = Buffer.from(tables[t]!);
        out.write(t, 12 + i * 16, 'latin1');
        out.writeUInt32BE(at, 12 + i * 16 + 8);
        out.writeUInt32BE(data.length, 12 + i * 16 + 12);
        parts.push(data);
        at += data.length;
      });
      return glyphHash(Buffer.concat(parts));
    };
    const head = (date: number, em: number) => [...Array<number>(18).fill(date), em, 0, 9];
    const base = sfnt({ head: head(1, 8), hmtx: [1, 2], name: [1] });
    expect(sfnt({ head: head(2, 8), hmtx: [1, 2], name: [7, 7] })).toBe(base);
    expect(sfnt({ head: head(1, 4), hmtx: [1, 2], name: [1] })).not.toBe(base);
    expect(sfnt({ head: head(1, 8), hmtx: [1, 3], name: [1] })).not.toBe(base);
    expect(glyphHash(Buffer.from('x'))).not.toBe(glyphHash(Buffer.from('y')));
  });
  it('plans nothing without fontconfig, and names the faces a run cannot do without', () => {
    const none = () => undefined;
    expect(planFonts(slides(text({ fallbackFonts: ['Liberation Sans'] })), none).fonts).toEqual([]);
    expect(missingEssentials(none)).toEqual(['Liberation Sans', 'Liberation Serif', 'Inter']);
    expect(missingEssentials(match)).toEqual([]);
  });
});
