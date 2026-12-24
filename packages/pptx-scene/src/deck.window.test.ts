/**
 * 0.16.0 HD-4 (X4): a deck of more than 2,000 slides is listed up to 10,000 when the split asks (`listMax`) and read
 * in parts of 2,000 (`splitParts`, `ParseOptions.range` per part); without it, 0.15.0's first 2,000.
 */
import { describe, expect, it } from 'vitest';
import { MAX_LISTED, MAX_SLIDES, readDeck, splitParts } from './deck.ts';
import { parseDeck } from './index.ts';
import { noteList } from './log.ts';
import { NS } from './markup.ts';
import { openPackage, type PartSource } from './opc.ts';

const enc = (s: string) => new TextEncoder().encode(s);
const REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
const SLIDE_REL = `${NS.r}/slide`;

/** A minimal deck of `n` slides (every 5th hidden), listed `extra` more times by repeats of slide 1. */
function bigDeck(n: number): PartSource {
  const parts: PartSource = new Map();
  const rels: string[] = [];
  const ids: string[] = [];
  for (let i = 1; i <= n; i++) {
    parts.set(`ppt/slides/slide${i}.xml`, enc(`<p:sld xmlns:p="${NS.p}"${i % 5 ? '' : ' show="0"'}/>`));
    rels.push(`<Relationship Id="rId${i}" Type="${SLIDE_REL}" Target="slides/slide${i}.xml"/>`);
    ids.push(`<p:sldId id="${255 + i}" r:id="rId${i}"/>`);
  }
  parts.set(
    'ppt/_rels/presentation.xml.rels',
    enc(`<Relationships xmlns="${REL}">${rels.join('')}</Relationships>`),
  );
  parts.set(
    'ppt/presentation.xml',
    enc(
      `<p:presentation xmlns:p="${NS.p}" xmlns:r="${NS.r}"><p:sldIdLst>${ids.join('')}</p:sldIdLst></p:presentation>`,
    ),
  );
  return parts;
}

describe('split listing (HD-4)', () => {
  it('without listMax: the first 2,000, as 0.15.0', () => {
    const { notes, log } = noteList();
    const deck = readDeck(openPackage(bigDeck(4100), log));
    expect(deck.slides).toHaveLength(MAX_SLIDES);
    expect(notes).toContain(`only the first ${MAX_SLIDES} slides are read`);
  });
  it('with listMax: all 4,100 listed, absolute indexes, shown numbers continue across parts', () => {
    const deck = readDeck(openPackage(bigDeck(4100)), { listMax: MAX_LISTED });
    expect(deck.slides).toHaveLength(4100);
    expect(deck.slides[2000]!.index).toBe(2000);
    const shown = deck.slides.filter((s) => !s.hidden).map((s) => s.shown);
    expect(shown).toEqual(shown.map((_, i) => i));
  });
  it('a crafted 20,000-entry list stops at 10,000 listed', () => {
    const { notes, log } = noteList();
    const deck = readDeck(openPackage(bigDeck(10_050), log), { listMax: MAX_LISTED });
    expect(deck.slides).toHaveLength(MAX_LISTED);
    expect(notes).toContain('only the first 10,000 slides are read');
  });
  it('a part is read by range: the window keeps its absolute indexes', () => {
    const scene = parseDeck(bigDeck(4100), { listMax: MAX_LISTED, range: { from: 4000, to: 4100 } });
    expect(scene.slides).toHaveLength(100);
    expect(scene.slides[0]!.index).toBe(4000);
    expect(scene.slides.at(-1)!.index).toBe(4099);
  });
});

describe('splitParts', () => {
  it('2,000 or fewer: one part, the title unchanged', () => {
    expect(splitParts(2000, 'Deck')).toEqual([{ from: 0, to: 2000, k: 1, n: 1, title: 'Deck' }]);
  });
  it('4,100: 2000/2000/100 titled part k of 3', () => {
    expect(splitParts(4100, 'Deck').map((p) => [p.from, p.to, p.title])).toEqual([
      [0, 2000, 'Deck (part 1 of 3)'],
      [2000, 4000, 'Deck (part 2 of 3)'],
      [4000, 4100, 'Deck (part 3 of 3)'],
    ]);
  });
  it('never past 10,000 (5 parts)', () => {
    expect(splitParts(25_000, 'D')).toHaveLength(5);
  });
});
