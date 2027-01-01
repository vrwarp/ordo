/** Tab while a text box is typed in: the slide's next text box, never a control beside the slide. */
import { DEFAULT_THEME, type Presentation, type SlideObject, type TextObject } from '@ordo/domain';
import { beforeEach, describe, expect, it } from 'vitest';
import { tabTyping } from '../src/views/editor/actions.ts';
import {
  openPresentation,
  selectObject,
  startInlineEditing,
  stopInlineEditing,
  useEditor,
} from '../src/views/editor/editorStore.ts';

const box = { x: 100, y: 100, w: 800, h: 300, rotation: 0 };
const text = (id: string, words: string, more: Partial<TextObject> = {}): TextObject => ({
  id,
  type: 'text',
  text: words,
  box,
  opacity: 1,
  style: { ...DEFAULT_THEME.text },
  ...more,
});
const picture = {
  id: 'picture',
  type: 'image',
  box,
  mediaId: 'm',
  fit: 'contain',
  opacity: 1,
} as SlideObject;
const open = (...objects: SlideObject[]) =>
  openPresentation({
    id: 'p',
    kind: 'slides',
    title: 'Deck',
    meta: {},
    sections: [{ id: 's', label: '', short: '', slides: [{ id: 'one', objects }] }],
  } as unknown as Presentation);
const typeIn = (id: string) => {
  selectObject(id);
  startInlineEditing(id, { start: 0, end: 0 });
};
const at = () => {
  const s = useEditor.getState();
  return { typing: s.inlineEditingId, selected: s.objectIds, ...s.textRange };
};

describe('Tab while a text box is typed in', () => {
  beforeEach(() =>
    open(
      text('title', 'Placeholder title'),
      picture,
      text('fixed', 'Placeholder', { locked: true }),
      text('held', 'Placeholder', { lock: 'all' }),
      text('body', 'Placeholder words'),
      text('empty', ''),
    ),
  );

  it('goes to the next box that can be typed in, its caret after the words, and around', () => {
    typeIn('title');
    expect(tabTyping(false, true)).toBe(true);
    expect(at()).toEqual({ typing: 'body', selected: ['body'], start: 17, end: 17, caret: 17 });
    tabTyping(false, true);
    expect(at()).toEqual({ typing: 'empty', selected: ['empty'], start: 0, end: 0, caret: 0 });
    tabTyping(false, true);
    expect(at().typing).toBe('title');
  });

  it('Shift+Tab goes back, from the first box to the last', () => {
    typeIn('body');
    expect(tabTyping(true, true)).toBe(true);
    expect(at().typing).toBe('title');
    tabTyping(true, true);
    expect(at().typing).toBe('empty');
  });

  it('keeps the keys in the only box, and changes no words', () => {
    open(picture, text('only', 'Placeholder'));
    typeIn('only');
    expect(tabTyping(false, true)).toBe(true);
    expect(at().typing).toBe('only');
    expect(useEditor.getState().dirty).toBe(false);
  });

  it('indents in a list, in Decks only', () => {
    const list = text('list', 'Placeholder point', { paras: [{ bullet: { char: '•' } }] });
    const level = () =>
      (useEditor.getState().draft!.sections[0]!.slides[0]!.objects[0] as TextObject).paras?.[0]?.level;
    open(list, text('body', ''));
    typeIn('list');
    expect(tabTyping(false, true)).toBe(true);
    expect(at().typing).toBe('list');
    expect(level()).toBe(1);
    tabTyping(true, true);
    expect(level() ?? 0).toBe(0);
    tabTyping(false, false);
    expect(at().typing).toBe('body');
  });

  it('is not taken while a box is only selected: Tab then goes from control to control', () => {
    selectObject('title');
    expect(tabTyping(false, true)).toBe(false);
    typeIn('title');
    stopInlineEditing();
    expect(tabTyping(false, true)).toBe(false);
    expect(at().typing).toBeUndefined();
  });
});
