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

/** What a team has, as one of its people sees it: "2 folders and 5 decks"; undefined: nothing, or not known here. */
export function teamHas(l: HomeLists | undefined, team: string): string | undefined {
  const s = l?.shelves.find((x) => x.place === `team:${team}`);
  const what = [
    ...(s?.folders.length ? [some(s.folders.length, 'folder')] : []),
    ...(s?.decks.length ? [some(s.decks.length, 'deck')] : []),
  ];
  return what.length ? listWords(what) : undefined;
}

/** Said before somebody comes into a team. */
export const joinWords = (who: string, team: string, has: string | undefined): string =>
  has
    ? `${who} can then open what is shared with ${team}: ${has}.`
    : `Nothing is shared with ${team} yet. ${who} can open what will be.`;

/** Said before somebody goes out of a team, or leaves it (`you`). */
export function outWords(who: string, team: string, has: string | undefined, you = false): string {
  const [they, their] = you ? ['You', 'Your'] : [who, `${who}’s`];
  return [
    `${they} can no longer open what is shared with ${team}${has ? ` (${has})` : ''}, unless it is shared with ${you ? 'you' : 'them'} in another way.`,
    `${their} own decks stay ${you ? 'yours' : 'theirs'}, and what ${you ? 'you' : 'they'} shared with ${team} stays shared with it.`,
  ].join('\n\n');
}

export function newsWords(t: Pick<MeTeam, 'name' | 'news'>): string {
  const by = t.news?.by ?? 'Somebody';
  return t.news?.what === 'manager'
    ? `${by} made you a manager of ${t.name}. You can add and remove its people.`
    : `${by} added you to the team ${t.name}. You can open what is shared with it.`;
}
