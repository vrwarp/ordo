/**
 * ed1 EO-7 (`EDITOR_FIXES_ON`): per-selection letter spacing and language are reachable again. The Content group's
 * Letter spacing and the Advanced group's Language write the selected run when characters are selected
 * (`formatSelection` with `valuePatch.letterSpacing` / `valuePatch.lang`), else the box's style; an invalid tag
 * writes nothing (`validLang`). Red first.
 */
import { Presentation, type SlideObject } from '@ordo/domain';
import { beforeEach, describe, expect, it } from 'vitest';
import { openPresentation, selectObject, selectSlide, useEditor } from '../src/views/editor/editorStore.ts';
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
});
