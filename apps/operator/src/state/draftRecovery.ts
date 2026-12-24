import type { Playlist, Presentation, Theme } from '@ordo/domain';
import { choiceDialog } from '../components/Confirm.tsx';
import { same } from '../lib/jsonEqual.ts';
import { type JournalEntry, journalClearAll, journalReadAll, journalRemove } from './draftJournal.ts';
import { useLibrary } from './library.ts';
import { restorePlaylistDraftFromJournal } from './playlistOutbox.ts';
import { restoreSettingsDraftFromJournal } from './settingsDrafts.ts';
import { restoreThemeDraftFromJournal } from './themeDrafts.ts';
import { toast } from './toasts.ts';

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

/** What the page knows when it decides whether "Restore unsaved drafts?" may open (`mayPromptRecovery`). */
export type RecoveryGate = {
  /** The library has loaded. */
  loaded: boolean;
  /** The regular layout (the venue PC, a tablet), not a phone's. */
  regular: boolean;
  /** A phone or a capped session. */
  restricted: boolean;
  signedOut: boolean;
  /** This device runs services (its core's role is operate): its live keys must never meet a modal dialog. */
  operate: boolean;
  liveRunning: boolean;
  /** This PC is the fallback authority. */
  fallback: boolean;
  /** The page has had a live state from the hub since it loaded. */
  liveKnown: boolean;
  hubConnected: boolean;
  /** The page has given the hub its start-up wait (the Shell's 3 s) to answer. */
  waited: boolean;
};

/**
 * Whether the draft prompt may open now. On a device that runs services it waits until the page knows the live
 * state: after a reload the library can be there before the hub's first live state, and deciding on the empty
 * state the page starts with put the dialog over a running service, where it keeps Right and Escape to itself
 * until it is answered. With the hub unreachable nothing will say more than the page restored itself, so it
 * decides on that once the start-up wait is over.
 */
export function mayPromptRecovery(g: RecoveryGate): boolean {
  if (!g.loaded || !g.regular || g.restricted || g.signedOut) return false;
  if (!g.operate) return true;
  if (g.liveRunning || g.fallback) return false;
  return g.liveKnown || (g.waited && !g.hubConnected);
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

  const stored = await journalReadAll();
  if (stored.length === 0) return;

  const lib = useLibrary.getState().data;
  const recoverable: { key: string; entry: JournalEntry }[] = [];

  for (const item of stored) {
    const { key, entry } = item;
    switch (entry.kind) {
      case 'presentation': {
        const remote = lib.presentations.find((p) => p.id === entry.id);
        if (!remote || same(presContent(entry.draft), presContent(remote))) {
          journalRemove(key);
        } else {
          recoverable.push(item);
        }
        break;
      }
      case 'theme': {
        const remote = lib.themes.find((t) => t.id === entry.id);
        if (!remote || same(themeContent(entry.draft), themeContent(remote))) {
          journalRemove(key);
        } else {
          recoverable.push(item);
        }
        break;
      }
      case 'settings': {
        if (role !== 'operate' || same(entry.draft, lib.settings[entry.key])) {
          journalRemove(key);
        } else {
          recoverable.push(item);
        }
        break;
      }
      case 'playlist': {
        const remote = lib.playlists.find((p) => p.id === entry.id);
        if (!remote || same(playlistContent(entry.draft), playlistContent(remote))) {
          journalRemove(key);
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
    text: `Unsaved changes from an earlier session were found:\n${recoverable.map((r) => `• ${describeEntry(r.entry)}`).join('\n')}`,
    choices: [
      { value: 'discard', label: 'Discard all', tone: 'danger' },
      { value: 'restore', label: 'Restore', tone: 'primary', autoFocus: true },
    ],
  });

  if (choice === 'discard') {
    await journalClearAll();
    toast('Discarded unsaved drafts.', 'ok');
    return;
  }

  const hasPres = recoverable.some((r) => r.entry.kind === 'presentation');
  const editorMod = hasPres ? await import('../views/editor/editorStore.ts') : undefined;

  for (const { entry } of recoverable) {
    switch (entry.kind) {
      case 'presentation':
        editorMod?.restorePresentationDraftFromJournal(
          entry.id,
          entry.base,
          entry.draft,
          entry.slideId,
          entry.ui,
        );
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
  }

  toast(
    recoverable.length === 1 ? 'Restored 1 unsaved draft.' : `Restored ${recoverable.length} unsaved drafts.`,
    'ok',
  );
}
