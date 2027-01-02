import { followLinesIn } from '../lineSnap.ts';
import { heldBy } from '../../../state/slideLocks.ts';
import { same } from '../merge.ts';
import { getSlide, updateSlide } from '../ops.ts';
import { followShapes, pairOf, withoutWords } from '../ops/shapeText.ts';
import { chartsReady, followCharts } from './charts.ts';
import { closedNow } from './closed.ts';
import { setFollow } from './edit.ts';
import { selectObject, selectObjects } from './select.ts';
import { content, isDraftDirty } from './sent.ts';
import { history, syncActiveToSessions } from './sessions.ts';
import { type EditorState, useEditor } from './state.ts';

/*
 * Typing in a shape (ops/shapeText.ts; part of the editor's store, editorStore.ts). A shape without words gets its box
 * with the first thing typed (actions/shapeText.ts): until then there is nothing to save or to undo
 * (`EditorState.shapeWords`). Left empty, it goes again.
 */

// The words of a shape go with it.
setFollow((was, next) => followLinesIn(was, followCharts(was, followShapes(was, next))));
// A deck with a chart gets what its charts need when it is opened, before the first edit.
chartsReady(useEditor.getState().draft);
useEditor.subscribe((s, was) => {
  if (s.draft?.id !== was.draft?.id) chartsReady(s.draft);
});

/** The words being worked on: typed in on the slide, or selected alone (a tablet types in the panel). */
const inHand = (s: EditorState) => s.inlineEditingId ?? (s.objectIds.length === 1 ? s.objectId : undefined);

/** Nothing is typed in `id` any more: empty words go, and the shape with its words is what is selected. */
function done(id: string, slideId: string): void {
  const s = useEditor.getState();
  const begun = s.shapeWords;
  const wasSelected = s.slideId === slideId && s.objectIds.every((x) => x === id);
  if (begun?.text.id === id) {
    useEditor.setState({ shapeWords: undefined });
    if (wasSelected && s.objectIds.length) selectObject(begun.shapeId);
    return;
  }
  const slide = s.draft && getSlide(s.draft, slideId);
  const pair = slide && pairOf(slide.objects, id);
  if (!s.draft || !slide || pair?.text.id !== id) return;
  if (!pair.text.text.trim() && !closedNow(s.draft.id) && !heldBy(slideId)) {
    const draft = updateSlide(s.draft, slideId, (x) => withoutWords(x, id));
    if (getSlide(draft, slideId) !== slide) {
      // No step of its own: Undo gives the words back. Nothing typed at all: nothing to undo.
      history.settle(draft, (a, b) => same(content(a), content(b)));
      useEditor.setState({
        draft,
        dirty: isDraftDirty(s.base, draft),
        canUndo: history.canUndo,
        canRedo: history.canRedo,
      });
      if (wasSelected && s.objectIds.length) selectObject(pair.shape.id);
      else syncActiveToSessions();
      return;
    }
  }
  if (wasSelected && s.objectIds.length) selectObjects([pair.shape.id, id], pair.shape.id);
}

useEditor.subscribe((s, was) => {
  if (s.inlineEditingId === was.inlineEditingId && s.objectIds === was.objectIds && s.slideId === was.slideId)
    return;
  const id = inHand(was);
  if (id === undefined || !was.slideId) return;
  // Done on the slide, or something else is in hand.
  const typed = was.inlineEditingId === id && s.inlineEditingId !== id;
  if (typed || inHand(s) !== id || s.slideId !== was.slideId) done(id, was.slideId);
});
