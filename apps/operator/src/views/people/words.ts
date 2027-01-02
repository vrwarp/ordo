import type {
  AccessLogRow,
  BoothLevel,
  InvitationRow,
  PersonAccess,
  PersonAccount,
  PersonRow,
} from '@ordo/protocol';

/** The words of the People, Teams and History of access pages (design/34 §4.1, §4.3), without a page. */

export const BOOTH_LEVELS: readonly { value: BoothLevel; label: string; hint: string }[] = [
  { value: 'none', label: 'None', hint: 'Cannot open Booth.' },
  { value: 'view', label: 'View', hint: 'Plans, words and slides, for musicians. Cannot change anything.' },
  { value: 'prepare', label: 'Prepare', hint: 'Songs, media and playlists. Cannot go live.' },
  { value: 'run', label: 'Run', hint: 'Also go live, control screens, and change settings.' },
];
export const DECKS_HINT = 'Their own decks, and what is shared with them.';
export const ADMIN_HINT = 'People, teams, booth computers and backups. An admin always has Decks.';
export const PRIVATE_LINE =
  'Admins don’t see other people’s private decks. An admin can hand over someone’s files to another person, including themselves, and Access history records it. Whoever runs the hub can read its files.';
export const ONLY_ADMIN = 'This is the only admin. Make someone else an admin first.';

/** Before somebody who runs services is shut out while one runs: it may be theirs. */
export const runsWords = (name: string): string =>
  `If ${name} is running it, they’ll be signed out mid-service: the screens will stay as they are, and someone else will have to take over. Wait until the service ends.`;

/** What someone may open, as short labels: "Decks", "Booth: run", "Admin". */
export function opensLabels(a: PersonAccess): string[] {
  return [
    ...(a.decks || a.admin ? ['Decks'] : []),
    ...(a.booth === 'none' ? [] : [`Booth: ${a.booth}`]),
    ...(a.admin ? ['Admin'] : []),
  ];
}
export const opensNothing = (a: PersonAccess): boolean => opensLabels(a).length === 0;

/** The hub keeps one active admin at least: this is the last one. */
export const isOnlyAdmin = (p: PersonRow, all: readonly PersonRow[]): boolean =>
  p.admin && p.state === 'active' && !all.some((o) => o.id !== p.id && o.admin && o.state === 'active');

/** Every address someone signs in with, the one others see first. */
export const addressesOf = (p: Pick<PersonRow, 'email' | 'accounts'>): string[] => [
  ...new Set([p.email, ...p.accounts.map((a) => a.email)]),
];

/** What is asked before a Google account is taken away. `me`: one's own. */
export function removeAccountWords(
  p: Pick<PersonRow, 'name' | 'booth' | 'accounts'>,
  a: PersonAccount,
  me: boolean,
): { title: string; text: string } {
  const others = namesWords(p.accounts.filter((o) => o.id !== a.id).map((o) => o.email));
  return {
    title: `Remove ${a.email}?`,
    text: [
      me
        ? `You won’t be able to sign in with it anymore, only with ${others}.`
        : `${p.name} won’t be able to sign in with it anymore, only with ${others}.`,
      me
        ? 'You’ll be signed out everywhere except here.'
        : 'They’ll be signed out everywhere. Their decks will stay as they are.',
      a.id === p.accounts[0]?.id && `Others will see the address ${p.accounts[1]?.email}.`,
      p.booth === 'run' &&
        `If ${me ? 'you’re running' : 'they’re running'} a service right now, wait until it ends.`,
      a.pinnedAdmin &&
        'This email address is listed as an admin in the hub settings (ORDO_ADMIN_EMAILS), so whoever signs in with it will be added as a new admin. Remove it there first.',
    ]
      .filter(Boolean)
      .join('\n\n'),
  };
}

const DAY = 86400_000;
const time = (d: Date) => d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
const dayStart = (ms: number) => new Date(ms).setHours(0, 0, 0, 0);
/** "today, 14:05", "yesterday", "12 days ago", then the date. */
export function whenWords(iso: string, now = Date.now()): string {
  const d = new Date(iso);
  const days = Math.round((dayStart(now) - dayStart(d.getTime())) / DAY);
  if (days <= 0) return `today, ${time(d)}`;
  if (days === 1) return 'yesterday';
  if (days < 31) return `${days} days ago`;
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}
export const dayWords = (iso: string): string =>
  new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'long' });

export const filesWords = (n: number): string =>
  n === 0 ? 'No decks' : `${n} ${n === 1 ? 'deck or folder' : 'decks and folders'}`;
export const peopleWords = (n: number): string => (n === 1 ? '1 person' : `${n} people`);
/** "Ann", "Ann and Ben", "Ann, Ben and 3 more". */
export function namesWords(names: readonly string[], most = 4): string {
  if (names.length <= 1) return names[0] ?? '';
  const more = names.length > most;
  const shown = more ? names.slice(0, most - 1) : names.slice(0, -1);
  return `${shown.join(', ')} and ${more ? `${names.length - shown.length} more` : names[names.length - 1]}`;
}

/** Until when an invitation works; a QR code only minutes. */
export const untilWords = (i: Pick<InvitationRow, 'kind' | 'expiresAt'>): string =>
  i.kind === 'qr' ? time(new Date(i.expiresAt)) : dayWords(i.expiresAt);

/** Who an invitation is for: an address, or whoever opens it. */
export function invitationFor(i: InvitationRow): string {
  if (i.person) return `One more account for ${i.person.name}${i.email ? ` (${i.email})` : ''}`;
  return i.email ?? (i.kind === 'qr' ? 'Whoever scans a QR code' : 'Whoever opens a link');
}

/** Case and accents aside, as everywhere names are searched. */
const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
/** Every word of `q` is somewhere in one of the texts. */
export function found(q: string, ...texts: (string | undefined)[]): boolean {
  const all = plain(texts.filter(Boolean).join(' '));
  return plain(q)
    .split(/\s+/)
    .every((w) => all.includes(w));
}

// ---- the history of access ----
/** Why a sign-in was refused, by the code the hub writes after the address (`SigninError`). */
const REFUSED: Record<string, string> = {
  refused: 'nobody has invited this address',
  suspended: 'this person is suspended',
  invitation_ended: 'the invitation was already used, withdrawn, or expired',
  unverified: 'Google hasn’t verified the email address',
};

/** "1 decks, 0 folders, 3 pictures and clips" as it is said: "1 deck, 3 pictures and clips". */
const countWords = (s: string): string =>
  s
    .split(', ')
    .filter((n) => !n.startsWith('0 '))
    .map((n) =>
      n.startsWith('1 ')
        ? n
            .replace(/decks$/, 'deck')
            .replace(/folders$/, 'folder')
            .replace('images and clips', 'image or clip')
        : n,
    )
    .join(', ') || 'nothing';

/** One row of the access log as a sentence. A kind this build does not know is shown as the hub wrote it. */
export const logSentence = (r: AccessLogRow): string =>
  // A name may end in a full stop of its own.
  sentence(r).replace(/\.\.$/, '.');
function sentence(r: AccessLogRow): string {
  const about = r.about ?? '';
  // A PIN is nobody's: `PIN`, or the name of the booth computer it was entered on. Without a name it was the hub itself.
  const who = !r.who ? 'The hub' : r.who === 'PIN' ? 'Someone with a PIN' : r.who;
  /** "Maria: Decks; suspended" as its two parts. */
  const at = about.indexOf(': ');
  const [name, rest] = at < 0 ? [about, ''] : [about.slice(0, at), about.slice(at + 2)];
  switch (r.what) {
    case 'sign_in':
      return `${who} signed in: ${about}.`;
    case 'first_sign_in':
      return `${who} signed in for the first time: ${about}.`;
    case 'join':
      return `${who} accepted an invitation and signed in: ${about}.`;
    case 'signin_link':
      return `${who} signed in with a one-time link: ${about}.`;
    case 'signin_link_made':
      return `A one-time sign-in link was made ${about}.`;
    case 'refused':
      return rest
        ? `${name} could not sign in: ${REFUSED[rest] ?? rest}.`
        : `${who} could not sign in: ${about}.`;
    case 'signed_out':
      return rest
        ? `${who} signed ${name} out ${rest === 'one device' ? 'on one device' : rest}.`
        : `${who} signed out ${about === 'one device' ? 'on one of their devices' : about}.`;
    case 'pin':
      return !r.who || r.who === 'PIN'
        ? `Someone signed in with the ${about}.`
        : `${r.who} was opened with the ${about}.`;
    case 'pin_refused':
      return 'Someone entered a wrong PIN.';
    case 'pin_changed':
      return `${who} changed the ${about}.`;
    case 'pin_rules':
      return `${who} changed where the booth PIN works: ${about}.`;
    case 'booth_opened':
      return `${who} was opened ${about}.`;
    case 'booth_added':
      return `${who} set up a booth computer: ${about}.`;
    case 'booth_changed':
      return rest
        ? `${who} changed the booth computer ${name}: ${rest}.`
        : `${who} gave a booth computer the name ${about}.`;
    case 'booth_removed':
      return `${who} retired the booth computer ${about}.`;
    case 'person':
      if (!r.who && rest.startsWith('admin, named in'))
        return `${name} is an admin in the hub settings (ORDO_ADMIN_EMAILS).`;
      return name === who ? `${who} changed their account: ${rest}.` : `${who} changed ${name}: ${rest}.`;
    case 'account_added':
      return `${who} added a Google account: ${about}.`;
    case 'account_removed':
      return `${who} removed ${name === who ? 'one of their Google accounts' : `a Google account from ${name}`}: ${rest}.`;
    case 'person_removed':
      return `${who} removed ${about}.`;
    case 'invited':
      return /^a (link|QR code)$/.test(name)
        ? `${who} made an invitation with ${name}: ${rest}.`
        : `${who} invited ${name}: ${rest}.`;
    case 'invitation_withdrawn':
      return `${who} withdrew ${/^a (link|QR code)$/.test(name) ? 'an invitation with' : 'the invitation for'} ${name}.`;
    case 'team':
      return `${who} saved the team ${name}: ${rest}.`;
    case 'team_made':
      return `${who} made the team ${name}: ${rest}.`;
    case 'team_left':
      return `${who} left the team ${about}.`;
    case 'team_removed':
      return `${who} deleted the team ${about}.`;
    case 'share':
    case 'unshare':
      return `${who} changed who has ${name}: ${rest}.`;
    case 'owner':
      // "from Maria" says nothing when it was Maria.
      return `${who} gave ${name} ${rest.startsWith(`from ${who} to `) ? rest.slice(`from ${who} `.length) : rest}.`;
    case 'move':
      return `${who} moved ${name}: ${rest}.`;
    case 'trash':
      return `${who} put ${about} into the trash.`;
    case 'restore':
      return `${who} restored ${about} from the trash.`;
    case 'purge':
      return `${who} deleted ${about} for good.`;
    case 'moved_to_booth':
      return `With the update of ordo, ${about}.`;
    case 'link':
      return `${who} made a link to a deck, for people without an account.`;
    case 'link_ended':
      return `${who} ended a link to a deck.`;
    case 'new_items':
      return `${who} changed who has what people make: ${about}.`;
    case 'assistants':
      return `${who} turned assistants ${about}.`;
    case 'assistant_in':
      return `${who} let ${about} read ordo.`;
    case 'assistant_out':
      return `${who} disconnected ${about}.`;
    case 'hand_over':
      return `${who} handed over files ${rest ? `${name}: ${countWords(rest)}` : about}.`;
    default:
      return [r.who, r.what, about].filter(Boolean).join(': ');
  }
}

/** Whether a row is about this person: they did it, or it names them. */
export function rowConcerns(
  r: AccessLogRow,
  p: { name: string } & Partial<Pick<PersonRow, 'email' | 'accounts'>>,
): boolean {
  if (r.who === p.name) return true;
  const about = r.about ?? '';
  const addresses = [p.email, ...(p.accounts ?? []).map((a) => a.email)];
  if (addresses.some((e) => e && about.toLowerCase().includes(e.toLowerCase()))) return true;
  // As a whole name: "Ann" is not in "Annette".
  const i = about.indexOf(p.name);
  return i >= 0 && !/[\p{L}\p{N}]/u.test(`${about[i - 1] ?? ' '}${about[i + p.name.length] ?? ' '}`);
}

/** The kinds of rows that a person writes about themselves: a booth computer has none of them. */
const CAME = ['sign_in', 'first_sign_in', 'join', 'signin_link', 'account_added'];
/** Names in the rows of people the list does not have (any more): removed, or called something else since. */
export function otherNames(rows: readonly AccessLogRow[], people: readonly { name: string }[]): string[] {
  const here = new Set(people.map((p) => p.name));
  const names = rows.flatMap((r) =>
    r.what === 'person_removed' ? (r.about ?? []) : CAME.includes(r.what) ? (r.who ?? []) : [],
  );
  return [...new Set(names)].filter((n) => !here.has(n)).sort((a, b) => a.localeCompare(b));
}
