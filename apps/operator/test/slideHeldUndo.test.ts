// Undo and redo leave a slide someone else is editing as it is (state/slideLocks.ts, store/edit.ts).
import { DEFAULT_THEME, parseLyrics, Presentation, songFromParsed } from '@ordo/domain';
import { beforeEach, describe, expect, it } from 'vitest';
import { useLocks } from '../src/state/slideLocks.ts';
import { useToasts } from '../src/state/toasts.ts';
import {
  change,
  openPresentation,
  redo,
  selectSlide,
  undo,
  useEditor,
} from '../src/views/editor/editorStore.ts';
import { reflowNow } from '../src/views/editor/songActions.ts';
import { typeScript } from '../src/views/editor/songScript.ts';

const LYRICS = 'Verse 1\nPlaceholder one\nPlaceholder two\n\nVerse 2\nPlaceholder three\nPlaceholder four\n';
const song = (): Presentation =>
  Presentation.parse({
    ...songFromParsed(parseLyrics(LYRICS), { title: 'Placeholder', theme: DEFAULT_THEME }),
    rev: 1,
  });
const ids = () =>
  useEditor
    .getState()
    .draft!.sections.flatMap((s) => s.slides)
    .map((s) => s.id);
const words = (i: number) =>
  useEditor
    .getState()
    .draft!.sections.flatMap((s) => s.slides)
    [i]!.objects.map((o) => (o.type === 'text' ? o.text : ''))
    .join('');
const type = (id: string, text: string) => {
  selectSlide(id);
  change((p) => typeScript(p, id, text, DEFAULT_THEME, text.length), `reflow-text:${id}`);
};
const hold = (slideId?: string) =>
  useLocks.setState({ others: slideId ? [{ client: 'c2', name: 'Sam', slideId }] : [] });
const said = () => useToasts.getState().list.map((t) => t.text);

describe('a slide someone else is editing', () => {
  beforeEach(() => {
    useToasts.setState({ list: [] });
    hold();
    openPresentation(song());
  });

  it('is not changed by undo or redo, which work again once it is free', () => {
    const [one, two] = ids() as [string, string];
    type(two, 'mine');
    selectSlide(one);
    hold(two);
    undo();
    expect(words(1)).toBe('mine');
    expect(said().join()).toContain('Sam is editing a slide');
    hold();
    undo();
    expect(words(1)).toBe('Placeholder three\nPlaceholder four');
    hold(two);
    redo();
    expect(words(1)).toBe('Placeholder three\nPlaceholder four');
    hold();
    redo();
    expect(words(1)).toBe('mine');
  });

  it('does not stop the undo of another slide', () => {
    const [one, two] = ids() as [string, string];
    hold(two);
    type(one, 'mine');
    undo();
    expect(words(0)).toBe('Placeholder one\nPlaceholder two');
    expect(said()).toEqual([]);
  });

  it('is not cut by Lines per slide', () => {
    const [, two] = ids() as [string, string];
    hold(two);
    selectSlide(two);
    reflowNow(1);
    expect(ids()).toHaveLength(2);
    hold();
    reflowNow(1);
    expect(ids()).toHaveLength(4);
  });
});
