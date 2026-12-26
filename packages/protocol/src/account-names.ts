/**
 * The names the accounts API uses (design/34): the two apps, routes, refusals, headers and cookies. Apart from the
 * schemas of accounts.ts, which the hub checks bodies with: a page only needs the names, and does not carry those
 * schemas in its first load (design/24 "Bundle budget"; `sideEffects` in package.json lets the build leave them out).
 */
import { z } from 'zod';

/** Which of the two apps a request comes from (`HEADER_APP`, the socket's hello, `?app=`). */
export const OrdoApp = z.enum(['booth', 'decks']);
export type OrdoApp = z.infer<typeof OrdoApp>;

/**
 * Sent by both apps with every request: what is made in Decks is private and what is made in Booth is Booth's. It gives
 * no access. A person's request without it counts as Decks, so a client that forgets it makes private things.
 */
export const HEADER_APP = 'x-ordo-app';

/**
 * Whose page this is, sent by Decks with every request and its socket's hello: a person's id, or `NOBODY` for a PIN. All
 * tabs of a browser share one cookie, so a tab left open may ask with the session of whoever signed in after it: the hub
 * refuses that, or the one's decks would land in the other's page and copies. It gives no access.
 */
export const HEADER_PERSON = 'x-ordo-person';
export const NOBODY = 'none';

/** The booth computer's own long-lived cookie (its key; the hub keeps the hash). */
export const COOKIE_BOOTH = 'ordo_booth';
/** One sign-in with Google on its way: state, nonce and PKCE verifier (ten minutes). */
export const COOKIE_GOOGLE = 'ordo_google';
/** A Google account that came back with an unused invitation link and was not asked "Join as …?" yet (ten minutes). */
export const COOKIE_JOIN = 'ordo_join';

/** What the id of a team as an owner starts with (`ItemAccess.owner`). */
export const TEAM_OWNER = 'team:';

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
  fileNews: '/decks/news',
  accessLog: '/access-log',
  trash: '/trash',
  moves: '/moves',
} as const;

/** Refusals with a code of their own (the body's `error.code`). */
export const ACCOUNT_CODES = {
  /** The item is the caller's to look at, not to change. */
  viewOnly: 'view_only',
  /** Only the owner may do this. */
  notOwner: 'not_owner',
  /** A deck put into a playlist, or taken live, that is not shared with Booth. */
  notInBooth: 'not_shared_with_booth',
  /** A save would move something into another place (design/35 §4). */
  otherPlace: 'other_place',
  /** Undo of a move came too late, or somebody changed it since. */
  undoOver: 'undo_over',
  /** A save that names a picture, clip or file the caller may not open. Which one is not said. */
  notYours: 'not_yours_to_use',
  /** A PIN session asked for something only a person may do. */
  needsAccount: 'needs_account',
  /** A share that comes from a folder cannot be ended on what is inside it. */
  fromFolder: 'from_folder',
  /** What lives in Booth is not taken out of it by ending a share: an admin moves it. */
  lastShare: 'last_share',
  /** Someone who cannot open Decks (or is not here any more) cannot be given or shown a deck. */
  noTarget: 'no_target',
  /** Songs are Booth's: not shared in Decks, not given to a person. */
  boothsOwn: 'booths_own',
  /** Only the team's managers and admins may do this. */
  notManager: 'not_manager',
  /** The team would have no manager left. */
  lastManager: 'last_manager',
  /** The hub has no accounts. */
  accountsOff: 'accounts_off',
  lastAdmin: 'last_admin',
  /** The only Google account of a person is not taken away: suspend or remove the person. */
  lastAccount: 'last_account',
  /** A person with decks, folders or media of their own is not removed: hand them over first. */
  hasFiles: 'has_files',
  /** An invitation, a one-time link or a join that was used, withdrawn or ran out, or never was. */
  linkEnded: 'link_ended',
  /** The person may not open this app, only the other one. */
  noDecks: 'no_decks',
  noBooth: 'no_booth',
  /** The page is another person's than the session it asks with (`HEADER_PERSON`). */
  otherPerson: 'other_person',
  suspended: 'suspended',
  /** The page is not at the app's own host name (the answer's `host`). */
  otherHost: 'other_host',
} as const;

/** `Bye.reason` when what a socket's session may open changed: reconnect and read everything again. */
export const BYE_ACCESS = 'access';
