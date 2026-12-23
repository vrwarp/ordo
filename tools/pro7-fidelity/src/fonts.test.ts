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
  hostFamily,
  planFonts,
} from './fonts.ts';

const dir = mkdtempSync(join(tmpdir(), 'ordo-pro7-fonts-'));
/** A machine with four faces of Liberation Sans, a Liberation Serif without italics, and regular Inter for all else. */
const HAVE: Record<string, string> = {
  arial: 'Liberation Sans',
  helvetica: 'Liberation Sans',
  times: 'Liberation Serif',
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
    .fonts.map(
      (f) => `${f.family} ${f.weight} ${f.style}${f.substitute ? ' sub' : ''} ${f.file.split('/').pop()}`,
    )
    .sort();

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
      list(slides(text({}), text({ fontWeight: 700 }), text({ fontWeight: 700, fontStyle: 'italic' }))),
    ).toEqual([
      'Arial 400 normal LiberationSans-r.ttf',
      'Arial 700 italic LiberationSans-bi.ttf',
      'Arial 700 normal LiberationSans-b.ttf',
      'Inter 400 normal Inter-r.ttf',
    ]);
  });
  it('names a face by what the file is, so the browser slants a serif that has no italic file', () => {
    expect(list(slides(text({ fontFamily: 'Times', fontStyle: 'italic' })))).toContain(
      'Times 400 normal LiberationSerif-r.ttf',
    );
  });
  it('draws families the reference Mac did not have in Helvetica, as ProPresenter did there', () => {
    expect(hostFamily('BRONSON', match)).toEqual({ family: 'Liberation Sans', own: false, faithful: true });
    const p = planFonts(slides(text({ fontFamily: 'BRONSON', fontWeight: 700 })), match);
    expect(p.substituted.size).toBe(0);
    expect(p.fonts[0]).toMatchObject({ family: 'BRONSON', weight: 700, substitute: true });
  });
  it('reports macOS faces it can only approximate', () => {
    const p = planFonts(
      slides(text({ fontFamily: 'Futura' }), text({ fontFamily: 'Helvetica Neue' })),
      match,
    );
    expect([...p.substituted]).toEqual([
      ['Futura', 'Inter'],
      ['Helvetica Neue', 'Liberation Sans'],
    ]);
    expect(p.fonts.some((f) => f.family === 'Futura')).toBe(false);
  });
  it('fingerprints the files drawn with, whatever the order of the slides', () => {
    const a = text({});
    const b = text({ fontFamily: 'Times' });
    const f = (s: Slide[]) => planFonts(s, match).fingerprint;
    expect(f(slides(a, b))).toBe(f(slides(b, a)));
    expect(f(slides(a))).not.toBe(f(slides(a, b)));
  });
});
