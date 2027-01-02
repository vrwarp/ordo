import type { Presentation, TextObject } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { slideNumberNote } from '../src/views/editor/numberNote.ts';

const deck = { sections: [{ slides: [{ id: 'a' }, { id: 'b' }] }] } as unknown as Presentation;
const box = (text: string, origin?: object) => ({ type: 'text', text, origin }) as unknown as TextObject;

describe('what a slide-number box says in the panel', () => {
  it('names the mark and the number it shows here', () => {
    expect(slideNumberNote(box('‹#›', { src: 'pptx' }), deck, 'b')).toMatch(
      /^‹#› shows the slide’s number, 2 here/,
    );
    expect(slideNumberNote(box('Page #', { src: 'ordo', role: 'slideNumber' }), deck, 'a')).toMatch(
      /^# shows .* 1 here/,
    );
    expect(slideNumberNote(box('28', { src: 'pptx', role: 'slideNumber' }), deck, 'a')).toMatch(/^This is/);
  });
  it('says nothing of other words, a typed # or ‹#› among them', () => {
    for (const o of [box('Verse 3'), box('#1 hit'), box('‹#›'), box('28', { src: 'pptx' })])
      expect(slideNumberNote(o, deck, 'a')).toBeUndefined();
  });
});
