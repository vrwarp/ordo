/**
 * The People, Teams and Booth computers pages and Settings → PINs (design/34 §4.1, §4.3, §5), drawn for each state: who
 * sees which page in the two apps, what may not be offered, and that a hub without accounts shows none of it.
 */
import type { AuthMeRes, BoothComputerRow, BoothPinRes, MePerson, PersonRow, TeamRow } from '@ordo/protocol';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.stubGlobal('location', {
  protocol: 'https:',
  host: 'op.example.org',
  hostname: 'op.example.org',
  port: '',
  pathname: '/',
  search: '',
  hash: '',
  href: 'https://op.example.org/',
  origin: 'https://op.example.org',
});
const { parseDecksRoute } = await import('../src/decks/route.ts');
const { EDIT_PROFILE_SETTINGS, pageFor, parseRoute, SETTINGS_PAGES } = await import('../src/lib/route.ts');
const { useVenueLive } = await import('../src/lib/venueLive.ts');
const { useLive } = await import('../src/state/live.ts');
const { useSession } = await import('../src/state/session.ts');
const { InviteDialog } = await import('../src/views/people/InviteDialog.tsx');
const { PeopleHome } = await import('../src/views/people/PeopleHome.tsx');
const { PeopleLists, PeoplePage } = await import('../src/views/people/PeoplePage.tsx');
const { PersonDialog, personPatch } = await import('../src/views/people/PersonDialog.tsx');
const { RemoveDialog } = await import('../src/views/people/RemoveDialog.tsx');
const { leavingWords, TeamLists, teamPatch } = await import('../src/views/people/TeamsPage.tsx');
const { mayRunNow, mayStop } = await import('../src/views/people/data.ts');
const { handedWords, receivers, ToMyself } = await import('../src/views/people/handOver.tsx');
const { QrCode } = await import('../src/views/people/parts.tsx');
const { ONLY_ADMIN, PRIVATE_LINE } = await import('../src/views/people/words.ts');
const { BackupsPage } = await import('../src/views/settings/BackupsPage.tsx');
const { BoothList, lockWords, retireQuestion, retireWords } = await import(
  '../src/views/settings/BoothComputersPage.tsx'
);
const { BoothPinRulesView, strangersQuestion, whereOf } = await import(
  '../src/views/settings/BoothPinSection.tsx'
);
const { pinChangedAccounts, PinsPage } = await import('../src/views/settings/PinsPage.tsx');
const { settingsPages } = await import('../src/lib/settingsPages.ts');
const { SettingsView } = await import('../src/views/settings/SettingsView.tsx');
const { BOOTH_PIN, PEOPLE_PAGES } = await import('../src/views/settings/peopleChunk.ts');
const { whyNot } = await import('../src/state/toasts.ts');

beforeAll(async () => {
  await Promise.all([PEOPLE_PAGES.people.load(), BOOTH_PIN.load()]);
});

/** Static rendering reads a store's initial state (see editorMedia.test.ts), so the tests write it there too. */
function session(me: AuthMeRes | undefined): void {
  const p = { status: 'ready', me } as ReturnType<typeof useSession.getState>;
  const first = useSession.getInitialState();
  for (const k of Object.keys(first)) delete (first as Record<string, unknown>)[k];
  Object.assign(first, p);
  useSession.setState(p, true);
}
const me = (o: Partial<AuthMeRes> = {}): AuthMeRes =>
  ({ role: 'operate', setupRequired: false, version: '1', domain: 'example.org', ...o }) as AuthMeRes;
const accounts = { google: true, pinHere: true };
const ruth = {
  id: 'ruth',
  name: 'Ruth',
  admin: true,
  decks: true,
  booth: 'run',
  teams: [],
} as unknown as MePerson;
const ben = { ...ruth, id: 'ben', name: 'Ben', admin: false };
const html = (e: ReactElement) => renderToStaticMarkup(e).replaceAll('&#x27;', "'").replaceAll('&quot;', '"');
const count = (s: string, what: string) => s.split(what).length - 1;

const person = (o: Partial<PersonRow> = {}): PersonRow => ({
  id: 'ann',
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
const RUTH = person({ id: 'ruth', name: 'Ruth', email: 'ruth@example.org', admin: true, booth: 'run' });
const YOUTH: TeamRow = {
  id: 'youth',
  name: 'Youth',
  count: 1,
  managers: [],
  members: [{ id: 'ann', name: 'Ann' }],
};
const nothing = () => undefined;

beforeEach(() => session(me({ accounts, person: ruth })));

describe('which pages there are', () => {
  const NEW = ['people', 'teams', 'booths', 'access'];
  /** Only from the second room on (rooms.test.ts). */
  const rest = SETTINGS_PAGES.filter((p) => p !== 'rooms');
  const keys = (p: 'full' | 'edit', m: AuthMeRes) => settingsPages(p, m).map(([k]) => k);

  it('without accounts: the settings as before, whatever the address says', () => {
    const before = rest.filter((p) => !NEW.includes(p));
    expect(keys('full', me())).toEqual(before);
    expect(keys('edit', me())).toEqual(['looks', 'messages', 'general', 'pins']);
    session(me());
    for (const page of NEW) {
      const h = html(createElement(SettingsView, { page, profile: 'edit' }));
      expect(h, page).toContain('Looks');
      expect(h, page).not.toMatch(/People|Teams|Booth computers|History of access|admin/);
    }
  });

  it('with accounts: an admin has them all, others and a PIN only the booth computers', () => {
    expect(keys('full', me({ accounts, person: ruth }))).toEqual(rest);
    expect(keys('edit', me({ accounts, person: ruth }))).toEqual([...EDIT_PROFILE_SETTINGS]);
    for (const m of [me({ accounts, person: ben }), me({ accounts })]) {
      expect(keys('full', m)).toContain('booths');
      for (const k of ['people', 'teams', 'access', 'backups']) expect(keys('full', m), k).not.toContain(k);
    }
  });

  it('an admin’s page tells others why it is closed to them, and asks the hub nothing', () => {
    session(me({ accounts, person: ben }));
    const his = html(createElement(SettingsView, { page: 'people' }));
    expect(his).toContain('Only an admin can open this page');
    expect(his).toContain('Ask an admin of your church');
    session(me({ accounts }));
    expect(html(createElement(SettingsView, { page: 'backups' }))).toContain('Booth was opened with a PIN');
  });

  it('Booth: only who runs services gets to the settings, on no phone', () => {
    const r = parseRoute('#/settings/people')!;
    expect(r).toEqual({ name: 'settings', page: 'people' });
    const ctx = { role: 'operate', profile: 'full', layout: 'regular', restricted: false } as const;
    expect(pageFor(r, ctx)).toEqual({ page: 'settings', props: { page: 'people' } });
    expect(pageFor(r, { ...ctx, profile: 'edit' }).page).toBe('settings');
    expect(pageFor(r, { ...ctx, role: 'edit' }).page).toBeNull();
    expect(pageFor(r, { ...ctx, restricted: true }).page).toBeNull();
  });

  it('Decks: three pages, for an admin who may have no Booth', () => {
    expect(parseDecksRoute('#/people')).toEqual({ name: 'people', tab: 'people' });
    expect(parseDecksRoute('#/people/teams')).toEqual({ name: 'people', tab: 'teams' });
    expect(parseDecksRoute('#/people/history')).toEqual({ name: 'people', tab: 'history' });
    expect(parseDecksRoute('#/people/else')).toEqual({ name: 'people', tab: 'people' });
    session(me({ role: null, accounts, person: { ...ruth, booth: 'none' } }));
    const h = html(createElement(PeopleHome, { tab: 'people' }));
    expect(h).toContain('data-people-page');
    expect(h).toContain('aria-current="page" href="#/people"');
    session(me({ role: null, accounts, person: ben }));
    expect(html(createElement(PeopleHome, { tab: 'people' }))).not.toContain('data-people-page');
  });
});

describe('the People page', () => {
  const lists = (o: Partial<Parameters<typeof PeopleLists>[0]> = {}) =>
    html(
      createElement(PeopleLists, {
        people: [RUTH],
        teams: [YOUTH],
        invitations: [],
        me: 'ruth',
        q: '',
        onSearch: nothing,
        onOpen: nothing,
        onWithdraw: nothing,
        ...o,
      }),
    );

  it('says what private does not mean', () => {
    // An admin can take them, so it must not say that nobody but the owner ever can.
    expect(PRIVATE_LINE).toContain('don’t see other people’s private decks');
    expect(PRIVATE_LINE).toContain('can hand over someone’s files to another person, including themselves');
    expect(PRIVATE_LINE).toContain('Whoever runs the hub can read its files.');
    expect(html(createElement(PeoplePage))).toContain(PRIVATE_LINE);
  });

  it('one person: no search and no invitations', () => {
    const h = lists();
    expect(h).toContain('(you)');
    expect(h).not.toContain('type="search"');
    expect(h).not.toContain('Invited');
  });

  it('sixty people: a search; the suspended come last', () => {
    const people = Array.from({ length: 60 }, (_, i) =>
      person({ id: `p${i}`, name: `Person ${i}`, state: i === 0 ? 'suspended' : 'active' }),
    );
    const h = lists({ people });
    expect(count(h, 'data-person-row')).toBe(60);
    expect(h).toContain('type="search"');
    expect(h.lastIndexOf('data-person-row')).toBe(h.indexOf('data-person-row="p0"'));
    expect(count(lists({ people, q: 'suspended' }), 'data-person-row')).toBe(1);
    expect(lists({ people, q: 'nobody' })).toContain('Nobody found.');
  });

  it('is found by team, and a team that is gone is not named', () => {
    const people = Array.from({ length: 9 }, (_, i) =>
      person({ id: `p${i}`, name: `Person ${i}`, teams: i ? ['gone'] : ['youth'] }),
    );
    const h = lists({ people, q: 'youth' });
    expect(count(h, 'data-person-row')).toBe(1);
    expect(h).not.toContain('gone');
  });

  const dialog = (p: PersonRow, people: PersonRow[]) =>
    html(createElement(PersonDialog, { person: p, people, teams: [], onClose: nothing }));
  const button = (h: string, label: string) =>
    h.split('<button').find((b) => b.includes(`>${label}</button>`));

  it('the only admin cannot be demoted, suspended or removed, and it says why', () => {
    // Seen by someone who was made an admin and is not one any more, for as long as the page is open.
    session(me({ accounts, person: ben }));
    const h = dialog(RUTH, [RUTH, person()]);
    expect(h).toContain(ONLY_ADMIN);
    expect(button(h, 'Suspend…')).toContain('disabled=""');
    expect(button(h, 'Remove…')).toContain('disabled=""');
    const two = dialog(RUTH, [RUTH, person({ admin: true })]);
    expect(two).not.toContain(ONLY_ADMIN);
    expect(button(two, 'Suspend…')).not.toContain('disabled');
  });

  it('nobody suspends or removes themselves: they could not let themselves in again', () => {
    const all = [RUTH, person({ admin: true })];
    const own = dialog(RUTH, all);
    expect(button(own, 'Suspend…')).toBeUndefined();
    expect(button(own, 'Remove…')).toBeUndefined();
    expect(own).toContain('Another admin can suspend or remove you.');
    const other = dialog(all[1]!, all);
    expect(button(other, 'Suspend…')).not.toContain('disabled');
    expect(button(other, 'Remove…')).not.toContain('disabled');
    expect(other).not.toContain('Another admin can');
  });

  it('every Google account is there, each with Remove while there is another', () => {
    const work = { id: 'w', email: 'ann@example.org', lastUsed: '2027-03-01T10:00:00.000Z' };
    const home = { id: 'h', email: 'ann.home@example.org' };
    const h = dialog(person({ accounts: [work, home] }), [RUTH]);
    for (const a of [work, home]) expect(h).toContain(`aria-label="Remove ${a.email}"`);
    expect(count(h, 'Others see this address.')).toBe(1);
    const one = dialog(person({ accounts: [work] }), [RUTH]);
    expect(one).toContain('ann@example.org');
    expect(one).not.toContain('aria-label="Remove ann');
    expect(dialog(person(), [RUTH])).toContain('ann@example.org has not signed in with Google yet.');
    const list = lists({ people: [person({ accounts: [work, home] })] });
    expect(list).toContain('ann@example.org and 1 more');
    const many = Array.from({ length: 9 }, (_, i) =>
      person({ id: `p${i}`, accounts: i ? [] : [work, home] }),
    );
    expect(count(lists({ people: many, q: 'ann.home' }), 'data-person-row')).toBe(1);
  });

  it('an admin named in the server’s settings stays one', () => {
    const pinned = { ...RUTH, pinnedAdmin: true as const };
    expect(dialog(pinned, [pinned, person({ admin: true })])).toContain('ORDO_ADMIN_EMAILS');
    const remove = html(
      createElement(RemoveDialog, {
        person: pinned,
        people: [pinned, person()],
        onClose: nothing,
        onRemoved: nothing,
      }),
    );
    expect(remove).toContain('they can come back by signing in');
  });

  it('someone suspended can be let in again, and is not suspended twice', () => {
    const h = dialog(person({ state: 'suspended' }), [RUTH]);
    expect(h).toContain('Let them in again');
    expect(button(h, 'Suspend…')).toBeUndefined();
  });

  it('whoever owns decks is removed only with someone to have them', () => {
    const draw = (p: PersonRow, people: PersonRow[]) =>
      html(createElement(RemoveDialog, { person: p, people, onClose: nothing, onRemoved: nothing }));
    const h = draw(person({ files: 3 }), [RUTH, person({ files: 3 })]);
    expect(h).toContain('They still own 3 decks and folders');
    expect(button(h, 'Hand over and remove')).toContain('disabled=""');
    expect(button(draw(person(), [RUTH]), 'Remove')).not.toContain('disabled');
    expect(draw(person({ files: 3 }), [])).toContain('Nobody else here can open Decks');
  });

  it('files go to someone who can open them', () => {
    const all = [
      person(),
      person({ id: 'b', booth: 'run', decks: false }),
      person({ id: 'c', state: 'suspended' }),
      person({ id: 'd', decks: false, admin: true }),
      person({ id: 'e' }),
    ];
    expect(receivers(all, 'ann').map((p) => p.id)).toEqual(['d', 'e']);
    // What moved, not what they have now: they may have had decks before.
    expect(handedWords({ decks: 1, folders: 0, media: 2 }, 'Ann', 'Ben')).toBe(
      'Ben received 1 deck and 2 images and clips from Ann.',
    );
    expect(handedWords({ decks: 2, folders: 1, media: 1 }, 'Ann', 'Ben')).toBe(
      'Ben received 2 decks, 1 folder and 1 image or clip from Ann.',
    );
    expect(handedWords({ decks: 0, folders: 0, media: 0 }, 'Ann', 'Ben')).toBe('Ben received Ann’s files.');
  });

  it('an admin who takes the files themselves is told what that means', () => {
    session(me({ accounts, person: ruth }));
    expect(html(createElement(ToMyself, { to: 'ruth' }))).toContain('including their private decks');
    expect(html(createElement(ToMyself, { to: 'ben' }))).toBe('');
    expect(html(createElement(ToMyself, { to: '' }))).toBe('');
  });

  it('while a service runs it asks before somebody who may run it is shut out', async () => {
    const confirm = vi
      .spyOn(await import('../src/components/Confirm.tsx'), 'confirmDialog')
      .mockResolvedValue(false);
    const fetchWas = globalThis.fetch;
    const answers = (mode: string) => {
      globalThis.fetch = async () => Response.json({ mode });
    };
    const run = { name: 'Tom', booth: 'run', state: 'active' } as const;
    try {
      answers('live');
      expect(await mayRunNow(run)).toBe(true);
      expect(await mayRunNow({ ...run, booth: 'prepare' })).toBe(false);
      expect(await mayRunNow({ ...run, state: 'suspended' })).toBe(false);
      expect(await mayStop(run, 'Sign out')).toBe(false);
      expect(confirm.mock.calls).toEqual([
        [
          'A service is running now',
          expect.stringContaining('If Tom is running it, they’ll be signed out mid-service'),
          'Sign out',
          true,
        ],
      ]);
      answers('idle');
      expect(await mayStop(run, 'Sign out')).toBe(true);
      expect(confirm).toHaveBeenCalledTimes(1);
    } finally {
      globalThis.fetch = fetchWas;
      confirm.mockRestore();
    }
  });

  it('inviting starts with an address and Decks; without Google it says that nobody can come', () => {
    const h = html(createElement(InviteDialog, { teams: [], onClose: nothing }));
    expect(h).toContain('type="email"');
    expect(button(h, 'Invite')).toContain('disabled=""');
    expect(h).not.toContain('is not set up');
    session(me({ accounts: { ...accounts, google: false }, person: ruth }));
    expect(html(createElement(InviteDialog, { teams: [], onClose: nothing }))).toContain('is not set up');
  });

  it('the QR code is dark on white, and has a name for a screen reader', () => {
    const h = html(createElement(QrCode, { text: 'https://decks.example.org/#/join/x', label: 'QR code' }));
    expect(h).toContain('role="img" aria-label="QR code"');
    expect(h).toContain('fill="#fff"');
    expect(h).toContain('fill="#000"');
  });

  it('a hub that is away is said in plain words', () => {
    expect(whyNot(new TypeError('Failed to fetch'))).toBe('The hub does not answer. Try again in a moment.');
    expect(whyNot(new Error('The hub is busy. Try again in a moment.'))).toBe(
      'The hub is busy. Try again in a moment.',
    );
  });
});

describe('the Teams page', () => {
  it('names who is in each, and who is in none', () => {
    const h = html(
      createElement(TeamLists, {
        teams: [YOUTH],
        people: [RUTH, person({ teams: ['youth'] })],
        onOpen: nothing,
      }),
    );
    expect(h).toContain('1 person: Ann');
    expect(h).toContain('In no team: Ruth');
    expect(h).toContain('No manager.');
    const led = { ...YOUTH, managers: ['Ann'] };
    expect(html(createElement(TeamLists, { teams: [led], people: [], onOpen: nothing }))).toContain(
      'Managed by Ann',
    );
    expect(html(createElement(TeamLists, { teams: [], people: [RUTH], onOpen: nothing }))).toBe(
      '<span class="muted">No teams yet.</span>',
    );
  });
  it('Save sends who was ticked and unticked, never the whole list, and nobody who is gone', () => {
    const people = [person(), person({ id: 'tom' }), person({ id: 'nina' })];
    expect(teamPatch(YOUTH, ' Youth ', ['ann'], people)).toEqual({});
    // Nina came in while the window was open: it does not know, and says nothing about her.
    expect(teamPatch(YOUTH, 'Youth', ['ann', 'tom'], people)).toEqual({ add: ['tom'] });
    expect(teamPatch(YOUTH, 'Youth 2', ['tom'], people)).toEqual({
      name: 'Youth 2',
      add: ['tom'],
      remove: ['ann'],
    });
    // Ann and Bo were removed from People meanwhile: the hub would refuse them again and again.
    expect(teamPatch(YOUTH, 'Youth', ['tom', 'bo'], [people[1]!])).toEqual({ add: ['tom'] });
    expect(teamPatch(undefined, 'Choir', ['tom'], people)).toEqual({ name: 'Choir', add: ['tom'] });
  });
  it('Save sends who becomes a manager and who is one no longer', () => {
    const people = [person(), person({ id: 'tom' })];
    const led = { ...YOUTH, members: [{ id: 'ann', name: 'Ann', manager: true as const }] };
    expect(teamPatch(led, 'Youth', ['ann'], people, ['ann'])).toEqual({});
    expect(teamPatch(led, 'Youth', ['ann', 'tom'], people, ['tom'])).toEqual({
      add: ['tom'],
      promote: ['tom'],
      demote: ['ann'],
    });
    // Who goes out goes as its manager too: nothing is said of the role.
    expect(teamPatch(led, 'Youth', [], people, ['ann'])).toEqual({ remove: ['ann'] });
  });
  it('a person’s window sends the teams they join and leave', () => {
    const ann = person({ teams: ['youth', 'choir'] });
    const teams = [YOUTH, ...['choir', 'band'].map((id) => ({ id, name: id, count: 0, managers: [] }))];
    const now = (t: string[]) => personPatch(ann, { name: 'Ann', access: ann, teams: t }, teams);
    expect(now(['choir', 'youth'])).toEqual({});
    expect(now(['choir', 'band'])).toEqual({ joins: ['band'], leaves: ['youth'] });
    expect(now(['youth', 'choir', 'gone'])).toEqual({});
    expect(
      personPatch(ann, { name: 'Anna ', access: { ...ann, booth: 'run' }, teams: ann.teams }, teams),
    ).toEqual({ name: 'Anna', booth: 'run' });
  });
  it('says what whoever leaves loses', () => {
    expect(leavingWords(['Ann'], 'Youth')).toMatch(/^Ann can no longer open what Youth has/);
    expect(leavingWords(['Ann', 'Ben'], 'Youth')).toMatch(/^Ann and Ben can no longer/);
  });
});

describe('Settings → PINs', () => {
  it('without accounts: as before, with no word of the booth', () => {
    session(me());
    const h = html(createElement(PinsPage));
    expect(h).toContain('>Operate PIN</button>');
    expect(h).not.toMatch(/Booth|booth|admin|Google/);
  });

  it('with accounts: the booth PIN; where it works is an admin’s to say', () => {
    const h = html(createElement(PinsPage));
    expect(h).toContain('>Booth PIN</button>');
    expect(h).not.toContain('Operate PIN');
    expect(h).toContain('Where the booth PIN works');
    session(me({ accounts }));
    expect(html(createElement(PinsPage))).toContain('An admin chooses where the booth PIN works.');
    expect(pinChangedAccounts('operatePin')).toMatch(/^Booth PIN changed/);
  });

  const rules = (o: Partial<BoothPinRes> = {}) =>
    html(
      createElement(BoothPinRulesView, {
        res: {
          anywhere: true,
          churchNetwork: true,
          seen: { address: '192.168.1.20', churchNetwork: true },
          booths: 1,
          ...o,
        },
        onChoose: nothing,
      }),
    );

  it('the hub’s two switches are one question', () => {
    expect(whereOf({ anywhere: true, churchNetwork: true })).toBe('anywhere');
    expect(whereOf({ anywhere: true, churchNetwork: false })).toBe('anywhere');
    expect(whereOf({ anywhere: false, churchNetwork: true })).toBe('church');
    expect(whereOf({ anywhere: false, churchNetwork: false })).toBe('booths');
    expect(count(rules(), 'checked=""')).toBe(1);
  });

  it('says how the hub sees this visit, and when there is no booth computer', () => {
    expect(rules()).toContain('<b>from the church network</b> <span class="muted">(192.168.1.20)</span>');
    expect(rules({ seen: { address: '203.0.113.9', churchNetwork: false } })).toContain(
      '<b>from outside the church</b>',
    );
    expect(rules()).not.toContain('No booth computer is set up yet');
    expect(rules({ booths: 0 })).toContain('href="#/settings/booths"');
  });

  it('Google’s return addresses are there to copy, exactly as the hub gives them', () => {
    expect(rules()).not.toContain('return addresses');
    const returnAddresses = ['op', 'decks'].map(
      (h) => `https://${h}.example.org/api/v1/auth/google/callback`,
    );
    const h = rules({ google: { returnAddresses } });
    for (const a of returnAddresses) {
      expect(h).toContain(`value="${a}"`);
      expect(h).toContain(`aria-label="Copy ${a}"`);
    }
  });
});

describe('Settings → Booth computers', () => {
  const booth: BoothComputerRow = {
    id: 'b1',
    name: 'Booth PC',
    pin: true,
    lockAfterMin: 0,
    createdAt: '2027-03-01T10:00:00.000Z',
  };
  const draw = (admin: boolean, rows: BoothComputerRow[], here?: string) =>
    html(createElement(BoothList, { rows, admin, here, onOpen: nothing }));

  it('only an admin changes one', () => {
    expect(draw(true, [booth], 'b1')).toContain('aria-label="Change Booth PC"');
    expect(draw(true, [booth], 'b1')).toContain('this one');
    const his = draw(false, [booth]);
    expect(his).not.toContain('<button');
    expect(his).not.toContain('this one');
    expect(his).toContain('An admin can rename or retire');
    expect(draw(true, [])).toContain('No booth computers yet.');
  });

  it('marks one that opens without a PIN', () => {
    expect(draw(true, [{ ...booth, pin: false }])).toContain('Without a PIN');
  });

  it('says who set one up, or that it took only the PIN', () => {
    expect(draw(true, [{ ...booth, by: 'Ruth' }])).toContain('Set up by Ruth');
    expect(draw(true, [{ ...booth, byPin: true }])).toContain('Set up with the PIN');
    expect(draw(true, [booth])).not.toContain('Set up');
  });

  it('asks whether the ones set up with the PIN are known before the PIN counts in fewer places', () => {
    expect(strangersQuestion([booth, { ...booth, by: 'Ruth' }])).toBeUndefined();
    const one = strangersQuestion([booth, { ...booth, name: 'Laptop', byPin: true }]);
    expect(one?.title).toBe('Do you know this booth computer?');
    expect(one?.text).toContain('Laptop, not opened yet');
    expect(one?.text).not.toContain('Booth PC');
    const two = strangersQuestion([
      { ...booth, byPin: true, lastSeen: '2027-03-07T10:00:00.000Z' },
      { ...booth, name: 'Laptop', byPin: true },
    ]);
    expect(two?.title).toBe('Do you know these booth computers?');
    expect(two?.text).toContain('Booth PC, last opened ');
  });

  it('retiring one during a service is asked with what it does to the service', () => {
    const at = retireWords('Booth PC', { here: false, live: false });
    expect(at.title).toBe('Retire Booth PC?');
    const during = retireWords('Booth PC', { here: true, live: true });
    expect(during.title).toBe('A service is running now');
    expect(during.text).toMatch(/^This is the computer you are at\. If the service is running on Booth PC/);
    expect(during.text).toContain('Wait until the service ends');
  });

  it('knows of a service on this computer, and of one it only hears of', () => {
    const idle = useLive.getState().state;
    const asks = () => retireQuestion('Booth PC', false).yes;
    expect(asks()).toBe('Retire');
    useLive.setState({ state: { ...idle, mode: 'live' } });
    expect(asks()).toBe('Retire it now');
    useLive.setState({ state: idle });
    expect(asks()).toBe('Retire');
    useVenueLive.setState({ live: { mode: 'live' } as never });
    expect(asks()).toBe('Retire it now');
    useVenueLive.setState({ live: undefined });
  });

  it('says its times in minutes and hours', () => {
    expect([0, 5, 60, 90, 120].map(lockWords)).toEqual([
      'Only when someone locks it',
      'After 5 minutes without use',
      'After 1 hour without use',
      'After 90 minutes without use',
      'After 2 hours without use',
    ]);
  });
});

describe('Settings → Backups', () => {
  it('says what a restore does to people, only where there are accounts', () => {
    expect(html(createElement(BackupsPage))).toContain('someone you removed since may be back');
    session(me());
    expect(html(createElement(BackupsPage))).not.toMatch(/People|account/);
  });
});
