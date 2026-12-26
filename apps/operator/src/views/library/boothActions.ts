import { api } from '@ordo/client';
import type { Presentation } from '@ordo/domain';
import type { Folder, MoveEffect, ShareReq, SharesRes } from '@ordo/protocol';
import { confirmDialog } from '../../components/Confirm.tsx';
import { accessTo } from '../../lib/access.ts';
import { moveText, playlistsWith, removeDeckText, removeFolderText } from '../../lib/boothDeck.ts';
import { removeLocal, useLibrary } from '../../state/library.ts';
import { errorText, toast } from '../../state/toasts.ts';
import { useUnsaved } from '../../state/unsaved.ts';

export { saidTrashed } from '../../services/trash.ts';

/** What Booth does with the decks and folders others share with it (design/34 §4.4). */

const OUT: ShareReq = { with: { kind: 'booth' }, can: null };

/** Take a deck out of Booth, after saying what that means. True: it is out. */
export async function removeDeckFromBooth(p: Presentation, running: boolean): Promise<boolean> {
  const { access, playlists } = useLibrary.getState().data;
  const unsaved = useUnsaved.getState().items[`pres:${p.id}`];
  const text = removeDeckText(p, accessTo({ access }, 'presentations', p.id), {
    playlists: playlistsWith(playlists, p.id),
    running,
    unsaved: !!unsaved,
  });
  if (!(await confirmDialog('Remove from Booth', text, 'Remove from Booth', true))) return false;
  try {
    await api<SharesRes>(`/presentations/${encodeURIComponent(p.id)}/shares`, { method: 'PUT', json: OUT });
  } catch (e) {
    toast(`Could not remove “${p.title}” from Booth: ${errorText(e)}`, 'error');
    return false;
  }
  // Only once it is out: a refused removal keeps what was typed.
  await unsaved?.discard();
  removeLocal('presentations', p.id);
  toast(`“${p.title}” is no longer in Booth.`, 'ok');
  return true;
}

export async function removeFolderFromBooth(f: Folder): Promise<boolean> {
  const { access, presentations } = useLibrary.getState().data;
  const decks = presentations.filter((p) => p.folderId === f.id).length;
  const text = removeFolderText(f.name, accessTo({ access }, 'folders', f.id), decks);
  if (!(await confirmDialog('Remove from Booth', text, 'Remove from Booth', true))) return false;
  try {
    await api<SharesRes>(`/folders/${encodeURIComponent(f.id)}/shares`, { method: 'PUT', json: OUT });
  } catch (e) {
    toast(`Could not remove “${f.name}” from Booth: ${errorText(e)}`, 'error');
    return false;
  }
  removeLocal('folders', f.id);
  toast(`“${f.name}” is no longer in Booth.`, 'ok');
  return true;
}

/**
 * Whether to go on with moving a deck: asked only when the move changes who can open it, as a folder's shares count for
 * what is in it.
 */
export async function moveAgreed(p: Presentation, folderId: string): Promise<boolean> {
  let text: string | undefined;
  try {
    const to = folderId ? `?to=${encodeURIComponent(folderId)}` : '';
    text = moveText(await api<MoveEffect>(`/presentations/${encodeURIComponent(p.id)}/move${to}`));
  } catch (e) {
    toast(`Could not move “${p.title}”: ${errorText(e)}`, 'error');
    return false;
  }
  return !text || confirmDialog('Move to folder', `Move “${p.title}”?\n\n${text}`, 'Move');
}
