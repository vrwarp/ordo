import { ApiFailure, api } from '@ordo/client';
import type { Playlist, Presentation, Theme } from '@ordo/domain';
import { choiceDialog } from '../components/Confirm.tsx';
import { accessTo, hasOwners, mayEdit } from '../lib/access.ts';
import { same } from '../lib/jsonEqual.ts';
import { type JournalEntry, journalDrop, journalReadAll, ownKey, type StoredDraft } from './draftJournal.ts';
import { useLibrary } from './library.ts';
import { restorePlaylistDraftFromJournal } from './playlistOutbox.ts';
import { thisApp } from './session.ts';
import { restoreSettingsDraftFromJournal } from './settingsDrafts.ts';
import { restoreThemeDraftFromJournal } from './themeDrafts.ts';
import { errorText, toast } from './toasts.ts';
import { useUnsaved } from './unsaved.ts';

export { mayPromptRecovery, type RecoveryGate } from './recoveryGate.ts';

let checkedThisLoad = false;

export function resetDraftRecoveryForTests(): void {
  checkedThisLoad = false;
}

function presContent(p: Presentation) {
  const { rev: _r, createdAt: _c, updatedAt: _u, ...rest } = p;
  return rest;
}

function themeContent(t: Theme) {
  const { rev: _r, ...rest } = t;
  return rest;
}

function playlistContent(p: Playlist) {
  const {
    rev: _r,
    createdAt: _c,
    updatedAt: _u,
    ...rest
  } = p as Playlist & {
    createdAt?: unknown;
    updatedAt?: unknown;
  };
  return rest;
}

const SETTINGS_LABELS: Record<string, string> = {
  outputs: 'Screens settings',
  looks: 'Looks settings',
  audio: 'Audio settings',
  keys: 'Keyboard settings',
  streamdeck: 'Stream Deck settings',
  midi: 'MIDI settings',
  messages: 'Stage messages settings',
  general: 'General settings',
  pins: 'PINs settings',
};

function describeEntry(entry: JournalEntry): string {
  switch (entry.kind) {
    case 'presentation':
      return `Presentation: ${entry.draft.title || 'Untitled presentation'}`;
    case 'theme':
      return `Theme: ${entry.draft.name || 'Untitled'}`;
    case 'settings':
      return SETTINGS_LABELS[entry.page ?? ''] ?? `${entry.key} settings`;
    case 'playlist':
      return `Playlist: ${entry.draft.name || 'Untitled'}`;
  }
}

/**
 * A draft of a deck the library does not have (with accounts): taken away from this person or deleted, `gone`; there
 * after all (a person's own deck out of Booth), `there`; or not known while the hub does not answer.
 */
async function lookedFor(id: string): Promise<'gone' | 'there' | 'unknown'> {
  try {
    await api(`/presentations/${encodeURIComponent(id)}`);
    return 'there';
  } catch (e) {
    return e instanceof ApiFailure && e.status === 404 ? 'gone' : 'unknown';
  }
}

/**
 * Inspect `ordo-drafts` once the library has loaded (and no live service is running on this operator PC,
 * so a modal never blocks live keys). Drops entries that already match the hub, and prompts
 * "Restore unsaved drafts? [Restore] [Discard all]" when unrecovered work remains. `stillClear` is asked again
 * just before the dialog opens (reading the drafts takes a moment, and a service may have gone live in it): when
 * it says no, nothing opens and the next call checks afresh.
 */
export async function checkStartupDraftRecovery(
  role: 'operate' | 'edit',
  stillClear: () => boolean = () => true,
): Promise<void> {
  if (checkedThisLoad) return;
  checkedThisLoad = true;

  // What is unsaved on this page itself is not from an earlier session: someone may have typed before this was asked.
  const stored = (await journalReadAll())
    .filter((d) => !useUnsaved.getState().items[ownKey(d) ?? ''])
    .sort((a, b) => a.entry.updatedAt - b.entry.updatedAt);
  if (stored.length === 0) return;

  const lib = useLibrary.getState().data;
  const recoverable: StoredDraft[] = [];
  /** Drafts of decks this person may not change any more (design/32 §4.2): they come back as a copy. */
  const asCopies = new Set<string>();
  for (const item of stored) {
    const { key, entry } = item;
    switch (entry.kind) {
      case 'presentation': {
        const remote = lib.presentations.find((p) => p.id === entry.id);
        if (!remote && hasOwners(lib)) {
          const found = await lookedFor(entry.id);
          if (found === 'gone') {
            asCopies.add(key);
            recoverable.push(item);
          }
          // Not known, or there after all: left as it is, for another start.
        } else if (!remote || same(presContent(entry.draft), presContent(remote))) {
          journalDrop(item);
        } else {
          if (!mayEdit(accessTo(lib, 'presentations', entry.id))) asCopies.add(key);
          recoverable.push(item);
        }
        break;
      }
      case 'theme': {
        const remote = lib.themes.find((t) => t.id === entry.id);
        if (!remote || same(themeContent(entry.draft), themeContent(remote))) {
          journalDrop(item);
        } else {
          recoverable.push(item);
        }
        break;
      }
      case 'settings': {
        if (role !== 'operate' || same(entry.draft, lib.settings[entry.key])) {
          journalDrop(item);
        } else {
          recoverable.push(item);
        }
        break;
      }
      case 'playlist': {
        const remote = lib.playlists.find((p) => p.id === entry.id);
        if (!remote || same(playlistContent(entry.draft), playlistContent(remote))) {
          journalDrop(item);
        } else {
          recoverable.push(item);
        }
        break;
      }
    }
  }

  if (recoverable.length === 0) return;
  if (!stillClear()) {
    checkedThisLoad = false;
    return;
  }

  const choice = await choiceDialog<'restore' | 'discard'>({
    title: 'Restore unsaved drafts?',
    text: `Unsaved changes from an earlier session were found:\n${recoverable
      .map((r) => `• ${describeEntry(r.entry)}${asCopies.has(r.key) ? ' (*)' : ''}`)
      .join(
        '\n',
      )}${asCopies.size ? '\n(*) You cannot change this deck any more. Your version is saved as a copy.' : ''}`,
    choices: [
      { value: 'discard', label: 'Discard all', tone: 'danger' },
      { value: 'restore', label: 'Restore', tone: 'primary', autoFocus: true },
    ],
  });

  if (choice === 'discard') {
    for (const r of recoverable) journalDrop(r);
    toast('Discarded unsaved drafts.', 'ok');
    return;
  }

  const hasPres = recoverable.some((r) => r.entry.kind === 'presentation');
  const editorMod = hasPres ? await import('../views/editor/editorStore.ts') : undefined;
  // In Decks what comes back is saved at once, from whatever page this is (decks/unsavedDecks.ts).
  if (hasPres && thisApp() === 'decks') (await import('../views/editor/useDeckEditing.ts')).savesItself();

  let restored = 0;
  for (const item of recoverable) {
    const { key, entry } = item;
    if (entry.kind === 'presentation' && asCopies.has(key)) {
      const { keptWords, saveAsCopy } = await import('../views/editor/deckCopy.ts');
      try {
        const kept = await saveAsCopy(entry.draft);
        journalDrop(item);
        toast(keptWords(kept.saved.title, kept.left), kept.left ? 'warn' : 'ok', 10_000);
      } catch (e) {
        // The draft stays in the journal: the next start offers it again.
        toast(`“${entry.draft.title}” could not be saved as a copy yet: ${errorText(e)}`, 'warn', 10_000);
      }
      continue;
    }
    switch (entry.kind) {
      case 'presentation':
        if (
          !editorMod?.restorePresentationDraftFromJournal(
            entry.id,
            entry.base,
            entry.draft,
            entry.slideId,
            entry.ui,
          )
        ) {
          toast(
            `“${entry.draft.title}” was changed on this page too, so the older draft is not put into it. It is kept, and offered again at the next start.`,
            'warn',
            12_000,
          );
          continue;
        }
        break;
      case 'theme':
        restoreThemeDraftFromJournal(entry.id, entry.base, entry.draft, entry.editing);
        break;
      case 'settings':
        restoreSettingsDraftFromJournal(entry.key, entry.base, entry.draft, entry.page);
        break;
      case 'playlist':
        restorePlaylistDraftFromJournal(entry.id, entry.baseRev, entry.draft);
        break;
    }
    restored++;
    // It is this page's own draft now.
    journalDrop(item);
  }

  if (restored)
    toast(restored === 1 ? 'Restored 1 unsaved draft.' : `Restored ${restored} unsaved drafts.`, 'ok');
}
