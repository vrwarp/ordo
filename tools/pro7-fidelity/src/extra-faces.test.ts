import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Slide } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { type ExtraFace, readExtraFaces, withExtraFaces } from './extra-faces.ts';
import type { FontPlan } from './fonts.ts';

const dir = mkdtempSync(join(tmpdir(), 'ordo-pro7-extra-'));
/** A font file that is only a table directory: one empty table. */
function font(name: string, tag: string): string {
  const b = Buffer.alloc(28);
  b.writeUInt16BE(1, 4);
  b.write(tag, 12, 'latin1');
  b.writeUInt32BE(28, 20);
  writeFileSync(join(dir, name), b);
  return join(dir, name);
}
const geom = font('Geom-300.ttf', 'glyf');
const jost = font('Jost-500.ttf', 'cmap');
font('Geom[wght].ttf', 'fvar');

const read = (list: unknown) => {
  const path = join(dir, 'faces.json');
  writeFileSync(path, JSON.stringify(list));
  return readExtraFaces(path);
};
const avenir = { family: 'Avenir', weight: 400, style: 'normal', file: 'Geom-300.ttf' };

const slides = (fontFamily: string) =>
  [
    { id: 's', objects: [{ type: 'text', style: { fontFamily, fontWeight: 700, fontStyle: 'normal' } }] },
  ] as unknown as Slide[];
const plan: FontPlan = {
  fonts: [{ family: 'Inter', weight: 400, style: 'normal', hash: 'h', file: '/inter.ttf' }],
  substituted: new Map([['Avenir', 'Liberation Sans']]),
  problems: [],
  fingerprint: '01234567',
};
const extra: ExtraFace[] = [
  { family: 'Avenir', weight: 400, style: 'normal', file: geom },
  { family: 'Futura', weight: 500, style: 'normal', file: jost },
];

describe('extra faces', () => {
  it('reads a list, its files beside it or by absolute path', () => {
    expect(read([avenir, { ...avenir, weight: 700, file: jost, unicodeRange: 'U+20-7E' }])).toEqual([
      { ...avenir, file: geom },
      { ...avenir, weight: 700, file: jost, unicodeRange: 'U+20-7E' },
    ]);
  });
  it.each([
    [{}, /not a list/],
    [[], /not a list/],
    [[null], /face 1: no family/],
    [[avenir, { ...avenir, weight: '700' }], /face 2: weight/],
    [[{ ...avenir, style: 'bold' }], /style/],
    [[{ ...avenir, file: 'x.woff2' }], /\.ttf or \.otf/],
    [[{ ...avenir, file: 'none.ttf' }], /no file/],
    [[{ ...avenir, file: 'Geom[wght].ttf' }], /variable font/],
    [[{ ...avenir, unicodeRange: 5 }], /unicodeRange/],
    [[avenir, { ...avenir, family: 'avenir ' }], /twice/],
  ])('refuses %j', (list, why) => {
    expect(() => read(list)).toThrow(why);
  });
  it('changes nothing without the option, or for a deck that asks for none of the families', () => {
    expect(withExtraFaces(plan, slides('Avenir'))).toBe(plan);
    expect(withExtraFaces(plan, slides('Georgia'), extra)).toBe(plan);
  });
  it('adds the faces of the families a deck asks for, marked as substitutes, to the fonts and the fingerprint', () => {
    const p = withExtraFaces(plan, slides(' avenir'), extra);
    expect(p.fonts.slice(0, 1)).toEqual(plan.fonts);
    expect(p.fonts.slice(1)).toEqual([
      { ...extra[0], hash: expect.stringMatching(/^[0-9a-f]{64}$/), substitute: true },
    ]);
    expect(p.substituted).toBe(plan.substituted);
    expect(p.fingerprint).toMatch(/^[0-9a-f]{8}$/);
    const other = (f: Partial<ExtraFace>) =>
      withExtraFaces(plan, slides('Avenir'), [{ ...extra[0]!, ...f }]).fingerprint;
    expect(other({})).toBe(p.fingerprint);
    expect(
      new Set([plan.fingerprint, p.fingerprint, other({ weight: 500 }), other({ file: jost })]).size,
    ).toBe(4);
  });
});
