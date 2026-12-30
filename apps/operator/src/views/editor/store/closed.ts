import { useEditor } from './state.ts';
import { type Closed, closedTo, closedToast } from '../deckAccess.ts';
import { useLibrary } from '../../../state/library.ts';
import { stopInlineEditing } from './typing.ts';
import { toast, useToasts } from '../../../state/toasts.ts';
import type { Presentation } from '@ordo/domain';
import { askIfRefused } from '../../../state/session.ts';
import { ApiFailure } from '@ordo/client';
import { hasOwners } from '../../../lib/access.ts';

/*
 * Decks that may not be changed (part of the editor's store, editorStore.ts).
 */

/** Why nothing in this deck can be changed by whoever is signed in; the live lock is not part of it. */
export function closedNow(id: string | undefined = useEditor.getState().id): Closed | undefined {
  return closedTo(useLibrary.getState().data, id, id ? useEditor.getState().refused[id] : undefined);
}

/** The hub said that this deck is only to be looked at, or is not there: `undefined` takes it back. */
export function refuseDeck(id: string, why: Closed | undefined): void {
  const { [id]: was, ...rest } = useEditor.getState().refused;
  if (!why) {
    if (was) useEditor.setState({ refused: rest });
    return;
  }
  const at = useLibrary.getState().data.access?.presentations[id];
  useEditor.setState({ refused: { ...rest, [id]: { why, at } } });
  // Whatever is open to type in would take words that go nowhere.
  if (useEditor.getState().id === id) stopInlineEditing();
}

/** A closed deck says so once, not once for each key. */
export function sayClosed(why: Closed): void {
  const words = closedToast(why);
  if (!useToasts.getState().list.some((t) => t.text === words)) toast(words, 'warn');
}

/**
 * A save the hub refused because of who may do what: the draft stays where it is, unsaved, and the editor says what can
 * be done with it. False when it was refused for something else.
 */
export function refusedSave(e: unknown, draft: Presentation): boolean {
  askIfRefused(e);
  if (!(e instanceof ApiFailure) || !hasOwners(useLibrary.getState().data)) return false;
  if (e.status === 403 && (e.code === 'view_only' || e.code === 'not_owner')) refuseDeck(draft.id, 'view');
  else if (e.status === 404) refuseDeck(draft.id, 'gone');
  else if (e.status === 403 && e.code === 'not_yours_to_use') useEditor.setState({ notYours: draft });
  else return false;
  return true;
}
