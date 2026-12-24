/**
 * Main's #73 'Text overflow' (Show all text, Shrink to fit, Clip to box) in the options panel (`OPTIONS_PANEL_ON`,
 * TextPanelSections' Content group), where 0.15.0's fine-tune had it: the choice replaces the 'Shrink text to fit'
 * switch, shows the selected boxes' common choice, and 'Re-fit text' is offered only while shrinking. Red first: the
 * merge left the panel with the switch.
 */
import { Presentation, type SlideObject, type TextStyle } from '@ordo/domain';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ALL_OPTIONS_ON } from '../src/views/editor/editorOptions.ts';
import { openPresentation, selectObjects, selectSlide, useEditor } from '../src/views/editor/editorStore.ts';
import { EditorToolsContext, toolsOf } from '../src/views/editor/editorTools.ts';
import { getSlide } from '../src/views/editor/ops.ts';
import { TextSpacingSection } from '../src/views/editor/TextPanelSections.tsx';

const white = { r: 255, g: 255, b: 255, a: 1 };
const text = (id: string, style: Partial<TextStyle> = {}) =>
  ({
    id,
    type: 'text',
    box: { x: 0, y: 0, w: 800, h: 200, rotation: 0 },
    text: 'Amazing grace',
    style: { fontFamily: 'Inter', fontSizePx: 60, color: white, ...style },
    opacity: 1,
  }) as SlideObject;

function render(objects: SlideObject[], selected: string[]) {
  openPresentation(
    Presentation.parse({
      id: 'd',
      title: 'D',
      kind: 'slides',
      sections: [{ id: 'sec', label: 'M', short: 'M', slides: [{ id: 's1', objects }] }],
    }),
  );
  selectSlide('s1');
  selectObjects(selected);
  // Server rendering reads a store's initial state.
  Object.assign(useEditor.getInitialState(), useEditor.getState());
  const slide = getSlide(useEditor.getState().draft!, 's1')!;
  return renderToStaticMarkup(
    createElement(
      EditorToolsContext.Provider,
      { value: toolsOf({ insert: true, wordart: true, options: ALL_OPTIONS_ON }) },
      createElement(TextSpacingSection, {
        o: slide.objects.find((o) => o.id === selected[0])!,
        readOnly: false,
        liveLocked: false,
        locked: false,
        slideId: 's1',
        slide,
        draft: useEditor.getState().draft!,
        isLyric: false,
        themed: false,
        marks: new Set<string>(),
        set: () => {},
      } as never),
    ),
  );
}

const checked = (h: string) =>
  [...h.matchAll(/role="radio"[^>]*aria-checked="true"[^>]*>([^<]*)</g)].map((m) => m[1]);

describe("the options panel's Text overflow (main #73 in the panel)", () => {
  it('is a radio group of the three choices in place of the Shrink text to fit switch', () => {
    const h = render([text('t')], ['t']);
    expect(h).toContain('role="radiogroup" aria-label="Text overflow"');
    for (const l of ['Show all text', 'Shrink to fit', 'Clip to box']) expect(h).toContain(`>${l}<`);
    expect(h).not.toContain('Shrink text to fit');
    expect(checked(h)).toEqual(['Show all text']);
    expect(h).not.toContain('Re-fit text');
  });
  it('shows the stored choice, Re-fit text only while shrinking', () => {
    expect(checked(render([text('t', { overflow: 'clip' })], ['t']))).toEqual(['Clip to box']);
    const shrink = render([text('t', { autofit: 'shrink' })], ['t']);
    expect(checked(shrink)).toEqual(['Shrink to fit']);
    expect(shrink).toContain('Re-fit text');
  });
  it('shows the selected boxes’ common choice, none when they differ', () => {
    const a = text('a', { autofit: 'shrink' });
    expect(checked(render([a, text('b', { autofit: 'shrink' })], ['a', 'b']))).toEqual(['Shrink to fit']);
    expect(checked(render([a, text('b')], ['a', 'b']))).toEqual([]);
  });
});
