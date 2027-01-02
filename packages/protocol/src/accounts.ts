/**
 * Accounts, access and teams (design/34): who is signed in, what they may open, and the requests of the People, Teams,
 * Booth computer and Share pages. A hub without Google settings has no accounts: it sends none of these, and every
 * client then behaves as it did with PINs only.
 */
import { z } from 'zod';
import { OrdoApp } from './account-names.ts';
import { SessionCap } from './api.ts';

export * from './account-names.ts';
export * from './assistants.ts';

/** What a person may do in Booth: nothing, what the edit PIN allows, or what the operate PIN allows. */
export const BoothLevel = z.enum(['none', 'view', 'prepare', 'run']);
export type BoothLevel = z.infer<typeof BoothLevel>;

/** What a share gives: look (and comment), or also change. */
export const ShareCan = z.enum(['view', 'edit']);
export type ShareCan = z.infer<typeof ShareCan>;

/**
 * What the caller may do with one deck, folder or media item. `team`: it lives in a team of theirs (or in Booth): `edit`, and
 * also archive it, delete it into the trash, restore it, and move it inside the team. `own`: also take it out of the team,
 * give it away and delete it for good: a person's own, and what a team they manage has (design/35 §3).
 */
export type ItemLevel = 'view' | 'edit' | 'team' | 'own';

const Id = z.string().min(1).max(200);
const Name = z.string().trim().min(1).max(80);
const Address = z.string().trim().min(3).max(254);

/** The person signed in (`AuthMeRes.person`). */
export type MePerson = {
  id: string;
  name: string;
  email: string;
  decks: boolean;
  booth: BoothLevel;
  admin: boolean;
  /** The teams this person is in. */
  teams: MeTeam[];
  /** This session's end (ISO). */
  until: string;
  /** "Keep me signed in": the library may stay on this computer. Without it the copy goes when the session does. */
  keep: boolean;
};

/** A team of the person signed in. `news`: somebody put them into it or made them a manager, and they have not said OK. */
export type MeTeam = {
  id: string;
  name: string;
  manager?: true;
  news?: { what: 'added' | 'manager'; by?: string };
};

/** The booth computer this browser is (`AuthMeRes.boothComputer`). */
export type MeBoothComputer = {
  id: string;
  name: string;
  /** Opens with the PIN; false: in a locked room, without one. */
  pin: boolean;
  /** Locks itself after this many idle minutes, never during a service; 0: only by "Lock now". */
  lockAfterMin: number;
};

/** Accounts on this hub (`AuthMeRes.accounts`); absent: PINs only. */
export type MeAccounts = {
  /** "Continue with Google" works. */
  google: boolean;
  /** The booth PIN (operate) is accepted from where this request comes from. */
  pinHere: boolean;
};

/** What a person may open, as People shows and sets it. */
export const PersonAccess = z.object({ decks: z.boolean(), booth: BoothLevel, admin: z.boolean() }).strict();
export type PersonAccess = z.infer<typeof PersonAccess>;

/** A Google account someone signs in with. `id` is the hub's own name for it, never Google's. */
export type PersonAccount = {
  id: string;
  email: string;
  lastUsed?: string;
  /** This address is named in ORDO_ADMIN_EMAILS. */
  pinnedAdmin?: true;
};
/** GET /people */
export type PersonRow = PersonAccess & {
  id: string;
  name: string;
  /** The address others see: that of the first of their `accounts`. */
  email: string;
  /** In the order they were added; none for someone who only came by a one-time link. DELETE /people/:id/accounts/:account. */
  accounts: PersonAccount[];
  state: 'active' | 'suspended';
  teams: string[];
  lastSeen?: string;
  /** How many decks and folders are theirs; never their names. */
  files: number;
  /** Named in ORDO_ADMIN_EMAILS: an admin again at the next sign-in, whatever is set here. */
  pinnedAdmin?: true;
};
/**
 * PUT /people/:id: every field optional, only what is sent changes. Teams by which they join and which they leave
 * (`TeamPatch`).
 */
export const PersonPatch = z
  .object({
    name: Name.optional(),
    decks: z.boolean().optional(),
    booth: BoothLevel.optional(),
    admin: z.boolean().optional(),
    state: z.enum(['active', 'suspended']).optional(),
    joins: z.array(Id).max(200).optional(),
    leaves: z.array(Id).max(200).optional(),
  })
  .strict();
export type PersonPatch = z.infer<typeof PersonPatch>;
/** POST /people/:id/hand-over: every deck, folder and held media item of one person becomes another's. */
export const HandOverReq = z.object({ to: Id }).strict();
export type HandOverReq = z.infer<typeof HandOverReq>;
/** Its answer: how many, never which. */
export type HandOverRes = { decks: number; folders: number; media: number };

/** POST /invitations */
export const InvitationReq = PersonAccess.extend({
  /** `address`: whoever signs in with it. `link` (14 days) and `qr` (10 minutes): whoever opens it first, once. */
  kind: z.enum(['address', 'link', 'qr']),
  email: Address.optional(),
  teams: z.array(Id).max(200).default([]),
  /**
   * One more Google account for a person who is here already: whoever accepts it becomes this person, and what they may
   * open stays as People has it (the access and teams sent here are not used).
   */
  person: Id.optional(),
}).strict();
export type InvitationReq = z.input<typeof InvitationReq>;
export type InvitationRow = PersonAccess & {
  id: string;
  kind: 'address' | 'link' | 'qr';
  email?: string;
  teams: string[];
  /** For a person who is here already (`InvitationReq.person`). */
  person?: { id: string; name: string };
  by?: string;
  createdAt: string;
  expiresAt: string;
};
/**
 * The answer to POST /invitations: `url` is the link or what the QR code says, with its secret. It is told once; the hub
 * keeps the secret's hash.
 */
export type InvitationMade = InvitationRow & { secret?: string; url?: string };

/** POST /auth/invitation: what a link or QR code invites to, before anyone signs in with it. */
export const SecretReq = z.object({ secret: z.string().min(10).max(200) }).strict();
export type SecretReq = z.infer<typeof SecretReq>;
export type InvitationInfo = {
  by?: string;
  /** The person here already it adds a Google account to. */
  person?: string;
  decks: boolean;
  booth: BoothLevel;
  expiresAt: string;
};

/** What every sign-in of a person says: for which app, whether to stay signed in (90 days), a phone's cap. */
const SignIn = z.object({ app: OrdoApp, keep: z.boolean().default(false), cap: SessionCap.optional() });
/**
 * POST /auth/google/start: the same as opening it, for whoever holds an invitation link, whose secret must be in no
 * address. `again`: with the invitation that waits for "Join as …?", to choose another Google account. Answers where to
 * go (`GoogleStartRes`); 409 `other_host` with `host` when the page is neither at the app's own host name
 * nor at the bare domain.
 */
export const GoogleStartReq = SignIn.extend({
  secret: SecretReq.shape.secret.optional(),
  again: z.literal(true).optional(),
}).strict();
export type GoogleStartReq = z.input<typeof GoogleStartReq>;
export type GoogleStartRes = { url: string };
/** POST /auth/link: signs in with the one-time link `node main.js signin <address>` made. */
export const SigninLinkReq = SignIn.extend({ secret: SecretReq.shape.secret }).strict();
export type SigninLinkReq = z.input<typeof SigninLinkReq>;

/** Why a sign-in ended without one: the code in `/#/signin-error/<code>/<address?>`. */
export type SigninError =
  /** Nobody invited this address (it is given, to copy). */
  | 'refused'
  /** The person is suspended (the address is given). */
  | 'suspended'
  /** Signed in as someone who may open the other app only (the address is given). */
  | 'no_decks'
  | 'no_booth'
  /** The invitation link was used, withdrawn or ran out meanwhile (the address is given). */
  | 'invitation_ended'
  /** Google has not verified the address (it is given). */
  | 'unverified'
  /** "Cancel" on Google's page. */
  | 'cancelled'
  /** It took over ten minutes, was started in another tab, or the page was opened twice: start again. */
  | 'expired'
  /** The hub could not reach Google: PINs and people already signed in go on working. */
  | 'google_down'
  /** Google does not accept this hub's settings (client id, secret or return address): for the admin. */
  | 'google_setup'
  /** The hub's clock is wrong by more than a few minutes. */
  | 'clock'
  /** The library is restarting: try again in a moment. */
  | 'restarting'
  | 'accounts_off'
  | 'failed';

/** GET /auth/join: the Google account that came back with an unused link ("Join as …?"); POST accepts it. */
export type JoinInfo = InvitationInfo & { email: string; name: string };

/** PUT /me: a person's own name, as others see it; it is not overwritten by Google's any more. */
export const MeReq = z.object({ name: Name }).strict();
export type MeReq = z.infer<typeof MeReq>;

/** GET /sessions (own) and GET /people/:id/sessions (admin). */
export type SessionRow = {
  id: string;
  device: string;
  app: OrdoApp;
  signedIn: string;
  lastSeen: string;
  until: string;
  /** The session asking. */
  here?: true;
};

export type TeamMember = { id: string; name: string; manager?: true };
/**
 * GET /teams. Everyone in Decks may read the names, how many are in one and who manages it; `members` only admins and the
 * team's own people. `managers`: the names of those who can act now; empty: an admin looks after it.
 */
export type TeamRow = {
  id: string;
  name: string;
  count: number;
  managers: string[];
  members?: TeamMember[];
};
/**
 * GET /teams/booth, for whoever has Booth: who else has it, who can decide (admins), and that anyone with the booth PIN does
 * too. Booth is a team that nobody makes, leaves or deletes; who has it is a right an admin gives (design/35 §2).
 */
export type BoothPeople = {
  members: { id: string; name: string; can: 'view' | 'prepare' | 'run'; admin?: true }[];
  pin: boolean;
};

/** POST /teams, by anyone with Decks: whoever makes a team is in it, as its first manager. */
export const TeamReq = z.object({ name: Name, members: z.array(Id).max(1000).optional() }).strict();
export type TeamReq = z.infer<typeof TeamReq>;
/**
 * PUT /teams/:id: who joins and who leaves, never the whole list: the window that sends it was filled a while ago, and
 * whoever came into the team meanwhile stays in it. Someone who is in it already, or not in it, is no error; named in both,
 * they are in it. A manager may do all of it but take the role, or the team, from another manager: only an admin does that.
 */
export const TeamPatch = z
  .object({
    name: Name.optional(),
    add: z.array(Id).max(1000).optional(),
    remove: z.array(Id).max(1000).optional(),
    /** Who becomes a manager (and comes into the team with it), and who is one no longer. */
    promote: z.array(Id).max(1000).optional(),
    demote: z.array(Id).max(1000).optional(),
  })
  .strict();
export type TeamPatch = z.infer<typeof TeamPatch>;

/** GET /booth-computers */
/**
 * A booth computer in the list. `by`: who set it up, while they are here. `byPin`: whoever it was had only typed a PIN, so an
 * admin who limits where the PIN counts should look whether they know this computer.
 */
export type BoothComputerRow = MeBoothComputer & {
  createdAt: string;
  lastSeen?: string;
  by?: string;
  byPin?: true;
};
/** POST /booth-computers: "This is the booth computer". */
export const BoothComputerReq = z.object({ name: Name }).strict();
export type BoothComputerReq = z.infer<typeof BoothComputerReq>;
export const BoothComputerPatch = z
  .object({
    name: Name.optional(),
    pin: z.boolean().optional(),
    lockAfterMin: z.number().int().min(0).max(720).optional(),
  })
  .strict();
export type BoothComputerPatch = z.infer<typeof BoothComputerPatch>;

/** GET and PUT /booth-pin: where the booth PIN is accepted. */
export const BoothPinRules = z
  .object({
    /** Accept the booth PIN anywhere (as before accounts). Off: booth computers, and the church network if set. */
    anywhere: z.boolean(),
    /** With `anywhere` off: also from the church network, for the day a booth computer lost its key. */
    churchNetwork: z.boolean(),
  })
  .strict();
export type BoothPinRules = z.infer<typeof BoothPinRules>;
/** How the hub sees the visit that asked, beside the rules. */
export type BoothPinRes = BoothPinRules & {
  seen: { address: string; churchNetwork: boolean };
  booths: number;
  /** The addresses Google must have, each app's and the bare domain's, to copy into its console; absent without Google. */
  google?: { returnAddresses: string[] };
};

/** One share of a deck or folder. */
export const ShareWith = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('user'), id: Id }).strict(),
  z.object({ kind: z.literal('team'), id: Id }).strict(),
  z.object({ kind: z.literal('booth') }).strict(),
  z.object({ kind: z.literal('everyone') }).strict(),
]);
export type ShareWith = z.infer<typeof ShareWith>;
/** PUT /presentations/:id/shares and /folders/:id/shares: add or change one share; `can: null` ends it. */
export const ShareReq = z.object({ with: ShareWith, can: ShareCan.nullable() }).strict();
export type ShareReq = z.infer<typeof ShareReq>;
export type ShareRow = {
  with: ShareWith;
  /** The person's or team's name; absent for Booth and everyone. */
  name?: string;
  can: ShareCan;
  /** The folder it comes from (its name, when the caller may see it); absent: set on the item itself. */
  folder?: { id?: string; name?: string };
};
/** GET (and the answer to PUT) `…/shares`. */
export type SharesRes = {
  owner?: { id: string; name: string };
  /** What the caller may do with it; absent: they can no longer open it (they took it out of Booth, or gave it away). */
  can?: ItemLevel;
  /** What the caller may change here: everything, or only take it out of Booth; absent: nothing. */
  may?: 'share' | 'unbooth';
  /** They may give it to another owner. */
  give?: true;
  /** Told only to whoever may change them (`may: 'share'`). */
  shares: ShareRow[];
  /**
   * Playlists that use the deck (or a deck in the folder), for the warning before Booth loses it, and in the answer that
   * took it out of Booth. A number, never names; absent when Booth does not have it.
   */
  playlists?: number;
};
/** PUT `…/owner`: `null` gives it to Booth. */
export const OwnerReq = z.object({ to: Id.nullable() }).strict();
export type OwnerReq = z.infer<typeof OwnerReq>;
/** GET /share-targets: who the Share window may offer: people and teams, by name. */
export type ShareTargets = {
  people: { id: string; name: string; email: string }[];
  teams: TeamRow[];
  /** Who can invite somebody who is not here, by name. */
  admins: string[];
};
/**
 * POST /share-targets: who signs in with exactly this address, also when it is not the one others see. Nobody is told
 * someone's other addresses; whoever knows one finds them by it.
 */
export const ShareTargetReq = z.object({ address: Address }).strict();
export type ShareTargetReq = z.infer<typeof ShareTargetReq>;
export type ShareTargetRes = { person?: ShareTargets['people'][number] };

/**
 * GET /presentations/:id/move?to=<folder id or empty>: who gains and who loses access if the deck moves there (also
 * /folders/:id/move). Names of people and teams, "Booth", "Everyone in Decks", ready to show; whoever may not see the
 * share list gets people and teams as numbers ("2 people"). "Ben (can still view)" is among those who lose, "Ben (can now
 * edit)" among those who gain. `playlists`: how many use it, when Booth is among those who lose it.
 */
export type MoveEffect = {
  gains: string[];
  loses: string[];
  playlists?: number;
  /** It changes hands (design/35 §4): whose it is then, `mine`, or the name of the team ("Booth"). */
  owner?: { mine: true } | { name: string };
  /** The caller could not take it out of there again: they do not manage that team. */
  final?: true;
  /** Of a folder: how many decks and folders in it are other people's. They stay theirs, and leave the folder. */
  others?: number;
};
/**
 * POST /presentations/:id/move and /folders/:id/move: into a folder, or to the top of a place: `mine` (My decks), `booth`, or
 * a team's id. Neither: out of its folder. GET with `?folder=&place=` tells the effect; `?to=<folder>` is an older page's.
 */
export const MoveReq = z.object({ folder: Id.optional(), place: Id.optional() }).strict();
export type MoveReq = z.infer<typeof MoveReq>;
/** `undo`: for POST /moves/:undo/undo, by whoever moved it, within `UNDO_MOVE_MS` and while nothing of it changed hands. */
export type MoveRes = { undo: string };
export const UNDO_MOVE_MS = 10 * 60_000;

/** How long the trash keeps what was deleted (design/35 §5). */
export const TRASH_DAYS = 30;
/**
 * GET /trash, the newest first: what was deleted in My decks, the caller's teams and Booth, and for admins whole teams. POST
 * /trash/:id/restore puts it back, DELETE /trash/:id deletes it for good (`purge`: the caller may).
 */
export type TrashRow = {
  id: string;
  kind: 'presentation' | 'folder' | 'team' | 'playlist' | 'media';
  /** Its own id, as it was and will be. */
  item: string;
  name: string;
  /** Where it lived: `mine`, `booth` or a team's id. */
  place: string;
  placeName: string;
  /** Who deleted it; absent: somebody with a PIN. */
  by?: string;
  at: string;
  /** When it goes for good. */
  until: string;
  /** How many decks are in it, itself included. */
  decks: number;
  purge?: true;
};
/** DELETE /teams/:id: `to`, a team to give what it owns to first; else all of it goes into the trash with the team. */
export type TeamGone = { decks: number };

/**
 * GET /decks/news: what others changed about who has the caller's decks and folders, the newest first, until they say OK
 * (POST /decks/news with the item and `about`). `undo`: the caller can put it back now, by an ordinary share (`share.was`)
 * or move (`move.from`).
 */
export type FileNews = {
  kind: 'presentation' | 'folder';
  id: string;
  name: string;
  about: string;
  /** The team (or Booth) it lives in, when it is not the caller's own: told to those who manage that. */
  of?: string;
  /** Who did it; absent: somebody with a PIN. */
  by?: string;
  at: string;
  undo?: true;
  share?: { with: ShareWith; name?: string; was?: ShareCan; now?: ShareCan };
  /** Absent `from` or `to`: in no folder. Without a name: a folder the caller may not see. */
  move?: { from?: { id?: string; name?: string }; to?: { id?: string; name?: string } };
  /** The folder it was in went to a team (or Booth), and this stayed the caller's: they can move it there too. */
  left?: { place: string; name: string };
  /** A link for people without an account, its id in `about` after `link:`. Without `now`: it was ended. */
  link?: { now?: 'view' | 'comment' };
};
export const FileNewsSeen = z
  .object({
    kind: z.enum(['presentation', 'folder']),
    id: Id,
    about: z.string().min(1).max(220),
    at: z.iso.datetime(),
  })
  .strict();
export type FileNewsSeen = z.infer<typeof FileNewsSeen>;

/**
 * GET /decks/mine: the decks of a person that Booth cannot use yet ("Your decks" in the playlist's picker): their own, and
 * with `owner` those that somebody else shares with them: `may`: they can edit it, and so share it with Booth
 * themselves; else the owner is to be asked.
 */
export type OwnDeckRow = { id: string; title: string; updatedAt: string; owner?: string; may?: true };

/**
 * GET /playlists/:id/check: why decks a saved playlist names are not in Booth, by item, never by title. `yours`: the
 * caller's own deck, which they can share with Booth. `owner`: the name of whoever else's it is, to be asked; `may`: the
 * caller can share that one too. `itemId` is the item's, or for a deck in a loop its entry's.
 */
export type PlaylistCheckRes = {
  missing: {
    itemId: string;
    /** `trash`: deleted, and kept for a while. `restore`: the row of the trash, when the caller may restore it. */
    why: 'not_shared' | 'gone' | 'trash';
    restore?: string;
    yours?: true;
    owner?: string;
    may?: true;
  }[];
  /** Whose changes to a deck Booth has are not in it yet (design/28 §17.4), by name; `mine`: the caller's own. */
  drafts?: { itemId: string; name: string; mine?: true }[];
  /** Decks and songs changed from a phone in the last day, and when; `name`: by whom, with accounts. */
  late?: { itemId: string; at: string; name?: string }[];
};

/** GET /access-log?before=<id>&limit=<n>: newest first; `before` is the last row's `id` for the page after it. */
export type AccessLogRow = {
  id: number;
  at: string;
  who?: string;
  what: string;
  about?: string;
  ip?: string;
};

/**
 * What one library item is to whoever it is sent to, beside the item and never in it. Absent (a hub without accounts):
 * everything is the caller's to change.
 */
export type ItemAccess = {
  can: ItemLevel;
  /** Whose it is: a person, or with an id of `team:<id>` a team; absent: Booth's. */
  owner?: { id: string; name: string };
  /** The caller's own. */
  mine?: true;
  /** Said to someone who may edit it and whose it is not: they may share it, and move it as `AccessStore.planMove` allows. */
  share?: true;
  booth?: ShareCan;
  everyone?: ShareCan;
  /** The caller's own teams it is shared with. */
  teams?: string[];
  /** Said to its owner, and to the people of the team it lives in: people or teams have it by name (the Share window lists them), so it is not private. */
  shared?: true;
  /** Said to its owner: until when a link they made opens it to anyone (ADR 0022), in ms since the epoch. */
  linked?: number;
  /** Media kept with its deck, not in the shared media. */
  held?: true;
};
/** `LibrarySnapshot.access`: by item id. */
export type AccessMap = {
  presentations: Record<string, ItemAccess>;
  folders: Record<string, ItemAccess>;
  media: Record<string, ItemAccess>;
};
