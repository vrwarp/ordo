import { api, ApiFailure } from '@ordo/client';
import { DEFAULT_THEME, isTemplate, newId, type Presentation } from '@ordo/domain';
import {
  ACCOUNT_CODES,
  ACCOUNT_ROUTES,
  type Folder,
  type MoveEffect,
  type MoveReq,
  type MoveRes,
  type ShareReq,
  type SharesRes,
} from '@ordo/protocol';
import { removeLocal, upsertLocal, useLibrary } from '../state/library.ts';
import { useSession } from '../state/session.ts';
import { toast, whyNot } from '../state/toasts.ts';
import { choiceDialog, confirmDialog } from '../components/Confirm.tsx';
import { accessTo, hasOwners, teamOf } from '../lib/access.ts';
import { playlistsWith } from '../lib/boothDeck.ts';
import { useUnsaved } from '../state/unsaved.ts';
import { savedDeck } from './download.ts';
import { freeName } from '../lib/copyName.ts';
import { explainSaveError } from '../views/library/PresentationsTab.tsx';
import { nameForNextUse } from './deckList.ts';
import { boothWarning, type Shared, takeOutWords } from './shareRules.ts';
import { goWhereItLands, homeListsNow, landing, placeQuery } from './homeStore.ts';
import { editHash } from './route.ts';
import { newStarterDeck, type StarterId } from './starters.ts';
import { noteUsed } from './templateUse.ts';
import { keepStarted, noteStarted } from './untouched.ts';
import { saidTrashed } from '../services/trash.ts';

/**
 * What the hub refused, in plain words: its own sentence, except where it can only say that an item is not there. To
 * whoever had it on the page that means that it was deleted or is not shared with them any more.
 */
export function refused(e: unknown, what: 'deck' | 'folder'): string {
  if (homeListsNow() && e instanceof ApiFailure && e.status === 404 && e.code !== ACCOUNT_CODES.accountsOff)
    return `This ${what} is not here for you any more. It was deleted, or nobody shares it with you now.`;
  if (e instanceof ApiFailure && e.status === 423) return explainSaveError(e);
  return whyNot(e);
}

/** `team`: whose it is when it goes into no folder (`newIn`). */
export async function newDeck(starter: StarterId, wanted?: string, team?: string): Promise<void> {
  const s = newStarterDeck(starter);
  // A folder that is only to be looked at takes nothing new.
  const folderId = landing(homeListsNow(), wanted);
  const p: Presentation = {
    id: newId(),
    rev: 1,
    title: s.title,
    kind: 'slides',
    meta: { tags: [], ...(s.look ? { look: s.look } : {}) },
    ...(folderId ? { folderId } : {}),
    sections: [{ id: newId(), label: 'Slides', short: 'S', slides: s.slides }],
    arrangements: [],
    themeId: DEFAULT_THEME.id,
    archived: false,
    source: { kind: 'manual' },
  };
  try {
    const query = folderId ? '' : placeQuery(team);
    const saved = await api<Presentation>(`/presentations${query && `?${query}`}`, {
      method: 'POST',
      json: p,
    });
    upsertLocal('presentations', saved);
    goWhereItLands(folderId, team);
    if (starter !== 'blank') noteUsed(`starter-${starter}`);
    noteStarted(saved.id);
    location.hash = editHash(saved.id);
  } catch (e) {
    toast(`Could not make a deck: ${refused(e, 'folder')}`, 'error');
  }
}

/**
 * "Make a copy": named for the coming Sunday (J14), and opened. Second versions a lost slide lock left hidden
 * (design/31 W4) stay behind. A person's copy is their own and private (design/34 §4.2), so it leaves the folder, whose
 * shares would be the copy's too.
 */
export async function copyDeck(p: Presentation): Promise<void> {
  const { createdAt: _c, updatedAt: _u, folderId, ...rest } = structuredClone(p);
  const lists = homeListsNow();
  const mine = !!lists && !!useSession.getState().me?.person;
  const into = mine ? undefined : landing(lists, folderId);
  const copy: Presentation = {
    ...rest,
    ...(into ? { folderId: into } : {}),
    archived: false,
    id: newId(),
    rev: 1,
    // A copy of a numbered copy is a copy for that Sunday too, not one more thing in its name.
    title: freeName(
      nameForNextUse(p.title.replace(/( \([A-Z][a-z]{2} \d{1,2}\)) \d+$/, '$1')),
      useLibrary.getState().data.presentations,
    ),
    sections: rest.sections.map((s) => ({ ...s, slides: s.slides.filter((sl) => !sl.secondOf) })),
  };
  try {
    const saved = await api<Presentation>(`/presentations?copyOf=${encodeURIComponent(p.id)}`, {
      method: 'POST',
      json: copy,
    });
    upsertLocal('presentations', saved);
    if (mine) {
      goWhereItLands(undefined);
      toast(`“${saved.title}” is in My decks. Only you can open it.`, 'ok');
    }
    location.hash = editHash(saved.id);
  } catch (e) {
    toast(`Could not copy “${p.title}”: ${refused(e, 'deck')}`, 'error');
  }
}

/**
 * Whether the hub says that this person has the item. Somebody who moves another's deck may lose it by that, and the hub's
 * word may be here before its answer: the answer must not bring it back.
 */
const said = (kind: 'presentations' | 'folders', id: string): boolean =>
  !!useLibrary.getState().data.access?.[kind][id];

export async function patchDeck(p: Presentation, patch: Partial<Presentation>): Promise<boolean> {
  const next = { ...p, ...patch };
  const had = said('presentations', p.id);
  try {
    const saved = await api<Presentation>(`/presentations/${p.id}`, { method: 'PUT', json: next });
    if (!had || said('presentations', p.id)) upsertLocal('presentations', saved);
    return true;
  } catch (e) {
    const gone = e instanceof ApiFailure && e.status === 404;
    toast(`Could not save “${next.title}”: ${gone ? refused(e, 'deck') : explainSaveError(e)}`, 'error');
    return false;
  }
}

async function deleteDeck(p: Presentation): Promise<boolean> {
  try {
    await api(`/presentations/${encodeURIComponent(p.id)}`, { method: 'DELETE' });
    removeLocal('presentations', p.id);
    return true;
  } catch (e) {
    toast(`Could not delete “${p.title}”: ${refused(e, 'deck')}`, 'error');
    return false;
  }
}

// ---- folders and shares (accounts) ----

/** One share added, changed or (`can: null`) ended. */
export const putShare = (at: string, share: ShareReq): Promise<SharesRes> =>
  api<SharesRes>(`${at}/shares`, { method: 'PUT', json: share });
/** Whether to go on with taking it out of Booth: asked only when playlists use it. */
export async function outOfBoothAgreed(what: Shared, id: string): Promise<boolean> {
  const now = await api<SharesRes>(`${pathOf(what, id)}/shares`).catch(() => undefined);
  const warning = boothWarning(now?.playlists, what);
  return !warning || confirmDialog('Remove from Booth?', warning, 'Remove from Booth', true);
}
export const pathOf = (kind: 'deck' | 'folder', id: string): string =>
  `/${kind === 'deck' ? 'presentations' : 'folders'}/${encodeURIComponent(id)}`;

/** A new folder: a team's when it is made on its page, and shared at once when it is made in Everyone's. */
export async function makeFolder(
  name: string,
  parentId: string | undefined,
  share: ShareReq['with'] | undefined,
  team?: string,
): Promise<Folder | undefined> {
  let f: Folder;
  try {
    const query = parentId ? '' : placeQuery(team);
    f = await api<Folder>(`/folders${query && `?${query}`}`, {
      method: 'POST',
      json: { name, ...(parentId ? { parentId } : {}) },
    });
  } catch (e) {
    toast(`Could not make the folder: ${refused(e, 'folder')}`, 'error');
    return undefined;
  }
  upsertLocal('folders', f);
  if (share)
    try {
      await putShare(pathOf('folder', f.id), { with: share, can: 'edit' });
    } catch (e) {
      toast(
        `“${f.name}” is made, but only you can open it. Sharing it did not work: ${refused(e, 'folder')}`,
        'error',
        10_000,
      );
    }
  return f;
}

export async function patchFolder(f: Folder, patch: Partial<Folder>): Promise<boolean> {
  const had = said('folders', f.id);
  try {
    const saved = await api<Folder>(pathOf('folder', f.id), { method: 'PUT', json: { ...f, ...patch } });
    if (!had || said('folders', f.id)) upsertLocal('folders', saved);
    return true;
  } catch (e) {
    toast(`Could not change “${f.name}”: ${refused(e, 'folder')}`, 'error');
    return false;
  }
}

const UNDO_SAID_MS = 15_000;
/**
 * Into a folder, or to the top of a place; `{}`: out of its folder. It may change hands by that, and be out of this person's
 * reach: so the message has Undo, for as long as it is there (the hub allows it for ten minutes).
 */
export async function moveTo(
  what: Shared,
  id: string,
  to: MoveReq,
  name: string,
  where?: string,
): Promise<boolean> {
  keepStarted(id);
  try {
    const { undo } = await api<MoveRes>(`${pathOf(what, id)}/move`, { method: 'POST', json: to });
    toast(where ? `“${name}” is in ${where} now.` : `“${name}” is moved.`, 'ok', UNDO_SAID_MS, {
      label: 'Undo',
      run: () => void undoMove(undo, name),
    });
    return true;
  } catch (e) {
    toast(`Could not move “${name}”: ${refused(e, what)}`, 'error', 8000);
    return false;
  }
}

async function undoMove(undo: string, name: string): Promise<void> {
  try {
    await api(`${ACCOUNT_ROUTES.moves}/${encodeURIComponent(undo)}/undo`, { method: 'POST' });
    toast(`“${name}” is back where it was.`, 'ok');
  } catch (e) {
    toast(whyNot(e), 'error', 8000);
  }
}

/** Ends what a deck or folder is lent to a team, or to Booth. */
export async function unlend(what: Shared, id: string, name: string, team: string, teamName: string) {
  if (team === 'booth' && !(await outOfBoothAgreed(what, id))) return;
  try {
    const w: ShareReq['with'] = team === 'booth' ? { kind: 'booth' } : { kind: 'team', id: team };
    await putShare(pathOf(what, id), { with: w, can: null });
    toast(`“${name}” is not shared with ${teamName} any more.`, 'ok');
  } catch (e) {
    toast(refused(e, what), 'error', 8000);
  }
}

/** Out of its folder, back with its owner alone: asked first only when somebody loses it by that. */
export async function takeOut(what: Shared, id: string): Promise<void> {
  const { presentations, folders, access } = useLibrary.getState().data;
  const deck = what === 'deck' ? presentations.find((p) => p.id === id) : undefined;
  const folder = what === 'folder' ? folders.find((f) => f.id === id) : undefined;
  const name = deck?.title ?? folder?.name;
  if (name === undefined) return;
  const from = folders.find((f) => f.id === (deck?.folderId ?? folder?.parentId))?.name ?? '';
  const a = access?.[what === 'deck' ? 'presentations' : 'folders'][id];
  const owner = a?.mine ? undefined : a?.owner?.name;
  let effect: MoveEffect;
  try {
    effect = await api<MoveEffect>(`${pathOf(what, id)}/move?to=`);
  } catch (e) {
    toast(`Could not take “${name}” out: ${refused(e, what)}`, 'error');
    return;
  }
  const me = useSession.getState().me?.person?.name;
  // In a team it stays the team's, at the top of its page.
  const team = a && teamOf(a) ? (a.owner?.name ?? 'Booth') : undefined;
  const text = takeOutWords(what, effect, { owner: team ? undefined : owner, team, me });
  if (text && !(await confirmDialog(`Take “${name}” out of “${from}”?`, text, 'Take it out'))) return;
  await moveTo(what, id, {}, name, team ?? (a?.mine ? 'My decks' : `the decks of ${owner ?? 'its owner'}`));
}

export async function deleteFolder(f: Folder): Promise<void> {
  try {
    await api(pathOf('folder', f.id), { method: 'DELETE' });
    removeLocal('folders', f.id);
    void saidTrashed(f.id, f.name);
  } catch (e) {
    toast(`Could not delete “${f.name}”: ${refused(e, 'folder')}`, 'error');
  }
}

/** "“Sunday” and “Easter”": the playlists a deck is in, for a question before it goes. */
const usedBy = (id: string): string =>
  playlistsWith(useLibrary.getState().data.playlists, id)
    .map((n) => `“${n}”`)
    .join(', ');

/** Puts a deck away: it leaves every list, and stays where it lives. Asked first when a playlist needs it. */
export async function archiveDeck(id: string): Promise<void> {
  const deck = useLibrary.getState().data.presentations.find((p) => p.id === id);
  if (!deck) return;
  const used = usedBy(id);
  if (
    used &&
    !(await confirmDialog(
      `Archive “${deck.title}”?`,
      `It is in ${used}, for a service. It leaves everyone’s lists, and you can restore it from “Archived”.`,
      'Archive',
    ))
  )
    return;
  // What its editor has not saved yet is saved first.
  const p = await savedDeck(id);
  if (!p || !(await patchDeck(p, { archived: true }))) return;
  toast(`“${p.title}” is archived.`, 'ok', 12_000, {
    label: 'Undo',
    run: () => {
      const now = useLibrary.getState().data.presentations.find((x) => x.id === id);
      if (now) void restoreDeck(now);
    },
  });
  location.hash = '#/';
}

/** Deletes a deck: into the trash of the place it lives in, for 30 days. */
export async function trashDeck(id: string): Promise<void> {
  const data = useLibrary.getState().data;
  const deck = data.presentations.find((p) => p.id === id);
  if (!deck) return;
  const a = accessTo(data, 'presentations', id);
  const team = teamOf(a);
  const used = usedBy(id);
  const template = isTemplate(deck);
  const text = [
    ...(template ? ['Nobody can start a deck from it any more. Decks made from it stay as they are.'] : []),
    `It goes to the trash for 30 days. ${team ? `Anyone in ${a.owner?.name ?? 'Booth'} can restore it.` : 'You can restore it.'}`,
    ...(!team && (a.shared || a.booth || a.everyone || a.teams?.length)
      ? template
        ? []
        : ['The people you share it with lose it too.']
      : []),
    ...(used ? [`It is in ${used}. A service leaves it out while it is in the trash.`] : []),
  ].join('\n\n');
  if (!(await confirmDialog(`Delete “${deck.title}”?`, text, 'Delete', true))) return;
  if (!(await deleteDeck(deck))) return;
  await useUnsaved.getState().items[`pres:${id}`]?.discard();
  void saidTrashed(id, deck.title);
  location.hash = template ? '#/templates' : '#/';
}

/**
 * "Remove…", on a hub without accounts, which has no trash: asks whether a deck is put away (Archive) or deleted for good. An
 * archived one can only be deleted.
 */
export async function removeDeck(id: string): Promise<void> {
  const data = useLibrary.getState().data;
  if (hasOwners(data)) return trashDeck(id);
  const deck = data.presentations.find((p) => p.id === id);
  if (!deck) return;
  const used = usedBy(id);
  const what = await choiceDialog({
    title: `Remove “${deck.title}”?`,
    text: [
      ...(deck.archived
        ? []
        : ['Archive puts it away. You can restore it from “Archived” on the home page.']),
      'Delete removes it and its history for everyone, for good.',
      ...(used ? [`It is in ${used}, for a service.`] : []),
    ].join('\n\n'),
    cancelValue: 'cancel',
    choices: [
      { value: 'cancel', label: 'Cancel' },
      { value: 'delete' as const, label: 'Delete', tone: 'danger' as const },
      ...(deck.archived
        ? []
        : [{ value: 'archive' as const, label: 'Archive', tone: 'primary' as const, autoFocus: true }]),
    ],
  });
  if (what === 'archive') {
    // What its editor has not saved yet is saved first.
    const p = await savedDeck(id);
    if (!p || !(await patchDeck(p, { archived: true }))) return;
    toast(`“${p.title}” is archived.`, 'ok');
  } else if (what === 'delete') {
    if (!(await deleteDeck(deck))) return;
    await useUnsaved.getState().items[`pres:${id}`]?.discard();
    toast(`“${deck.title}” is deleted.`, 'ok');
  } else return;
  location.hash = '#/';
}

export async function restoreDeck(p: Presentation): Promise<void> {
  if (await patchDeck(p, { archived: false })) toast(`“${p.title}” is back with the other decks.`, 'ok');
}
