/**
 * The one rule of who may do what with an item (design/34 §4 and §6), from what the item grants. Pure: it reads no
 * records (`AccessStore` in `access.ts` does), so the live process applies it to the grants sent with a change.
 */
import type { Presentation } from '@ordo/domain';
import type { BoothLevel, ItemAccess, ItemLevel, OrdoApp, ShareCan } from '@ordo/protocol';
import type { Principal } from './auth.ts';
import type { Maker } from './reqctx.ts';

/** The kinds of item that have an owner. A `job` belongs to whoever started it; it cannot be shared. */
export type OwnedKind = 'presentation' | 'folder' | 'media' | 'job';

export type Viewer =
  /** No accounts on this hub, or the hub itself: everything. */
  | { kind: 'all' }
  /** Nobody signed in, or an output's token: nothing. */
  | { kind: 'none' }
  /** A PIN session, whichever PIN: what is shared with Booth or with everyone. */
  | { kind: 'pin' }
  | {
      kind: 'person';
      id: string;
      decks: boolean;
      booth: BoothLevel;
      admin: boolean;
      teams: string[];
      /** Those of `teams` this person manages. */
      manages?: string[];
    };

/**
 * Whose an item is, in `owners.user_id` and in `Grants.owner` (design/35): a person's id, `team:<id>`, or nothing: Booth's.
 * Pictures kept with a deck of Booth's are `team:booth`: media of nobody is the shared list. Told apart from a person's id by
 * its prefix, so that code that only knows people finds nobody by it.
 */
const TEAM = 'team:';
export const teamOwner = (team: string): string => `${TEAM}${team}`;
/** The team an owner is; undefined: a person, or Booth. */
export const teamOf = (owner: string | null | undefined): string | undefined =>
  owner?.startsWith(TEAM) ? owner.slice(TEAM.length) : undefined;
export const BOOTH_HELD = teamOwner('booth');
/** Is it a person's own (My decks)? */
export const isPersons = (owner: string | null | undefined): owner is string => !!owner && !teamOf(owner);

/**
 * An item's own shares and those of every folder above it, added up. Sent between the hub's processes with each change,
 * never to a client (`accessOf` is what a client gets).
 */
export type Grants = {
  /** Whose it is: a person, or a team (`teamOf`); absent: Booth's. */
  owner?: string;
  ownerName?: string;
  booth?: ShareCan;
  everyone?: ShareCan;
  users?: Record<string, ShareCan>;
  teams?: Record<string, ShareCan>;
  /** When the last link that its owner made ends (ms since the epoch): it says who has the deck, and gives nobody anything here. */
  linked?: number;
  /** A song: Booth's to change; whoever has Decks may look at it, to copy it into a deck. */
  song?: true;
  /**
   * Media that stays with the decks that name it; `for` holds what each of those decks grants. A job has a `for` too: the
   * deck it works on, so that whoever has the deck can follow what is done to it, whoever asked.
   */
  held?: true;
  for?: Grants[];
};

const RANK: Record<ItemLevel, number> = { view: 1, edit: 2, team: 3, own: 4 };
export const atLeast = (have: ItemLevel | undefined, need: ItemLevel): boolean =>
  !!have && RANK[have] >= RANK[need];
export const higher = <T extends ItemLevel>(a: T | undefined, b: T | undefined): T | undefined =>
  !a ? b : !b ? a : RANK[a] >= RANK[b] ? a : b;

/**
 * What a route needs of an item. `manage`: archive it, delete it into the trash and restore it: its owner, and the people of
 * the team it lives in (level `team`). `share`: say who has it, with links too: whoever may edit it in Decks (`sharesBy`).
 */
export type Need = ItemLevel | 'manage' | 'share';

/** May this viewer open Booth at all? */
export const mayBooth = (v: Viewer): boolean =>
  v.kind === 'all' || v.kind === 'pin' || (v.kind === 'person' && v.booth !== 'none');
/** May this viewer change what Booth has? Someone who only looks (`view`) may not, in either app. */
export const worksInBooth = (v: Viewer): boolean =>
  mayBooth(v) && !(v.kind === 'person' && v.booth === 'view');
/** May this viewer open Decks at all? */
export const mayDecks = (v: Viewer): boolean =>
  v.kind === 'all' || v.kind === 'pin' || (v.kind === 'person' && v.decks);

/**
 * What a viewer may do with an item. `app` narrows it to what that app lists: Booth only what is shared with Booth,
 * whoever is signed in (§4.4), Decks a song only to look at. Without it, everything the viewer may open anywhere.
 */
export function levelOf(v: Viewer, g: Grants | undefined, app?: OrdoApp): ItemLevel | undefined {
  if (v.kind === 'all') return 'own';
  if (v.kind === 'none' || !g) return undefined;
  // Songs are Booth's: only there are they changed, whatever folder shared with somebody one lies in. Whoever has Decks may
  // look at those Booth has, to copy them into a deck (design/31 §4.8). A person's song that Booth does not have (from
  // before that was refused) is theirs in Decks, and nobody else's.
  if (g.song) {
    const mine = v.kind === 'person' && g.owner === v.id;
    if (app === 'decks' ? !mine || !!g.booth : !mine && !mayBooth(v))
      return app !== 'booth' && g.booth && mayDecks(v) ? 'view' : undefined;
  }
  let best: ItemLevel | undefined;
  const admin = v.kind === 'person' && v.admin;
  const team = teamOf(g.owner);
  // What lives in Booth is for everybody who works there to keep, and for admins to give away; what is lent to it is only
  // lent. Whoever only looks at Booth sees both.
  if (mayBooth(v)) {
    if (!worksInBooth(v)) best = g.booth || g.owner === BOOTH_HELD ? 'view' : undefined;
    else if (g.owner === BOOTH_HELD) best = admin ? 'own' : 'team';
    else if (g.booth) best = !g.owner && !g.held && g.booth === 'edit' ? (admin ? 'own' : 'team') : g.booth;
  }
  if (app !== 'booth' && mayDecks(v)) {
    if (v.kind === 'person') {
      if (g.owner === v.id) return 'own';
      if (team && v.teams.includes(team))
        best = higher<ItemLevel>(best, admin || v.manages?.includes(team) ? 'own' : 'team');
      best = higher<ItemLevel>(best, g.users?.[v.id]);
      if (g.teams) for (const t of v.teams) best = higher<ItemLevel>(best, g.teams[t]);
    }
    best = higher<ItemLevel>(best, g.everyone);
  }
  // Admins are Booth's managers: one who may see a thing of Booth's looks after it.
  if (best && admin && !g.owner && !g.held) best = 'own';
  // Held media, and a job: whoever may open the deck may look at it.
  if (!best && g.for?.some((d) => levelOf(v, d.song && mayBooth(v) ? { ...d, song: undefined } : d, app)))
    best = 'view';
  return best;
}

/**
 * What a viewer may do about whom an item is shared with: `share` everything; `unbooth` only take what is lent to Booth out
 * of it, which whoever is in Booth may, with a PIN too (§4.4); undefined: nothing. Whoever may edit it shares it, as long as
 * it is theirs to edit in Decks: what a person only lends to Booth is not Booth's to pass on. What lives in Booth is also an
 * admin's and a person's with Booth, and so is a song.
 */
export function sharesBy(v: Viewer, g: Grants | undefined): 'share' | 'unbooth' | undefined {
  if (v.kind === 'all') return 'share';
  const can = levelOf(v, g);
  if (!g || !can) return undefined;
  if (v.kind === 'person') {
    if (g.owner ? atLeast(can, 'team') : v.admin || worksInBooth(v)) return 'share';
    if (!g.song && atLeast(levelOf(v, { ...g, booth: undefined }), 'edit')) return 'share';
  }
  return g.owner && g.booth && worksInBooth(v) ? 'unbooth' : undefined;
}

/**
 * Is this deck in sight only because Booth has it, for someone who only looks at Booth? Its notes and comments are then
 * between those who made it: a musician reads the words, not what the pastor wrote beside them. A song's notes are for
 * whoever plays it.
 */
export const onlyLooks = (v: Viewer, g: Grants | undefined): boolean =>
  v.kind === 'person' &&
  v.booth === 'view' &&
  !g?.song &&
  levelOf(v, g) === 'view' &&
  !levelOf({ ...v, booth: 'none' }, g);
/** A deck as such a person gets it. */
export const withoutNotes = (p: Presentation): Presentation =>
  p.sections.some((s) => s.slides.some((x) => x.notes !== undefined))
    ? {
        ...p,
        sections: p.sections.map((s) => ({
          ...s,
          slides: s.slides.map(({ notes: _, ...x }) => x),
        })),
      }
    : p;

/** Who a principal is to the rule, on a hub that checks access. */
export function viewerOf(p: Principal | null): Viewer {
  if (p?.kind !== 'session') return { kind: 'none' };
  if (!p.person) return { kind: 'pin' };
  const { id, decks, booth, admin, teams } = p.person;
  return {
    kind: 'person',
    id,
    decks,
    booth,
    admin,
    teams: teams.map((t) => t.id),
    manages: teams.filter((t) => t.manager).map((t) => t.id),
  };
}

/**
 * Whose the things a session makes are (`Maker`): a person's in Decks are their own and private, whatever is made in
 * Booth is Booth's, and what a PIN makes in Decks is Booth's and everyone's, as before accounts. What goes into a folder is
 * whose the folder is (`AccessStore.made`).
 */
export function makerOf(p: Principal | null, app: OrdoApp | undefined): Maker {
  const person = p?.kind === 'session' ? p.person : undefined;
  if (person?.decks && !(app === 'booth' && (person.booth === 'prepare' || person.booth === 'run')))
    return { owner: person.id, booth: false, everyone: false };
  return { owner: null, booth: true, everyone: !person && app === 'decks' };
}

/** What the item is to a viewer, as it goes to their browser; undefined: they may not know it is there. */
export function accessOf(v: Viewer, g: Grants | undefined, app?: OrdoApp): ItemAccess | undefined {
  const can = levelOf(v, g, app);
  if (!can || !g) return can ? { can } : undefined;
  const mine = v.kind === 'person' && g.owner === v.id;
  const teams = v.kind === 'person' && g.teams ? v.teams.filter((t) => g.teams![t]) : [];
  const ours = atLeast(can, 'team');
  return {
    can,
    ...(g.owner ? { owner: { id: g.owner, name: g.ownerName ?? '' } } : {}),
    ...(mine ? { mine: true as const } : {}),
    ...((can === 'edit' || can === 'team') && sharesBy(v, g) === 'share' ? { share: true as const } : {}),
    ...(g.booth ? { booth: g.booth } : {}),
    ...(g.everyone ? { everyone: g.everyone } : {}),
    ...(teams.length ? { teams } : {}),
    ...((mine || ours) && (g.users || g.teams) ? { shared: true as const } : {}),
    ...(mine && g.linked ? { linked: g.linked } : {}),
    ...(g.held ? { held: true as const } : {}),
  };
}

/** Does `now` give everyone at least what `was` gave? (Then nobody has to be told that they lost something.) */
export function coversGrants(now: Grants, was: Grants): boolean {
  const at = (a?: ShareCan, b?: ShareCan) => !b || atLeast(a, b);
  // In Decks a song is only looked at, by everyone: whoever had more loses it, or, once it is slides again, all of it.
  if (now.song && !was.song) return false;
  if (was.song && was.booth && !now.song && !now.everyone) return false;
  if (was.owner !== now.owner && was.owner && !now.users?.[was.owner]) return false;
  if (!at(now.booth, was.booth) || !at(now.everyone, was.everyone)) return false;
  for (const k of ['users', 'teams'] as const)
    for (const [id, can] of Object.entries(was[k] ?? {})) if (!at(now[k]?.[id], can)) return false;
  const seen = new Set((now.for ?? []).map((g) => JSON.stringify(g)));
  return (was.for ?? []).every((g) => seen.has(JSON.stringify(g)));
}
