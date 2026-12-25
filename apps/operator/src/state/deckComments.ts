import { api } from '@ordo/client';
import { useEffect } from 'react';
import { create } from 'zustand';
import type { Comment } from '../components/Comments.tsx';
import { useLocks } from './slideLocks.ts';
import { errorText, toast } from './toasts.ts';

/** The comments of the deck open in Decks' editor, read again every ten seconds (design/31 W11). */
const POLL_MS = 10_000;
export const useComments = create<{ deckId?: string; list: Comment[] }>(() => ({ list: [] }));

const path = (deck: string) => `/presentations/${encodeURIComponent(deck)}/comments`;
/** Counts up with every write: an answer to a read that started before one is old. */
let writes = 0;

export function useDeckComments(deckId: string): void {
  useEffect(() => {
    let alive = true;
    useComments.setState({ deckId, list: [] });
    const read = async () => {
      const at = writes;
      try {
        const list = await api<Comment[]>(path(deckId));
        if (alive && at === writes) useComments.setState({ list });
      } catch {
        // The next read may do better; the comments shown stay.
      }
    };
    void read();
    const t = setInterval(() => {
      if (!document.hidden) void read();
    }, POLL_MS);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [deckId]);
}

async function write(deck: string, sub: string, method: string, json?: unknown): Promise<boolean> {
  writes++;
  try {
    const list = await api<Comment[]>(path(deck) + sub, { method, ...(json ? { json } : {}) });
    writes++;
    if (useComments.getState().deckId === deck) useComments.setState({ list });
    return true;
  } catch (e) {
    toast(`The comment was not saved: ${errorText(e)}`, 'error');
    return false;
  }
}

const me = () => useLocks.getState().name;
export const addComment = (deck: string, slideId: string, text: string, replyTo?: string) =>
  write(deck, '', 'POST', { slideId, text, name: me(), ...(replyTo ? { replyTo } : {}) });
export const resolveComment = (deck: string, id: string, resolved: boolean) =>
  write(deck, `/${encodeURIComponent(id)}`, 'PUT', { resolved, name: me() });
export const deleteComment = (deck: string, id: string) =>
  write(deck, `/${encodeURIComponent(id)}`, 'DELETE');
