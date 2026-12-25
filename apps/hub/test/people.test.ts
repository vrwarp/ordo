/**
 * People, invitations, teams, sessions and the access log (design/34 §3.3, §4.1, §4.3): who may, what it does to those who
 * are signed in, and what is refused. In one process and in two.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type AccessLogRow,
  type AuthMeRes,
  HEADER_APP,
  type InvitationMade,
  type InvitationRow,
  type PersonRow,
  type SessionRow,
  type TeamRow,
} from '@ordo/protocol';
import {
  accountsHub,
  accountsTwoProcesses,
  addPerson,
  addTeam,
  type PersonClient,
  pinIn,
  placeOf,
  signIn,
} from './accounts-helpers.ts';
import {
  byType,
  type Client,
  client,
  connectWs,
  login,
  OPERATE_PIN,
  song,
  startHub,
  type TestHub,
} from './helpers.ts';
import { deviceName, emailKey } from '../src/people.ts';
import { noAdminLine, WrongSecrets } from '../src/routes-accounts.ts';
import { notFound } from '../src/errors.ts';
import { refusal, type TwoProcesses } from './phones-helpers.ts';

const code = async (r: Response) => [r.status, (await refusal(r)).code];

for (const mode of ['one process', 'two processes'] as const)
  describe(`people: ${mode}`, () => {
    let h: TestHub | TwoProcesses;
    let ruth: PersonClient;
    beforeAll(async () => {
      h = mode === 'one process' ? await accountsHub() : await accountsTwoProcesses();
      ruth = addPerson(h, { name: 'Ruth', admin: true });
    });
    afterAll(async () => ('base' in h ? h.close() : h.cleanup()));
    const url = () => placeOf(h).url;
    const row = async (id: string) => (await ruth.json<PersonRow[]>('/people')).find((p) => p.id === id);
    const put = (c: Client, id: string, json: unknown) => c.fetch(`/people/${id}`, { method: 'PUT', json });
    const lastLog = async () => (await ruth.json<AccessLogRow[]>('/access-log?limit=1'))[0]!;
    const socket = (c: Client) =>
      connectWs(url(), { cookie: c.cookie, hello: { role: 'edit', app: 'decks' } });
    const makeDeck = (c: Client) =>
      c.json<{ id: string }>('/presentations', {
        method: 'POST',
        json: { ...song('Draft'), kind: 'slides' },
      });

    it('only an admin has the People page: not a PIN, not who runs Booth, not a phone', async () => {
      const maria = addPerson(h);
      const pin = await pinIn(h, 'booth');
      const ben = addPerson(h, { name: 'Ben', booth: 'run' });
      const phone = signIn(h, ruth.id, 'decks', 'light');
      for (const c of [maria, pin, ben, phone, client(url())])
        for (const [method, path, json] of [
          ['GET', '/people'],
          ['PUT', `/people/${maria.id}`, { admin: true }],
          ['DELETE', `/people/${maria.id}`],
          ['DELETE', `/people/${maria.id}/accounts/x`],
          ['GET', `/people/${maria.id}/sessions`],
          ['DELETE', `/people/${maria.id}/sessions`],
          ['GET', '/invitations'],
          ['POST', '/invitations', { kind: 'link', decks: true, booth: 'none', admin: true }],
          ['GET', '/access-log'],
        ] as const) {
          const r = await c.fetch(path, { method, ...(json ? { json } : {}) });
          expect([401, 403], `${method} ${path}`).toContain(r.status);
        }
      expect(await row(maria.id)).toMatchObject({ admin: false, state: 'active' });
    });

    it('lists people with their access, teams and how much is theirs, never what', async () => {
      const maria = addPerson(h, { name: 'Maria L' });
      const d = await makeDeck(maria);
      const text = await (await ruth.fetch('/people')).text();
      expect(text).not.toContain(d.id);
      expect(await row(maria.id)).toEqual({
        id: maria.id,
        name: 'Maria L',
        email: 'maria l@example.org',
        accounts: [],
        decks: true,
        booth: 'none',
        admin: false,
        state: 'active',
        teams: [],
        files: 1,
      });
      // an admin always has Decks
      expect(await row(ruth.id)).toMatchObject({ admin: true, decks: true });
    });

    it('a change counts at once, and the open socket is told to read again', async () => {
      const maria = addPerson(h, { name: 'Maria C' });
      const ws = await socket(maria);
      await ws.next(byType('welcome'));
      expect((await maria.fetch('/playlists')).status).toBe(403);
      const r = await put(ruth, maria.id, { booth: 'prepare' });
      expect(await r.json()).toMatchObject({ id: maria.id, booth: 'prepare', decks: true });
      expect((await maria.fetch('/playlists')).status).toBe(200);
      expect(await ws.next(byType('bye'))).toMatchObject({ reason: 'access' });
      expect(await lastLog()).toMatchObject({
        who: 'Ruth',
        what: 'person',
        about: 'Maria C: Decks, Booth: prepare',
      });
      expect(await code(await put(ruth, 'nobody', { booth: 'run' }))).toEqual([404, 'not_found']);
      expect(await code(await put(ruth, maria.id, { booth: 'all' }))).toEqual([400, 'invalid']);
      for (const how of ['joins', 'leaves'])
        expect(await code(await put(ruth, maria.id, { [how]: ['nope'] }))).toEqual([400, 'unknown_team']);
    });

    it('nothing changed: nobody is disturbed and nothing is logged', async () => {
      const maria = addPerson(h, { name: 'Maria S' });
      const ws = await socket(maria);
      await ws.next(byType('welcome'));
      const before = (await lastLog()).id;
      expect((await put(ruth, maria.id, { decks: true, booth: 'none', name: 'Maria S' })).status).toBe(200);
      expect((await lastLog()).id).toBe(before);
      expect(ws.messages.some(byType('bye'))).toBe(false);
      ws.close();
    });

    it('suspending someone ends their sessions, their sockets and the ways in they have', async () => {
      const maria = addPerson(h, { name: 'Maria X', booth: 'run' });
      const tablet = signIn(h, maria.id, 'booth');
      const ws = await socket(maria);
      await ws.next(byType('welcome'));
      const made = await ruth.json<InvitationMade>('/invitations', {
        method: 'POST',
        json: { kind: 'link', decks: true, booth: 'none', admin: false, person: maria.id },
      });
      expect(made.person).toEqual({ id: maria.id, name: 'Maria X' });
      expect((await put(ruth, maria.id, { state: 'suspended' })).status).toBe(200);
      expect(await ws.next(byType('bye'))).toMatchObject({ reason: 'unauthorized' });
      for (const c of [maria, tablet]) expect((await c.fetch('/sessions')).status).toBe(401);
      expect((await ruth.json<InvitationRow[]>('/invitations')).some((i) => i.id === made.id)).toBe(false);
      expect(await lastLog()).toMatchObject({ about: 'Maria X: suspended' });
      // and back: the old sessions stay ended
      await put(ruth, maria.id, { state: 'active' });
      expect((await maria.fetch('/sessions')).status).toBe(401);
    });

    it('what a suspended person made goes on being shared', async () => {
      const maria = addPerson(h, { name: 'Maria Y', booth: 'run' });
      const d = await makeDeck(maria);
      expect(
        (
          await maria.fetch(`/presentations/${d.id}/shares`, {
            method: 'PUT',
            json: { with: { kind: 'everyone' }, can: 'view' },
          })
        ).status,
      ).toBe(200);
      await put(ruth, maria.id, { state: 'suspended' });
      const other = addPerson(h, { name: 'Other' });
      expect((await other.fetch(`/presentations/${d.id}`)).status).toBe(200);
    });

    it('there is always an admin: not demoted, suspended or removed, however it is asked', async () => {
      const last = [409, 'last_admin'];
      expect(await code(await put(ruth, ruth.id, { admin: false }))).toEqual(last);
      expect(await code(await put(ruth, ruth.id, { state: 'suspended' }))).toEqual(last);
      expect(await code(await ruth.fetch(`/people/${ruth.id}`, { method: 'DELETE' }))).toEqual(last);
      // a suspended admin does not count
      const ada = addPerson(h, { name: 'Ada', admin: true });
      expect((await put(ruth, ada.id, { state: 'suspended' })).status).toBe(200);
      expect(await code(await put(ruth, ruth.id, { admin: false }))).toEqual(last);
      // two at once: one of them stays
      await put(ruth, ada.id, { state: 'active' });
      const adaIn = signIn(h, ada.id, 'decks');
      const both = await Promise.all([
        put(ruth, ada.id, { admin: false }),
        put(adaIn, ruth.id, { admin: false }),
      ]);
      expect(both.map((r) => r.status).filter((s) => s === 200)).toHaveLength(1);
      const db = placeOf(h).db;
      db.prepare(`UPDATE users SET admin = (id = ?)`).run(ruth.id);
    });

    it('the invitations of someone who is no admin any more end', async () => {
      const ada = addPerson(h, { name: 'Ada B', admin: true });
      const made = await ada.json<InvitationMade>('/invitations', {
        method: 'POST',
        json: { kind: 'link', decks: true, booth: 'run', admin: true },
      });
      await put(ruth, ada.id, { admin: false });
      expect((await ruth.json<InvitationRow[]>('/invitations')).some((i) => i.id === made.id)).toBe(false);
      expect(
        (await client(url()).fetch('/auth/invitation', { method: 'POST', json: { secret: made.secret } }))
          .status,
      ).toBe(404);
    });

    it('someone with decks of their own is not removed; without, nothing of them is left', async () => {
      const maria = addPerson(h, { name: 'Maria R' });
      const d = await makeDeck(maria);
      const r = await ruth.fetch(`/people/${maria.id}`, { method: 'DELETE' });
      expect(r.status).toBe(409);
      expect(await refusal(r)).toMatchObject({ code: 'has_files', files: 1 });
      expect((await maria.fetch(`/presentations/${d.id}`)).status).toBe(200);
      expect((await maria.fetch(`/presentations/${d.id}`, { method: 'DELETE' })).status).toBe(204);

      const deck = await makeDeck(ruth);
      const share = { with: { kind: 'user', id: maria.id }, can: 'edit' };
      expect(
        (await ruth.fetch(`/presentations/${deck.id}/shares`, { method: 'PUT', json: share })).status,
      ).toBe(200);
      const ws = await socket(maria);
      await ws.next(byType('welcome'));
      expect((await ruth.fetch(`/people/${maria.id}`, { method: 'DELETE' })).status).toBe(204);
      expect(await ws.next(byType('bye'))).toMatchObject({ reason: 'unauthorized' });
      expect((await maria.fetch('/sessions')).status).toBe(401);
      expect(await row(maria.id)).toBeUndefined();
      const { db } = placeOf(h);
      const tables = (
        db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all() as { name: string }[]
      ).map((t) => t.name);
      for (const t of tables)
        if (t !== 'gone_items' && t !== 'access_log')
          expect(JSON.stringify(db.prepare(`SELECT * FROM "${t}"`).all()).includes(maria.id), t).toBe(false);
      expect(await lastLog()).toMatchObject({ what: 'person_removed', about: 'Maria R' });
    });

    it('a person’s own name: theirs to change, and only that', async () => {
      const maria = addPerson(h, { name: 'Maria N' });
      expect((await maria.fetch('/me', { method: 'PUT', json: { name: ' Maria\u202e K  L ' } })).status).toBe(
        200,
      );
      const again = signIn(h, maria.id, 'decks');
      expect((await again.json<AuthMeRes>('/auth/me')).role).toBeNull();
      expect(await row(maria.id)).toMatchObject({ name: 'Maria K L' });
      for (const json of [
        { name: 'x', admin: true },
        { name: '' },
        { name: '\u200b' },
        { name: 'x'.repeat(81) },
      ])
        expect((await maria.fetch('/me', { method: 'PUT', json })).status).toBe(400);
      expect(await row(maria.id)).toMatchObject({ admin: false, name: 'Maria K L' });
      const pin = await pinIn(h, 'booth');
      expect((await pin.fetch('/me', { method: 'PUT', json: { name: 'x' } })).status).toBe(403);
    });

    // ---- invitations ----
    it('an invitation says what it opens, tells its secret once, and can be withdrawn', async () => {
      const invite = (json: unknown) => ruth.fetch('/invitations', { method: 'POST', json });
      for (const [json, c] of [
        [{ kind: 'address', decks: true, booth: 'none', admin: false }, 'bad_address'],
        [
          { kind: 'address', email: 'ben at example', decks: true, booth: 'none', admin: false },
          'bad_address',
        ],
        [{ kind: 'link', email: 'ben@example.org', decks: true, booth: 'none', admin: false }, 'invalid'],
        [{ kind: 'link', decks: false, booth: 'none', admin: false }, 'opens_nothing'],
        [{ kind: 'link', decks: true, booth: 'none', admin: false, teams: ['nope'] }, 'unknown_team'],
      ] as const)
        expect(await code(await invite(json))).toEqual([400, c]);
      expect(
        await code(
          await invite({ kind: 'link', decks: true, booth: 'none', admin: false, person: 'nobody' }),
        ),
      ).toEqual([404, 'not_found']);

      const link = (await (
        await invite({ kind: 'link', decks: true, booth: 'none', admin: false })
      ).json()) as InvitationMade;
      expect(link.url).toMatch(new RegExp(`^http://decks\\.localhost:\\d+/#/join/${link.secret}$`));
      expect(Date.parse(link.expiresAt) - Date.parse(link.createdAt)).toBe(14 * 86400_000);
      const qr = (await (
        await invite({ kind: 'qr', decks: false, booth: 'run', admin: false })
      ).json()) as InvitationMade;
      expect(qr.url).toContain('//op.localhost:');
      expect(Date.parse(qr.expiresAt) - Date.parse(qr.createdAt)).toBe(10 * 60_000);
      const all = await ruth.fetch('/invitations');
      const text = await all.text();
      expect(text).toContain(link.id);
      for (const s of [link.secret!, qr.secret!]) {
        expect(text).not.toContain(s);
        // nor anywhere in the database
        const { db } = placeOf(h);
        for (const t of ['invitations', 'access_log'])
          expect(JSON.stringify(db.prepare(`SELECT * FROM ${t}`).all())).not.toContain(s);
      }
      const open = () =>
        client(url()).fetch('/auth/invitation', { method: 'POST', json: { secret: link.secret } });
      expect(await (await open()).json()).toMatchObject({ by: 'Ruth', decks: true });
      expect((await ruth.fetch(`/invitations/${link.id}`, { method: 'DELETE' })).status).toBe(204);
      expect(await code(await open())).toEqual([404, 'link_ended']);
      expect((await ruth.fetch(`/invitations/${link.id}`, { method: 'DELETE' })).status).toBe(404);
      expect(await lastLog()).toMatchObject({
        who: 'Ruth',
        what: 'invitation_withdrawn',
        about: 'a link: Decks',
      });
    });

    it('one invitation for an address, however Gmail spells it, and none for someone who is here', async () => {
      const json = { kind: 'address', decks: true, booth: 'none', admin: false };
      const invite = (email: string, more = {}) =>
        ruth.fetch('/invitations', { method: 'POST', json: { ...json, email, ...more } });
      await invite('a.bee@gmail.com');
      await invite('ABee+x@googlemail.com', { booth: 'run' });
      const open = (await ruth.json<InvitationRow[]>('/invitations')).filter((i) =>
        /bee/i.test(i.email ?? ''),
      );
      expect(open).toEqual([expect.objectContaining({ email: 'ABee+x@googlemail.com', booth: 'run' })]);
      expect((open[0] as InvitationMade).secret).toBeUndefined();
      const maria = addPerson(h, { name: 'Maria I' });
      placeOf(h)
        .db.prepare(`INSERT INTO identities VALUES (?, ?, 'maria.i@example.org', 0, 0)`)
        .run(`sub-${maria.id}`, maria.id);
      const r = await invite('Maria.I@example.org');
      expect(await refusal(r)).toMatchObject({ code: 'known_address', person: maria.id });
    });

    // ---- teams ----
    it('teams: names for everyone, who is in them for admins and their own people', async () => {
      const maria = addPerson(h, { name: 'Maria T' });
      const ben = addPerson(h, { name: 'Ben T' });
      const ws = await socket(ben);
      await ws.next(byType('welcome'));
      const made = await ruth.fetch('/teams', {
        method: 'POST',
        json: { name: ' Youth ', members: [ben.id] },
      });
      expect(made.status).toBe(201);
      const team = (await made.json()) as TeamRow;
      const members = [
        { id: ben.id, name: 'Ben T' },
        { id: ruth.id, name: 'Ruth', manager: true },
      ];
      expect(team).toMatchObject({ name: 'Youth', count: 2, managers: ['Ruth'], members });
      expect(await ws.next(byType('bye'))).toMatchObject({ reason: 'access' });
      const seen = async (c: Client) => (await c.json<TeamRow[]>('/teams')).find((t) => t.id === team.id);
      const known = { id: team.id, name: 'Youth', count: 2, managers: ['Ruth'] };
      expect(await seen(maria)).toEqual(known);
      expect(await seen(await pinIn(h, 'booth'))).toEqual(known);
      expect((await seen(ben))!.members).toEqual(members);

      expect(await code(await ruth.fetch('/teams', { method: 'POST', json: { name: 'youth' } }))).toEqual([
        409,
        'team_exists',
      ]);
      const change = (json: unknown) => ruth.fetch(`/teams/${team.id}`, { method: 'PUT', json });
      expect(await code(await change({ add: [maria.id, 'nobody'] }))).toEqual([400, 'unknown_person']);
      expect(await code(await change({ remove: [ben.id, 'nobody'] }))).toEqual([400, 'unknown_person']);
      // never a whole list: it would undo what somebody else changed meanwhile
      expect(await code(await change({ members: [maria.id] }))).toEqual([400, 'invalid']);
      expect((await seen(ruth))!.members).toEqual(members);
      expect((await change({ name: 'YOUTH' })).status).toBe(200);

      // what is shared with the team follows who is in it
      const d = await makeDeck(ben);
      expect(
        (
          await ben.fetch(`/presentations/${d.id}/shares`, {
            method: 'PUT',
            json: { with: { kind: 'team', id: team.id }, can: 'edit' },
          })
        ).status,
      ).toBe(200);
      expect((await maria.fetch(`/presentations/${d.id}`)).status).toBe(404);
      expect((await change({ add: [maria.id] })).status).toBe(200);
      expect((await maria.fetch(`/presentations/${d.id}`)).status).toBe(200);
      expect((await ruth.fetch(`/teams/${team.id}`, { method: 'DELETE' })).status).toBe(204);
      expect((await maria.fetch(`/presentations/${d.id}`)).status).toBe(404);
      expect((await ben.fetch(`/presentations/${d.id}`)).status).toBe(200);
      expect(await seen(ruth)).toBeUndefined();
      expect(await lastLog()).toMatchObject({ what: 'team_removed', about: 'YOUTH' });
    });

    it('a team is changed by who joins and who leaves: whoever came in meanwhile stays', async () => {
      const [ben, tom, nina] = ['Ben J', 'Tom J', 'Nina J'].map((name) => addPerson(h, { name }));
      const made = await ruth.json<TeamRow>('/teams', {
        method: 'POST',
        json: { name: 'Joining', members: [ben!.id] },
      });
      await ruth.json(`/teams/${made.id}`, { method: 'PUT', json: { remove: [ruth.id] } });
      const change = (json: unknown) =>
        ruth.json<TeamRow>(`/teams/${made.id}`, { method: 'PUT', json: json as object });
      const names = (t: TeamRow) => t.members!.map((m) => m.name);
      const rows = async () =>
        (await ruth.json<AccessLogRow[]>('/access-log?limit=50')).filter((r) =>
          r.about?.startsWith('Joining'),
        );

      // Ruth's window shows Ben. Nina comes in by her invitation, and only then Ruth's change arrives.
      expect((await put(ruth, nina!.id, { joins: [made.id] })).status).toBe(200);
      const open = await Promise.all([ben!, tom!, nina!].map(socket));
      for (const ws of open) await ws.next(byType('welcome'));
      const [bens, toms, ninas] = open;
      expect(names(await change({ add: [tom!.id] }))).toEqual(['Ben J', 'Nina J', 'Tom J']);
      // who has to read again: only the one who joined
      expect(await toms!.next(byType('bye'))).toMatchObject({ reason: 'access' });
      expect(await lastLog()).toMatchObject({ who: 'Ruth', what: 'team', about: 'Joining: 3 people' });

      // Already so, or never so, is no error; it disturbs nobody and is no change to write down.
      const before = await rows();
      expect(names(await change({ add: [tom!.id, tom!.id], remove: [ruth.id] }))).toHaveLength(3);
      expect(await rows()).toEqual(before);
      expect(names(await change({ remove: [ben!.id] }))).toEqual(['Nina J', 'Tom J']);
      expect(await bens!.next(byType('bye'))).toMatchObject({ reason: 'access' });
      // Named in both lists they are in it, in it before or not.
      for (let i = 0; i < 2; i++)
        expect(names(await change({ add: [ben!.id], remove: [ben!.id] }))).toHaveLength(3);
      expect(ninas!.messages.some((m) => m.t === 'bye')).toBe(false);
      for (const ws of open) ws.close();
    });

    it('whoever has Decks makes a team and manages it, and what a manager may not do', async () => {
      const [ada, ben, cy] = ['Ada M', 'Ben M', 'Cy M'].map((name) => addPerson(h, { name }));
      const out = addPerson(h, { name: 'Dee M', decks: false, booth: 'run', app: 'booth' });
      const t = await ada!.json<TeamRow>('/teams', {
        method: 'POST',
        json: { name: 'Easter play', members: [ben!.id] },
      });
      expect(t).toMatchObject({ count: 2, managers: ['Ada M'] });
      expect(await lastLog()).toMatchObject({
        who: 'Ada M',
        what: 'team_made',
        about: 'Easter play: 2 people',
      });
      const put = (c: Client, json: unknown) => c.fetch(`/teams/${t.id}`, { method: 'PUT', json });
      const members = async () =>
        (await ruth.json<TeamRow[]>('/teams'))
          .find((x) => x.id === t.id)!
          .members!.map((m) => `${m.name[0]}${m.manager ? '*' : ''}`);

      // Not for a PIN, not without Decks, not from a phone; a name is whose it is.
      expect(
        (await (await pinIn(h, 'booth')).fetch('/teams', { method: 'POST', json: { name: 'P' } })).status,
      ).toBe(403);
      expect((await out.fetch('/teams', { method: 'POST', json: { name: 'D' } })).status).toBe(403);
      const phone = signIn(h, ada!.id, 'decks', 'light');
      expect((await phone.fetch('/teams', { method: 'POST', json: { name: 'L' } })).status).toBe(403);
      const same = await cy!.fetch('/teams', { method: 'POST', json: { name: 'easter PLAY' } });
      expect(await refusal(same)).toMatchObject({
        code: 'team_exists',
        message: 'There is already a team called Easter play. Ada M can add people to it.',
      });

      // In it or outside, only a manager changes it.
      for (const c of [ben!, cy!]) {
        expect(await code(await put(c, { add: [c.id] }))).toEqual([403, 'not_manager']);
        expect(await code(await c.fetch(`/teams/${t.id}`, { method: 'DELETE' }))).toEqual([
          403,
          'not_manager',
        ]);
      }
      // Out of the team and in again: a member, and no manager.
      await put(ada!, { promote: [ben!.id] });
      await put(ruth, { remove: [ben!.id] });
      await put(ada!, { add: [ben!.id] });
      expect(await members()).toEqual(['A*', 'B']);
      // Somebody without Decks, or nobody: the same answer.
      for (const id of [out.id, 'nobody'])
        expect(await code(await put(ada!, { add: [id] }))).toEqual([400, 'unknown_person']);

      // The last manager stays until there is another.
      expect(await code(await put(ada!, { demote: [ada!.id] }))).toEqual([409, 'last_manager']);
      expect(await code(await put(ada!, { remove: [ada!.id] }))).toEqual([409, 'last_manager']);
      expect(await code(await ada!.fetch(`/teams/${t.id}/leave`, { method: 'POST' }))).toEqual([
        409,
        'last_manager',
      ]);
      expect(await members()).toEqual(['A*', 'B']);
      expect((await put(ada!, { promote: [ben!.id], add: [cy!.id] })).status).toBe(200);
      expect(await lastLog()).toMatchObject({ about: 'Easter play: 3 people; Ben M manages it now' });
      expect(await members()).toEqual(['A*', 'B*', 'C']);
      // Managers do not take it from each other, by either way; and named in both lists they stay what they are.
      for (const json of [{ remove: [ada!.id] }, { demote: [ada!.id] }])
        expect(await code(await put(ben!, json))).toEqual([403, 'forbidden']);
      expect((await put(ben!, { remove: [ada!.id], add: [ada!.id] })).status).toBe(200);
      expect(await members()).toEqual(['A*', 'B*', 'C']);
      expect((await ada!.fetch(`/teams/${t.id}/leave`, { method: 'POST' })).status).toBe(204);
      expect(await lastLog()).toMatchObject({ who: 'Ada M', what: 'team_left', about: 'Easter play' });
      expect(await members()).toEqual(['B*', 'C']);

      // Ben is suspended: nobody manages it, and an admin names somebody.
      const row = async () => (await cy!.json<TeamRow[]>('/teams')).find((x) => x.id === t.id)!;
      await ruth.json(`/people/${ben!.id}`, { method: 'PUT', json: { state: 'suspended' } });
      expect(await row()).toMatchObject({ count: 2, managers: [] });
      expect((await put(ruth, { promote: [cy!.id] })).status).toBe(200);
      expect(await row()).toMatchObject({ managers: ['Cy M'] });
      // An admin may leave a team without a manager, one of their own too.
      const own = await ruth.json<TeamRow>('/teams', { method: 'POST', json: { name: 'Hers' } });
      expect((await ruth.fetch(`/teams/${own.id}/leave`, { method: 'POST' })).status).toBe(204);
      expect((await ruth.json<TeamRow[]>('/teams')).find((x) => x.id === own.id)).toMatchObject({
        count: 0,
        managers: [],
      });
      // And may take the role.
      expect((await put(ruth, { demote: [cy!.id] })).status).toBe(200);
      expect(await code(await cy!.fetch(`/teams/${t.id}`, { method: 'DELETE' }))).toEqual([
        403,
        'not_manager',
      ]);
      expect((await put(ruth, { promote: [cy!.id] })).status).toBe(200);
      expect((await cy!.fetch(`/teams/${t.id}`, { method: 'DELETE' })).status).toBe(204);
    });

    it('somebody hears who put them into a team or made them its manager, until they say OK', async () => {
      const [ada, ben] = ['Ada N', 'Ben N'].map((name) => addPerson(h, { name }));
      const t = await ada!.json<TeamRow>('/teams', { method: 'POST', json: { name: 'News' } });
      const mine = async (c: Client) =>
        ((await c.json('/auth/me')) as { person: { teams: unknown[] } }).person.teams;
      const base = { id: t.id, name: 'News' };
      expect(await mine(ada!)).toEqual([{ ...base, manager: true }]);
      const put = (c: Client, json: unknown) =>
        c.json(`/teams/${t.id}`, { method: 'PUT', json: json as object });
      await put(ada!, { add: [ben!.id] });
      expect(await mine(ben!)).toEqual([{ ...base, news: { what: 'added', by: 'Ada N' } }]);
      await ben!.fetch(`/teams/${t.id}/seen`, { method: 'POST' });
      expect(await mine(ben!)).toEqual([base]);
      await put(ada!, { promote: [ben!.id] });
      expect(await mine(ben!)).toEqual([{ ...base, manager: true, news: { what: 'manager', by: 'Ada N' } }]);
      // An admin on the People page says who it was too.
      await ben!.fetch(`/teams/${t.id}/leave`, { method: 'POST' });
      const joins = { method: 'PUT', json: { joins: [t.id] } };
      expect((await ruth.fetch(`/people/${ben!.id}`, joins)).status).toBe(200);
      expect(await mine(ben!)).toEqual([{ ...base, news: { what: 'added', by: 'Ruth' } }]);
    });

    for (const end of ['the team is deleted', 'the person is removed'] as const)
      it(`whoever shared something hears that it is not shared any more: ${end}`, async () => {
        const anna = addPerson(h, { name: 'Anna' });
        const gone =
          end === 'the team is deleted'
            ? { kind: 'team', id: addTeam(h, `Nobody in it ${mode}`) }
            : { kind: 'user', id: addPerson(h, { name: 'Leaves' }).id };
        const share = async (path: string) => {
          const json = { with: gone, can: 'view' };
          expect((await anna.fetch(`${path}/shares`, { method: 'PUT', json })).status).toBe(200);
        };
        const folder = await anna.json<{ id: string }>('/folders', {
          method: 'POST',
          json: { name: 'Shared' },
        });
        const direct = await makeDeck(anna);
        const inside = await anna.json<{ id: string }>('/presentations', {
          method: 'POST',
          json: { ...song('Inside'), kind: 'slides', folderId: folder.id },
        });
        await share(`/presentations/${direct.id}`);
        await share(`/folders/${folder.id}`);
        const ws = await socket(anna);
        await ws.next(byType('welcome'));
        const path = `/${gone.kind === 'team' ? 'teams' : 'people'}/${gone.id}`;
        expect((await ruth.fetch(path, { method: 'DELETE' })).status).toBe(204);
        const told = (await ws.next(byType('library.delta'))) as {
          changes: { id: string; access?: { can: string; shared?: true } }[];
        };
        for (const { id } of [direct, inside, folder]) {
          const access = told.changes.find((c) => c.id === id)?.access;
          expect(access, id).toMatchObject({ can: 'own' });
          expect(access?.shared, id).toBeUndefined();
        }
        ws.close();
      });

    it('a link for people without an account is in the history, made and ended, without the deck', async () => {
      const lea = addPerson(h, { name: 'Lea' });
      const deck = await makeDeck(lea);
      const at = `/presentations/${deck.id}/links`;
      const made = await lea.json<{ id: string; secret: string }>(at, {
        method: 'POST',
        json: { can: 'view', notes: false, days: 7 },
      });
      expect((await lea.fetch(`${at}/${made.id}`, { method: 'DELETE' })).status).toBe(204);
      // ended already: nothing more to say
      expect((await lea.fetch(`${at}/${made.id}`, { method: 'DELETE' })).status).toBe(204);
      const rows = (await ruth.json<AccessLogRow[]>('/access-log?limit=20')).filter((r) => r.who === 'Lea');
      expect(rows.map((r) => r.what)).toEqual(['link_ended', 'link']);
      for (const secret of [deck.id, made.id, made.secret, 'Draft'])
        expect(JSON.stringify(rows)).not.toContain(secret);
    });

    it('a person’s teams, set on the People page', async () => {
      const a = await ruth.json<TeamRow>('/teams', { method: 'POST', json: { name: 'A' } });
      const b = await ruth.json<TeamRow>('/teams', { method: 'POST', json: { name: 'B' } });
      const maria = addPerson(h, { name: 'Maria U' });
      await put(ruth, maria.id, { joins: [a.id, a.id] });
      // B from another window, which does not show A
      await put(ruth, maria.id, { joins: [b.id] });
      expect((await row(maria.id))!.teams.sort()).toEqual([a.id, b.id].sort());
      expect(await lastLog()).toMatchObject({ what: 'person', about: 'Maria U: teams changed' });
      // in it already, or not in it: nobody is disturbed, nothing is written down
      const [last, ws] = [await lastLog(), await socket(maria)];
      await ws.next(byType('welcome'));
      expect((await put(ruth, maria.id, { joins: [b.id] })).status).toBe(200);
      expect(await lastLog()).toEqual(last);
      expect(ws.messages.some((m) => m.t === 'bye')).toBe(false);
      await put(ruth, maria.id, { leaves: [a.id] });
      expect(await ws.next(byType('bye'))).toMatchObject({ reason: 'access' });
      expect(await row(maria.id)).toMatchObject({ teams: [b.id] });
      expect(await code(await put(ruth, maria.id, { teams: [a.id] }))).toEqual([400, 'invalid']);
      expect((await put(ruth, maria.id, { leaves: [a.id] })).status).toBe(200);
      expect(await row(maria.id)).toMatchObject({ teams: [b.id] });
      await ruth.fetch(`/teams/${b.id}`, { method: 'DELETE' });
      expect(await row(maria.id)).toMatchObject({ teams: [] });
    });

    // ---- sessions ----
    it('one’s own sessions: seen, ended one by one, everywhere else, and everywhere', async () => {
      const maria = addPerson(h, { name: 'Maria Z' });
      const phone = signIn(h, maria.id, 'decks', 'light');
      const booth = signIn(h, maria.id, 'booth');
      const third = signIn(h, maria.id, 'decks');
      const mine = await maria.json<SessionRow[]>('/sessions');
      expect(mine).toHaveLength(4);
      expect(mine.filter((s) => s.here)).toHaveLength(1);
      const full = (
        placeOf(h).db.prepare(`SELECT id FROM user_sessions WHERE user_id = ?`).all(maria.id) as {
          id: string;
        }[]
      ).map((r) => r.id);
      for (const s of mine) expect(full).not.toContain(s.id);

      const id = (await phone.json<SessionRow[]>('/sessions')).find((s) => s.here)!.id;
      // another person's is not there for me
      const other = addPerson(h, { name: 'Other Z' });
      expect((await other.fetch(`/sessions/${id}`, { method: 'DELETE' })).status).toBe(404);
      expect((await phone.fetch('/sessions')).status).toBe(200);
      const ws = await socket(phone);
      await ws.next(byType('welcome'));
      expect((await maria.fetch(`/sessions/${id}`, { method: 'DELETE' })).status).toBe(204);
      expect(await ws.next(byType('bye'))).toMatchObject({ reason: 'unauthorized' });
      expect((await phone.fetch('/sessions')).status).toBe(401);

      expect((await maria.fetch('/sessions?others=1', { method: 'DELETE' })).status).toBe(204);
      expect((await booth.fetch('/sessions')).status).toBe(401);
      expect((await third.fetch('/sessions')).status).toBe(401);
      expect((await maria.fetch('/sessions')).status).toBe(200);
      expect((await maria.fetch('/sessions', { method: 'DELETE' })).status).toBe(204);
      expect(maria.cookie).toBe('ordo_session=');
      expect(await signIn(h, maria.id, 'decks').json<SessionRow[]>('/sessions')).toHaveLength(1);
    });

    it('an admin sees and ends anyone’s sessions', async () => {
      const maria = addPerson(h, { name: 'Maria V' });
      const more = signIn(h, maria.id, 'decks');
      const [s] = await ruth.json<SessionRow[]>(`/people/${maria.id}/sessions`);
      expect((await ruth.fetch(`/people/${maria.id}/sessions/${s!.id}`, { method: 'DELETE' })).status).toBe(
        204,
      );
      expect(await ruth.json<SessionRow[]>(`/people/${maria.id}/sessions`)).toHaveLength(1);
      expect((await ruth.fetch(`/people/${maria.id}/sessions`, { method: 'DELETE' })).status).toBe(204);
      for (const c of [maria, more]) expect((await c.fetch('/sessions')).status).toBe(401);
      expect((await ruth.fetch('/people/nobody/sessions')).status).toBe(404);
      expect(await lastLog()).toMatchObject({ what: 'signed_out', about: 'Maria V: everywhere' });
    });

    it('POST /auth/logout ends a person’s session, a PIN’s and a phone’s', async () => {
      const maria = addPerson(h, { name: 'Maria W' });
      const phone = signIn(h, maria.id, 'decks', 'light');
      const pin = await pinIn(h, 'booth');
      for (const c of [maria, phone, pin]) {
        const { cookie } = c;
        expect((await c.fetch('/auth/logout', { method: 'POST' })).status).toBe(204);
        expect((await client(url(), cookie).fetch('/teams')).status).toBe(401);
      }
    });

    it('the access log: newest first, by pages, and only for admins', async () => {
      for (let i = 0; i < 5; i++) await ruth.json('/teams', { method: 'POST', json: { name: `T${i}` } });
      const one = await ruth.json<AccessLogRow[]>('/access-log?limit=3');
      expect(one.map((r) => r.about)).toEqual(['T4: 1 person', 'T3: 1 person', 'T2: 1 person']);
      expect(one[0]).toMatchObject({ who: 'Ruth', ip: '127.0.0.1' });
      const two = await ruth.json<AccessLogRow[]>(`/access-log?limit=2&before=${one[2]!.id}`);
      expect(two.map((r) => r.about)).toEqual(['T1: 1 person', 'T0: 1 person']);
      expect((await ruth.fetch('/access-log?before=x')).status).toBe(400);
      expect((await ruth.fetch('/access-log?limit=100000')).status).toBe(400);
    });
  });

describe('people: a hub without accounts', () => {
  it('has none of it, and says so to whoever could ask', async () => {
    const h = await startHub();
    const pin = await login(h.url, OPERATE_PIN);
    for (const p of ['/people', '/invitations', '/teams', '/access-log'])
      expect(await code(await pin.fetch(p))).toEqual([404, 'accounts_off']);
    for (const p of ['/auth/invitation', '/auth/link', '/auth/join'])
      expect(await code(await client(h.url).fetch(p, { method: 'POST', json: {} }))).toEqual([
        404,
        'accounts_off',
      ]);
    expect((await pin.fetch('/sessions')).status).toBe(403);
    expect(h.db.prepare(`SELECT COUNT(*) AS n FROM access_log`).get()).toEqual({ n: 0 });
    await h.cleanup();
  });
  it('a page of another site cannot sign anyone in', async () => {
    const h = await accountsHub();
    const r = await client(h.url, '', { origin: 'https://evil.example.net', [HEADER_APP]: 'decks' }).fetch(
      '/auth/link',
      {
        method: 'POST',
        json: { secret: 'x'.repeat(43), app: 'decks' },
      },
    );
    expect(await code(r)).toEqual([403, 'origin']);
    await h.cleanup();
  });
});

describe('small rules', () => {
  it('addresses: Gmail’s spellings are one mailbox, everyone else’s are not', () => {
    for (const e of ['j.smith@gmail.com', 'JSmith+slides@GoogleMail.com', ' js.mith@gmail.com '])
      expect(emailKey(e)).toBe('jsmith@gmail.com');
    expect(emailKey('J.Smith+x@Example.org')).toBe('j.smith+x@example.org');
    expect(emailKey('a@gmail.com@example.org')).toBe('a@gmail.com@example.org');
  });
  it('devices are named well enough to know them apart', () => {
    for (const [ua, name] of [
      [
        'Mozilla/5.0 (Windows NT 10.0; Win64) AppleWebKit/537.36 Chrome/140.0 Safari/537.36 Edg/140.0',
        'Edge on Windows',
      ],
      [
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile Safari/604.1',
        'Safari on iPhone',
      ],
      ['Mozilla/5.0 (Linux; Android 15; Pixel 9) Chrome/140.0 Mobile Safari/537.36', 'Chrome on Android'],
      ['curl/8', 'Unknown device'],
      ['', 'Unknown device'],
    ])
      expect(deviceName(ua)).toBe(name);
  });
  it('wrong secrets are counted by address, and a right one is not', () => {
    const w = new WrongSecrets(3, 1000);
    const bad = () => {
      throw notFound();
    };
    for (let i = 0; i < 9; i++) w.guard('1.1.1.1', () => 1, 0);
    for (let i = 0; i < 3; i++) expect(() => w.guard('1.1.1.1', bad, i)).toThrow('Not found');
    expect(() => w.guard('1.1.1.1', bad, 10)).toThrow(/Too many tries/);
    // A right one is taken all the same: nobody guesses those, but a used-up QR code is scanned by a whole room.
    expect(w.guard('1.1.1.1', () => 1, 10)).toBe(1);
    expect(() => w.guard('1.1.1.2', bad, 10)).toThrow('Not found');
    expect(() => w.guard('1.1.1.1', bad, 1001)).toThrow('Not found');
    // An IPv6 network is one address.
    for (let i = 0; i < 3; i++) expect(() => w.guard(`2001:db8:1:1::${i}`, bad, i)).toThrow('Not found');
    expect(() => w.guard('2001:db8:1:1::9', bad, 10)).toThrow(/Too many tries/);
    expect(() => w.guard('2001:db8:1:2::9', bad, 10)).toThrow('Not found');
  });
  it('says what to do while nobody is an admin', () => {
    expect(noAdminLine(false, true)).toContain('ORDO_ADMIN_EMAILS');
    expect(noAdminLine(true, true)).toContain('sign in with Google');
    expect(noAdminLine(true, false)).toContain('main.js signin');
  });
  it('and logs it at the start, until there is one', async () => {
    const h = await accountsHub();
    expect(h.ring.snapshot().join()).toContain('nobody is an admin yet');
    addPerson(h, { name: 'Ruth', admin: true });
    const { dir } = h;
    await h.close();
    const again = await accountsHub({ dataDir: dir });
    expect(again.ring.snapshot().join()).not.toContain('nobody is an admin yet');
    await again.cleanup();
  });
});
