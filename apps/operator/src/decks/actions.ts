import { api, ApiFailure } from '@ordo/client';
import { DEFAULT_THEME, newId, type Presentation } from '@ordo/domain';
import { ACCOUNT_CODES, type Folder, type ShareReq, type SharesRes } from '@ordo/protocol';
import { removeLocal, upsertLocal, useLibrary } from '../state/library.ts';
import { useSession } from '../state/session.ts';
import { toast, whyNot } from '../state/toasts.ts';
import { freeName } from '../lib/copyName.ts';
import { explainSaveError } from '../views/library/PresentationsTab.tsx';
import { nameForNextUse } from './deckList.ts';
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
 * (design/31 W4) stay behind. A person's copy is their own and private (design/32 §4.2), so it leaves the folder, whose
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

export async function patchDeck(p: Presentation, patch: Partial<Presentation>): Promise<boolean> {
  const next = { ...p, ...patch };
  try {
    upsertLocal(
      'presentations',
      await api<Presentation>(`/presentations/${p.id}`, { method: 'PUT', json: next }),
    );
    return true;
  } catch (e) {
    const gone = e instanceof ApiFailure && e.status === 404;
    toast(`Could not save “${next.title}”: ${gone ? refused(e, 'deck') : explainSaveError(e)}`, 'error');
    return false;
  }
}

export async function deleteDeck(p: Presentation): Promise<void> {
  try {
    await api(`/presentations/${encodeURIComponent(p.id)}`, { method: 'DELETE' });
    removeLocal('presentations', p.id);
  } catch (e) {
    toast(`Could not delete “${p.title}”: ${refused(e, 'deck')}`, 'error');
  }
}

// ---- folders and shares (accounts) ----

/** One share added, changed or (`can: null`) ended. */
export const putShare = (at: string, share: ShareReq): Promise<SharesRes> =>
  api<SharesRes>(`${at}/shares`, { method: 'PUT', json: share });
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
  try {
    upsertLocal(
      'folders',
      await api<Folder>(pathOf('folder', f.id), { method: 'PUT', json: { ...f, ...patch } }),
    );
    return true;
  } catch (e) {
    toast(`Could not change “${f.name}”: ${refused(e, 'folder')}`, 'error');
    return false;
  }
}

export async function deleteFolder(f: Folder): Promise<void> {
  try {
    await api(pathOf('folder', f.id), { method: 'DELETE' });
    removeLocal('folders', f.id);
  } catch (e) {
    toast(`Could not delete “${f.name}”: ${refused(e, 'folder')}`, 'error');
  }
}
