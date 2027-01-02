import type { DeckTool } from './DecksHeader.tsx';
import { newSlideOf } from './DeckTools.tsx';
import { keyLetter } from './editorKeys.ts';
import { currentObject, currentObjects, useEditor } from './editorStore.ts';
import { userLockOf } from './ops/userLock.ts';
import { setZoom } from './page/editorUi.ts';
import { zoomBy } from './zoom.ts';
import { nextMistake } from './spellingMenu.ts';
import { copyLook, paragraphOf, pasteLook, setList, stopPaint, usePaint } from './textCommands.ts';

/** Whether the object Link… and Description… act on (the first selected) is a Lock. */
const lockedFirst = () => {
  const first = currentObjects()[0];
  return !!first && userLockOf(first) === 'all';
};

/** Decks' own keys on a computer: the dialog one opens, 'done' for one that did its work, else nothing. */
export function deckKey(
  e: KeyboardEvent,
  layouts: boolean,
  readOnly: boolean,
): DeckTool | 'done' | undefined {
  if (e.key === 'Escape' && usePaint.getState().paint) {
    stopPaint();
    return 'done';
  }
  if (e.key === 'F7') {
    if (!layouts) void nextMistake();
    return 'done';
  }
  if (!(e.ctrlKey || e.metaKey)) return undefined;
  if (e.key === '/') return 'shortcuts';
  // A letter by the layout, a digit by the key's place: Shift changes what that writes.
  const code = `${e.altKey ? 'Alt+' : ''}${e.shiftKey ? 'Shift+' : ''}${keyLetter(e) ?? e.code}`;
  const o = currentObject();
  if (code === 'Alt+Equal' || code === 'Alt+Shift+Equal' || code === 'Alt+Minus') {
    setZoom(zoomBy(useEditor.getState().ui.zoom, code === 'Alt+Minus' ? -1 : 1));
    return 'done';
  }
  if (code === 'Alt+c') {
    copyLook();
    return 'done';
  }
  if (readOnly) return undefined;
  switch (code) {
    // A Lock (follow-up 0.17.0 item 2) takes no link and no description: nothing opens.
    case 'k':
      return o && !lockedFirst() ? 'link' : undefined;
    case 'Alt+y':
      return o && !lockedFirst() ? 'alt' : undefined;
    case 'Alt+v':
      pasteLook();
      return 'done';
    case 'm':
      if (!layouts && !useEditor.getState().inlineEditingId) newSlideOf();
      return 'done';
    case 'Shift+Digit8':
      setList(paragraphOf()?.bullet?.char ? 'none' : 'char:•');
      return 'done';
    case 'Shift+Digit7':
      setList(paragraphOf()?.bullet?.auto ? 'none' : 'auto:arabicPeriod');
      return 'done';
  }
  return undefined;
}
