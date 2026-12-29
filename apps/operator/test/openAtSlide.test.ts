/** A deck opened on one of its slides, from a page where the editor has not been yet. */
import type { Presentation } from '@ordo/domain';
import { expect, it } from 'vitest';
import { openAtSlide, openPresentation, useEditor } from '../src/views/editor/editorStore.ts';

const deck = (id: string) =>
  ({
    id,
    rev: 1,
    title: id,
    kind: 'slides',
    meta: { tags: [] },
    sections: [
      { id: 's', label: '', short: '', slides: ['a', 'b', 'c'].map((x) => ({ id: x, objects: [] })) },
    ],
    arrangements: [],
    archived: false,
  }) as unknown as Presentation;

it('is on that slide, not opened before, open now, or left for another deck', () => {
  openAtSlide('one', 'b');
  openPresentation(deck('one'));
  expect(useEditor.getState().slideId).toBe('b');
  openAtSlide('one', 'c');
  expect(useEditor.getState().slideId).toBe('c');
  openPresentation(deck('two'));
  expect(useEditor.getState().slideId).toBe('a');
  openAtSlide('one', 'a');
  openPresentation(deck('one'));
  expect(useEditor.getState().slideId).toBe('a');
});

it('is on the first slide when that one is gone', () => {
  openAtSlide('three', 'x');
  openPresentation(deck('three'));
  expect(useEditor.getState().slideId).toBe('a');
});
