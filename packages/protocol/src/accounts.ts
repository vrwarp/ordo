/**
 * Accounts, access and teams (design/32): who is signed in, what they may open, and the requests of the People, Teams,
 * Booth computer and Share pages. A hub without Google settings has no accounts: it sends none of these, and every
 * client then behaves as it did with PINs only.
 */
import { z } from 'zod';
import { SessionCap } from './api.ts';

/** What a person may do in Booth: nothing, what the edit PIN allows, or what the operate PIN allows. */
export const BoothLevel = z.enum(['none', 'prepare', 'run']);
export type BoothLevel = z.infer<typeof BoothLevel>;

/** What a share gives: look (and comment), or also change. */
export const ShareCan = z.enum(['view', 'edit']);
export type ShareCan = z.infer<typeof ShareCan>;

/**
 * What the caller may do with one deck, folder or media item: `own` is `edit` and also delete, move, share and link.
 */
export type ItemLevel = 'view' | 'edit' | 'own';

/** Which of the two apps a request comes from (`HEADER_APP`, the socket's hello, `?app=`). */
export const OrdoApp = z.enum(['booth', 'decks']);
export type OrdoApp = z.infer<typeof OrdoApp>;

/**
 * Sent by both apps with every request: what is made in Decks is private and what is made in Booth is Booth's. It gives
 * no access. A person's request without it counts as Decks, so a client that forgets it makes private things.
 */
export const HEADER_APP = 'x-ordo-app';

/** The booth computer's own long-lived cookie (its key; the hub keeps the hash). */
export const COOKIE_BOOTH = 'ordo_booth';
/** One sign-in with Google on its way: state, nonce and PKCE verifier (ten minutes). */
export const COOKIE_GOOGLE = 'ordo_google';
/** A Google account that came back with an unused invitation link and was not asked "Join as …?" yet (ten minutes). */
export const COOKIE_JOIN = 'ordo_join';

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
  teams: { id: string; name: string }[];
  /** This session's end (ISO). */
  until: string;
  /** "Keep me signed in": the library may stay on this computer. Without it the copy goes when the session does. */
  keep: boolean;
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

/** GET /people */
export type PersonRow = PersonAccess & {
  id: string;
  name: string;
  email: string;
  state: 'active' | 'suspended';
  teams: string[];
  lastSeen?: string;
  /** How many decks and folders are theirs; never their names. */
  files: number;
  /** Named in ORDO_ADMIN_EMAILS: an admin again at the next sign-in, whatever is set here. */
  pinnedAdmin?: true;
};
/** PUT /people/:id: every field optional, only what is sent changes. */
export const PersonPatch = z
  .object({
    name: Name.optional(),
    decks: z.boolean().optional(),
    booth: BoothLevel.optional(),
    admin: z.boolean().optional(),
    state: z.enum(['active', 'suspended']).optional(),
    teams: z.array(Id).max(200).optional(),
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
 * go (`GoogleStartRes`); 409 `other_host` with `host` when the page is not at the app's own host name.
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

/** GET /teams. Everyone in Decks may read names; `members` only admins and the team's own people. */
export type TeamRow = { id: string; name: string; members?: { id: string; name: string }[] };
export const TeamReq = z.object({ name: Name, members: z.array(Id).max(1000).optional() }).strict();
export type TeamReq = z.infer<typeof TeamReq>;
export const TeamPatch = TeamReq.partial().strict();
export type TeamPatch = z.infer<typeof TeamPatch>;

/** GET /booth-computers */
export type BoothComputerRow = MeBoothComputer & { createdAt: string; lastSeen?: string; by?: string };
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
  /** The address Google must have for each app, to copy into its console; absent without Google. */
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
  /** Told only to whoever may change them (`may: 'share'`). */
  shares: ShareRow[];
  /**
   * Playlists that use the deck (or a deck in the folder), for the warning before Booth loses it, and in the answer that
   * took it out of Booth. A number, never names; absent when Booth does not have it.
   */
  playlists?: number;
};
/** PUT `…/owner`: `null` gives it to the church. */
export const OwnerReq = z.object({ to: Id.nullable() }).strict();
export type OwnerReq = z.infer<typeof OwnerReq>;
/** GET /share-targets: who the Share window may offer: people and teams, by name. */
export type ShareTargets = { people: { id: string; name: string; email: string }[]; teams: TeamRow[] };

/**
 * GET /presentations/:id/move?to=<folder id or empty>: who gains and who loses access if the deck moves there (also
 * /folders/:id/move). Names of people and teams, "Booth", "Everyone in Decks", ready to show; whoever may not see the
 * share list gets people and teams as numbers ("2 people"). "Ben (can still view)" is among those who lose, "Ben (can now
 * edit)" among those who gain.
 */
export type MoveEffect = { gains: string[]; loses: string[] };

/** GET /decks/mine: a person's own decks that Booth cannot use yet ("Your decks" in the playlist's picker). */
export type OwnDeckRow = { id: string; title: string; updatedAt: string };

/**
 * GET /playlists/:id/check: why decks a saved playlist names are not in Booth, by item, never by title. `yours`: the
 * caller's own deck, which they can share with Booth.
 */
export type PlaylistCheckRes = {
  missing: { itemId: string; why: 'not_shared' | 'gone'; yours?: true }[];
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
  /** Whose it is; absent: the church's. */
  owner?: { id: string; name: string };
  /** The caller's own. */
  mine?: true;
  booth?: ShareCan;
  everyone?: ShareCan;
  /** The caller's own teams it is shared with. */
  teams?: string[];
  /** Said to its owner: people or teams have it by name (the Share window lists them), so it is not private. */
  shared?: true;
  /** Media kept with its deck, not in the shared media. */
  held?: true;
};
/** `LibrarySnapshot.access`: by item id. */
export type AccessMap = {
  presentations: Record<string, ItemAccess>;
  folders: Record<string, ItemAccess>;
  media: Record<string, ItemAccess>;
};

/** The routes of accounts, beside `ROUTES`. */
export const ACCOUNT_ROUTES = {
  googleStart: '/auth/google/start',
  googleCallback: '/auth/google/callback',
  me: '/me',
  signinLink: '/auth/link',
  invitation: '/auth/invitation',
  join: '/auth/join',
  /** Opens a booth computer that has no PIN. */
  booth: '/auth/booth',
  sessions: '/sessions',
  people: '/people',
  invitations: '/invitations',
  teams: '/teams',
  boothComputers: '/booth-computers',
  boothPin: '/booth-pin',
  shareTargets: '/share-targets',
  ownDecks: '/decks/mine',
  accessLog: '/access-log',
} as const;

/** Refusals with a code of their own (the body's `error.code`). */
export const ACCOUNT_CODES = {
  /** The item is the caller's to look at, not to change. */
  viewOnly: 'view_only',
  /** Only the owner may do this. */
  notOwner: 'not_owner',
  /** A deck put into a playlist, or taken live, that is not shared with Booth. */
  notInBooth: 'not_shared_with_booth',
  /** A save that names a picture, clip or file the caller may not open. Which one is not said. */
  notYours: 'not_yours_to_use',
  /** A PIN session asked for something only a person may do. */
  needsAccount: 'needs_account',
  /** A share that comes from a folder cannot be ended on what is inside it. */
  fromFolder: 'from_folder',
  /** The church's things stay in Booth or with everyone, or nobody could look after them. */
  lastShare: 'last_share',
  /** Someone who cannot open Decks (or is not here any more) cannot be given or shown a deck. */
  noTarget: 'no_target',
  /** Songs are Booth's: not shared in Decks, not given to a person. */
  boothsOwn: 'booths_own',
  /** The hub has no accounts. */
  accountsOff: 'accounts_off',
  lastAdmin: 'last_admin',
  /** A person with decks, folders or media of their own is not removed: hand them over first. */
  hasFiles: 'has_files',
  /** An invitation, a one-time link or a join that was used, withdrawn or ran out, or never was. */
  linkEnded: 'link_ended',
  /** The person may not open this app, only the other one. */
  noDecks: 'no_decks',
  noBooth: 'no_booth',
  suspended: 'suspended',
  /** The page is not at the app's own host name (the answer's `host`). */
  otherHost: 'other_host',
} as const;

/** `Bye.reason` when what a socket's session may open changed: reconnect and read everything again. */
export const BYE_ACCESS = 'access';
