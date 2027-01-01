import { readFileSync } from 'node:fs';
import {
  DEFAULT_LYRIC_STYLE,
  LiveEvent,
  readTypedRef,
  typedRefText,
  webProtestantVerses,
  type WebProtestantText,
} from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { makePassage, partOfVerse, passageTitle } from '../src/services/passage.ts';
import type { MeasureFor } from '../src/views/editor/ops/verses.ts';

/** A Bible passage for the screens (design/49). */

const bible = JSON.parse(
  readFileSync(new URL('../../hub/assets/bible/web-protestant.json', import.meta.url), 'utf8'),
) as WebProtestantText;
const measure: MeasureFor = (o) => (t) => t.length * o.style.fontSizePx * 0.5;
const made = (typed: string, translation = 'web-protestant') => {
  const { parts } = readTypedRef(typed)!;
  const v = {
    translation,
    book: parts[0]!.book.name,
    provider: 'ordo',
    verses: webProtestantVerses(bible, parts),
  };
  return makePassage(v, typedRefText(parts), DEFAULT_LYRIC_STYLE, measure)!;
};
const words = (s: { objects: readonly { type: string }[] }) =>
  s.objects.flatMap((o) => (o.type === 'text' ? [(o as unknown as { text: string }).text] : []));

describe('a passage for the screens', () => {
  it('is split between verses, each part named by its own', () => {
    const p = made('rom 8 28-39', 'ESV');
    expect(passageTitle(p)).toBe('Romans 8:28–39 (ESV)');
    expect(p.names.length).toBeGreaterThan(2);
    expect(p.names[0]).toMatch(/^28(–\d+)?$/);
    expect(p.names.at(-1)).toMatch(/39$/);
    expect(words(p.slides[0]!)[1]).toBe(`Romans 8:${p.names[0]} (ESV)`);
    expect(p.starts[0]).toEqual({ chapter: 8, verse: 28 });
  });

  it('has the words of the service over its background, and nothing only an editor reads', () => {
    const [slide] = made('john 3:16').slides;
    expect(slide!.objects.every((o) => o.type === 'text' && !('passage' in o))).toBe(true);
    expect(slide!.scripture).toBeUndefined();
    // One verse has no number.
    expect(words(slide!)[0]).toMatch(/^For God so loved/);
  });

  it('keeps the place by the verse when the parts are others', () => {
    const p = { starts: [28, 31, 35].map((verse) => ({ chapter: 8, verse })) };
    expect([28, 30, 31, 34, 39].map((verse) => partOfVerse(p, { chapter: 8, verse }))).toEqual([
      0, 0, 1, 1, 2,
    ]);
    expect(partOfVerse(p, { chapter: 7, verse: 1 })).toBe(0);
  });

  it('names parts over two chapters in full', () => {
    expect(made('rom 8:38-9:2').names.join()).toMatch(/^8:38–39,.*9:/);
  });

  it('is a message the hub takes, or says that it is too long', () => {
    const p = made('ps 119:1-88');
    const event = { k: 'passage.show', id: p.id, title: passageTitle(p), slides: p.slides, index: 0, at: 1 };
    expect(LiveEvent.safeParse(event).success).toBe(true);
    expect(Buffer.byteLength(JSON.stringify(event))).toBeLessThan(64 * 1024);
    expect(() => made('ps 78; 119:1-176'.split(';')[0]!)).not.toThrow();
  });
});
