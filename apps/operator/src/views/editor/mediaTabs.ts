import type { Media } from '@ordo/domain';
import type { ItemAccess, OrdoApp } from '@ordo/protocol';

/**
 * With accounts a picture is one of the church's shared media or is kept with a deck (design/34 §4.3): this person's own,
 * or someone else's in a deck they were given.
 */
export type MediaTab = 'shared' | 'mine' | 'deck';

export const MEDIA_TABS: Record<MediaTab, string> = {
  shared: 'Shared media',
  mine: 'Mine',
  deck: 'In this deck',
};

export function mediaTabOf(a: ItemAccess | undefined, app: OrdoApp): MediaTab {
  // Just uploaded here and not described by the hub yet: in Decks its maker's, in Booth the church's.
  if (!a) return app === 'decks' ? 'mine' : 'shared';
  if (!a.held) return 'shared';
  return a.mine ? 'mine' : 'deck';
}

/** Which tabs there are: a PIN has nothing of its own, and "In this deck" is there when something is in it. */
export function mediaTabs(
  media: readonly Pick<Media, 'id'>[],
  access: Record<string, ItemAccess>,
  app: OrdoApp,
  person: boolean,
  inDeck: ReadonlySet<string>,
): MediaTab[] {
  const deck = media.some((m) => inDeck.has(m.id) && mediaTabOf(access[m.id], app) === 'deck');
  return ['shared', ...(person ? (['mine'] as const) : []), ...(deck ? (['deck'] as const) : [])];
}

/** Every string of it, whole: one that is empty or has an escape in it must not shift where the next begins. */
const ID = /"((?:[^"\\]|\\.)*)"/g;
/** Every name in a deck, to look up which media it shows, wherever it shows them. */
export function namesIn(deck: unknown): Set<string> {
  return deck ? new Set([...JSON.stringify(deck).matchAll(ID)].map((m) => m[1]!)) : new Set();
}
