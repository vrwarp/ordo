/** 0.16.0 SO-6: the scripture provider interface (milestone 3.9 stub): parsing, slides, an empty registry. */
import { describe, expect, it } from 'vitest';
import { Slide } from './schemas.ts';
import {
  parseReference,
  SCRIPTURE_BOOKS,
  type ScriptureProvider,
  scriptureProviders,
  slidesFromPassage,
} from './scripture.ts';

describe('parseReference', () => {
  it('a verse range, a single verse, a chapter', () => {
    expect(parseReference('John 3:16-18', SCRIPTURE_BOOKS, 'KJV')).toEqual({
      ok: true,
      ref: { translation: 'KJV', book: 'John', chapter: 3, verseFrom: 16, verseTo: 18 },
    });
    expect(parseReference('  1 Corinthians 13:4 ', SCRIPTURE_BOOKS, 'KJV')).toMatchObject({
      ok: true,
      ref: { book: '1 Corinthians', chapter: 13, verseFrom: 4 },
    });
    expect(parseReference('psalm 23', SCRIPTURE_BOOKS, 'KJV')).toMatchObject({
      ok: true,
      ref: { book: 'Psalms', chapter: 23, verseFrom: 0 },
    });
  });
  it('typed errors: unknown book, bad numbers, a backwards range, input past 200 characters', () => {
    expect(parseReference('Hezekiah 1:1', SCRIPTURE_BOOKS, 'KJV')).toEqual({
      ok: false,
      error: 'unknown-book',
    });
    expect(parseReference('John three', SCRIPTURE_BOOKS, 'KJV')).toEqual({ ok: false, error: 'syntax' });
    expect(parseReference('John 3:18-16', SCRIPTURE_BOOKS, 'KJV')).toEqual({ ok: false, error: 'range' });
    expect(parseReference(`John 3:16${' '.repeat(300)}`, SCRIPTURE_BOOKS, 'KJV')).toEqual({
      ok: false,
      error: 'too-long',
    });
    expect(parseReference('', SCRIPTURE_BOOKS, 'KJV')).toEqual({ ok: false, error: 'syntax' });
  });
});

describe('slidesFromPassage', () => {
  const ref = { translation: 'KJV', book: 'John', chapter: 3, verseFrom: 16, verseTo: 18 };
  it('splits the passage by lines per slide; every slide round-trips through Slide.parse', () => {
    const text = 'one\ntwo\nthree\nfour\nfive';
    const slides = slidesFromPassage(ref, text, {
      linesPerSlide: 2,
      provider: 'fake',
      fetchedAt: '2026-12-19',
    });
    expect(slides.map((s) => s.scripture?.text)).toEqual(['one\ntwo', 'three\nfour', 'five']);
    for (const s of slides) expect(Slide.parse(s)).toEqual(s);
  });
});

describe('the registry', () => {
  it('is empty whatever the switch: no provider ships', () => {
    expect(scriptureProviders()).toEqual([]);
  });
  it('a fake provider satisfies the interface', async () => {
    const fake: ScriptureProvider = {
      id: 'fake',
      name: 'Fake',
      translations: async () => [{ id: 'KJV', name: 'King James' }],
      passage: async () => ({ text: 'For God so loved the world' }),
    };
    expect(
      (
        await fake.passage(
          { translation: 'KJV', book: 'John', chapter: 3, verseFrom: 16 },
          new AbortController().signal,
        )
      ).text,
    ).toMatch(/God/);
  });
});
