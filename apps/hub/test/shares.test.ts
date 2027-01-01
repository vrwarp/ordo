/**
 * Whom decks and folders are shared with, whose they are, what a move changes and handing over (design/34 §4.2-§4.4), in
 * one process and in two: who may, who is refused and how, and who hears of it.
 */
import {
  BYE_ACCESS,
  type FileNews,
  type HandOverRes,
  type LibrarySnapshot,
  type LibrarySnapshotDelta,
  type MoveEffect,
  type OwnDeckRow,
  type SharesRes,
  type ShareTargets,
} from '@ordo/protocol';
import { newId } from '@ordo/domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { levelOf, type Viewer } from '../src/access.ts';
import type { Change, Library } from '../src/library.ts';
import {
  accountsHub,
  accountsTwoProcesses,
  addPerson,
  addTeam,
  pinIn,
  placeOf,
  type PersonClient,
  signIn,
} from './accounts-helpers.ts';
import { byType, type Client, connectWs, song, startHub, type TestHub } from './helpers.ts';
import { refusal, type TwoProcesses } from './phones-helpers.ts';

type Item = { id: string; rev: number };
type Kind = 'presentations' | 'folders';

const make = (c: Client, title = 'Draft', o: Record<string, unknown> = {}) =>
  c.json<Item>('/presentations', { method: 'POST', json: { ...song(title), kind: 'slides', ...o } });
const makeFolder = (c: Client, name = 'Youth nights', parentId?: string) =>
  c.json<Item>('/folders', { method: 'POST', json: { name, ...(parentId ? { parentId } : {}) } });
const user = (p: { id: string }) => ({ kind: 'user' as const, id: p.id });
const team = (id: string) => ({ kind: 'team' as const, id });
const BOOTH = { kind: 'booth' } as const;
const EVERYONE = { kind: 'everyone' } as const;
const share = (c: Client, id: string, w: object, can: 'view' | 'edit' | null, kind: Kind = 'presentations') =>
  c.json<SharesRes>(`/${kind}/${id}/shares`, { method: 'PUT', json: { with: w, can } });
const refused = async (c: Client, path: string, json: unknown, method = 'PUT') => {
  const res = await c.fetch(path, { method, json });
  const e = await refusal(res);
  return { status: res.status, code: e.code, message: String(e.message) };
};
const sharesOf = (c: Client, id: string, kind: Kind = 'presentations') =>
  c.json<SharesRes>(`/${kind}/${id}/shares`);
const give = (c: Client, id: string, to: string | null, kind: Kind = 'presentations') =>
  c.json<SharesRes>(`/${kind}/${id}/owner`, { method: 'PUT', json: { to } });
const status = async (c: Client, id: string) => (await c.fetch(`/presentations/${id}`)).status;
const snap = (c: Client) => c.json<LibrarySnapshot>('/library/snapshot');
const since = (c: Client, seq: number) =>
  c.json<LibrarySnapshotDelta | LibrarySnapshot>(`/library/snapshot?since=${seq}`);
const holds = (s: LibrarySnapshot | LibrarySnapshotDelta, id: string) => JSON.stringify(s).includes(id);

for (const mode of ['one process', 'two processes'] as const)
  describe(`shares: ${mode}`, () => {
    let h: TestHub | TwoProcesses;
    let maria: PersonClient;
    let ben: PersonClient;
    let ruth: PersonClient;
    let ann: PersonClient;
    let pin: Client;
    let youth: string;
    const db = () => placeOf(h).db;
    const lib = (): Library => ('base' in h ? h.lib.lib : h.lib);
    const log = () =>
      db().prepare(`SELECT who_name AS who, what, about FROM access_log ORDER BY id DESC LIMIT 1`).get() as {
        who: string;
        what: string;
        about: string;
      };
    const logged = () => (db().prepare(`SELECT COUNT(*) AS n FROM access_log`).get() as { n: number }).n;
    beforeAll(async () => {
      h = mode === 'one process' ? await accountsHub() : await accountsTwoProcesses();
      youth = addTeam(h, 'Youth');
      maria = addPerson(h, { name: 'Maria' });
      ben = addPerson(h, { name: 'Ben', booth: 'prepare', teams: [youth] });
      ann = addPerson(h, { name: 'Ann' });
      ruth = addPerson(h, { name: 'Ruth', admin: true });
      pin = await pinIn(h, 'booth');
    });
    afterAll(async () => ('base' in h ? h.close() : h.cleanup()));

    it('the owner shares with a person: they get the deck, and lose it when it ends', async () => {
      const d = await make(maria);
      const before = (await snap(ann)).seq;
      expect(await share(maria, d.id, user(ann), 'view')).toEqual({
        owner: { id: maria.id, name: 'Maria' },
        can: 'own',
        may: 'share',
        give: true,
        shares: [{ with: user(ann), name: 'Ann', can: 'view' }],
      });
      expect(log()).toEqual({ who: 'Maria', what: 'share', about: 'a deck: Ann can view' });
      expect((await since(ann, before)) as LibrarySnapshotDelta).toMatchObject({
        since: before,
        changes: [{ kind: 'presentation', id: d.id, access: { can: 'view' } }],
      });
      // someone it is not shared with hears nothing of it
      expect(holds(await since(ben, before), d.id)).toBe(false);
      await share(maria, d.id, user(ann), 'edit');
      expect((await snap(ann)).access!.presentations[d.id]!.can).toBe('edit');
      // the same again changes nothing and is not logged
      const n = logged();
      await share(maria, d.id, user(ann), 'edit');
      expect(logged()).toBe(n);
      const had = (await snap(ann)).seq;
      expect((await share(maria, d.id, user(ann), null)).shares).toEqual([]);
      expect(log().about).toBe('a deck: Ann no longer has it');
      expect(await status(ann, d.id)).toBe(404);
      // a copy that may still hold the deck is read again in full, without it
      const after = await since(ann, had);
      expect('since' in after).toBe(false);
      expect(holds(after, d.id)).toBe(false);
    });

    it('whoever may only look at a deck does not share it, nor read with whom it is', async () => {
      const d = await make(maria, 'Secret plan');
      await share(maria, d.id, user(ann), 'view');
      await share(maria, d.id, team(youth), 'view');
      for (const c of [ann, ben]) {
        const r = await sharesOf(c, d.id);
        expect(r.shares).toEqual([]);
        expect(r.may).toBeUndefined();
        expect(r.owner?.name).toBe('Maria');
        expect(await refused(c, `/presentations/${d.id}/shares`, { with: BOOTH, can: 'edit' })).toMatchObject(
          {
            status: 403,
            code: 'not_owner',
          },
        );
        expect(await refused(c, `/presentations/${d.id}/owner`, { to: c.id })).toMatchObject({
          status: 403,
          code: 'not_owner',
        });
      }
      // who may not see it is told what they would be told of a deck that never was; an admin is no exception
      for (const c of [ruth, pin])
        for (const [method, path, json] of [
          ['GET', 'shares', undefined],
          ['PUT', 'shares', { with: BOOTH, can: 'edit' }],
          ['GET', 'move', undefined],
        ] as const) {
          const real = await refused(c, `/presentations/${d.id}/${path}`, json, method);
          const never = await refused(c, `/presentations/nope/${path}`, json, method);
          expect(real.status, `${method} ${path}`).toBe(404);
          expect({ ...real, message: real.message.replace(d.id, 'nope') }).toEqual(never);
        }
      const real = await refused(pin, `/presentations/${d.id}/owner`, { to: null });
      expect(real.message.replace(d.id, 'nope')).toBe(
        (await refused(pin, '/presentations/nope/owner', { to: null })).message,
      );
      expect(real.status).toBe(404);
    });

    it('shares only with someone who is there and can open Decks', async () => {
      const d = await make(maria);
      const gone = addPerson(h, { name: 'Gone' });
      db().prepare(`UPDATE users SET state = 'suspended' WHERE id = ?`).run(gone.id);
      const boothOnly = addPerson(h, { name: 'Sound', decks: false, booth: 'run' });
      for (const w of [user({ id: 'nobody' }), user(gone), user(boothOnly), team('no-team')])
        expect(await refused(maria, `/presentations/${d.id}/shares`, { with: w, can: 'view' })).toMatchObject(
          {
            status: 400,
            code: 'no_target',
          },
        );
      expect(await refused(maria, `/presentations/${d.id}/owner`, { to: gone.id })).toMatchObject({
        status: 400,
        code: 'no_target',
      });
      expect(
        await refused(maria, `/presentations/${d.id}/shares`, { with: BOOTH, can: 'own' }),
      ).toMatchObject({
        status: 400,
      });
      // with herself: nothing happens
      expect((await share(maria, d.id, user(maria), 'view')).shares).toEqual([]);
      // a share someone had before they were suspended can still be ended
      const back = addPerson(h, { name: 'Later' });
      await share(maria, d.id, user(back), 'view');
      db().prepare(`UPDATE users SET state = 'suspended' WHERE id = ?`).run(back.id);
      expect((await share(maria, d.id, user(back), null)).shares).toEqual([]);
    });

    it('a deck lent to Booth: the PIN may take it out of Booth and nothing else', async () => {
      const d = await make(maria);
      expect(await status(pin, d.id)).toBe(404);
      await share(maria, d.id, BOOTH, 'edit');
      await share(maria, d.id, EVERYONE, 'view');
      expect(await status(pin, d.id)).toBe(200);
      const boothBen = signIn(h, ben.id, 'booth');
      await boothBen.json('/playlists', {
        method: 'POST',
        json: { name: 'Sunday', items: [{ id: newId(), kind: 'presentation', presentationId: d.id }] },
      });
      expect((await sharesOf(maria, d.id)).playlists).toBe(1);
      expect(await sharesOf(pin, d.id)).toEqual({
        owner: { id: maria.id, name: 'Maria' },
        can: 'edit',
        may: 'unbooth',
        shares: [],
        playlists: 1,
      });
      for (const [c, code] of [
        [pin, 'needs_account'],
        [boothBen, 'not_owner'],
      ] as const)
        for (const json of [
          { with: BOOTH, can: 'view' },
          { with: EVERYONE, can: null },
          { with: user(ann), can: 'edit' },
        ])
          expect(await refused(c, `/presentations/${d.id}/shares`, json), JSON.stringify(json)).toMatchObject(
            {
              status: 403,
              code,
            },
          );
      const res = await share(pin, d.id, BOOTH, null);
      expect(res.playlists).toBe(1);
      expect(log()).toMatchObject({ who: 'PIN', what: 'unshare', about: 'a deck: Booth no longer has it' });
      expect((await sharesOf(maria, d.id)).shares).toEqual([{ with: EVERYONE, can: 'view' }]);
      expect((await snap(boothBen)).presentations.some((p) => p.id === d.id)).toBe(false);
      // the last way in went with it: the answer says nothing about the deck
      const only = await make(maria);
      await share(maria, only.id, BOOTH, 'edit');
      expect(await share(pin, only.id, BOOTH, null)).toEqual({ shares: [], playlists: 0 });
    });

    it('Booth’s decks: an admin or a person with Booth shares them, and they stay in Booth', async () => {
      const d = await make(pin, 'Announcements');
      const boothBen = signIn(h, ben.id, 'booth');
      expect(
        await refused(pin, `/presentations/${d.id}/shares`, { with: EVERYONE, can: 'view' }),
      ).toMatchObject({
        status: 403,
        code: 'needs_account',
      });
      // it lives there: ending a share does not take it out
      for (const c of [pin, boothBen])
        expect(await refused(c, `/presentations/${d.id}/shares`, { with: BOOTH, can: null })).toMatchObject({
          status: 409,
          code: 'last_share',
        });
      await share(boothBen, d.id, team(youth), 'edit');
      expect(
        await refused(boothBen, `/presentations/${d.id}/shares`, { with: BOOTH, can: null }),
      ).toMatchObject({
        code: 'last_share',
      });
      // nor is it only Booth's to look at
      await share(boothBen, d.id, BOOTH, 'view');
      expect((await snap(boothBen)).access!.presentations[d.id]).toMatchObject({ can: 'team' });
      await share(boothBen, d.id, EVERYONE, 'edit');
      // whoever may edit it in Decks shares it too, and does not give it away
      await share(ann, d.id, user(maria), 'edit');
      expect((await sharesOf(ann, d.id)).give).toBeUndefined();
      expect((await refused(ann, `/presentations/${d.id}/owner`, { to: ann.id })).code).toBe('not_owner');
      // an admin sees it now, and manages it
      expect((await refused(ruth, `/presentations/${d.id}/shares`, { with: BOOTH, can: null })).code).toBe(
        'last_share',
      );
      await share(ruth, d.id, EVERYONE, null);
      expect(await status(pin, d.id)).toBe(200);
    });

    it('songs stay Booth’s', async () => {
      const boothBen = signIn(h, ben.id, 'booth');
      const s = await make(boothBen, 'Hymn', { kind: 'song' });
      for (const w of [EVERYONE, user(ann), team(youth)])
        expect(
          await refused(boothBen, `/presentations/${s.id}/shares`, { with: w, can: 'view' }),
        ).toMatchObject({
          status: 400,
          code: 'booths_own',
        });
      expect(await refused(boothBen, `/presentations/${s.id}/owner`, { to: ben.id })).toMatchObject({
        code: 'booths_own',
      });
      expect(
        await refused(boothBen, `/presentations/${s.id}/shares`, { with: BOOTH, can: null }),
      ).toMatchObject({
        code: 'last_share',
      });
    });

    it('a share from the folder is ended on the folder', async () => {
      const f = await makeFolder(maria, 'Conference');
      const d = await make(maria, 'Talk', { folderId: f.id });
      const mine = await make(ann, 'Guest talk');
      await share(maria, f.id, user(ann), 'edit', 'folders');
      await share(maria, f.id, BOOTH, 'view', 'folders');
      expect((await sharesOf(maria, d.id)).shares).toEqual([
        { with: user(ann), name: 'Ann', can: 'edit', folder: { id: f.id, name: 'Conference' } },
        { with: BOOTH, can: 'view', folder: { id: f.id, name: 'Conference' } },
      ]);
      const r = await refused(maria, `/presentations/${d.id}/shares`, { with: user(ann), can: null });
      expect(r).toMatchObject({ status: 409, code: 'from_folder' });
      expect(r.message).toContain('"Conference"');
      // the deck's own share beside it can go; the folder's stays
      await share(maria, d.id, BOOTH, 'edit');
      expect(await refused(pin, `/presentations/${d.id}/shares`, { with: BOOTH, can: null })).toMatchObject({
        code: 'from_folder',
      });
      expect((await sharesOf(maria, d.id)).shares).toHaveLength(3);
      expect((await share(maria, d.id, BOOTH, null)).shares).toHaveLength(2);
      expect((await sharesOf(maria, d.id)).can).toBe('own');

      // Ann's deck in Maria's folder: Maria edits it. When Ann loses the folder she still sees that a folder gives it to
      // others, without its name.
      await ann.json(`/presentations/${mine.id}`, {
        method: 'PUT',
        json: { ...(await ann.json<Item>(`/presentations/${mine.id}`)), folderId: f.id },
      });
      expect((await sharesOf(ann, mine.id)).shares).toEqual([
        { with: user(maria), name: 'Maria', can: 'edit', folder: { id: f.id, name: 'Conference' } },
        { with: BOOTH, can: 'view', folder: { id: f.id, name: 'Conference' } },
      ]);
      await share(maria, f.id, user(ann), null, 'folders');
      const blind = await sharesOf(ann, mine.id);
      expect(blind.can).toBe('own');
      expect(blind.shares.map((s) => s.folder)).toEqual([{}, {}]);
      const no = await refused(ann, `/presentations/${mine.id}/shares`, { with: BOOTH, can: null });
      expect(no).toMatchObject({ status: 409, code: 'from_folder' });
      expect(no.message + JSON.stringify(blind)).not.toContain('Conference');
      expect(no.message + JSON.stringify(blind)).not.toContain(f.id);
      // the PIN takes the folder out of Booth, and everything in it goes
      expect((await share(pin, f.id, BOOTH, null, 'folders')).shares).toEqual([]);
      expect(await status(pin, d.id)).toBe(404);
      expect(await status(pin, mine.id)).toBe(404);
    });

    it('an owner gives a deck away and can still edit it; the church’s copy goes to Booth', async () => {
      const d = await make(maria, 'Sermon');
      await share(maria, d.id, user(ann), 'view');
      expect(await give(maria, d.id, ann.id)).toEqual({
        owner: { id: ann.id, name: 'Ann' },
        can: 'edit',
        may: 'share',
        shares: [{ with: user(maria), name: 'Maria', can: 'edit' }],
      });
      expect(log()).toEqual({ who: 'Maria', what: 'owner', about: 'a deck: from Maria to Ann' });
      // her old share went: it would come back if she gave the deck away
      expect((await sharesOf(ann, d.id)).shares).toEqual([{ with: user(maria), name: 'Maria', can: 'edit' }]);
      expect((await snap(ann)).access!.presentations[d.id]).toMatchObject({ can: 'own', mine: true });
      expect((await refused(maria, `/presentations/${d.id}/owner`, { to: maria.id })).code).toBe('not_owner');

      expect(await give(ann, d.id, null)).toMatchObject({ can: 'edit' });
      const boothBen = signIn(h, ben.id, 'booth');
      const church = await sharesOf(boothBen, d.id);
      expect(church.owner).toBeUndefined();
      expect(church.shares).toEqual([
        { with: user(maria), name: 'Maria', can: 'edit' },
        { with: BOOTH, can: 'edit' },
        { with: user(ann), name: 'Ann', can: 'edit' },
      ]);
      expect((await refused(pin, `/presentations/${d.id}/owner`, { to: maria.id })).code).toBe(
        'needs_account',
      );
      // Booth's admin gives it an owner, who can make it private
      expect((await refused(boothBen, `/presentations/${d.id}/owner`, { to: maria.id })).code).toBe(
        'not_owner',
      );
      await share(ruth, d.id, EVERYONE, 'view').catch(() => {});
      await give(ruth, d.id, maria.id);
      await share(maria, d.id, BOOTH, null);
      expect(await status(pin, d.id)).toBe(404);
    });

    it('an admin hands over a deck they cannot open, and is told nothing about it', async () => {
      const d = await make(maria, 'Very private title');
      const res = await ruth.fetch(`/presentations/${d.id}/owner`, { method: 'PUT', json: { to: ann.id } });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ shares: [] });
      expect(await status(ruth, d.id)).toBe(404);
      // she keeps nothing: nobody asked her
      expect(await status(maria, d.id)).toBe(404);
      expect((await sharesOf(ann, d.id)).shares).toEqual([]);
      const row = log();
      expect(row).toEqual({ who: 'Ruth', what: 'owner', about: 'a deck: from Maria to Ann' });
      expect((await refused(ruth, `/presentations/${newId()}/owner`, { to: ann.id })).status).toBe(404);
      // no row of the log says which deck: admins read it
      const all = JSON.stringify(db().prepare(`SELECT * FROM access_log`).all());
      expect(all).not.toContain(d.id);
      expect(all).not.toContain('Very private');
    });

    it('a move says who gains and who loses, by name only to whoever sees the shares', async () => {
      const mine = await makeFolder(maria, 'Mine');
      await share(maria, mine.id, team(youth), 'view', 'folders');
      const shared = await makeFolder(ann, 'Ann’s');
      await share(ann, shared.id, user(maria), 'edit', 'folders');
      await share(ann, shared.id, BOOTH, 'edit', 'folders');
      const d = await make(maria, 'Talk', { folderId: mine.id });
      const move = (c: Client, id: string, to: string, kind: Kind = 'presentations') =>
        c.json<MoveEffect>(`/${kind}/${id}/move?to=${to}`);
      // Ben is in Youth and in Booth
      expect(await move(maria, d.id, shared.id)).toEqual({ gains: ['Booth', 'Ann'], loses: ['Youth'] });
      expect(await move(maria, d.id, mine.id)).toEqual({ gains: [], loses: [] });
      expect(await move(maria, d.id, '')).toEqual({ gains: [], loses: ['Youth'] });
      // what the deck itself is shared with stays, and someone who only loses a part is said so
      await share(maria, d.id, team(youth), 'edit');
      await share(maria, d.id, BOOTH, 'view');
      expect(await move(maria, d.id, shared.id)).toEqual({
        gains: ['Booth (can now edit)', 'Ann'],
        loses: [],
      });
      // not into a folder she may only look at, or not see
      const looked = await makeFolder(ann);
      expect(
        (await refused(maria, `/presentations/${d.id}/move?to=${looked.id}`, undefined, 'GET')).status,
      ).toBe(404);
      await share(ann, looked.id, user(maria), 'view', 'folders');
      expect(
        (await refused(maria, `/presentations/${d.id}/move?to=${looked.id}`, undefined, 'GET')).code,
      ).toBe('view_only');
      // whoever may edit it moves it only out of a folder they may change
      await share(maria, d.id, user(ann), 'edit');
      expect((await refused(ann, `/presentations/${d.id}/move?to=${shared.id}`, undefined, 'GET')).code).toBe(
        'view_only',
      );
      // folders too, but not into themselves
      expect(await move(maria, mine.id, shared.id, 'folders')).toEqual({
        gains: ['Booth', 'Ann'],
        loses: [],
      });
      const inner = await makeFolder(maria, 'Inner', mine.id);
      for (const to of [mine.id, inner.id])
        expect((await refused(maria, `/folders/${mine.id}/move?to=${to}`, undefined, 'GET')).code).toBe(
          'into_itself',
        );
      // Booth's deck stays Booth's: nobody there puts it into a person's folder, only an admin gives it away
      const church = await make(pin, 'Notices');
      for (const c of [pin, signIn(h, ben.id, 'booth')])
        expect(
          (await refused(c, `/presentations/${church.id}/move?to=${shared.id}`, undefined, 'GET')).code,
        ).toBe('not_owner');
      expect(await move(pin, church.id, '')).toEqual({ gains: [], loses: [] });
    });

    it('whoever may edit a deck shares it, and its owner hears of it and can put it back', async () => {
      const news = (c: Client = maria) => c.json<FileNews[]>('/decks/news');
      const ok = (c: Client, n: FileNews) =>
        c.fetch('/decks/news', {
          method: 'POST',
          json: { kind: n.kind, id: n.id, about: n.about, at: n.at },
        });
      for (const n of await news()) await ok(maria, n);
      const d = await make(maria, 'Camp');
      await share(maria, d.id, team(youth), 'edit');
      expect(await news()).toEqual([]);
      expect((await snap(ben)).access!.presentations[d.id]).toMatchObject({ can: 'edit', share: true });
      const r = await share(ben, d.id, user(ann), 'view');
      expect(r).toMatchObject({ can: 'edit', may: 'share' });
      expect(r.give).toBeUndefined();
      expect(log()).toEqual({ who: 'Ben', what: 'share', about: 'a deck: Ann can view' });
      expect(await news()).toEqual([
        {
          kind: 'presentation',
          id: d.id,
          name: 'Camp',
          about: `user:${ann.id}`,
          by: 'Ben',
          at: expect.any(String),
          undo: true,
          share: { with: user(ann), name: 'Ann', now: 'view' },
        },
      ]);
      // what was before stays the first thing she knew; back there, there is nothing to tell
      await share(ben, d.id, user(ann), 'edit');
      expect((await news())[0]!.share).toEqual({ with: user(ann), name: 'Ann', now: 'edit' });
      await share(ben, d.id, user(ann), null);
      expect(await news()).toEqual([]);
      // an owner has it whatever others do, and only she gives it away or deletes it
      await share(ben, d.id, user(maria), 'view');
      expect((await sharesOf(maria, d.id)).can).toBe('own');
      expect((await refused(ben, `/presentations/${d.id}/owner`, { to: ben.id })).code).toBe('not_owner');
      expect((await refused(ben, `/presentations/${d.id}`, undefined, 'DELETE')).code).toBe('not_owner');
      // links are a way of sharing: they end when whoever made one may only look
      await share(ben, d.id, BOOTH, 'edit');
      await share(ben, d.id, user(ann), 'edit');
      const links = `/presentations/${d.id}/links`;
      const made = await ann.json<{ id: string }>(links, {
        method: 'POST',
        json: { can: 'view', notes: false, days: 1 },
      });
      expect(await maria.json(links)).toHaveLength(1);
      expect((await news()).find((n) => n.about === `link:${made.id}`)).toMatchObject({
        by: 'Ann',
        link: { now: 'view' },
        undo: true,
      });
      // one of hers that somebody ends is told and cannot be put back; one she ends herself is not
      const hers = await maria.json<{ id: string }>(links, {
        method: 'POST',
        json: { can: 'comment', notes: false, days: 1 },
      });
      expect((await ben.fetch(`${links}/${hers.id}`, { method: 'DELETE' })).status).toBe(204);
      const ended = (await news()).find((n) => n.about === `link:${hers.id}`)!;
      expect(ended).toMatchObject({ by: 'Ben', link: {} });
      expect(ended.undo).toBeUndefined();
      await ok(maria, ended);
      // an OK counts for what was read, not for what changed since
      const read = (await news()).find((n) => n.about === `user:${ann.id}`)!;
      await ok(maria, { ...read, at: '2026-01-01T00:00:00.000Z' });
      expect(await news()).toContainEqual(read);
      await share(ben, d.id, user(ann), 'view');
      expect((await ann.fetch(links)).status).toBe(403);
      expect(await maria.json(links)).toHaveLength(0);
      // nobody else hears of it, or says OK for her
      expect(await news(ben)).toEqual([]);
      expect(await news(pin)).toEqual([]);
      const told = await news();
      expect(told.map((n) => n.about).sort()).toEqual(['booth', `user:${ann.id}`]);
      await ok(ben, told[0]!);
      await ok(pin, told[0]!);
      expect(await news()).toHaveLength(2);
      // she undoes one by her own share, and says OK to the other
      await share(maria, d.id, BOOTH, null);
      expect((await news()).map((n) => n.about)).toEqual([`user:${ann.id}`]);
      await ok(maria, (await news())[0]!);
      expect(await news()).toEqual([]);
      // a PIN has no name; and what Booth is only lent is not Booth's to share on
      await share(maria, d.id, team(youth), null);
      await share(maria, d.id, BOOTH, 'edit');
      expect((await sharesOf(signIn(h, ben.id, 'booth'), d.id)).may).toBe('unbooth');
      expect((await refused(ben, `/presentations/${d.id}/shares`, { with: user(ann), can: null })).code).toBe(
        'not_owner',
      );
      await share(pin, d.id, BOOTH, null);
      const [gone] = await news();
      expect(gone).toMatchObject({ about: 'booth', share: { with: BOOTH, was: 'edit' }, undo: true });
      expect(gone!.by).toBeUndefined();
      // it goes with the deck, and is not told to the next owner
      await give(maria, d.id, ann.id);
      expect(await news()).toEqual([]);
      expect(await news(ann)).toEqual([]);
    });

    it('a deck that a link opens says so to its owner at once, alone, and no longer once the link has ended', async () => {
      const d = await make(maria);
      const links = `/presentations/${d.id}/links`;
      const linked = (s: LibrarySnapshot) => s.access!.presentations[d.id]?.linked;
      let { seq } = await snap(maria);
      expect(linked(await snap(maria))).toBeUndefined();
      const a = await maria.json<{ id: string; expiresAt: string }>(links, {
        method: 'POST',
        json: { can: 'view', notes: false, days: 1 },
      });
      const change = ((await since(maria, seq)) as LibrarySnapshotDelta).changes.find((c) => c.id === d.id);
      expect(change?.access?.linked).toBe(Date.parse(a.expiresAt));
      expect(linked(await snap(maria))).toBe(Date.parse(a.expiresAt));
      await share(maria, d.id, user(ben), 'edit');
      expect(linked(await snap(ben))).toBeUndefined();
      ({ seq } = await snap(maria));
      expect((await maria.fetch(`${links}/${a.id}`, { method: 'DELETE' })).status).toBe(204);
      expect(holds(await since(maria, seq), d.id)).toBe(true);
      expect(linked(await snap(maria))).toBeUndefined();
    });

    it('whoever may edit a deck and its folder takes it out of there, or into another', async () => {
      const news = () => maria.json<FileNews[]>('/decks/news');
      const put = (c: Client, id: string, folderId: string | undefined) =>
        c.json<Record<string, unknown>>(`/presentations/${id}`).then(({ folderId: _f, ...p }) =>
          c.fetch(`/presentations/${id}`, {
            method: 'PUT',
            json: { ...p, ...(folderId ? { folderId } : {}) },
          }),
        );
      const slides = await makeFolder(ann, 'Youth slides');
      await share(ann, slides.id, team(youth), 'edit', 'folders');
      await share(ann, slides.id, BOOTH, 'view', 'folders');
      await share(ann, slides.id, user(maria), 'edit', 'folders');
      const d = await make(maria, 'Old camp', { folderId: slides.id });
      // the folder's owner, and anybody who may change the folder
      expect(await ann.json<MoveEffect>(`/presentations/${d.id}/move?to=`)).toEqual({
        gains: [],
        loses: ['Booth', 'Youth', 'Ann'],
        playlists: 0,
      });
      expect((await put(ann, d.id, undefined)).status).toBe(200);
      expect(log()).toEqual({ who: 'Ann', what: 'move', about: 'a deck of Maria: out of its folder' });
      expect(await status(ann, d.id)).toBe(404);
      expect(await status(maria, d.id)).toBe(200);
      const [out] = (await news()).filter((n) => n.id === d.id);
      expect(out).toMatchObject({
        by: 'Ann',
        about: 'folder',
        undo: true,
        move: { from: { id: slides.id, name: 'Youth slides' } },
      });
      // she puts it back, and the line is gone
      expect((await put(maria, d.id, slides.id)).status).toBe(200);
      expect((await news()).filter((n) => n.id === d.id)).toEqual([]);

      // into another folder: only one that Ben may change
      const camp = await makeFolder(ben, 'Camp');
      const closed = await makeFolder(ann, 'To look at');
      await share(ann, closed.id, team(youth), 'view', 'folders');
      expect((await put(ben, d.id, closed.id)).status).toBe(403);
      expect((await put(ben, d.id, camp.id)).status).toBe(200);
      const [moved] = (await news()).filter((n) => n.id === d.id);
      // a folder she may not open keeps its name to itself
      expect(moved).toMatchObject({ by: 'Ben', move: { from: { name: 'Youth slides' }, to: {} } });
      expect(JSON.stringify(moved)).not.toContain('Camp');
      // while she may not change the folder it came from, there is no way back
      await share(ann, slides.id, user(maria), 'view', 'folders');
      expect((await news()).find((n) => n.id === d.id)!.undo).toBeUndefined();

      // who has the deck and not its folder leaves it where it is; so does Booth, which only has it lent
      const e = await make(maria, 'Hers', { folderId: (await makeFolder(maria, 'Private')).id });
      await share(maria, e.id, user(ann), 'edit');
      await share(maria, e.id, BOOTH, 'edit');
      expect((await put(ann, e.id, undefined)).status).toBe(403);
      expect((await put(pin, e.id, undefined)).status).toBe(403);
      expect((await put(signIn(h, ben.id, 'booth'), e.id, undefined)).status).toBe(403);
      // a folder in a folder, the same
      // the log has the church's, and one's own, when it changes who has it
      const church = await make(pin, 'Notices');
      expect((await put(pin, church.id, slides.id)).status).toBe(403);
      const open = await makeFolder(ann, 'Open');
      const mine = await make(ann, 'Mine');
      const before = log();
      await put(ann, mine.id, open.id);
      expect(log()).toEqual(before);
      await put(ann, mine.id, slides.id);
      expect(log()).toEqual({ who: 'Ann', what: 'move', about: 'a deck of their own: into another folder' });
      const inner = await makeFolder(maria, 'Inner');
      await share(maria, inner.id, team(youth), 'edit', 'folders');
      const f = await ben.json<Record<string, unknown>>(`/folders/${inner.id}`).catch(() => undefined);
      const row = f ?? (await ben.json<{ id: string }[]>('/folders')).find((x) => x.id === inner.id)!;
      await ben.json(`/folders/${inner.id}`, { method: 'PUT', json: { ...row, parentId: camp.id } });
      expect((await news()).find((n) => n.id === inner.id)).toMatchObject({
        kind: 'folder',
        name: 'Inner',
        undo: true,
      });
    });

    it('the people and teams to share with, for people and never for a PIN', async () => {
      const t = await maria.json<ShareTargets>('/share-targets');
      expect(t.people.map((p) => p.name)).toEqual([...t.people.map((p) => p.name)].sort());
      expect(t.people).toContainEqual({ id: ann.id, name: 'Ann', email: 'ann@example.org' });
      for (const name of ['Gone', 'Sound']) expect(t.people.some((p) => p.name === name)).toBe(false);
      expect(t.teams).toEqual([{ id: youth, name: 'Youth', count: 1, managers: [] }]);
      expect(t.admins).toContain('Ruth');
      expect((await pin.fetch('/share-targets')).status).toBe(403);
      const boothOnly = addPerson(h, { name: 'Sam', decks: false, booth: 'prepare' });
      expect((await boothOnly.fetch('/share-targets')).status).toBe(200);
      const nothing = addPerson(h, { name: 'New', decks: false });
      expect((await nothing.fetch('/share-targets')).status).toBe(403);
    });

    it('“Your decks”: what Booth cannot use yet, one’s own and with whom to ask what others share', async () => {
      const eve = addPerson(h, { name: 'Eve', booth: 'prepare' });
      const booth = signIn(h, eve.id, 'booth');
      const f = await makeFolder(eve);
      await share(eve, f.id, BOOTH, 'view', 'folders');
      const a = await make(eve, 'Not yet');
      const b = await make(eve, 'Shared');
      await make(eve, 'In the folder', { folderId: f.id });
      await make(eve, 'Put away', { archived: true });
      await share(eve, b.id, BOOTH, 'edit');
      const theirs = await make(maria, 'Maria’s');
      await share(maria, theirs.id, user(eve), 'edit');
      const looked = await make(maria, 'To look at');
      await share(maria, looked.id, user(eve), 'view');
      const secret = await make(maria, 'Hers alone');
      const list = await booth.json<OwnDeckRow[]>('/decks/mine');
      expect(list.filter((d) => !d.owner)).toEqual([
        { id: a.id, title: 'Not yet', updatedAt: expect.any(String) },
      ]);
      expect(list).toContainEqual({
        id: theirs.id,
        title: 'Maria’s',
        updatedAt: expect.any(String),
        owner: 'Maria',
        may: true,
      });
      expect(list.find((d) => d.id === looked.id)).toEqual({
        id: looked.id,
        title: 'To look at',
        updatedAt: expect.any(String),
        owner: 'Maria',
      });
      expect(list.some((d) => d.id === secret.id || d.id === b.id)).toBe(false);
      expect(await pin.json('/decks/mine')).toEqual([]);
      expect((await maria.fetch('/decks/mine')).status).toBe(403);
      // shared from there, it is Booth's to use at once
      await share(booth, a.id, BOOTH, 'edit');
      await share(maria, theirs.id, BOOTH, 'view');
      const left = (await booth.json<OwnDeckRow[]>('/decks/mine')).map((d) => d.id);
      expect(left).not.toContain(a.id);
      expect(left).not.toContain(theirs.id);
      expect(await status(pin, a.id)).toBe(200);
    });

    it('everything of one person is handed to another, a suspended one’s too', async () => {
      const old = addPerson(h, { name: 'Olaf' });
      const next = addPerson(h, { name: 'Nina' });
      const f = await makeFolder(old, 'Olaf’s');
      const d = await make(old, 'His talk', { folderId: f.id });
      const lent = await make(old, 'Lent');
      await share(old, lent.id, user(ann), 'edit');
      await share(old, lent.id, user(next), 'view');
      const seq = (await snap(ann)).seq;
      db().prepare(`UPDATE users SET state = 'suspended' WHERE id = ?`).run(old.id);
      const path = `/people/${old.id}/hand-over`;
      for (const c of [maria, pin])
        expect((await refused(c, path, { to: next.id }, 'POST')).status).toBe(403);
      expect((await refused(ruth, `/people/nobody/hand-over`, { to: next.id }, 'POST')).status).toBe(404);
      for (const to of [old.id, 'nobody'])
        expect((await refused(ruth, path, { to }, 'POST')).code).toBe('no_target');
      expect(await ruth.json<HandOverRes>(path, { method: 'POST', json: { to: next.id } })).toEqual({
        decks: 2,
        folders: 1,
        media: 0,
      });
      expect(log()).toEqual({
        who: 'Ruth',
        what: 'hand_over',
        about: 'from Olaf to Nina: 2 decks, 1 folder, 0 images and clips',
      });
      const s = await snap(next);
      for (const id of [d.id, lent.id])
        expect(s.access!.presentations[id]).toMatchObject({ can: 'own', mine: true });
      expect(s.access!.folders[f.id]).toMatchObject({ can: 'own' });
      // whoever it was shared with keeps it; the new owner is no longer in the list
      expect((await sharesOf(next, lent.id)).shares).toEqual([{ with: user(ann), name: 'Ann', can: 'edit' }]);
      // a copy from before is read again in full, with the new owner's name
      const full = (await since(ann, seq)) as LibrarySnapshot;
      expect(full.access!.presentations[lent.id]!.owner).toEqual({ id: next.id, name: 'Nina' });
      db().prepare(`UPDATE users SET state = 'active' WHERE id = ?`).run(old.id);
      const gone = signIn(h, old.id, 'decks');
      expect((await snap(gone)).presentations.map((p) => p.id)).not.toContain(d.id);
      expect(await status(gone, lent.id)).toBe(404);
      // now he can be removed; Nina cannot
      lib().access.dropPerson(old.id);
      expect(() => lib().access.dropPerson(next.id)).toThrow(/Transfer them/);
    });

    it('a team gets its folder, and loses it when someone leaves or the team ends', async () => {
      const choir = addTeam(h, 'Choir');
      const cleo = addPerson(h, { name: 'Cleo', teams: [choir] });
      const dan = addPerson(h, { name: 'Dan', teams: [choir] });
      const f = await makeFolder(maria, 'Choir folder');
      const d = await make(maria, 'Notes', { folderId: f.id });
      await share(maria, f.id, team(choir), 'edit', 'folders');
      for (const c of [cleo, dan])
        expect((await snap(c)).access!.presentations[d.id]).toMatchObject({ teams: [choir] });
      // someone leaves
      let seq = (await snap(cleo)).seq;
      db().prepare(`DELETE FROM team_members WHERE team_id = ? AND user_id = ?`).run(choir, cleo.id);
      lib().accessChanged({ reload: [cleo.id] });
      const after = await since(cleo, seq);
      expect('since' in after).toBe(false);
      for (const id of [f.id, d.id]) expect(holds(after, id)).toBe(false);
      expect(await status(cleo, d.id)).toBe(404);
      expect(await status(dan, d.id)).toBe(200);
      // someone joins, and has it at once
      const joined = addPerson(h, { name: 'Jo', teams: [choir] });
      expect(await status(joined, d.id)).toBe(200);
      // the team is deleted
      seq = (await snap(dan)).seq;
      const members = lib().access.dropTeam(choir);
      expect(members.sort()).toEqual([dan.id, joined.id].sort());
      lib().accessChanged({ reload: members });
      expect(await status(dan, d.id)).toBe(404);
      expect(holds(await since(dan, seq), f.id)).toBe(false);
      expect((await sharesOf(maria, f.id, 'folders')).shares).toEqual([]);
    });

    it('nested folders add up, and moving a folder moves what it gives', async () => {
      const top = await makeFolder(maria, 'Top');
      const sub = await makeFolder(maria, 'Sub', top.id);
      const d = await make(maria, 'Deep', { folderId: sub.id });
      await share(maria, top.id, user(ann), 'view', 'folders');
      expect((await snap(ann)).access!.presentations[d.id]!.can).toBe('view');
      await share(maria, sub.id, user(ann), 'edit', 'folders');
      expect((await snap(ann)).access!.presentations[d.id]!.can).toBe('edit');
      // its own share ends, and what the folder above gives stays
      const left = await share(maria, sub.id, user(ann), null, 'folders');
      expect(left.shares).toEqual([
        { with: user(ann), name: 'Ann', can: 'view', folder: { id: top.id, name: 'Top' } },
      ]);
      expect((await snap(ann)).access!.presentations[d.id]!.can).toBe('view');
      expect(await refused(maria, `/folders/${sub.id}/shares`, { with: user(ann), can: null })).toMatchObject(
        { status: 409, code: 'from_folder' },
      );
      const seq = (await snap(ann)).seq;
      // out of the folder above
      await maria.json(`/folders/${sub.id}`, { method: 'PUT', json: { name: 'Sub' } });
      const after = await since(ann, seq);
      expect(holds(after, d.id)).toBe(false);
    });

    /** Many decks at once, as rows: making each over HTTP would be the slow part. */
    const fill = (n: number, owner: string, folderId: string): string[] => {
      const base = { ...song('Old'), kind: 'slides', folderId };
      const at = '2026-01-01T00:00:00Z';
      const put = db().prepare(
        `INSERT INTO presentations (id, rev, title, kind, folder_id, archived, json, created_at, updated_at)
           VALUES (?, 1, ?, 'slides', ?, 0, ?, ?, ?)`,
      );
      return lib().db.transaction(() =>
        Array.from({ length: n }, (_, i) => {
          const id = newId();
          put.run(id, `Old ${i}`, folderId, JSON.stringify({ ...base, id, title: `Old ${i}` }), at, at);
          lib().access.made('presentation', id, false, { owner, booth: false, everyone: false });
          return id;
        }),
      )();
    };
    const told = () => {
      const got: { changes: Change[]; reload?: string[] }[] = [];
      lib().onChange((changes, _seq, access) => got.push({ changes, reload: access?.reload }));
      return got;
    };

    it('open windows hear of it at once: those who gain, those who lose, and nobody else', async () => {
      const url = placeOf(h).url;
      const decks = { hello: { role: 'edit', app: 'decks' } };
      const zoe = addPerson(h, { name: 'Zoe' });
      const [annWs, zoeWs] = await Promise.all(
        [ann, zoe].map((p) => connectWs(url, { cookie: p.cookie, ...decks })),
      );
      const pinWs = await connectWs(url, { cookie: pin.cookie, hello: { role: 'operate', app: 'booth' } });
      await Promise.all([annWs!, zoeWs!, pinWs].map((w) => w.next(byType('welcome'))));
      const about = (id: string) => (m: Record<string, unknown>) =>
        m.t === 'library.delta' && JSON.stringify(m).includes(id);
      const f = await makeFolder(maria, 'Told');
      const d = await make(maria, 'Told', { folderId: f.id });
      await share(maria, f.id, user(ann), 'edit', 'folders');
      expect(await annWs!.next(about(d.id))).toMatchObject({
        changes: expect.arrayContaining([
          expect.objectContaining({
            id: d.id,
            access: { can: 'edit', share: true, owner: { id: maria.id, name: 'Maria' } },
          }),
        ]),
      });
      await share(maria, d.id, BOOTH, 'edit');
      expect(await pinWs.next(about(d.id))).toMatchObject({
        changes: [{ id: d.id, access: { can: 'edit' } }],
      });
      await annWs!.next(about(d.id));
      await share(maria, f.id, user(ann), null, 'folders');
      expect((await annWs!.next(about(d.id))).changes).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ kind: 'folder', id: f.id, deleted: true }),
          expect.objectContaining({ kind: 'presentation', id: d.id, deleted: true }),
        ]),
      );
      // an owner hears of what others do with it, though it is hers as before
      const mariaWs = await connectWs(url, { cookie: maria.cookie, ...decks });
      await mariaWs.next(byType('welcome'));
      await share(maria, d.id, user(ben), 'edit');
      const heard = mariaWs.messages.filter(about(d.id)).length;
      await share(ben, d.id, user(ann), 'view');
      await share(ben, d.id, user(ann), 'edit');
      await expect.poll(() => mariaWs.messages.filter(about(d.id)).length).toBe(heard + 2);
      await share(ben, d.id, user(ann), null);
      await share(maria, d.id, user(ben), null);
      mariaWs.close();
      await share(pin, d.id, BOOTH, null);
      expect(await pinWs.next((m) => about(d.id)(m) && JSON.stringify(m).includes('deleted'))).toMatchObject({
        changes: [{ id: d.id, deleted: true }],
      });
      // Zoe has seen all of these go by, and heard of none
      await share(maria, f.id, user(zoe), 'view', 'folders');
      const first = await zoeWs!.next(about(d.id));
      expect(first).toMatchObject({
        changes: expect.arrayContaining([expect.objectContaining({ id: d.id })]),
      });
      expect(zoeWs!.messages.filter(about(d.id))).toHaveLength(1);
      expect(JSON.stringify(zoeWs!.messages)).not.toMatch(/"(was|grants)":/);
      for (const w of [annWs!, zoeWs!, pinWs]) w.close();
    });

    it('handing over closes the windows of both people, so that they read everything again', async () => {
      const from = addPerson(h, { name: 'Pia' });
      const to = addPerson(h, { name: 'Quin' });
      const open = (p: PersonClient) =>
        connectWs(placeOf(h).url, { cookie: p.cookie, hello: { role: 'edit', app: 'decks' } });
      const [a, b, c] = await Promise.all([from, to, ann].map(open));
      await Promise.all([a!, b!, c!].map((w) => w.next(byType('welcome'))));
      await ruth.json(`/people/${from.id}/hand-over`, { method: 'POST', json: { to: to.id } });
      for (const w of [a!, b!]) expect(await w.next(byType('bye'))).toMatchObject({ reason: BYE_ACCESS });
      expect(c!.messages.some(byType('bye'))).toBe(false);
      c!.close();
    });

    it('a folder of 500 decks: whoever gains it gets every deck in one batch', async () => {
      const f = await makeFolder(maria, 'Archive');
      const ids = fill(500, maria.id, f.id);
      const guest = await make(ann, 'Guest');
      await share(maria, f.id, user(ann), 'edit', 'folders');
      await ann.json(`/presentations/${guest.id}`, {
        method: 'PUT',
        json: { ...(await ann.json<Item>(`/presentations/${guest.id}`)), folderId: f.id },
      });
      const got = told();
      const seq = (await snap(ben)).seq;
      const t = performance.now();
      await share(maria, f.id, team(youth), 'view', 'folders');
      expect(performance.now() - t).toBeLessThan(3000);
      const all = [...ids, f.id, guest.id].sort();
      expect(got.map((b) => b.changes.map((c) => c.id).sort())).toEqual([all]);
      const inYouth: Viewer = {
        kind: 'person',
        id: 'x',
        decks: true,
        booth: 'none',
        admin: false,
        teams: [youth],
      };
      for (const c of got[0]!.changes) {
        expect(levelOf(inYouth, c.grants)).toBe('view');
        expect(levelOf(inYouth, c.was)).toBeUndefined();
      }
      const delta = (await since(ben, seq)) as LibrarySnapshotDelta;
      expect(delta.since).toBe(seq);
      expect(delta.changes.map((c) => c.id).sort()).toEqual(all);
      expect(holds(await since(pin, seq), f.id)).toBe(false);
      // and all of it goes again
      const had = (await snap(ben)).seq;
      await share(maria, f.id, team(youth), null, 'folders');
      const after = await since(ben, had);
      expect('since' in after).toBe(false);
      for (const id of [ids[0]!, guest.id, f.id]) expect(holds(after, id)).toBe(false);
      // Ann's deck in it stays hers when the folder is given away, and the folder's new owner edits it
      await give(maria, f.id, ruth.id, 'folders');
      const s = (await snap(ruth)).access!;
      expect(s.folders[f.id]!.can).toBe('own');
      expect(s.presentations[guest.id]).toMatchObject({ can: 'edit', owner: { id: ann.id } });
      expect((await snap(maria)).access!.presentations[ids[0]!]!.can).toBe('own');
    });

    it('3,000 decks change hands at once, and are not sent one by one', async () => {
      const old = addPerson(h, { name: 'Archivist' });
      const heir = addPerson(h, { name: 'Heir' });
      const f = await makeFolder(old, 'Everything');
      const ids = fill(3000, old.id, f.id);
      await share(old, ids[0]!, user(ann), 'view');
      const got = told();
      const t = performance.now();
      const n = await ruth.json<HandOverRes>(`/people/${old.id}/hand-over`, {
        method: 'POST',
        json: { to: heir.id },
      });
      expect(performance.now() - t).toBeLessThan(2000);
      expect(n).toEqual({ decks: 3000, folders: 1, media: 0 });
      expect(got).toEqual([{ changes: [], reload: [old.id, heir.id] }]);
      expect(lib().access.level({ kind: 'pin' }, 'presentation', ids[1]!)).toBeUndefined();
      const own = (s: LibrarySnapshot) => Object.values(s.access!.presentations).filter((a) => a.mine).length;
      expect(own(await snap(heir))).toBe(3000);
      expect(own(await snap(old))).toBe(0);
      expect((await snap(ann)).access!.presentations[ids[0]!]).toEqual({
        can: 'view',
        owner: { id: heir.id, name: 'Heir' },
      });
    });
  });

describe('the pictures of a deck that is given away', () => {
  it('go with it, unless another deck of the giver uses them', async () => {
    const h = await accountsHub();
    const maria = addPerson(h, { name: 'Maria' });
    const ann = addPerson(h, { name: 'Ann' });
    const { access } = h.lib;
    const picture = (c: string) => {
      const hash = c.repeat(64);
      h.lib.files.addFile({ hash, bytes: 1, mime: 'image/png', path: `media/${hash}` });
      const id = newId();
      h.db
        .prepare(
          `INSERT INTO media (id, rev, name, kind, state, json, created_at, updated_at)
           VALUES (?, 1, 'p.png', 'image', 'ready', ?, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`,
        )
        .run(id, JSON.stringify({ id, name: 'p.png', kind: 'image', original: { hash }, state: 'ready' }));
      access.made('media', id, false, { owner: maria.id, booth: false, everyone: false });
      return id;
    };
    const [one, both] = [picture('a'), picture('b')];
    const deck = (...names: string[]) => {
      const base = song('Photos');
      const slides = names.map((m) => ({
        ...base.sections[0]!.slides[0]!,
        id: newId(),
        backgroundMediaId: m,
      }));
      return make(maria, 'Photos', { sections: [{ ...base.sections[0]!, slides }] });
    };
    const d = await deck(one, both);
    const other = await deck(both);
    expect(access.heldNamed(d.id).sort()).toEqual([one, both].sort());
    await give(maria, d.id, ann.id);
    expect(access.ownerOf('media', one)).toBe(ann.id);
    expect(access.ownerOf('media', both)).toBe(maria.id);
    // she sees both, through her deck
    expect((await snap(ann)).media.map((m) => m.id).sort()).toEqual([one, both].sort());
    // to the church: they stay their owner's, and Booth sees them with the deck, never in the shared list
    await give(maria, other.id, null);
    expect(access.ownerOf('media', both)).toBe(maria.id);
    const pin = await pinIn(h, 'booth');
    expect((await snap(pin)).access!.media[both]).toMatchObject({ can: 'view', held: true });
    await h.cleanup();
  });
});

describe('a hub without accounts', () => {
  it('has nobody to share with', async () => {
    const h = await startHub();
    const pin = await pinIn(h, 'booth');
    const d = await make(pin);
    for (const [method, path, json] of [
      ['GET', `/presentations/${d.id}/shares`, undefined],
      ['PUT', `/presentations/${d.id}/shares`, { with: BOOTH, can: null }],
      ['PUT', `/presentations/${d.id}/owner`, { to: null }],
      ['GET', `/presentations/${d.id}/move`, undefined],
      ['GET', '/decks/mine', undefined],
      ['GET', '/decks/news', undefined],
      ['POST', '/people/x/hand-over', { to: 'y' }],
    ] as const)
      expect(await refused(pin, path, json, method), `${method} ${path}`).toMatchObject({
        status: 404,
        code: 'accounts_off',
      });
    await h.cleanup();
  });
});
