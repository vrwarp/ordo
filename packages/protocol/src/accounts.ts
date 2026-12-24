/**
 * Accounts, access and teams (design/32): who is signed in, what they may open, and the requests of the People, Teams,
 * Booth computer and Share pages. A hub without Google settings has no accounts: it sends none of these, and every
 * client then behaves as it did with PINs only.
 */
import { z } from 'zod';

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

/** POST /invitations */
export const InvitationReq = PersonAccess.extend({
  /** `address`: whoever signs in with it. `link` (14 days) and `qr` (10 minutes): whoever opens it first, once. */
  kind: z.enum(['address', 'link', 'qr']),
  email: Address.optional(),
  teams: z.array(Id).max(200).default([]),
}).strict();
export type InvitationReq = z.input<typeof InvitationReq>;
export type InvitationRow = PersonAccess & {
  id: string;
  kind: 'address' | 'link' | 'qr';
  email?: string;
  teams: string[];
  by?: string;
  createdAt: string;
  expiresAt: string;
};
/** The answer to POST /invitations: `secret` is told once (a link or QR code), the hub keeps its hash. */
export type InvitationMade = InvitationRow & { secret?: string };

/** POST /auth/invitation: what a link or QR code invites to, before anyone signs in with it. */
export const SecretReq = z.object({ secret: z.string().min(10).max(200) }).strict();
export type SecretReq = z.infer<typeof SecretReq>;
export type InvitationInfo = { by?: string; decks: boolean; booth: BoothLevel; expiresAt: string };

/** GET /auth/join: the Google account that came back with an unused link ("Join as …?"); POST accepts it. */
export type JoinInfo = InvitationInfo & { email: string; name: string };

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
  can: ItemLevel;
  shares: ShareRow[];
  /** Playlists that use the deck, for the warning before Booth loses it. A number, never names. */
  playlists?: number;
};
/** PUT `…/owner`: `null` gives it to the church. */
export const OwnerReq = z.object({ to: Id.nullable() }).strict();
export type OwnerReq = z.infer<typeof OwnerReq>;
/** GET /share-targets: who the Share window may offer: people and teams, by name. */
export type ShareTargets = { people: { id: string; name: string; email: string }[]; teams: TeamRow[] };

/**
 * GET /presentations/:id/move?to=<folder id or empty>: who gains and who loses access if the deck moves there (also
 * /folders/:id/move). Names of people and teams, "Booth", "Everyone in Decks".
 */
export type MoveEffect = { gains: string[]; loses: string[] };

/** GET /decks/mine: a person's own decks that Booth cannot use yet ("Your decks" in the playlist's picker). */
export type OwnDeckRow = { id: string; title: string; updatedAt: string };

/** GET /access-log */
export type AccessLogRow = { at: string; who?: string; what: string; about?: string; ip?: string };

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
  /** A PIN session asked for something only a person may do. */
  needsAccount: 'needs_account',
  /** The hub has no accounts. */
  accountsOff: 'accounts_off',
  lastAdmin: 'last_admin',
} as const;

/** `Bye.reason` when what a socket's session may open changed: reconnect and read everything again. */
export const BYE_ACCESS = 'access';
