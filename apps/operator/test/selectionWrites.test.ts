/**
 * ed1 EO-7 (`EDITOR_FIXES_ON`): per-selection letter spacing and language are reachable again. The Content group's
 * Letter spacing and the Advanced group's Language write the selected run when characters are selected
 * (`formatSelection` with `valuePatch.letterSpacing` / `valuePatch.lang`), else the box's style; an invalid tag
 * writes nothing (`validLang`). Red first.
 */
import { Presentation, type SlideObject } from '@ordo/domain';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it } from 'vitest';
import { ALL_OPTIONS_ON } from '../src/views/editor/editorOptions.ts';
import {
  openPresentation,
  selectObject,
  selectSlide,
  setTextRange,
  undo,
  useEditor,
} from '../src/views/editor/editorStore.ts';
import { EditorToolsContext, toolsOf } from '../src/views/editor/editorTools.ts';
import { TextSpacingSection } from '../src/views/editor/TextPanelSections.tsx';
import { getSlide } from '../src/views/editor/ops.ts';
import { writeLang, writeLetterSpacing } from '../src/views/editor/selectionWrites.ts';

const white = { r: 255, g: 255, b: 255, a: 1 };
const T = {
  id: 't',
  type: 'text',
  box: { x: 0, y: 0, w: 800, h: 200, rotation: 0 },
  text: 'Amazing grace',
  style: { fontFamily: 'Inter', fontSizePx: 60, color: white },
  opacity: 1,
} as SlideObject;

function open() {
  openPresentation(
    Presentation.parse({
      id: 'd',
      title: 'D',
      kind: 'slides',
      sections: [{ id: 'sec', label: 'M', short: 'M', slides: [{ id: 's1', objects: [T] }] }],
    }),
  );
  selectSlide('s1');
  selectObject('t');
}
const obj = () =>
  getSlide(useEditor.getState().draft!, 's1')!.objects[0] as Extract<SlideObject, { type: 'text' }>;

beforeEach(open);

describe('per-selection letter spacing and language (EO-7)', () => {
  it('with a selection, letter spacing writes a run', () => {
    writeLetterSpacing(obj(), { start: 0, end: 7 }, 4);
    expect(obj().runs?.some((r) => r.letterSpacing === 4 && r.start === 0 && r.end === 7)).toBe(true);
    expect(obj().style.letterSpacing ?? 0).toBe(0);
  });
  it('without a selection, letter spacing writes the box style', () => {
    writeLetterSpacing(obj(), { start: 3, end: 3 }, 2);
    expect(obj().style.letterSpacing).toBe(2);
    expect(obj().runs ?? []).toEqual([]);
  });
  it('with a selection, the language writes a run; without, the style; an invalid tag nothing', () => {
    writeLang(obj(), { start: 8, end: 13 }, 'he');
    expect(obj().runs?.some((r) => r.lang === 'he')).toBe(true);
    writeLang(obj(), { start: 0, end: 0 }, 'en-GB');
    expect(obj().style.lang).toBe('en-GB');
    const before = useEditor.getState().draft;
    writeLang(obj(), { start: 0, end: 0 }, 'not a tag!');
    expect(useEditor.getState().draft).toBe(before);
  });
  it('a drag over a selection is one undo step (the gesture key coalesces the run writes)', () => {
    const before = obj();
    for (const px of [1, 2, 3, 4, 5]) writeLetterSpacing(obj(), { start: 0, end: 7 }, px, 'drag:1');
    expect(obj().runs?.some((r) => r.letterSpacing === 5 && r.start === 0 && r.end === 7)).toBe(true);
    undo();
    expect(obj()).toEqual(before);
  });
  it('two selections with the same field key stay two undo steps', () => {
    writeLetterSpacing(obj(), { start: 0, end: 7 }, 3, 'style:t:letterSpacing');
    const between = obj();
    writeLetterSpacing(obj(), { start: 8, end: 13 }, 6, 'style:t:letterSpacing');
    undo();
    expect(obj()).toEqual(between);
  });
  it('the Letter spacing readout shows the selection’s value when a range is selected', () => {
    writeLetterSpacing(obj(), { start: 0, end: 7 }, 4);
    const render = () => {
      // Server rendering reads a store's initial state: seed the range there too.
      Object.assign(useEditor.getInitialState(), useEditor.getState());
      return renderToStaticMarkup(
        createElement(
          EditorToolsContext.Provider,
          { value: toolsOf({ insert: true, wordart: true, options: ALL_OPTIONS_ON }) },
          createElement(TextSpacingSection, {
            o: obj(),
            readOnly: false,
            liveLocked: false,
            locked: false,
            slideId: 's1',
            slide: getSlide(useEditor.getState().draft!, 's1'),
            draft: useEditor.getState().draft!,
            isLyric: false,
            themed: false,
            marks: new Set<string>(),
            set: () => {},
          } as never),
        ),
      );
    };
    const spacing = (h: string) => {
      const at = h.indexOf('data-field="style.letterSpacing"');
      return /type="number"[^>]*value="([^"]*)"/.exec(h.slice(at))?.[1];
    };
    setTextRange({ start: 0, end: 7, caret: 7 });
    expect(spacing(render())).toBe('4');
    setTextRange({ start: 9, end: 12, caret: 12 });
    expect(spacing(render())).toBe('0');
    // A selection over two spacings: no single value (Mixed).
    setTextRange({ start: 0, end: 12, caret: 12 });
    expect(render()).toContain('Letter spacing (mixed)');
  });
});
