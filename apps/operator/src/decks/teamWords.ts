import type { MeTeam, TeamRow } from '@ordo/protocol';
import type { HomeLists } from './deckList.ts';

/** What is said about teams (design/34 §4.3), apart from the network and from how it is drawn. */

export const listWords = (names: readonly string[], or = 'and'): string =>
  names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} ${or} ${names.at(-1)}`;
const some = (n: number, one: string) => (n === 1 ? `1 ${one}` : `${n} ${one}s`);
export const peopleCount = (n: number): string => (n === 1 ? '1 person' : `${n} people`);

/** "6 people, managed by Ben": told to everyone in Decks, so that they know the right team and whom to ask. */
export const aboutTeam = (t: Pick<TeamRow, 'count' | 'managers'>): string =>
  `${peopleCount(t.count)}, ${t.managers.length ? `managed by ${listWords(t.managers)}` : 'no manager'}`;

/** What a team has, its own and what is shared with it: "2 folders and 5 decks"; undefined: nothing, or not known here. */
export function teamHas(l: HomeLists | undefined, team: string, own = false): string | undefined {
  const s = l?.shelves.find((x) => x.place === `team:${team}`);
  const folders = (s?.folders.length ?? 0) + (own ? 0 : (s?.lent?.folders.length ?? 0));
  const decks = (s?.decks.length ?? 0) + (own ? 0 : (s?.lent?.decks.length ?? 0));
  const what = [...(folders ? [some(folders, 'folder')] : []), ...(decks ? [some(decks, 'deck')] : [])];
  return what.length ? listWords(what) : undefined;
}

/** Said before somebody comes into a team. */
export const joinWords = (who: string, team: string, has: string | undefined): string =>
  has
    ? `${who} can then open what ${team} has: ${has}.`
    : `${team} has nothing yet. ${who} can open what it will have.`;

/** Said before somebody goes out of a team, or leaves it (`you`). */
export function outWords(who: string, team: string, has: string | undefined, you = false): string {
  const [they, their] = you ? ['You', 'Your'] : [who, `${who}’s`];
  return [
    `${they} can no longer open what ${team} has${has ? ` (${has})` : ''}, unless it is shared with ${you ? 'you' : 'them'} in another way.`,
    `Decks that belong to ${team} stay there, also those ${you ? 'you' : 'they'} made. ${their} own decks stay ${you ? 'yours' : 'theirs'}, and what ${you ? 'you' : 'they'} shared with ${team} stays shared with it.`,
  ].join('\n\n');
}

export function newsWords(t: Pick<MeTeam, 'name' | 'news'>): string {
  const by = t.news?.by ?? 'Somebody';
  return t.news?.what === 'manager'
    ? `${by} made you a manager of ${t.name}. You can add and remove its people, and move its decks out or delete them for good.`
    : `${by} added you to the team ${t.name}. You can open and change what it has.`;
}
