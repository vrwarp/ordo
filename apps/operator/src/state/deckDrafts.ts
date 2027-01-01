import { ApiFailure, api } from '@ordo/client';
import {
  type DeckDraft,
  type DeckDraftPut,
  type DeckDraftRes,
  type DeckDraftSaved,
  DRAFT_CODES,
  type DraftRow,
} from '@ordo/protocol';
import { create } from 'zustand';
import { useSession } from './session.ts';

/**
 * A person's changes that are not in a deck yet, as the hub keeps them (design/28 §17.4, ADR 0030): made on a phone,
 * there on every device they sign in on. A PIN has none: what it changes stays on its phone.
 */

/** Somebody is signed in with an account, so there is a place for their drafts. */
export const keepsDrafts = (): boolean => !!useSession.getState().me?.person;

const at = (id: string) => `/presentations/${encodeURIComponent(id)}/draft`;

type State = {
  /** By deck; undefined: not asked yet. */
  rows?: Record<string, DraftRow>;
};
export const useDeckDrafts = create<State>(() => ({}));

const setRow = (id: string, row: DraftRow | undefined) =>
  useDeckDrafts.setState((s) => {
    if (!s.rows || (!row && !s.rows[id])) return s;
    const { [id]: _was, ...rest } = s.rows;
    return { rows: row ? { ...rest, [id]: row } : rest };
  });

/** Ask for all of them (Home). Never throws: without an answer the last one stays, and it is false. */
export async function askDrafts(): Promise<boolean> {
  if (!keepsDrafts()) {
    useDeckDrafts.setState({ rows: undefined });
    return true;
  }
  try {
    const list = await api<DraftRow[]>('/drafts');
    useDeckDrafts.setState({ rows: Object.fromEntries(list.map((d) => [d.presentationId, d])) });
    return true;
  } catch {
    /* an older hub, or none: the decks are listed without the note */
    return false;
  }
}

/** The draft of one deck. Throws when the hub could not be asked, or the deck is not there for this person. */
export async function getDraft(id: string): Promise<DeckDraft | undefined> {
  if (!keepsDrafts()) return undefined;
  return (await api<DeckDraftRes>(at(id))).draft;
}

/** What became of a draft that was sent: `changed`: another device of theirs has saved one meanwhile. */
export type PutResult = DeckDraftSaved | 'changed';

export async function putDraft(
  id: string,
  d: DeckDraftPut & { base: NonNullable<DeckDraftPut['base']> },
): Promise<PutResult> {
  const { base, ...rest } = d;
  const send = (json: DeckDraftPut) => api<DeckDraftSaved>(at(id), { method: 'PUT', json });
  try {
    return await send(rest).catch((e) => {
      // The hub has let go of the version it was made from: it gets this phone's copy of it.
      if (e instanceof ApiFailure && e.code === DRAFT_CODES.base) return send({ ...rest, base });
      throw e;
    });
  } catch (e) {
    if (e instanceof ApiFailure && e.code === DRAFT_CODES.changed) return 'changed';
    throw e;
  }
}

/** `rev`: only that one, not what another device saved after it. */
export async function dropDraftOnHub(id: string, rev?: number): Promise<void> {
  if (keepsDrafts()) await api(`${at(id)}${rev === undefined ? '' : `?rev=${rev}`}`, { method: 'DELETE' });
  setRow(id, undefined);
}

/** It was put in with a save: the hub let go of it then. */
export const draftPutIn = (id: string): void => setRow(id, undefined);
