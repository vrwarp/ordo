import { ApiFailure, api } from '@ordo/client';
import type { Playlist, Presentation, Theme } from '@ordo/domain';
import { choiceDialog } from '../components/Confirm.tsx';
import { accessTo, hasOwners, mayEdit } from '../lib/access.ts';
import { same } from '../lib/jsonEqual.ts';
import {
  type JournalEntry,
  journalDrop,
  journalLeftBehind,
  journalReadAll,
  ownKey,
  type StoredDraft,
  surelyLeft,
} from './draftJournal.ts';
import { useLibrary } from './library.ts';
import { restorePlaylistDraftFromJournal } from './playlistOutbox.ts';
import { thisApp } from './session.ts';
import { PAGE_LABELS, restoreSettingsDraftFromJournal } from './settingsDrafts.ts';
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

export function describeEntry(entry: JournalEntry): string {
  switch (entry.kind) {
    case 'presentation':
      return `Presentation: ${entry.draft.title || 'Untitled presentation'}`;
    case 'theme':
      return `Theme: ${entry.draft.name || 'Untitled'}`;
    case 'settings':
      return PAGE_LABELS[entry.page ?? ''] ?? `${entry.key} settings`;
    case 'playlist':
      return `Playlist: ${entry.draft.name || 'Untitled'}`;
  }
}

/**
 * A draft of a deck the library does not have (with accounts): taken away from this person or deleted, `gone`; there
 * after all (in Booth: one that is not shared with Booth any more, but still theirs or shared with them), `there`; or not
 * known while the hub does not answer.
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
 * What earlier page loads left unsaved, looked at against the library; what is on the hub already is forgotten. `asCopies`
 * (by key): of decks this person may not change any more (design/34 §4.2), they come back as a copy. `unsure`: of a deck
 * the library does not have while the hub does not answer; left as it is, for another start.
 */
export async function draftsLeft(
  role: 'operate' | 'edit',
  more: readonly StoredDraft[] = [],
): Promise<{ drafts: StoredDraft[]; asCopies: Set<string>; unsure: StoredDraft[] }> {
  // What is unsaved on this page itself is not from an earlier session: someone may have typed before this was asked.
  const stored = [...(await journalLeftBehind()), ...more]
    .filter((d) => !useUnsaved.getState().items[ownKey(d) ?? ''])
    .sort((a, b) => a.entry.updatedAt - b.entry.updatedAt);
  const { data: lib, loaded } = useLibrary.getState();
  // Without a library there is nothing to look at them against (signing out before it came).
  if (!loaded && stored.length) return { drafts: [], asCopies: new Set(), unsure: stored };
  const drafts: StoredDraft[] = [];
  const asCopies = new Set<string>();
  const unsure: StoredDraft[] = [];
  for (const item of stored) {
    const { key, entry } = item;
    switch (entry.kind) {
      case 'presentation': {
        const remote = lib.presentations.find((p) => p.id === entry.id);
        if (!remote && hasOwners(lib)) {
          const found = await lookedFor(entry.id);
          if (found === 'gone') asCopies.add(key);
          (found === 'unknown' ? unsure : drafts).push(item);
        } else if (!remote || same(presContent(entry.draft), presContent(remote))) {
          journalDrop(item);
        } else {
          if (!mayEdit(accessTo(lib, 'presentations', entry.id))) asCopies.add(key);
          drafts.push(item);
        }
        break;
      }
      case 'theme': {
        const remote = lib.themes.find((t) => t.id === entry.id);
        if (!remote || same(themeContent(entry.draft), themeContent(remote))) {
          journalDrop(item);
        } else {
          drafts.push(item);
        }
        break;
      }
      case 'settings': {
        if (role !== 'operate' || same(entry.draft, lib.settings[entry.key])) {
          journalDrop(item);
        } else {
          drafts.push(item);
        }
        break;
      }
      case 'playlist': {
        const remote = lib.playlists.find((p) => p.id === entry.id);
        if (!remote || same(playlistContent(entry.draft), playlistContent(remote))) {
          journalDrop(item);
        } else {
          drafts.push(item);
        }
        break;
      }
    }
  }

  return { drafts, asCopies, unsure };
}

/** A hub that says nothing holds the question no longer than this. */
const ASK_HUB_MS = 3000;

/**
 * The deck of a draft as the hub has it now, if it says so in time. The library may be this computer's older copy, or from
 * just before a save that was on its way when the page was left.
 */
async function onHub({ entry }: StoredDraft): Promise<Presentation | undefined> {
  if (entry.kind !== 'presentation') return undefined;
  const now = api<Presentation>(`/presentations/${encodeURIComponent(entry.id)}`).catch(() => undefined);
  return Promise.race([now, new Promise<undefined>((r) => setTimeout(r, ASK_HUB_MS))]);
}

/**
 * Whether Decks puts a draft back and saves it without asking: nobody but this person changed the deck since (the hub has the
 * version the draft was made from, or one this person sent without getting an answer), and the page that wrote it is gone for
 * certain. `others`: every draft there is. One that waits for Done on a phone is not for the deck yet.
 */
async function unasked(d: StoredDraft, remote: Presentation | undefined, others: readonly StoredDraft[]) {
  const { entry } = d;
  if (entry.kind !== 'presentation' || entry.hub || !remote || typeof entry.base.rev !== 'number')
    return false;
  // The first save without an answer that the hub stored is the version right after.
  const own =
    remote.rev === entry.base.rev + 1 && entry.sent?.some((x) => same(presContent(x), presContent(remote)));
  if (remote.rev !== entry.base.rev && !own) return false;
  const two = others.some((x) => x !== d && x.entry.kind === 'presentation' && x.entry.id === entry.id);
  if (two || useUnsaved.getState().items[`pres:${entry.id}`]) return false;
  return surelyLeft(d);
}

/**
 * Inspect `ordo-drafts` once the library has loaded (and no live service is running on this operator PC,
 * so a modal never blocks live keys). Drops entries that already match the hub, saves what Decks can without asking
 * (`unasked`), and prompts "Restore unsaved drafts? [Restore] [Discard all]" when unrecovered work remains. `stillClear` is
 * asked again just before the dialog opens (reading the drafts takes a moment, and a service may have gone live in it): when
 * it says no, nothing opens and the next call checks afresh.
 */
export async function checkStartupDraftRecovery(
  role: 'operate' | 'edit',
  stillClear: () => boolean = () => true,
): Promise<void> {
  if (checkedThisLoad) return;
  checkedThisLoad = true;

  const { drafts, asCopies } = await draftsLeft(role);
  const recoverable: StoredDraft[] = [];
  const quiet: StoredDraft[] = [];
  const now = await Promise.all(drafts.map(onHub));
  for (const [i, d] of drafts.entries()) {
    const remote = now[i];
    // A save that landed is nothing to ask about.
    if (d.entry.kind === 'presentation' && remote && same(presContent(d.entry.draft), presContent(remote)))
      journalDrop(d);
    else if (thisApp() === 'decks' && !asCopies.has(d.key) && (await unasked(d, remote, drafts)))
      quiet.push(d);
    else recoverable.push(d);
  }
  if (quiet.length) await restoreDrafts(quiet, true);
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
      )}${asCopies.size ? '\n(*) You can no longer edit this deck. Your version will be saved as a copy.' : ''}`,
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

  await restoreDrafts(recoverable);
}

/**
 * Puts drafts back: into the page they are edited on, unsaved, or into a copy where the deck cannot be changed by this
 * person. Looked at again now, since the question may have stood open while a deck was taken away. What could not be
 * restored stays in the journal; answers its label. `quiet`: nobody was asked, and it is said when the hub has it.
 */
export async function restoreDrafts(
  items: readonly StoredDraft[],
  quiet = false,
): Promise<string | undefined> {
  const hasPres = items.some((r) => r.entry.kind === 'presentation');
  const editorMod = hasPres ? await import('../views/editor/editorStore.ts') : undefined;
  // In Decks what comes back is saved at once, from whatever page this is (decks/unsavedDecks.ts).
  if (hasPres && thisApp() === 'decks') (await import('../views/editor/useDeckEditing.ts')).savesItself();

  // Another tab may have asked the same, and somebody answered there.
  const stillThere = await journalReadAll();
  const taken = (d: StoredDraft) =>
    !stillThere.some((x) => x.entry.page === d.entry.page && x.entry.updatedAt === d.entry.updatedAt);

  let failed: string | undefined;
  const not = (entry: JournalEntry, words: string) => {
    failed ??= describeEntry(entry);
    toast(words, 'warn', 12_000);
  };
  let restored = 0;
  for (const item of items) {
    const { entry } = item;
    if (taken(item)) continue;
    if (entry.kind === 'presentation') {
      const { title } = entry.draft;
      const had = useLibrary.getState().data.presentations.some((p) => p.id === entry.id);
      const found = had ? 'there' : await lookedFor(entry.id);
      if (found === 'unknown') {
        not(
          entry,
          `“${title}” couldn’t be restored right now. The draft has been kept and will be offered again next time.`,
        );
        continue;
      }
      const lib = useLibrary.getState().data;
      const here = lib.presentations.some((p) => p.id === entry.id);
      if (found === 'gone' || (here && !mayEdit(accessTo(lib, 'presentations', entry.id)))) {
        const { keptWords, saveAsCopy } = await import('../views/editor/deckCopy.ts');
        try {
          const kept = await saveAsCopy(entry.draft);
          journalDrop(item);
          toast(keptWords(kept.saved.title, kept.left), kept.left ? 'warn' : 'ok', 10_000);
        } catch (e) {
          // The draft stays in the journal: the next start offers it again.
          not(entry, `“${title}” could not be saved as a copy yet: ${errorText(e)}`);
        }
        continue;
      }
      if (quiet)
        editorMod?.putBack.set(entry.id, () =>
          toast(`Saved changes you made earlier to “${title || 'Untitled presentation'}”.`, 'ok', 8000),
        );
      if (
        !editorMod?.restorePresentationDraftFromJournal(
          entry.id,
          entry.base,
          entry.draft,
          entry.slideId,
          entry.ui,
          entry.sent,
        )
      ) {
        editorMod?.putBack.delete(entry.id);
        not(
          entry,
          `“${title}” was also changed on this page, so the older draft wasn’t applied. It has been kept and will be offered again next time.`,
        );
        continue;
      }
    } else {
      const { data } = useLibrary.getState();
      if (
        (entry.kind === 'theme' && !data.themes.some((t) => t.id === entry.id)) ||
        (entry.kind === 'playlist' && !data.playlists.some((p) => p.id === entry.id))
      ) {
        // Nothing to put it into, as at the start.
        journalDrop(item);
        toast(
          `${describeEntry(entry)} was deleted in the meantime, so there’s nothing to restore.`,
          'warn',
          12_000,
        );
        continue;
      }
      if (entry.kind === 'theme')
        restoreThemeDraftFromJournal(entry.id, entry.base, entry.draft, entry.editing);
      else if (entry.kind === 'settings')
        restoreSettingsDraftFromJournal(entry.key, entry.base, entry.draft, entry.page);
      else restorePlaylistDraftFromJournal(entry.id, entry.baseRev, entry.draft, entry.base, entry.sent);
    }
    restored++;
    // It is this page's own draft now. Where nobody was asked, the old one goes only when this page's is kept.
    if (quiet && entry.kind === 'presentation') {
      if ((await journalReadAll()).some((x) => ownKey(x) === `pres:${entry.id}`)) journalDrop(item);
      if (!editorMod?.unsavedOf(entry.id)?.dirty) editorMod?.putBack.delete(entry.id);
    } else journalDrop(item);
  }

  if (restored && !quiet)
    toast(restored === 1 ? 'Restored 1 unsaved draft.' : `Restored ${restored} unsaved drafts.`, 'ok');
  return failed;
}
