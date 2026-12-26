import { api } from '@ordo/client';
import { ACCOUNT_ROUTES, type FileNews, type FileNewsSeen } from '@ordo/protocol';
import { create } from 'zustand';
import { useLibrary } from '../state/library.ts';
import { useSession } from '../state/session.ts';
import { toast } from '../state/toasts.ts';
import { moveTo, outOfBoothAgreed, pathOf, putShare, refused } from './actions.ts';

/**
 * What others changed about who has one's own decks and folders (design/34 §4.2), until its owner says OK. Asked for when
 * Home opens and when the hub says something new about access: a change by somebody else always does.
 */
export const useFileNews = create<{ news: FileNews[] }>(() => ({ news: [] }));

let asked = 0;
export async function loadFileNews(): Promise<void> {
  const mine = ++asked;
  try {
    const news = await api<FileNews[]>(ACCOUNT_ROUTES.fileNews);
    if (mine === asked) useFileNews.setState({ news });
  } catch {
    // Asked again at the next change.
  }
}

const SETTLE_MS = 300;
/** While Home is open. Nothing for a PIN session, which owns nothing, or on a hub without accounts. */
export function followFileNews(): () => void {
  if (!useSession.getState().me?.person || !useLibrary.getState().data.access) return () => {};
  void loadFileNews();
  let was = useLibrary.getState().data.access;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const off = useLibrary.subscribe((s) => {
    if (s.data.access === was) return;
    was = s.data.access;
    clearTimeout(timer);
    timer = setTimeout(() => void loadFileNews(), SETTLE_MS);
  });
  return () => {
    off();
    clearTimeout(timer);
    asked++;
    useFileNews.setState({ news: [] });
  };
}

const drop = (n: FileNews) =>
  useFileNews.setState((s) => ({
    news: s.news.filter((x) => !(x.kind === n.kind && x.id === n.id && x.about === n.about)),
  }));

export async function newsOk(list: readonly FileNews[]): Promise<void> {
  try {
    for (const n of list) {
      const json: FileNewsSeen = { kind: n.kind, id: n.id, about: n.about, at: n.at };
      await api(ACCOUNT_ROUTES.fileNews, { method: 'POST', json });
      drop(n);
    }
    // What changed since these lines were drawn is there still.
    void loadFileNews();
  } catch (e) {
    toast(refused(e, 'deck'), 'error');
  }
}

/** Puts it back as it was, by an ordinary share or move of the owner's; the hub then has nothing left to tell. */
export async function undoNews(n: FileNews): Promise<void> {
  const what = n.kind === 'folder' ? 'folder' : 'deck';
  if (n.move) {
    const { from } = n.move;
    if (await moveTo(what, n.id, from ? { folder: from.id } : {}, n.name)) drop(n);
    return;
  }
  if (n.left) {
    if (await moveTo(what, n.id, { place: n.left.place }, n.name, n.left.name)) drop(n);
    return;
  }
  if (n.link) {
    try {
      await api(`/presentations/${n.id}/links/${n.about.slice('link:'.length)}`, { method: 'DELETE' });
      drop(n);
    } catch (e) {
      toast(refused(e, what), 'error', 8000);
    }
    return;
  }
  const { share } = n;
  if (!share) return;
  if (share.with.kind === 'booth' && !share.was && !(await outOfBoothAgreed(what, n.id))) return;
  try {
    await putShare(pathOf(what, n.id), { with: share.with, can: share.was ?? null });
    drop(n);
  } catch (e) {
    toast(refused(e, what), 'error', 8000);
  }
}
