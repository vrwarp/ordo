/** Typing in a shape: in the words over it, or in a box for them (ops/shapeText.ts). */
import type { Presentation, Slide } from '@ordo/domain';
import { deckTheme } from '../deckTheme.ts';
import { currentSlide, selectObject, startInlineEditing, useEditor } from '../editorStore.ts';
import { holdsWords, newWords, wordsOf } from '../ops/shapeText.ts';
import { userLockOf } from '../ops/userLock.ts';
import '../store/shapeWords.ts';
import { themeNow } from '../slideActions.ts';
import { thisApp } from '../../../state/session.ts';

const themeHere = (p: Presentation, s: Slide) =>
  thisApp() === 'decks' ? deckTheme(themeNow(p), p, s) : themeNow(p);

/**
 * The text box to type in for shape `id`, or for the pair it is in, selected; a shape without words gets an empty one.
 * Undefined when nothing is typed in there.
 */
export function wordsIn(id: string): string | undefined {
  const s = useEditor.getState();
  const slide = currentSlide();
  const o = slide?.objects.find((x) => x.id === id);
  if (!s.draft || !slide || !o || s.liveLocked || slide.prerender?.file || userLockOf(o) === 'all')
    return undefined;
  const words = wordsOf(slide.objects, id);
  if (words) {
    if (userLockOf(words) === 'all') return undefined;
    selectObject(words.id);
    return words.id;
  }
  if (!holdsWords(o)) return undefined;
  const text = newWords(s.draft, slide, themeHere(s.draft, slide), o);
  useEditor.setState({ shapeWords: { slideId: slide.id, shapeId: id, text } });
  selectObject(text.id);
  return text.id;
}

/** Type in shape `id` on the canvas, the caret at `at` of its words, or after them. Whether it takes any. */
export function typeInShape(id: string, at?: (wordsId: string) => number): boolean {
  const words = wordsIn(id);
  if (words === undefined) return false;
  const o = currentSlide()?.objects.find((x) => x.id === words);
  const caret = at?.(words) ?? (o?.type === 'text' ? o.text.length : 0);
  startInlineEditing(words, { start: caret, end: caret, caret });
  return true;
}
