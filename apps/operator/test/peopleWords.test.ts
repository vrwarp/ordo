/**
 * The words and rules of the People, Teams and History of access pages (design/34 §4.1, §4.3; src/views/people): every
 * kind of row the hub writes has a sentence, read from the hub's own source, so that a new kind fails here first.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AccessLogRow, InvitationRow, PersonRow } from '@ordo/protocol';
import { describe, expect, it } from 'vitest';
import {
  found,
  invitationFor,
  isOnlyAdmin,
  logSentence,
  namesWords,
  opensLabels,
  opensNothing,
  otherNames,
  removeAccountWords,
  rowConcerns,
  whenWords,
} from '../src/views/people/words.ts';

const HUB = join(import.meta.dirname, '../../hub/src');

/** The text between the bracket at `from` and the one that closes it. */
function inside(src: string, from: number): string {
  let depth = 0;
  for (let i = from; i < src.length; i++) {
    if ('([{'.includes(src[i]!)) depth++;
    else if (')]}'.includes(src[i]!) && --depth === 0) return src.slice(from + 1, i);
  }
  throw new Error('no closing bracket');
}
const KIND = /'([a-z]+(?:_[a-z]+)*)'/g;
const kindsIn = (s: string) => [...s.matchAll(KIND)].map((m) => m[1]!);

/** Every `what` the hub writes to the access log, by where it is written. */
function writers(): { at: string; kinds: string[] }[] {
  const out: { at: string; kinds: string[] }[] = [];
  for (const file of readdirSync(HUB, { recursive: true, encoding: 'utf8' }).filter((f) =>
    f.endsWith('.ts'),
  )) {
    const src = readFileSync(join(HUB, file), 'utf8').replace(/^\s*(\/\*|\*|\/\/).*$/gm, '');
    if (!/\b(logAccess|logLater)\b/.test(src)) continue;
    // `change(req, 'team', …)`, `arrived(req, who, 'refused', …)`, `logAccess(db, { what: 'pin_rules', … })`
    for (const m of src.matchAll(
      /(?<!function )\b(logAccess|logLater|arrived|change|write)(?:<[^(]*>)?\(/g,
    )) {
      const args = inside(src, m.index + m[0].length - 1);
      const what = /\bwhat:\s*([^,}]*)/.exec(args)?.[1];
      const line = src.slice(0, m.index).split('\n').length;
      const kinds =
        what !== undefined
          ? kindsIn(what)
          : m[1] === 'change'
            ? kindsIn(/^\s*req,\s*([^,]*),/.exec(args)?.[1] ?? '')
            : m[1] === 'arrived'
              ? kindsIn(args)
              : [];
      out.push({ at: `${file}:${line} ${args.replace(/\s+/g, ' ').slice(0, 80)}`, kinds });
    }
  }
  // Someone who came in: how, as People.enter and the others say it.
  const how = readFileSync(join(HUB, 'people.ts'), 'utf8').matchAll(/\bhow:\s*((?:\|?\s*'[a-z_]+'\s*)+)/g);
  out.push({ at: 'people.ts how', kinds: [...how].flatMap((m) => kindsIn(m[1]!)) });
  return out;
}

const row = (o: Partial<AccessLogRow>): AccessLogRow => ({
  id: 1,
  at: '2027-03-01T10:00:00.000Z',
  what: 'x',
  ...o,
});

describe('the history of access', () => {
  const found = writers();
  const kinds = [...new Set(found.flatMap((w) => w.kinds))].sort();

  it('finds what the hub writes', () => {
    expect(kinds).toEqual(
      expect.arrayContaining([
        'sign_in',
        'refused',
        'pin',
        'booth_added',
        'booth_changed',
        'team',
        'unshare',
      ]),
    );
    // A row whose kind this test cannot read would go unseen: only the functions that pass a row on have none.
    const passOn = [
      /^\S+ (lib|auth)\.db, e$/,
      /^\S+ (this\.)?lib\.db, \{ by: by\.principal, ip: by\.ip, \.\.\.log \}$/,
      /^\S+ \{ by: req\.principal, what, about: words, ip: req\.ip \}$/,
      /^\S+ \{ \.\.\.\(who \? \{ who \} : \{\}\), what, about, ip: req\.ip \}$/,
      // Sharing.change itself: its callers are read like the others.
      /^shares\.ts:\d+ +by: Asker, log: AccessLogEntry, /,
      // What came in is `how` (above).
      /^\S+ req, e\.person, e\.how, /,
    ];
    const unread = found.filter((w) => !w.kinds.length && !passOn.some((r) => r.test(w.at)));
    expect(unread.map((w) => w.at)).toEqual([]);
  });

  it('has a sentence for every kind', () => {
    const bare = kinds.filter((what) => {
      const r = row({ who: 'Ruth', what, about: 'one: two' });
      return logSentence(r) === `Ruth: ${what}: one: two`;
    });
    expect(bare).toEqual([]);
  });

  it('keeps no sentence for a kind the hub does not write', () => {
    const src = readFileSync(join(import.meta.dirname, '../src/views/people/words.ts'), 'utf8');
    const cases = [...src.matchAll(/case '([a-z_]+)':/g)].map((m) => m[1]!);
    expect(cases.filter((c) => !kinds.includes(c))).toEqual([]);
  });

  it.each<[Partial<AccessLogRow>, string]>([
    [
      { who: 'Maria', what: 'sign_in', about: 'Decks, Chrome on Windows' },
      'Maria signed in: Decks, Chrome on Windows.',
    ],
    [
      { what: 'refused', about: 'ann@example.org: refused' },
      'ann@example.org could not sign in: nobody has invited this address.',
    ],
    [
      { what: 'refused', about: 'ann@example.org: invitation_ended' },
      'ann@example.org could not sign in: the invitation was already used, withdrawn, or expired.',
    ],
    [
      { who: 'Ann', what: 'refused', about: 'Booth is not open to them' },
      'Ann could not sign in: Booth is not open to them.',
    ],
    [{ what: 'pin_refused', ip: '192.0.2.1' }, 'Someone entered a wrong PIN.'],
    [{ who: 'PIN', what: 'pin', about: 'edit PIN' }, 'Someone signed in with the edit PIN.'],
    [
      { who: 'Booth PC', what: 'pin', about: 'booth PIN, on a phone' },
      'Booth PC was opened with the booth PIN, on a phone.',
    ],
    [
      { who: 'PIN', what: 'pin_changed', about: 'booth PIN and edit PIN' },
      'Someone with a PIN changed the booth PIN and edit PIN.',
    ],
    [{ who: 'Booth PC', what: 'booth_opened', about: 'without a PIN' }, 'Booth PC was opened without a PIN.'],
    [
      { who: 'Ruth', what: 'booth_changed', about: 'Booth PC: opens without a PIN, locks after 5 min' },
      'Ruth changed the booth computer Booth PC: opens without a PIN, locks after 5 min.',
    ],
    [
      { what: 'person', about: 'Ruth: admin, named in ORDO_ADMIN_EMAILS' },
      'Ruth is an admin in the hub settings (ORDO_ADMIN_EMAILS).',
    ],
    [
      { who: 'Ruth', what: 'person', about: 'Maria: Decks, Booth: run; suspended' },
      'Ruth changed Maria: Decks, Booth: run; suspended.',
    ],
    [
      { who: 'Maria', what: 'person', about: 'Maria: renamed from M.' },
      'Maria changed their account: renamed from M.',
    ],
    [{ who: 'Ruth', what: 'invited', about: 'a link: Decks' }, 'Ruth made an invitation with a link: Decks.'],
    [
      { who: 'Ruth', what: 'invited', about: 'ann@example.org: Decks, admin' },
      'Ruth invited ann@example.org: Decks, admin.',
    ],
    [
      { who: 'Ruth', what: 'invitation_withdrawn', about: 'a QR code: Decks' },
      'Ruth withdrew an invitation with a QR code.',
    ],
    [{ who: 'Ruth', what: 'signed_out', about: 'Maria: one device' }, 'Ruth signed Maria out on one device.'],
    [{ who: 'Maria', what: 'signed_out', about: 'everywhere else' }, 'Maria signed out everywhere else.'],
    [
      { who: 'Ann', what: 'share', about: 'a deck: the team Youth can edit' },
      'Ann changed who has a deck: the team Youth can edit.',
    ],
    [
      { who: 'Ruth', what: 'owner', about: 'a folder: from the church to Maria' },
      'Ruth gave a folder from the church to Maria.',
    ],
    [
      {
        who: 'Ruth',
        what: 'hand_over',
        about: 'from Ann to Maria: 1 decks, 0 folders, 12 pictures and clips',
      },
      'Ruth handed over files from Ann to Maria: 1 deck, 12 pictures and clips.',
    ],
    // It was Maria's own: "from Maria" would only puzzle.
    [
      { who: 'Maria Santos', what: 'owner', about: 'a deck: from Maria Santos to the church' },
      'Maria Santos gave a deck to the church.',
    ],
    [
      { who: 'Maria', what: 'owner', about: 'a deck: from Maria Santos to the church' },
      'Maria gave a deck from Maria Santos to the church.',
    ],
    [
      { who: 'Ruth', what: 'first_sign_in', about: 'Decks, Chrome on Windows' },
      'Ruth signed in for the first time: Decks, Chrome on Windows.',
    ],
    [
      { who: 'Tom', what: 'account_added', about: 'tom.home@example.org' },
      'Tom added a Google account: tom.home@example.org.',
    ],
    [
      { who: 'Ruth', what: 'account_removed', about: 'Tom: tom@example.org' },
      'Ruth removed a Google account from Tom: tom@example.org.',
    ],
    [
      { who: 'Ruth', what: 'account_removed', about: 'Ruth: ruth@example.org' },
      'Ruth removed one of their Google accounts: ruth@example.org.',
    ],
    [{ who: 'Maria', what: 'link' }, 'Maria made a link to a deck, for people without an account.'],
    [{ who: 'PIN', what: 'link_ended' }, 'Someone with a PIN ended a link to a deck.'],
    [{ who: 'Ruth', what: 'from_a_newer_hub', about: 'Ann' }, 'Ruth: from_a_newer_hub: Ann'],
  ])('%o', (r, words) => {
    expect(logSentence(row(r))).toBe(words);
  });

  it('a row is about whoever did it, and whoever it names as a whole word', () => {
    const ann = { name: 'Ann', email: 'ann@example.org' };
    expect(rowConcerns(row({ who: 'Ann', about: 'everywhere' }), ann)).toBe(true);
    expect(rowConcerns(row({ who: 'Ruth', about: 'Ann: suspended' }), ann)).toBe(true);
    expect(rowConcerns(row({ about: 'ANN@example.org: refused' }), ann)).toBe(true);
    expect(rowConcerns(row({ who: 'Ruth', about: 'Annette: suspended' }), ann)).toBe(false);
    expect(rowConcerns(row({ who: 'Annette' }), ann)).toBe(false);
    // by any of their addresses, and without one for somebody who was removed
    const home = { id: 'h', email: 'ann.home@example.org' };
    expect(rowConcerns(row({ about: 'ann.home@example.org: refused' }), { ...ann, accounts: [home] })).toBe(
      true,
    );
    expect(rowConcerns(row({ who: 'Ruth', what: 'person_removed', about: 'Lea' }), { name: 'Lea' })).toBe(
      true,
    );
  });

  it('whoever was removed can still be chosen, a booth computer or a PIN cannot', () => {
    const rows = [
      row({ who: 'Ruth', what: 'person_removed', about: 'Lea' }),
      row({ who: 'Lea', what: 'sign_in', about: 'Decks, Chrome on Windows' }),
      row({ who: 'Ann', what: 'join', about: 'Decks, Chrome on Windows' }),
      row({ who: 'Cleo', what: 'first_sign_in', about: 'Decks, Chrome on Windows' }),
      row({ who: 'Booth PC', what: 'pin', about: 'booth PIN' }),
      row({ who: 'PIN', what: 'link' }),
    ];
    expect(otherNames(rows, [{ name: 'Ruth' }, { name: 'Ann' }])).toEqual(['Cleo', 'Lea']);
  });
});

describe('people', () => {
  const person = (o: Partial<PersonRow> = {}): PersonRow => ({
    id: 'p',
    name: 'Ann',
    email: 'ann@example.org',
    accounts: [],
    decks: true,
    booth: 'none',
    admin: false,
    state: 'active',
    teams: [],
    files: 0,
    ...o,
  });

  it('the last admin is the only one who can sign in: a suspended one does not count', () => {
    const ruth = person({ id: 'ruth', admin: true });
    expect(isOnlyAdmin(ruth, [ruth, person()])).toBe(true);
    expect(isOnlyAdmin(ruth, [ruth, person({ id: 'b', admin: true, state: 'suspended' })])).toBe(true);
    expect(isOnlyAdmin(ruth, [ruth, person({ id: 'b', admin: true })])).toBe(false);
    expect(isOnlyAdmin(person(), [ruth, person()])).toBe(false);
  });

  it('taking an account away says what is left, and that an address of the settings comes back', () => {
    const work = { id: 'w', email: 'tom@example.org' };
    const home = { id: 'h', email: 'tom.home@example.org' };
    const tom = person({ name: 'Tom', accounts: [work, home] });
    const { title, text } = removeAccountWords(tom, work, false);
    expect(title).toBe('Remove tom@example.org?');
    expect(text).toMatch(/^Tom won’t be able to sign in with it anymore, only with tom\.home@example\.org\./);
    expect(text).toContain('They’ll be signed out everywhere');
    expect(text).toContain('Others will see the address tom.home@example.org.');
    expect(text).not.toMatch(/ORDO_ADMIN_EMAILS|service/);
    expect(removeAccountWords(tom, home, false).text).not.toContain('Others will see');
    const own = removeAccountWords({ ...tom, booth: 'run' }, { ...work, pinnedAdmin: true }, true).text;
    expect(own).toContain('You’ll be signed out everywhere except here.');
    expect(own).toContain('If you’re running a service right now, wait until it ends.');
    expect(own).toContain('ORDO_ADMIN_EMAILS');
  });

  it('an admin always has Decks', () => {
    expect(opensLabels({ decks: false, booth: 'none', admin: true })).toEqual(['Decks', 'Admin']);
    expect(opensLabels({ decks: true, booth: 'prepare', admin: false })).toEqual(['Decks', 'Booth: prepare']);
    expect(opensNothing({ decks: false, booth: 'none', admin: false })).toBe(true);
    expect(opensNothing({ decks: false, booth: 'run', admin: false })).toBe(false);
  });

  it('are found by any word of their name or address, whatever the accents', () => {
    expect(found('jose alv', 'José Álvarez', 'j@example.org')).toBe(true);
    expect(found('EXAMPLE jose', 'José Álvarez', 'j@example.org')).toBe(true);
    expect(found('jose ruiz', 'José Álvarez', undefined)).toBe(false);
    expect(found('  ', 'Ann')).toBe(true);
  });

  it('names and days are said as people say them', () => {
    expect(namesWords([])).toBe('');
    expect(namesWords(['Ann'])).toBe('Ann');
    expect(namesWords(['Ann', 'Ben'])).toBe('Ann and Ben');
    expect(namesWords(['a', 'b', 'c', 'd'])).toBe('a, b, c and d');
    expect(namesWords(['a', 'b', 'c', 'd', 'e'])).toBe('a, b, c and 2 more');
    const now = new Date(2027, 2, 7, 9, 0).getTime();
    expect(whenWords(new Date(2027, 2, 7, 8, 5).toISOString(), now)).toMatch(/^today, /);
    expect(whenWords(new Date(2027, 2, 6, 23, 59).toISOString(), now)).toBe('yesterday');
    expect(whenWords(new Date(2027, 2, 1, 23, 59).toISOString(), now)).toBe('6 days ago');
    expect(whenWords(new Date(2026, 11, 1).toISOString(), now)).toContain('2026');
  });

  it('an invitation says who it is for', () => {
    const i: InvitationRow = {
      id: 'i',
      kind: 'link',
      decks: true,
      booth: 'none',
      admin: false,
      teams: [],
      createdAt: '',
      expiresAt: '',
    };
    expect(invitationFor(i)).toBe('Whoever opens a link');
    expect(invitationFor({ ...i, kind: 'qr' })).toBe('Whoever scans a QR code');
    expect(invitationFor({ ...i, kind: 'address', email: 'ann@example.org' })).toBe('ann@example.org');
    expect(invitationFor({ ...i, person: { id: 'p', name: 'Ann' } })).toBe('One more account for Ann');
  });
});
