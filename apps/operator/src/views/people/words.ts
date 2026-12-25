import type { AccessLogRow, BoothLevel, InvitationRow, PersonAccess, PersonRow } from '@ordo/protocol';

/** The words of the People, Teams and History of access pages (design/32 §4.1, §4.3), without a page. */

export const BOOTH_LEVELS: readonly { value: BoothLevel; label: string; hint: string }[] = [
  { value: 'none', label: 'None', hint: 'Cannot open Booth.' },
  { value: 'prepare', label: 'Prepare', hint: 'Songs, media and playlists. Cannot go live.' },
  { value: 'run', label: 'Run', hint: 'Also Go live, the screens and the settings.' },
];
export const DECKS_HINT = 'Their own decks, and what is shared with them.';
export const ADMIN_HINT = 'People, teams, booth computers and backups. An admin always has Decks.';
export const PRIVATE_LINE =
  "Private decks stay private from admins too. Whoever runs the church's server can read its files.";
export const ONLY_ADMIN = 'This is the only admin. Make someone else an admin first.';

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
  invitation_ended: 'the invitation was used already, withdrawn, or ran out',
  unverified: 'Google has not confirmed the address',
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
            .replace('pictures and clips', 'picture or clip')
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
        return `${name} is an admin, as the settings of the church's server say (ORDO_ADMIN_EMAILS).`;
      return name === who ? `${who} changed their account: ${rest}.` : `${who} changed ${name}: ${rest}.`;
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
    case 'team_removed':
      return `${who} deleted the team ${about}.`;
    case 'share':
    case 'unshare':
      return `${who} changed who has ${name}: ${rest}.`;
    case 'owner':
      return `${who} gave ${name} ${rest}.`;
    case 'hand_over':
      return `${who} handed over files ${rest ? `${name}: ${countWords(rest)}` : about}.`;
    default:
      return [r.who, r.what, about].filter(Boolean).join(': ');
  }
}

/** Whether a row is about this person: they did it, or it names them. */
export function rowConcerns(r: AccessLogRow, p: Pick<PersonRow, 'name' | 'email'>): boolean {
  if (r.who === p.name) return true;
  const about = r.about ?? '';
  if (p.email && about.toLowerCase().includes(p.email.toLowerCase())) return true;
  // As a whole name: "Ann" is not in "Annette".
  const i = about.indexOf(p.name);
  return i >= 0 && !/[\p{L}\p{N}]/u.test(`${about[i - 1] ?? ' '}${about[i + p.name.length] ?? ' '}`);
}
