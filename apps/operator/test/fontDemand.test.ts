import { describe, expect, it } from 'vitest';
import { ANY_CHAR, coversAny, createFontDemand, type DemandFont, fontNeed } from '../src/lib/fontDemand.ts';

/** Fonts are read as slides need them (design/52 §7), counted by file. */
const LATIN = 'U+0-FF,U+2000-206F';
const GREEK = 'U+370-3FF';
const HAN = 'U+4E00-9FFF';
const fam = (family: string, scope?: string): DemandFont[] => [
  { family, hash: `${family}-latin`, covers: LATIN, ...(scope ? { scope } : {}) },
  { family, hash: `${family}-greek`, covers: GREEK, ...(scope ? { scope } : {}) },
  { family, hash: `${family}-han`, covers: HAN, ...(scope ? { scope } : {}) },
];
const slide = (text: string, fontFamily: string) => ({
  id: 's',
  objects: [{ type: 'text', text, style: { fontFamily } }],
});

function harness() {
  const read: string[] = [];
  const synced: string[][] = [];
  let fail = false;
  const d = createFontDemand<DemandFont>({
    sync: async (l) => void synced.push(l.map((f) => f.hash)),
    add: async (l) => {
      if (fail) throw new Error('no');
      read.push(...l.map((f) => f.hash));
    },
  });
  return { d, read, synced, fail: () => (fail = true) };
}

describe('fontNeed', () => {
  it('takes every family a slide may name, whatever its case, and the default one', () => {
    const n = fontNeed([slide('Hello', 'Open Sans')]);
    expect(n.families.has('open sans')).toBe(true);
    expect(n.families.has('inter')).toBe(true);
  });
  it('takes the characters in both cases, and the fallbacks of a script', () => {
    const n = fontNeed([slide('αβγ', 'X')]);
    expect(n.chars.has('Α'.codePointAt(0)!)).toBe(true);
    expect([...fontNeed([slide('שלום', 'X')]).families].some((f) => f.includes('hebrew'))).toBe(true);
  });
});

describe('coversAny', () => {
  it('reads ranges, single characters and wildcards; any character, and a range it cannot read, match', () => {
    expect(coversAny('U+4??', new Set([0x4ab]))).toBe(true);
    expect(coversAny('U+131', new Set([0x131]))).toBe(true);
    expect(coversAny(GREEK, new Set([0x41]))).toBe(false);
    expect(coversAny(GREEK, new Set([ANY_CHAR]))).toBe(true);
    expect(coversAny('odd', new Set([0x41]))).toBe(true);
    expect(coversAny(undefined, new Set())).toBe(true);
  });
});

describe('createFontDemand', () => {
  it('reads nothing for a list, then only the families and scripts of a slide, once', async () => {
    const { d, read } = harness();
    d.list([...fam('A'), ...fam('B'), ...fam('C')]);
    expect(read).toEqual([]);
    await d.want(fontNeed([slide('Hello', 'B')]));
    expect(read).toEqual(['B-latin']);
    await d.want(fontNeed([slide('World', 'B')]));
    expect(read).toEqual(['B-latin']);
    await d.want(fontNeed([slide('漢字', 'B')]));
    // The family's whole set: the resolver keeps what it has of it.
    expect(read.slice(1)).toEqual(['B-latin', 'B-han']);
  });

  it('a deck’s own faces are read for that deck alone', async () => {
    const { d, read } = harness();
    d.list([...fam('A'), ...fam('A', 'deck')]);
    await d.want(fontNeed([slide('Hi', 'A')]));
    expect(read).toHaveLength(1);
    await d.want(fontNeed([slide('Hi', 'A')], 'deck'));
    expect(read).toHaveLength(2);
  });

  it('a changed list reads again what is in use, and no more', async () => {
    const { d, synced } = harness();
    d.list(fam('A'));
    await d.want(fontNeed([slide('Hi', 'A')]));
    d.list([...fam('A'), ...fam('B')]);
    expect(synced.at(-1)).toEqual(['A-latin']);
    d.list(fam('B'));
    expect(synced.at(-1)).toEqual([]);
  });

  it('tells of a family that was asked for and is in the library, once; of no other', async () => {
    const { d, read } = harness();
    d.list(fam('A'));
    d.miss('a', '');
    d.miss('Arial', '');
    expect(d.missed()).toEqual([{ family: 'a', scope: '' }]);
    expect(d.missed()).toEqual([]);
    await d.want({ families: new Set(['a']), chars: new Set([ANY_CHAR]) });
    expect(read).toHaveLength(3);
    d.miss('A', '');
    expect(d.missed()).toEqual([]);
  });

  it('a font that cannot be had holds nothing up', async () => {
    const h = harness();
    h.d.list(fam('A'));
    h.fail();
    await expect(h.d.want(fontNeed([slide('Hi', 'A')]))).resolves.toBeUndefined();
  });

  it('wantAll reads every font of the library and of one deck', async () => {
    const { d, read } = harness();
    d.list([...fam('A'), ...fam('B'), ...fam('A', 'x'), ...fam('A', 'y')]);
    await d.wantAll('x');
    expect(read).toHaveLength(9);
  });
});
