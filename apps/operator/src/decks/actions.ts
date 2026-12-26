import { api, ApiFailure } from '@ordo/client';
import { DEFAULT_THEME, newId, type Presentation } from '@ordo/domain';
import { ACCOUNT_CODES, type Folder, type MoveEffect, type ShareReq, type SharesRes } from '@ordo/protocol';
import { removeLocal, upsertLocal, useLibrary } from '../state/library.ts';
import { useSession } from '../state/session.ts';
import { toast, whyNot } from '../state/toasts.ts';
import { choiceDialog, confirmDialog } from '../components/Confirm.tsx';
import { accessTo, hasOwners, mayManage, mayOwn } from '../lib/access.ts';
import { useUnsaved } from '../state/unsaved.ts';
import { savedDeck } from './download.ts';
import { freeName } from '../lib/copyName.ts';
import { explainSaveError } from '../views/library/PresentationsTab.tsx';
import { nameForNextUse } from './deckList.ts';
import { boothWarning, type Shared, takeOutWords } from './shareRules.ts';
import { goWhereItLands, homeListsNow, landing } from './homeStore.ts';
import { editHash } from './route.ts';
import { starterDeck, type StarterId } from './starters.ts';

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

export async function newDeck(starter: StarterId, wanted?: string): Promise<void> {
  const s = starterDeck(starter);
  // A folder that is only to be looked at takes nothing new.
  const folderId = landing(homeListsNow(), wanted);
  const p: Presentation = {
    id: newId(),
    rev: 1,
    title: s.title,
    kind: 'slides',
    meta: { tags: [] },
    ...(folderId ? { folderId } : {}),
    sections: [{ id: newId(), label: 'Slides', short: 'S', slides: s.slides }],
    arrangements: [],
    themeId: DEFAULT_THEME.id,
    archived: false,
    source: { kind: 'manual' },
  };
  try {
    const saved = await api<Presentation>('/presentations', { method: 'POST', json: p });
    upsertLocal('presentations', saved);
    goWhereItLands(folderId);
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

/** A new folder, shared at once when it is made in a team's list or in Everyone's. */
export async function makeFolder(
  name: string,
  parentId: string | undefined,
  share: ShareReq['with'] | undefined,
): Promise<Folder | undefined> {
  let f: Folder;
  try {
    f = await api<Folder>('/folders', { method: 'POST', json: { name, ...(parentId ? { parentId } : {}) } });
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

/** Into another folder, or into none (`undefined`). */
export async function moveTo(what: Shared, id: string, to: string | undefined): Promise<boolean> {
  const lib = useLibrary.getState().data;
  if (what === 'deck') {
    const deck = lib.presentations.find((p) => p.id === id);
    return !!deck && patchDeck(deck, { folderId: to });
  }
  const folder = lib.folders.find((f) => f.id === id);
  return !!folder && patchFolder(folder, { parentId: to });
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
  const text = takeOutWords(what, effect, { owner, church: !!a && !a.owner, me });
  if (text && !(await confirmDialog(`Take “${name}” out of “${from}”?`, text, 'Take it out'))) return;
  if (await moveTo(what, id, undefined))
    toast(`“${name}” is not in “${from}” any more.${owner ? ` It is with ${owner}.` : ''}`, 'ok');
}

export async function deleteFolder(f: Folder): Promise<void> {
  try {
    await api(pathOf('folder', f.id), { method: 'DELETE' });
    removeLocal('folders', f.id);
  } catch (e) {
    toast(`Could not delete “${f.name}”: ${refused(e, 'folder')}`, 'error');
  }
}

/**
 * "Remove…": asks whether a deck is put away (Archive) or deleted for good. An archived one can only be deleted, and with
 * accounts only its owner deletes one.
 */
export async function removeDeck(id: string): Promise<void> {
  const data = useLibrary.getState().data;
  const deck = data.presentations.find((p) => p.id === id);
  if (!deck) return;
  const access = accessTo(data, 'presentations', id);
  const archives = !deck.archived && mayManage(access);
  const deletes = mayOwn(access);
  if (!archives && !deletes) return;
  const used = data.playlists.filter((l) =>
    l.items.some((i) => 'presentationId' in i && i.presentationId === id),
  );
  const what = await choiceDialog({
    title: `Remove “${deck.title}”?`,
    text: [
      ...(archives
        ? [
            hasOwners(data)
              ? `Archive puts it away: it leaves everyone's lists${access.booth ? ', and Booth' : ''}. You can restore it from “Archived”, at the end of the list on the left.`
              : 'Archive puts it away. You can restore it from “Archived” on the home page.',
          ]
        : []),
      ...(deletes ? ['Delete removes it and its history for everyone, for good.'] : []),
      ...(used.length ? [`It is in ${used.map((l) => `“${l.name}”`).join(', ')}, for a service.`] : []),
    ].join('\n\n'),
    cancelValue: 'cancel',
    choices: [
      { value: 'cancel', label: 'Cancel' },
      ...(deletes ? [{ value: 'delete' as const, label: 'Delete', tone: 'danger' as const }] : []),
      ...(archives
        ? [{ value: 'archive' as const, label: 'Archive', tone: 'primary' as const, autoFocus: true }]
        : []),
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
