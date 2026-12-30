import type { Slide } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { emojiOf } from '../src/emoji.ts';

const of = (text: string) => emojiOf({ id: 's', objects: [{ text }] } as unknown as Slide);
/** What goes with every one: it joins them and asks for their colours. */
const JOIN = ['\u200d', '\ufe0f'];
const chars = (...c: string[]) => [...c, ...JOIN].sort().join('');

describe('the emoji of a slide', () => {
  it('each once, and none of the words', () => {
    expect(of('🥳 Birthdays!!! 🥳🎉')).toBe(chars('🥳', '🎉'));
    expect(of('Psalm 23:1-6 #1 *')).toBe('');
  });

  it('what is made of several', () => {
    expect(of('👨‍👩‍👧')).toBe(chars('👨', '👩', '👧'));
    expect(of('🇺🇸')).toBe(chars('🇺', '🇸'));
    expect(of('👍🏽 ☝🏽')).toBe(chars('👍', '☝', '🏽'));
    expect(of('1️⃣ of 2')).toBe(chars('1', '\u20e3'));
    expect(of('🤷‍♂')).toBe(chars('🤷', '♂'));
  });

  it('a sign that is text stays with the fonts', () => {
    expect(of('✝ © ❤ ☧')).toBe('');
    expect(of('❤️ ✝️')).toBe(chars('❤', '✝'));
  });
});
