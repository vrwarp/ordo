import { type Plan, type Presentation, showsDeck } from '@ordo/domain';
import type { ItemAccess, MoveEffect } from '@ordo/protocol';

/*
 * What Booth says before a deck or folder leaves it or changes hands (design/34 §4.4).
 */

/** The names of the plans that use a deck. Booth has every plan, so nobody has to be asked. */
export function plansWith(plans: readonly Plan[], deck: string): string[] {
  return plans.filter((p) => showsDeck(p, deck)).map((p) => p.name || 'Untitled');
}

const named = (names: readonly string[]): string => {
  const shown = names.slice(0, 4).map((n) => `“${n}”`);
  return names.length > shown.length
    ? `${shown.join(', ')} and ${names.length - shown.length} more`
    : shown.join(', ');
};

/** The question before a deck is removed from Booth: where it stays, what no longer works, and how it comes back. */
export function removeDeckText(
  p: Pick<Presentation, 'title'>,
  a: ItemAccess,
  o: { plans: readonly string[]; running: boolean; unsaved: boolean },
): string {
  const stays = a.mine
    ? 'It stays in your decks in Decks, and you can share it with Booth again.'
    : a.owner
      ? `It is not deleted: it stays with ${a.owner.name || 'its owner'}, who can share it with Booth again.`
      : 'It is not deleted: everyone in Decks still has it.';
  return [
    `Remove “${p.title}” from Booth? ${stays}`,
    o.plans.length
      ? `${o.plans.length === 1 ? 'The plan' : `${o.plans.length} plans use it:`} ${named(o.plans)}${
          o.plans.length === 1 ? ' uses it' : ''
        }. The next Go live leaves it out.`
      : '',
    o.running ? 'The service that is running now keeps its copy until End service.' : '',
    o.unsaved ? 'Its unsaved changes on this computer are discarded.' : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}

/** The question before Booth deletes a deck of its own: it can be restored for 30 days, and what goes without it till then. */
export function trashText(
  p: Pick<Presentation, 'title'>,
  plans: readonly string[],
  unsaved: boolean,
): string {
  return [
    `Delete “${p.title}”? It goes to the trash for 30 days, and anyone in Booth can restore it.`,
    plans.length
      ? `It is in ${named(plans)}. The next Go live leaves it out, unless it is restored before.`
      : '',
    unsaved ? 'Its unsaved changes on this computer are discarded.' : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}

export function removeFolderText(name: string, a: ItemAccess, decks: number): string {
  const what =
    decks === 0
      ? ''
      : decks === 1
        ? ' The deck in it leaves Booth too, unless it’s shared with Booth separately.'
        : ` The ${decks} decks in it leave Booth too, except those shared with Booth separately.`;
  const stays = a.owner
    ? `Nothing is deleted: the folder stays with ${a.mine ? 'you' : a.owner.name || 'its owner'} in Decks.`
    : 'Nothing is deleted: everyone in Decks still has it.';
  return `Remove the folder “${name}” from Booth?${what}\n\n${stays}`;
}

/** What a move into another folder changes for people, or undefined when it changes nothing for anyone. */
export function moveText(e: MoveEffect): string | undefined {
  const list = (names: readonly string[]) => names.join(', ');
  const out = [
    e.gains.length ? `Can open it from now on: ${list(e.gains)}.` : '',
    e.loses.length ? `Can no longer open or change it as before: ${list(e.loses)}.` : '',
    e.loses.includes('Booth') ? 'It leaves Booth, and Go live leaves it out of plans.' : '',
  ].filter(Boolean);
  return out.length ? out.join('\n') : undefined;
}
