import type { Presentation } from '@ordo/domain';
import { addSent } from '../../../lib/sent.ts';
import { same } from '../merge.ts';

/*
 * What was sent to the hub and not answered, and whether a draft is unsaved (part of the editor's store, editorStore.ts).
 */

export const content = (p: Presentation) => {
  const { rev: _rev, createdAt: _c, updatedAt: _u, ...rest } = p;
  return rest;
};

/**
 * What was sent and not answered, by deck: the hub may have stored it all the same (the line broke before the answer), and
 * the version that then comes back from it is this page's own, not somebody else's. Until the hub has said what it has, the
 * deck counts as unsaved, also when everything was undone.
 */
export const unanswered = new Map<string, Presentation[]>();

export const noteSent = (sent: Presentation): void => {
  unanswered.set(sent.id, addSent(unanswered.get(sent.id), sent));
};

/** The hub said no to this one. */
export function refusedSent(sent: Presentation): void {
  const left = unanswered.get(sent.id)?.filter((x) => x !== sent);
  if (left?.length) unanswered.set(sent.id, left);
  else unanswered.delete(sent.id);
}

export function isDraftDirty(base: Presentation | undefined, draft: Presentation | undefined): boolean {
  if (!base || !draft) return false;
  if (unanswered.has(base.id)) return true;
  if (draft === base) return false;
  return !same(content(draft), content(base));
}

export const sentBefore = (theirs: Presentation): Presentation | undefined =>
  unanswered.get(theirs.id)?.find((x) => same(content(x), content(theirs)));
