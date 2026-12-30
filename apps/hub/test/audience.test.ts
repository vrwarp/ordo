/**
 * Who hears of which library change over the sockets of a hub with accounts (design/34 §6, "library.delta"), in one
 * process and in two; what a socket of someone with Decks only may do; and how open sockets follow who may open what.
 */
import { newId } from '@ordo/domain';
import { BYE_ACCESS, type OrdoApp, type SessionCap } from '@ordo/protocol';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { type AccessNotice, type Grants, levelOf, type Viewer } from '../src/access.ts';
import { AudienceFrames, audienceOf } from '../src/audience.ts';
import type { Change, Library } from '../src/library.ts';
import type { SocketHub } from '../src/ws.ts';
import {
  accountsHub,
  accountsTwoProcesses,
  addPerson,
  addTeam,
  pinIn,
  placeOf,
  type PersonClient,
} from './accounts-helpers.ts';
import {
  byType,
  type Client,
  connectWs,
  EDIT_PIN,
  login,
  OPERATE_PIN,
  song,
  startHub,
  type TestHub,
  type WsClient,
} from './helpers.ts';
import type { TwoProcesses } from './phones-helpers.ts';

type Heard = {
  kind: string;
  id: string;
  rev?: number;
  entity?: unknown;
  deleted?: true;
  access?: { can: string; mine?: true; booth?: string; owner?: { id: string } };
};
const deck = (title = 'Draft') => ({ ...song(title), kind: 'slides' as const });
const hash = (c: string) => c.repeat(64);

describe('the messages of a batch', () => {
  const person = (id: string, o: Partial<Extract<Viewer, { kind: 'person' }>> = {}): Viewer => ({
    kind: 'person',
    id,
    decks: true,
    booth: 'none',
    admin: false,
    teams: [],
    ...o,
  });
  const read = (changes: Change[], v: Viewer, app: OrdoApp = 'decks', tokens = false) => {
    const b = new AudienceFrames(changes).for(audienceOf(v, app, tokens));
    return b && (JSON.parse(b.toString()) as { t: string; changes: Heard[] }).changes;
  };

  it('an item that comes without its grants goes to nobody', () => {
    for (const kind of ['presentation', 'folder', 'media', 'job'] as const)
      for (const v of [person('a', { admin: true, booth: 'run' }), { kind: 'pin' } as const]) {
        expect(read([{ kind, id: 'x', entity: { id: 'x' } }], v), kind).toBeUndefined();
        expect(read([{ kind, id: 'x', deleted: true }], v), kind).toBeUndefined();
      }
    // nor a face that came with a deck
    expect(read([{ kind: 'font', id: 'f', entity: { id: 'f', scope: 'd' } }], person('a'))).toBeUndefined();
  });

  it('nobody signed in hears nothing at all', () => {
    const all: Change[] = [
      { kind: 'theme', id: 't', entity: {} },
      { kind: 'settings', id: 'general', entity: {} },
      { kind: 'font', id: 'f', entity: {} },
      { kind: 'playlist', id: 'p', entity: {} },
      { kind: 'media', id: 'm', entity: {}, grants: { everyone: 'view', booth: 'edit' } },
    ];
    expect(read(all, { kind: 'none' })).toBeUndefined();
  });

  it('says who heard what exactly as the one rule does, for every mix of grants, viewers and apps', () => {
    const viewers: Viewer[] = [
      { kind: 'pin' },
      person('a'),
      person('b', { teams: ['t'] }),
      person('c', { booth: 'prepare' }),
      person('d', { booth: 'run', decks: false }),
      person('e', { admin: true }),
    ];
    const grants: Grants[] = [
      {},
      { owner: 'a', ownerName: 'A' },
      { owner: 'a', booth: 'view' },
      { owner: 'c', booth: 'edit' },
      { owner: 'a', users: { b: 'view' } },
      { owner: 'a', teams: { t: 'edit' } },
      { everyone: 'edit', booth: 'edit' },
      { booth: 'edit', song: true },
      { held: true, owner: 'a', for: [{ owner: 'a', users: { b: 'view' } }] },
    ];
    let n = 0;
    for (const v of viewers)
      for (const app of ['booth', 'decks'] as const)
        for (const now of grants)
          for (const was of [undefined, ...grants]) {
            const got = read(
              [
                {
                  kind: 'presentation',
                  id: 'x',
                  rev: 3,
                  entity: { a: 1 },
                  grants: now,
                  ...(was ? { was } : {}),
                },
              ],
              v,
              app,
            )?.[0];
            // Booth lists for whoever may open it; a person without it reads as in Decks, and the other way round.
            const seen =
              app === 'booth' && v.kind === 'person' && v.booth === 'none'
                ? 'decks'
                : app === 'decks' && v.kind === 'person' && !v.decks
                  ? 'booth'
                  : app;
            const can = levelOf(v, now, seen);
            if (can) {
              expect(got).toMatchObject({ rev: 3, entity: { a: 1 }, access: { can } });
              n++;
            } else if (levelOf(v, was, seen))
              expect(got).toEqual({ kind: 'presentation', id: 'x', rev: 3, deleted: true });
            else expect(got).toBeUndefined();
          }
    expect(n).toBeGreaterThan(100);
  });

  it('is one buffer for everyone who hears the same', () => {
    const f = new AudienceFrames([
      { kind: 'presentation', id: 'x', entity: {}, grants: { everyone: 'view', owner: 'z', ownerName: 'Z' } },
    ]);
    const a = f.for(audienceOf(person('a'), 'decks', false));
    expect(f.for(audienceOf(person('b'), 'decks', false))).toBe(a);
    expect(f.for(audienceOf(person('z'), 'decks', false))).not.toBe(a);
  });
});

it('without accounts every socket gets the bytes it always got: nothing left out, nothing about access', async () => {
  const hub = await startHub();
  const got: Record<string, string[]> = {};
  const open: WsClient[] = [];
  for (const [role, pin] of [
    ['operate', OPERATE_PIN],
    ['edit', EDIT_PIN],
  ] as const) {
    const ws = await connectWs(hub.url, {
      cookie: (await login(hub.url, pin)).cookie,
      hello: { role, app: 'booth' },
    });
    ws.ws.on('message', (d) => {
      if (d.toString().includes('library.delta')) (got[role] ??= []).push(d.toString());
    });
    await ws.next(byType('welcome'));
    open.push(ws);
  }
  const sent: string[] = [];
  hub.lib.onChange((changes) => sent.push(JSON.stringify({ t: 'library.delta', v: 1, changes })));
  const c = await login(hub.url, EDIT_PIN);
  const p = await c.json<{ id: string; rev: number }>('/presentations', { method: 'POST', json: deck() });
  await c.json('/playlists', { method: 'POST', json: { name: 'Sunday', items: [] } });
  await c.fetch(`/presentations/${p.id}`, { method: 'DELETE' });
  await expect.poll(() => got.edit?.length).toBe(3);
  await expect.poll(() => got.operate?.length).toBe(3);
  expect(got).toEqual({ operate: sent, edit: sent });
  expect(sent.join()).not.toMatch(/"(access|grants|was)"/);
  for (const w of open) w.close();
  await hub.cleanup();
});

for (const mode of ['one process', 'two processes'] as const)
  describe(`library changes: ${mode}`, () => {
    let h: TestHub | TwoProcesses;
    let maria: PersonClient;
    let ben: PersonClient;
    let cleo: PersonClient;
    let ruth: PersonClient;
    let pin: Client;
    let youth: string;
    const lib = (): Library => ('base' in h ? h.lib.lib : h.lib);
    const sockets = (): SocketHub => ('base' in h ? h.live.sockets : h.sockets);
    const url = () => placeOf(h).url;
    /** Everything each open socket was sent, by who it is. */
    let raw: Record<string, string[]> = {};
    let open: Record<string, WsClient> = {};
    const socket = async (name: string, c: Client, role: string, app?: OrdoApp) => {
      const ws = await connectWs(url(), { cookie: c.cookie, hello: { role, ...(app ? { app } : {}) } });
      const mine: string[] = (raw[name] = []);
      ws.ws.on('message', (d) => mine.push(d.toString()));
      await ws.next(byType('welcome'));
      return (open[name] = ws);
    };
    let n = 0;
    /** Do something, then wait until every socket got a change that everyone hears: what they heard before it. */
    const during = async (fn: () => unknown): Promise<Record<string, Heard[]>> => {
      for (const k of Object.keys(raw)) raw[k]!.length = 0;
      await fn();
      const fence = `fence-${n++}`;
      lib().emit([{ kind: 'theme', id: fence, deleted: true }]);
      const out: Record<string, Heard[]> = {};
      for (const [name, got] of Object.entries(raw)) {
        await expect.poll(() => got.some((m) => m.includes(fence)), { message: name }).toBe(true);
        expect(got.join(), name).not.toMatch(/"(grants|was)":/);
        out[name] = got
          .map((m) => JSON.parse(m) as { t: string; changes: Heard[] })
          .filter((m) => m.t === 'library.delta')
          .flatMap((m) => m.changes)
          .filter((c) => c.id !== fence);
      }
      return out;
    };
    const make = (c: Client, title = 'Draft', o: object = {}) =>
      c.json<{ id: string; rev: number }>('/presentations', {
        method: 'POST',
        json: { ...deck(title), ...o },
      });
    const share = (c: Client, id: string, w: object, can: 'view' | 'edit' | null, kind = 'presentations') =>
      c.json(`/${kind}/${id}/shares`, { method: 'PUT', json: { with: w, can } });
    const names = (heard: Record<string, Heard[]>, id: string) =>
      Object.keys(heard)
        .filter((k) => heard[k]!.some((c) => c.id === id && !c.deleted))
        .sort();
    const gone = (heard: Record<string, Heard[]>, id: string) =>
      Object.keys(heard)
        .filter((k) => heard[k]!.some((c) => c.id === id && c.deleted))
        .sort();

    beforeAll(async () => {
      h = mode === 'one process' ? await accountsHub() : await accountsTwoProcesses();
      youth = addTeam(h, 'Youth');
      maria = addPerson(h, { name: 'Maria', booth: 'prepare' });
      ben = addPerson(h, { name: 'Ben', booth: 'run', app: 'booth' });
      cleo = addPerson(h, { name: 'Cleo', teams: [youth] });
      ruth = addPerson(h, { name: 'Ruth', admin: true });
      pin = await pinIn(h, 'booth');
    });
    afterAll(async () => ('base' in h ? h.close() : h.cleanup()));
    beforeEach(async () => {
      for (const w of Object.values(open)) w.close();
      raw = {};
      open = {};
      await socket('maria', maria, 'edit', 'decks');
      await socket('maria in Booth', maria, 'edit', 'booth');
      await socket('ben', ben, 'operate', 'booth');
      await socket('cleo', cleo, 'edit', 'decks');
      await socket('ruth', ruth, 'edit', 'decks');
      // an older Booth window says no app
      await socket('pin', pin, 'operate');
      await socket('pin in Decks', pin, 'edit', 'decks');
    });

    it('a private deck: only its owner hears of it, in Decks', async () => {
      let id = '';
      const heard = await during(async () => {
        const d = await make(maria, 'Secret plan');
        id = d.id;
        await maria.json(`/presentations/${id}`, {
          method: 'PUT',
          json: { ...deck('Secret plan 2'), id, rev: d.rev },
        });
        await maria.fetch(`/presentations/${id}`, { method: 'DELETE' });
      });
      expect(heard.maria!.map((c) => [c.id, c.access?.can ?? c.deleted])).toEqual([
        [id, 'own'],
        [id, 'own'],
        [id, true],
      ]);
      expect(heard.maria![0]!.access).toEqual({
        can: 'own',
        mine: true,
        owner: { id: maria.id, name: 'Maria' },
      });
      for (const [k, got] of Object.entries(raw))
        if (k !== 'maria') {
          expect(got.join(), k).not.toContain(id);
          expect(got.join(), k).not.toContain('Secret');
        }
    });

    it('shared with Booth: Booth gets the whole deck, and a deletion when that ends; nobody else hears', async () => {
      const d = await make(maria);
      let heard = await during(() => share(maria, d.id, { kind: 'booth' }, 'view'));
      expect(names(heard, d.id)).toEqual(['ben', 'maria', 'maria in Booth', 'pin', 'pin in Decks']);
      expect(heard.ben).toEqual([
        {
          kind: 'presentation',
          id: d.id,
          rev: d.rev,
          entity: expect.objectContaining({ id: d.id, sections: expect.any(Array) }),
          access: { can: 'view', owner: { id: maria.id, name: 'Maria' }, booth: 'view' },
        },
      ]);
      heard = await during(() => share(maria, d.id, { kind: 'booth' }, null));
      expect(gone(heard, d.id)).toEqual(['ben', 'maria in Booth', 'pin', 'pin in Decks']);
      expect(heard.ben).toEqual([{ kind: 'presentation', id: d.id, rev: d.rev, deleted: true }]);
      expect(names(heard, d.id)).toEqual(['maria']);
      expect(heard.cleo).toEqual([]);
      expect(heard.ruth).toEqual([]);
    });

    it('shared with a team: its members get it, and a deck in a shared folder with it', async () => {
      const f = await maria.json<{ id: string }>('/folders', { method: 'POST', json: { name: 'Camp' } });
      const d = await make(maria, 'Camp songs', { folderId: f.id });
      let heard = await during(() => share(maria, f.id, { kind: 'team', id: youth }, 'edit', 'folders'));
      expect(names(heard, f.id)).toEqual(['cleo', 'maria']);
      expect(names(heard, d.id)).toEqual(['cleo', 'maria']);
      expect(heard.cleo!.find((c) => c.id === d.id)?.access).toMatchObject({ can: 'edit', teams: [youth] });
      heard = await during(() => share(maria, f.id, { kind: 'team', id: youth }, null, 'folders'));
      expect(gone(heard, d.id)).toEqual(['cleo']);
      expect(gone(heard, f.id)).toEqual(['cleo']);
    });

    it('a shared folder of many decks: all of them reach who gains, in parts a GO fits between', async () => {
      const f = await maria.json<{ id: string }>('/folders', { method: 'POST', json: { name: 'Archive' } });
      const ids: string[] = [];
      for (let i = 0; i < 60; i++) ids.push((await make(maria, `Old ${i}`, { folderId: f.id })).id);
      const heard = await during(() => share(maria, f.id, { kind: 'team', id: youth }, 'view', 'folders'));
      expect(heard.cleo!.map((c) => c.id).sort()).toEqual([f.id, ...ids].sort());
      expect(heard.ben).toEqual([]);
      const messages = raw.cleo!.filter((m) => m.includes(ids[0]!) || m.includes(ids[59]!)).length;
      if (mode === 'two processes') expect(messages).toBeGreaterThan(1);
      const lost = await during(() => share(maria, f.id, { kind: 'team', id: youth }, null, 'folders'));
      expect(gone({ cleo: lost.cleo! }, ids[59]!)).toEqual(['cleo']);
      expect(lost.cleo).toHaveLength(61);
    });

    it('a folder shared with one more team says nothing to windows that had it already', async () => {
      const f = await ben.json<{ id: string }>('/folders', { method: 'POST', json: { name: 'Sundays' } });
      const d = await make(ben, 'Announcements', { folderId: f.id });
      const face = lib().fonts.upsertFont({
        family: 'Sunday Sans',
        weight: 400,
        style: 'normal',
        file: { hash: '9'.repeat(64), bytes: 1, mime: 'font/ttf', path: 'fonts/s' },
        source: 'upload',
        scope: d.id,
      } as never);
      await during(() => lib().emit([{ kind: 'font', id: face.id, entity: face }]));
      // already shared with some team: that it is shared at all is news to those who keep it
      const choir = { kind: 'team', id: addTeam(h, 'Choir') };
      await during(() => share(ben, f.id, choir, 'view', 'folders'));
      const team = { kind: 'team', id: youth };
      let heard = await during(() => share(ben, f.id, team, 'view', 'folders'));
      for (const id of [d.id, face.id]) expect(names(heard, id)).toEqual(['cleo']);
      expect(names(heard, f.id)).toContain('cleo');
      // Ben shared something of Booth's, which its admins are told of with the folder itself: nothing in it is said again
      for (const who of ['ben', 'pin', 'maria in Booth'])
        expect(heard[who]!.map((c) => c.id)).toEqual([f.id]);
      // more than before is said
      heard = await during(() => share(ben, f.id, team, 'edit', 'folders'));
      expect(names(heard, d.id)).toEqual(['cleo']);
      expect(heard.cleo!.find((c) => c.id === d.id)?.access).toMatchObject({ can: 'edit' });
      // a save that also takes the deck out of the folder reaches everyone who has it
      heard = await during(() =>
        ben.json(`/presentations/${d.id}`, {
          method: 'PUT',
          json: { ...d, title: 'Moved', folderId: undefined },
        }),
      );
      expect(names(heard, d.id)).toEqual(['ben', 'maria', 'maria in Booth', 'pin', 'pin in Decks']);
      expect(gone(heard, d.id)).toEqual(['cleo']);
    });

    it('what is made in Booth is Booth’s; a song goes to Decks too, only to look at', async () => {
      const [booth, all] = [
        ['ben', 'maria', 'maria in Booth', 'pin', 'pin in Decks'],
        ['ben', 'cleo', 'maria', 'maria in Booth', 'pin', 'pin in Decks', 'ruth'],
      ];
      let [id, deck] = ['', ''];
      let heard = await during(async () => {
        id = (await make(ben, 'Amazing Grace', { kind: 'song' })).id;
        deck = (await make(ben, 'Notices')).id;
      });
      expect(names(heard, id)).toEqual(all);
      expect(names(heard, deck)).toEqual(booth);
      const s = await cleo.json(`/presentations/${id}`);
      expect((await cleo.fetch(`/presentations/${id}`, { method: 'PUT', json: s })).status).toBe(403);
      heard = await during(async () => {
        await ben.fetch(`/presentations/${id}`, { method: 'DELETE' });
      });
      expect(gone(heard, id)).toEqual(all);
    });

    it('playlists and the outputs are told to Booth only, the links of the outputs to operators only', async () => {
      const outputs = lib().getSetting('outputs');
      const token = outputs[0]!.token!;
      let id = '';
      const heard = await during(async () => {
        id = (
          await ben.json<{ id: string }>('/playlists', {
            method: 'POST',
            json: { name: 'Sunday', items: [] },
          })
        ).id;
        lib().putSetting('outputs', outputs);
        lib().putSetting('general', lib().getSetting('general'));
      });
      const booth = ['ben', 'maria in Booth', 'pin', 'maria', 'pin in Decks'].sort();
      expect(names(heard, id)).toEqual(booth);
      expect(names(heard, 'outputs')).toEqual(booth);
      expect(names(heard, 'general')).toEqual(Object.keys(raw).sort());
      for (const [k, got] of Object.entries(raw))
        expect(got.join().includes(token), k).toBe(k === 'ben' || k === 'pin');
    });

    it('a face that came with a deck goes, and ends, where the deck goes; the library’s go to everyone', async () => {
      const d = await make(maria);
      const face = (family: string, scope?: string) =>
        lib().fonts.upsertFont({
          family,
          weight: 400,
          style: 'normal',
          source: 'upload',
          ...(scope ? { scope } : {}),
          file: { hash: hash(scope ? 'a' : 'b'), path: `files/${family}`, bytes: 1, mime: 'font/woff2' },
        } as Parameters<Library['fonts']['upsertFont']>[0]);
      let own = '';
      let shared = '';
      let heard = await during(() => {
        const [a, b] = [face('Maria Sans', d.id), face('Church Sans')];
        own = a.id;
        shared = b.id;
        lib().emit([a, b].map((entity) => ({ kind: 'font' as const, id: entity.id, entity })));
      });
      expect(names(heard, own)).toEqual(['maria']);
      expect(names(heard, shared)).toEqual(Object.keys(raw).sort());
      heard = await during(() => {
        for (const id of [own, shared]) lib().fonts.deleteFont(id);
        lib().emit([own, shared].map((id) => ({ kind: 'font' as const, id, deleted: true })));
      });
      expect(gone(heard, own)).toEqual(['maria']);
      expect(gone(heard, shared)).toEqual(Object.keys(raw).sort());
      expect(raw.cleo!.join()).not.toContain(own);
    });

    it('a job is its starter’s; a font match, which every screen follows, is everyone’s', async () => {
      const heard = await during(() => {
        const g = (id: string, o: Parameters<Library['access']['made']>[3]) => {
          lib().access.made('job', id, false, o);
          lib().emit([{ kind: 'job', id, entity: { id, kind: 'import' } }]);
        };
        g('job-maria', { owner: maria.id, booth: false, everyone: false });
      });
      expect(names(heard, 'job-maria')).toEqual(['maria']);
      const jobs = 'base' in h ? h.lib.jobs : h.jobs;
      let id = '';
      const match = await during(() => {
        // as someone's request would ask for it: it is not theirs alone
        id = jobs.enqueue('font-match', { family: 'Nowhere Sans' }).id;
      });
      expect(names(match, id)).toEqual(Object.keys(raw).sort());
      expect((await cleo.fetch(`/jobs/${id}`)).status).toBe(200);
      expect((await cleo.fetch('/jobs/job-maria')).status).toBe(404);
    });

    it('a socket of someone with Decks only hears of the library and nothing of the service, whatever it says', async () => {
      const forbidden = await connectWs(url(), {
        cookie: cleo.cookie,
        hello: { role: 'operate', app: 'booth' },
      });
      expect((await forbidden.next(byType('bye'))).reason).toBe('forbidden');
      // claiming Booth opens nothing: the rules of Decks
      const ws = await socket('cleo says Booth', cleo, 'edit', 'booth');
      const got = raw['cleo says Booth']!;
      const output = lib().getSetting('outputs')[0]!;
      ws.send({ t: 'live.event', id: 'x1', event: { k: 'message.clear' } });
      expect(await ws.next(byType('live.ack'))).toMatchObject({ id: 'x1', rejected: expect.any(String) });
      ws.send({ t: 'live.resync' });
      ws.send({ t: 'rtc.signal', to: output.id, data: { a: 1 } });
      ws.send({ t: 'preview', to: output.id, presentation: null });
      const heard = await during(() =>
        ben.json('/live/events', { method: 'POST', json: { k: 'message.clear' } }),
      );
      expect(heard['cleo says Booth']).toEqual([]);
      // the health table goes out every 100 ms here
      await expect.poll(() => raw.ben!.some((m) => m.includes('health.summary'))).toBe(true);
      expect(got.join()).not.toMatch(/live\.(state|delta)|health\.summary|rtc\.signal|"preview"/);
    });

    it('a phone of a person hears of what they may see', async () => {
      const p = addPerson(h, { name: 'Nora', booth: 'run', cap: 'light' as SessionCap });
      const bad = await connectWs(url(), { cookie: p.cookie, hello: { role: 'operate' } });
      expect((await bad.next(byType('bye'))).reason).toBe('forbidden');
      await socket('phone', p, 'edit', 'decks');
      const d = await make(maria);
      const heard = await during(() => share(maria, d.id, { kind: 'user', id: p.id }, 'view'));
      expect(names(heard, d.id)).toEqual(['maria', 'phone']);
    });

    describe('who may open what changes', () => {
      const closed = async (name: string) => (await open[name]!.next(byType('bye'))).reason;
      const still = async (name: string) => {
        open[name]!.send({ t: 'time.ping', c: 1 });
        await open[name]!.next(byType('time.pong'));
      };

      it('a notice closes the sockets of those people and sessions, and nothing that came with it reaches them', async () => {
        const d = await make(maria);
        await share(maria, d.id, { kind: 'user', id: cleo.id }, 'view');
        const other = addPerson(h, { name: 'Omar' });
        await socket('omar', other, 'edit', 'decks');
        const session = (name: string) =>
          (
            placeOf(h).db.prepare(`SELECT id FROM user_sessions WHERE user_id = ?`).get(name) as {
              id: string;
            }
          ).id;
        const notice: AccessNotice = {
          reload: [cleo.id],
          end: { people: [other.id], sessions: [session(ruth.id)] },
        };
        for (const k of Object.keys(raw)) raw[k]!.length = 0;
        const entity = lib().presentations.must(d.id);
        lib().emit([{ kind: 'presentation', id: d.id, rev: entity.rev, entity }], notice);
        expect(await closed('cleo')).toBe(BYE_ACCESS);
        expect(await closed('omar')).toBe('unauthorized');
        expect(await closed('ruth')).toBe('unauthorized');
        expect(raw.cleo!.join()).not.toContain(d.id);
        await still('maria');
        await still('ben');
        await still('pin');
        // they come back at once with what they may open now; the ended session does not
        await socket('cleo', cleo, 'edit', 'decks');
      });

      it('what was missed while a process restarted is caught by the half-minute check', async () => {
        const { db } = placeOf(h);
        const nina = addPerson(h, { name: 'Nina', booth: 'prepare' });
        const sam = addPerson(h, { name: 'Sam' });
        const tom = addPerson(h, { name: 'Tom' });
        for (const p of [nina, sam, tom]) await socket(p.name, p, 'edit', 'decks');
        sockets().checkSessions();
        for (const p of ['Nina', 'Sam', 'Tom', 'ben', 'pin']) await still(p);
        db.prepare(`UPDATE users SET booth = 'none' WHERE id = ?`).run(nina.id);
        db.prepare(`UPDATE users SET state = 'suspended' WHERE id = ?`).run(sam.id);
        db.prepare(`INSERT INTO team_members (team_id, user_id) VALUES (?, ?)`).run(youth, tom.id);
        sockets().checkSessions();
        expect(await closed('Nina')).toBe(BYE_ACCESS);
        expect(await closed('Sam')).toBe('unauthorized');
        expect(await closed('Tom')).toBe(BYE_ACCESS);
        for (const p of ['ben', 'maria', 'pin']) await still(p);
      });

      it('a session past its end date runs on while a service does, and ends after it', async () => {
        const { db } = placeOf(h);
        const eva = addPerson(h, { name: 'Eva', booth: 'run', app: 'booth' });
        const ola = addPerson(h, { name: 'Ola' });
        await socket('eva', eva, 'operate', 'booth');
        await socket('ola', ola, 'edit', 'decks');
        const pl = await ben.json<{ id: string }>('/playlists', {
          method: 'POST',
          json: { name: 'Sunday', items: [] },
        });
        const say = (e: object) => ben.json('/live/events', { method: 'POST', json: e });
        await say({ k: 'goLive', playlistId: pl.id });
        db.prepare(`UPDATE user_sessions SET expires_at = ? WHERE user_id IN (?, ?)`).run(
          Date.now() - 1000,
          eva.id,
          ola.id,
        );
        sockets().checkSessions();
        // whoever only looks at decks has no service to keep running
        expect(await closed('ola')).toBe('unauthorized');
        await still('eva');
        open.eva!.send({ t: 'live.event', id: 'n1', event: { k: 'message.clear' } });
        expect(await open.eva!.next(byType('live.ack'))).toMatchObject({ id: 'n1', seq: expect.any(Number) });
        await say({ k: 'endService', at: Date.now() });
        sockets().checkSessions();
        expect(await closed('eva')).toBe('unauthorized');
      });

      it('the check slides no PIN session and ends the sockets of one that is gone', async () => {
        const { db } = placeOf(h);
        const c = await pinIn(h, 'booth', EDIT_PIN);
        await socket('edit pin', c, 'edit', 'booth');
        const rows = () =>
          db.prepare(`SELECT id, last_seen, expires_at FROM sessions ORDER BY id`).all() as { id: string }[];
        const before = rows();
        sockets().checkSessions(Date.now() + 60_000);
        await still('edit pin');
        expect(rows()).toEqual(before);
        db.prepare(`DELETE FROM sessions WHERE role = 'edit'`).run();
        sockets().checkSessions();
        expect(await closed('edit pin')).toBe('unauthorized');
      });
    });

    it('outputs hear ids of what their config holds and never close for a person', async () => {
      const o = lib().getSetting('outputs')[0]!;
      const ws = await connectWs(url(), { token: o.token, hello: { role: 'output', outputId: o.id } });
      await ws.next(byType('welcome'));
      const got: string[] = [];
      ws.ws.on('message', (d) => got.push(d.toString()));
      const d = await make(maria);
      const face = lib().fonts.upsertFont({
        family: 'Deck Sans',
        weight: 400,
        style: 'normal',
        source: 'upload',
        scope: d.id,
        file: { hash: hash('c'), path: 'files/deck', bytes: 1, mime: 'font/woff2' },
      } as Parameters<Library['fonts']['upsertFont']>[0]);
      lib().emit([{ kind: 'font', id: face.id, entity: face }]);
      await share(maria, d.id, { kind: 'booth' }, 'view');
      lib().accessChanged({ reload: [maria.id], end: { people: [newId()] } });
      lib().putSetting('general', lib().getSetting('general'));
      await expect.poll(() => got.some((m) => m.includes('"general"'))).toBe(true);
      expect(got.filter((m) => m.includes('library.delta')).join()).toMatch(
        /^\{"t":"library.delta","v":1,"changes":\[\{"kind":"settings","id":"general"\}\]\}$/,
      );
      ws.close();
    });
  });
