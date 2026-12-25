import type { DeckTool } from './DecksHeader.tsx';
import { newSlideOf } from './DeckTools.tsx';
import { keyLetter } from './editorKeys.ts';
import { currentObject, currentSlide, useEditor } from './editorStore.ts';
import { nextMistake } from './spellingMenu.ts';
import { copyLook, paragraphOf, pasteLook, setList, stopPaint, usePaint } from './textCommands.ts';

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
  if (code === 'Alt+c') {
    copyLook();
    return 'done';
  }
  if (readOnly) return undefined;
  switch (code) {
    case 'k':
      return o ? 'link' : undefined;
    case 'Alt+y':
      return o ? 'alt' : undefined;
    case 'Alt+v':
      pasteLook();
      return 'done';
    case 'm':
      if (!layouts && !useEditor.getState().inlineEditingId) newSlideOf(currentSlide()?.layout ?? 'points');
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
