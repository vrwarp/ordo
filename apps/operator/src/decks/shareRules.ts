import type {
  FileNews,
  ItemAccess,
  MoveEffect,
  ShareCan,
  SharesRes,
  ShareTargets,
  ShareWith,
} from '@ordo/protocol';
import { TEAM_OWNER } from '@ordo/protocol';
import { teamOf } from '../lib/access.ts';
import { aboutTeam, listWords } from './teamWords.ts';

/** What the Share window shows and offers (design/34 §4.2), apart from how it is drawn. */

export type Shared = 'deck' | 'folder';
export const CAN: Record<ShareCan, string> = { view: 'can view', edit: 'can edit' };

const keyOf = (w: ShareWith): string => ('id' in w ? `${w.kind}:${w.id}` : w.kind);

/** Everything one person, team, Booth or everyone has of an item: its own share, and those of the folders above. */
export type ShareLine = {
  key: string;
  with: ShareWith;
  name: string;
  own?: ShareCan;
  /** What comes from a folder: the strongest one. Without a name: a folder this person may not see. */
  folder?: { can: ShareCan; id?: string; name?: string };
  can: ShareCan;
};

/** Booth and everyone always have a line; people and teams by name, those with a share of their own first. */
export function shareLines(res: Pick<SharesRes, 'shares'>): {
  booth: Partial<ShareLine>;
  everyone: Partial<ShareLine>;
  others: ShareLine[];
} {
  const lines = new Map<string, ShareLine>();
  for (const s of res.shares) {
    const key = keyOf(s.with);
    const line: ShareLine = lines.get(key) ?? { key, with: s.with, name: s.name ?? '', can: s.can };
    if (!s.folder) line.own = s.can;
    else if (!line.folder || (line.folder.can === 'view' && s.can === 'edit'))
      line.folder = { ...s.folder, can: s.can };
    if (s.can === 'edit') line.can = 'edit';
    lines.set(key, line);
  }
  const { booth, everyone, ...rest } = Object.fromEntries(lines) as Record<string, ShareLine>;
  return {
    booth: booth ?? {},
    everyone: everyone ?? {},
    others: Object.values(rest).sort(
      (a, b) => Number(!a.own) - Number(!b.own) || a.name.localeCompare(b.name),
    ),
  };
}

/**
 * What can be chosen for a line. A folder's share cannot be made less on what is inside it: with "can edit" from a folder
 * there is nothing to choose, with "can view" only to give more.
 */
export function shareChoices(line: Pick<ShareLine, 'folder'>): (ShareCan | 'none')[] {
  if (line.folder?.can === 'edit') return [];
  return line.folder ? ['view', 'edit'] : ['none', 'view', 'edit'];
}

/** What choosing it sends: with "can view" from the folder, choosing that ends the item's own share. */
export const shareSent = (line: Pick<ShareLine, 'folder'>, choice: ShareCan | 'none'): ShareCan | null =>
  choice === 'none' || (choice === 'view' && line.folder) ? null : choice;

/** Said of a line that has something from a folder; how much, when it has a share of its own too. */
export function fromFolder(line: Pick<ShareLine, 'own' | 'folder'>): string | undefined {
  const f = line.folder;
  if (!f) return undefined;
  const where = f.name === undefined ? 'the folder it is in' : `the folder “${f.name}”`;
  if (!line.own) return `Through ${where}`;
  return f.can === 'edit' ? `Can edit through ${where}` : `Can view through ${where}`;
}

/** Said when somebody besides the owner can edit something Booth has too: what they change is what the service gets. */
export function boothToo(l: {
  booth: Partial<ShareLine>;
  everyone: Partial<ShareLine>;
  others: ShareLine[];
}) {
  if (!l.booth.can) return undefined;
  const who = [...l.others.filter((x) => x.can === 'edit').map((x) => x.name)];
  if (l.everyone.can === 'edit') who.push('everyone in Decks');
  return who.length
    ? `Booth has it too: what ${listWords(who)} can change is what the next service shows. A service that runs keeps its copy.`
    : undefined;
}

export type Target = { with: ShareWith; name: string; about: string };

const plain = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase();

/**
 * Who can still be added: teams first, then people, by the words typed (in the name or the address), without the owner,
 * and without those who have a share of their own already.
 */
export function targetsFor(
  t: Pick<ShareTargets, 'people' | 'teams'>,
  has: readonly ShareLine[],
  /** Whose it is: a person's id, or a team's as an owner. */
  owner: string | undefined,
  typed: string,
  only?: 'people',
): Target[] {
  const taken = new Set(has.filter((l) => l.own).map((l) => l.key));
  const words = plain(typed).split(/\s+/).filter(Boolean);
  const fits = (s: string) => {
    const text = plain(s);
    return words.every((w) => text.includes(w));
  };
  return [
    ...(only
      ? []
      : t.teams
          .filter((x) => `${TEAM_OWNER}${x.id}` !== owner)
          .map(
            (x): Target => ({
              with: { kind: 'team', id: x.id },
              name: x.name,
              about: `Team, ${aboutTeam(x)}`,
            }),
          )),
    ...t.people
      .filter((x) => x.id !== owner)
      .map((x): Target => ({ with: { kind: 'user', id: x.id }, name: x.name, about: x.email })),
  ].filter((x) => !taken.has(keyOf(x.with)) && fits(`${x.name} ${x.with.kind === 'user' ? x.about : ''}`));
}

/** A whole address: somebody may sign in with one that the list does not show, and is then asked for by it. */
export function wholeAddress(typed: string): string | undefined {
  const s = typed.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@.]{2,}$/.test(s) ? s : undefined;
}

/** Said when nobody can be added for what was typed. `asked`: the hub's answer about a whole address, once it came. */
export function nobodyFound(
  typed: string,
  asked?: { person?: { name: string }; failed?: string },
  admins: readonly string[] = [],
): string {
  const s = typed.trim();
  const who = admins.length && admins.length < 4 ? listWords(admins, 'or') : 'An admin';
  if (!s) return `There is nobody else to share with yet. ${who} can invite people.`;
  if (asked?.failed) return `Could not look for ${s}: ${asked.failed}`;
  if (asked?.person) return `${asked.person.name} has it already.`;
  if (!wholeAddress(s)) return `Nobody here is called “${s}”. ${who} can invite them.`;
  return asked ? `Nobody here signs in with ${s}. ${who} can invite them.` : `Looking for ${s}…`;
}

/** What goes with a link that is ended with its comments; undefined: none came by it. */
export function goneWithLink(l: { comments: number; answers?: number }): string | undefined {
  if (!l.comments) return undefined;
  const n = (k: number, one: string) => `${k} ${one}${k === 1 ? '' : 's'}`;
  return `${n(l.comments, 'comment')}${l.answers ? ` and ${n(l.answers, 'answer')}` : ''}`;
}

export const playlistsUse = (n: number, what: Shared): string =>
  `${n === 1 ? '1 playlist uses' : `${n} playlists use`} ${what === 'deck' ? 'this deck' : 'decks in this folder'}.`;

/** Asked before Booth loses something that playlists use; undefined: nothing to ask. */
export function boothWarning(n: number | undefined, what: Shared): string | undefined {
  if (!n) return undefined;
  return `${playlistsUse(n, what)} There it will say “Not shared with Booth”, and a service goes on without it.\n\nA service that is running now keeps its copy.`;
}

/** One line on who can open the item now, for whoever may see its shares. `links`: how many work, for people without an account. */
export function openTo(res: SharesRes, what: Shared, links = 0): string {
  const others = openToNamed(res, what);
  if (!links) return others;
  const any = links === 1 ? 'anyone with its link' : `anyone with one of its ${links} links`;
  return res.owner && !res.shares.length && !isTeamsOwn(res)
    ? `You can open this ${what}, and so can ${any}.`
    : `${others} So can ${any}.`;
}
const isTeamsOwn = (res: SharesRes): boolean => !!res.owner?.id.startsWith(TEAM_OWNER);

function openToNamed(res: SharesRes, what: Shared): string {
  const team = !res.owner ? 'Booth' : isTeamsOwn(res) ? res.owner.name : undefined;
  if (team)
    return `Everyone in ${team} can open and change ${what === 'folder' ? 'everything in it' : 'it'}${res.shares.some((s) => s.with.kind !== 'booth' || res.owner) ? ', and so can the others here as it says' : ''}.`;
  if (res.shares.length)
    return what === 'folder'
      ? 'These people can open everything in the folder.'
      : 'These people can open it.';
  return what === 'folder' ? 'Only you can open this folder.' : 'Only you can open this deck.';
}

/** What someone who may not change the shares is told: as much as the hub tells with the item itself. */
export function knownShares(a: ItemAccess, teams: readonly { id: string; name: string }[]): string[] {
  return [
    ...(a.booth ? [`Booth: ${CAN[a.booth]}`] : []),
    ...(a.everyone ? [`Everyone in Decks: ${CAN[a.everyone]}`] : []),
    ...(a.teams ?? []).flatMap((id) => {
      const t = teams.find((x) => x.id === id);
      return t ? [`${t.name}, your team`] : [];
    }),
  ];
}

/** Who can be asked to share it, said to someone who may only look at it, or has it by Booth. */
export function askWhom(a: ItemAccess, what: Shared): string {
  if (teamOf(a)) return `This ${what} belongs to ${a.owner?.name ?? 'Booth'}. Its people can share it.`;
  if (a.owner)
    return `Whoever can edit this ${what} in Decks can share it. Ask ${a.owner.name || 'its owner'}.`;
  return `Whoever can edit this ${what} in Decks can share it.`;
}

// ---- what others do with a deck or folder (design/34 §4.2) ----

/** Asked before something is taken out of a folder; undefined: nobody loses it, so there is nothing to ask. */
export function takeOutWords(
  what: Shared,
  e: MoveEffect,
  o: { owner?: string; team?: string; me?: string },
): string | undefined {
  if (!e.gains.length && !e.loses.length) return undefined;
  const names = (list: readonly string[]) =>
    listWords(
      [...list]
        .map((n) => (n === o.me ? 'you' : n))
        .sort((a, b) => Number(b === 'you') - Number(a === 'you')),
    );
  return [
    o.owner
      ? `Nothing is deleted. The ${what} goes back to ${o.owner}, who is told.`
      : o.team
        ? `Nothing is deleted. The ${what} stays in ${o.team}.`
        : `Nothing is deleted. The ${what} stays in My decks.`,
    e.loses.length ? `Who loses access: ${names(e.loses)}.` : '',
    e.gains.length ? `Who gains access: ${names(e.gains)}.` : '',
    e.playlists ? `${playlistsUse(e.playlists, what)} A service goes on without it.` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}

/** What moving it to another place means, before it happens (design/35 §4); empty: it stays in the place it lives in. */
export function handsWords(e: MoveEffect, what: Shared): string[] {
  if (!e.owner) return [];
  const n = e.others ?? 0;
  return [
    'mine' in e.owner
      ? `It will be yours, in My decks. ${what === 'folder' ? 'What is in it goes along.' : 'Whoever it is shared with keeps it.'}`
      : `${e.owner.name} will own this. ${e.final ? 'You can still edit it, but not move it out again.' : 'You manage it there, and can move it out again.'}`,
    ...(n
      ? [
          `${n === 1 ? '1 item' : `${n} items`} in it ${n === 1 ? 'is' : 'are'} somebody else’s: ${n === 1 ? 'it stays' : 'they stay'} theirs, outside this folder, shared as before. They are told.`,
        ]
      : []),
  ];
}

/** What somebody did with the reader's own deck or folder, or one of a team they manage, in one sentence. */
export function fileNewsWords(n: FileNews): string {
  const by = n.by ?? 'Somebody with the booth PIN';
  const thing = n.kind === 'folder' ? 'folder' : 'deck';
  const it = n.of ? `the ${thing} “${n.name}” of ${n.of}` : `your ${thing} “${n.name}”`;
  if (n.left)
    return `${by} moved the folder that ${it} was in to ${n.left.name}. The ${thing} is still yours, in My decks, and shared as before.`;
  if (n.move) {
    const { from, to } = n.move;
    const folder = (f: { name?: string }) =>
      f.name === undefined ? 'another folder' : `the folder “${f.name}”`;
    if (to) return `${by} moved ${it} to ${folder(to)}.`;
    return `${by} took ${it} out of ${from?.name === undefined ? 'its folder' : folder(from)}. It is in My decks.`;
  }
  if (n.link)
    return n.link.now
      ? `${by} made a link to ${it}: people without an account ${n.link.now === 'view' ? 'can view it' : 'can view it and comment'}.`
      : `${by} ended a link to ${it}.`;
  if (!n.share) return `${by} changed who has ${it}.`;
  const { with: w, was, now } = n.share;
  const who =
    w.kind === 'booth' ? 'Booth' : w.kind === 'everyone' ? 'everyone in Decks' : (n.share.name ?? '');
  if (!now)
    return w.kind === 'booth' ? `${by} took ${it} out of Booth.` : `${by} stopped sharing ${it} with ${who}.`;
  if (was) return `${by} changed how ${it} is shared with ${who}: ${CAN[now]} now.`;
  return `${by} shared ${it} with ${who}: ${CAN[now]}.`;
}
