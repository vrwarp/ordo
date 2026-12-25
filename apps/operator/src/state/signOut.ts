import { choiceDialog } from '../components/Confirm.tsx';
import { journalClearAll, markBypassBeforeUnload } from './draftJournal.ts';
import { logout } from './session.ts';
import { flushDebouncedItems, visibleUnsavedItems } from './unsaved.ts';

/**
 * Guard explicit Sign out when unsaved drafts exist: prompts "Save all & Sign out" / "Discard & Sign out" / "Cancel",
 * clearing the IndexedDB draft journal on Discard & Sign out so a shared device starts clean for the next volunteer.
 * Both apps sign out through it (`logout` alone asks nothing).
 */
export async function guardedLogout(): Promise<void> {
  await flushDebouncedItems();
  const items = visibleUnsavedItems();
  if (items.length > 0) {
    const choice = await choiceDialog<'save' | 'discard' | 'cancel'>({
      title: 'Unsaved changes',
      text: `You have unsaved changes:\n${items.map((it) => `• ${it.label}`).join('\n')}\n\nSave them before signing out?`,
      cancelValue: 'cancel',
      choices: [
        { value: 'cancel', label: 'Cancel' },
        { value: 'discard', label: 'Discard & Sign out', tone: 'danger' },
        { value: 'save', label: 'Save all & Sign out', tone: 'primary', autoFocus: true },
      ],
    });
    if (choice === 'cancel') return;
    if (choice === 'save') {
      for (const it of items) {
        if (!(await it.save())) return;
      }
      await journalClearAll();
    } else {
      for (const it of items) {
        await it.discard();
      }
      await journalClearAll();
    }
  }
  markBypassBeforeUnload(true);
  await logout();
}
