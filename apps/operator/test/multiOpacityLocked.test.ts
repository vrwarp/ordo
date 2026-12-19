/**
 * Review editor-7 (ed1 EO-5, `MULTI_PANEL_ON`): the multi-selection panel's Opacity never writes a locked object (a
 * locked object allows move, resize, delete and z-order only, as its own panel does); the others take the value.
 */
import { describe, expect, it } from 'vitest';
import { setSelectionOpacity } from '../src/views/editor/actions.ts';
import { openPresentation, selectObjects, selectSlide, useEditor } from '../src/views/editor/editorStore.ts';
import { B, deckOf, objectsOf, rect, textBox } from './ed2Fixtures.test-util.ts';

describe('multi-selection opacity and locked objects (editor-7)', () => {
  it('a locked object in the selection keeps its opacity', () => {
    openPresentation(deckOf([rect('art', B(0, 0, 10, 10), { locked: true }), textBox('t', B(0, 0, 10, 10))]));
    selectSlide('s1');
    selectObjects(['art', 't'], 't');
    setSelectionOpacity(['art', 't'], 0.3, 'opacity:sel');
    const objs = objectsOf(useEditor.getState().draft!);
    expect(objs.find((o) => o.id === 'art')!.opacity).toBe(1);
    expect(objs.find((o) => o.id === 't')!.opacity).toBe(0.3);
  });
});
