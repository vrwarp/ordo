import type { Presentation } from '@ordo/domain';
import { choiceDialog } from '../../../components/Confirm.tsx';
import { discardPresentationById, save } from '../editorStore.ts';
import type { Route } from '../../../lib/route.ts';
import { navigate } from '../../../useRoute.ts';
import { type Closed, closedWords } from '../deckAccess.ts';
import { backWords } from './back.ts';
import { copyAndOpen } from '../deckCopy.ts';

/**
 * The deck has changes that are not saved: what becomes of them, asked before `to` opens (the library, or the page
 * it was opened from).
 */
export async function leaveUnsaved(
  p: Presentation,
  {
    closed,
    readOnly,
    decks,
    to,
  }: { closed: Closed | undefined; readOnly: boolean; decks: boolean; to: Route },
): Promise<void> {
  const choice = await choiceDialog<'save' | 'discard' | 'keep' | 'cancel' | 'copy'>({
    title: 'Unsaved changes',
    text: closed
      ? closedWords(closed, true, decks)
      : readOnly
        ? `“${p.title}” is in the live playlist and can’t be saved until the service ends. Keep your draft or discard changes?`
        : `Save changes to “${p.title}” before returning to ${backWords(to).page}?`,
    cancelValue: 'cancel',
    choices: closed
      ? [
          { value: 'cancel', label: 'Cancel' },
          { value: 'discard', label: 'Discard', tone: 'danger' },
          {
            value: 'copy',
            label: decks ? 'Save as your own copy' : 'Save as a copy',
            tone: 'primary',
            autoFocus: true,
          },
        ]
      : readOnly
        ? [
            { value: 'cancel', label: 'Cancel' },
            { value: 'discard', label: 'Discard', tone: 'danger' },
            { value: 'keep', label: 'Keep draft', tone: 'primary', autoFocus: true },
          ]
        : [
            { value: 'cancel', label: 'Cancel' },
            { value: 'discard', label: 'Discard', tone: 'danger' },
            { value: 'keep', label: 'Keep draft' },
            { value: 'save', label: 'Save', tone: 'primary', autoFocus: true },
          ],
  });
  if (choice === 'cancel') return;
  if (choice === 'copy') {
    await copyAndOpen(p, true);
    return;
  }
  if (choice === 'save') {
    if (await save()) navigate(to);
    return;
  }
  if (choice === 'discard') {
    await discardPresentationById(p.id);
    navigate(to);
    return;
  }
  navigate(to);
}
