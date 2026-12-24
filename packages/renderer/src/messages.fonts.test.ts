import type { Font } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { fontLoads } from './messages.ts';

const face = (unicodeRange?: string): Font => ({
  id: 'f',
  family: 'Noto Sans Hebrew',
  weight: 400,
  style: 'normal',
  file: { hash: 'a'.repeat(64), bytes: 1, mime: 'font/ttf', path: 'fonts/a.ttf' },
  source: 'bundled',
  ...(unicodeRange ? { unicodeRange } : {}),
});

describe('fontLoads', () => {
  it('passes a face unicode-range on to the drawers (design/27 §10)', () => {
    expect(fontLoads([face('U+591-5F4,U+FB1D-FB4F')])).toEqual([
      {
        family: 'Noto Sans Hebrew',
        weight: 400,
        style: 'normal',
        hash: 'a'.repeat(64),
        unicodeRange: 'U+591-5F4,U+FB1D-FB4F',
      },
    ]);
    expect(fontLoads([face()])[0]).not.toHaveProperty('unicodeRange');
  });

  it('is byte for byte what it was for a list without font matches', () => {
    const scoped = { ...face(), family: 'Deck', scope: 'p1' };
    expect(JSON.stringify(fontLoads([face('U+591-5F4'), scoped]))).toBe(
      `[{"family":"Noto Sans Hebrew","weight":400,"style":"normal","hash":"${'a'.repeat(64)}","unicodeRange":"U+591-5F4"},` +
        `{"family":"Deck","weight":400,"style":"normal","hash":"${'a'.repeat(64)}","scope":"p1"}]`,
    );
  });

  const match = (family: string, standIn: { family: string; weight: number }): Font => ({
    ...face(),
    family,
    source: 'google',
    standIn,
  });

  it("marks a font match's face, and says when its widths are not the family's", () => {
    const [avenir, georgia] = fontLoads([
      match('Avenir', { family: 'Geom', weight: 300 }),
      match('Georgia', { family: 'Gelasio', weight: 400 }),
    ]);
    expect(avenir).toMatchObject({ family: 'Avenir', weight: 400, standIn: true, substitute: true });
    expect(georgia).toMatchObject({ family: 'Georgia', standIn: true });
    expect(georgia).not.toHaveProperty('substitute');
  });

  it('leaves a match out once the family has a real face', () => {
    const real = { ...face(), family: 'avenir ' };
    expect(fontLoads([match('Avenir', { family: 'Geom', weight: 300 }), real])).toEqual(fontLoads([real]));
  });
});
