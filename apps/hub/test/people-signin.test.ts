/**
 * `node main.js signin <address>` and the one-time link it makes (design/34 §8.1), beside a running hub, in one process and
 * in two.
 */
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PersonRow, SessionRow } from '@ordo/protocol';
import { MIGRATIONS, migrate, NEEDS_FORMAT } from '../src/db.ts';
import { People, SIGNIN_LINK_MS } from '../src/people.ts';
import { signinCommand } from '../src/signin.ts';
import { accountsHub, accountsTwoProcesses, addPerson, placeOf } from './accounts-helpers.ts';
import { Browser } from './browser-helpers.ts';
import { client, login, OPERATE_PIN, tempDir, type TestHub } from './helpers.ts';
import { refusal, type TwoProcesses } from './phones-helpers.ts';
import { PretendGoogle } from './pretend-google.ts';

const DECKS = 'decks.localhost';
const google = new PretendGoogle();
const accounts = google.accounts(['admin@example.org']);

for (const mode of ['one process', 'two processes'] as const)
  describe(`a one-time sign-in link: ${mode}`, () => {
    let h: TestHub | TwoProcesses;
    let people: People;
    beforeAll(async () => {
      const cfg = { accounts, fetch: google.fetch };
      h = mode === 'one process' ? await accountsHub(cfg) : await accountsTwoProcesses(cfg);
      people = new People(placeOf(h).db, accounts);
    });
    afterAll(async () => ('base' in h ? h.close() : h.cleanup()));
    const cfg = () => ({ ...('base' in h ? h.lib.cfg : h.cfg), port: Number(new URL(placeOf(h).url).port) });
    const run = (...args: string[]) => signinCommand(cfg(), args);
    const link = (address: string, ...more: string[]) => {
      const r = run(address, '--json', ...more);
      expect(r.ok, r.text).toBe(true);
      return JSON.parse(r.text) as { url: string; secret: string; expiresAt: string };
    };
    const use = (secret: string, app = 'decks', more = {}) =>
      client(placeOf(h).url).fetch('/auth/link', {
        method: 'POST',
        json: { secret, app, keep: false, ...more },
      });

    it('signs a person in, once', async () => {
      const maria = addPerson(h, { name: 'Maria' });
      const l = link('MARIA@example.org');
      expect(Object.keys(l)).toEqual(['url', 'secret', 'expiresAt']);
      expect(l.url).toBe(`http://${DECKS}:${cfg().port}/#/signin/${l.secret}`);
      const c = client(placeOf(h).url);
      const r = await c.fetch('/auth/link', {
        method: 'POST',
        json: { secret: l.secret, app: 'decks', keep: true },
      });
      expect(await r.json()).toEqual({ person: { id: maria.id, name: 'Maria' } });
      expect(r.headers.get('set-cookie')).toContain(`Max-Age=${91 * 86400}`);
      expect(await c.json<SessionRow[]>('/sessions')).toHaveLength(2);
      const again = await use(l.secret);
      expect([again.status, (await refusal(again)).code]).toEqual([404, 'link_ended']);
      expect(again.headers.get('set-cookie')).toBeNull();
    });

    it('two at once: one gets in', async () => {
      const { secret } = link('maria@example.org');
      const all = await Promise.all([use(secret), use(secret), use(secret)]);
      expect(all.map((r) => r.status).sort()).toEqual([200, 404, 404]);
    });

    it('not after ten minutes, not for someone suspended since, and not changed a little', async () => {
      const { id } = people.list().find((p) => p.name === 'Maria')!;
      const old = people.makeLink(id, Date.now() - SIGNIN_LINK_MS - 1);
      expect((await use(old.secret)).status).toBe(404);
      const { secret } = link('maria@example.org');
      expect((await use(`${secret}x`)).status).toBe(404);
      people.update(id, { state: 'suspended' });
      const no = run('maria@example.org');
      expect(no).toEqual({
        ok: false,
        text: 'Maria is suspended. An admin can let them in again in People.',
      });
      expect((await use(secret)).status).toBe(404);
      people.update(id, { state: 'active' });
      // suspending ended it for good
      expect((await use(secret)).status).toBe(404);
    });

    it('opens the apps the person has: one link each, and a wrong app does not use it up', async () => {
      addPerson(h, { name: 'Ben', booth: 'run' });
      addPerson(h, { name: 'Pia', decks: false, booth: 'prepare' });
      const { text } = run('ben@example.org');
      const urls = [...text.matchAll(/^(Decks|Booth): (\S+)$/gm)].map((m) => [m[1], new URL(m[2]!).hostname]);
      expect(urls).toEqual([
        ['Decks', DECKS],
        ['Booth', 'op.localhost'],
        // the same, for a hub without role hosts
        ['Decks', 'localhost'],
        ['Booth', 'localhost'],
      ]);
      expect(text).toContain('Each link works once, for ten minutes');
      expect(link('ben@example.org', '--app=booth').url).toContain('//op.localhost:');
      const pia = link('pia@example.org');
      expect(pia.url).toContain('//op.localhost:');
      const no = await use(pia.secret, 'decks');
      expect([no.status, (await refusal(no)).code]).toEqual([403, 'no_decks']);
      expect(no.headers.get('set-cookie')).toBeNull();
      expect((await use(pia.secret, 'booth')).status).toBe(200);
      expect(run('pia@example.org', '--app=decks')).toMatchObject({
        ok: false,
        text: 'Pia may not open Decks.',
      });
    });

    it('an address of ORDO_ADMIN_EMAILS is made an admin; its Google account is the same person later', async () => {
      const { secret } = link('Admin@Example.org', '--app=booth');
      const c = client(placeOf(h).url);
      expect((await c.fetch('/auth/link', { method: 'POST', json: { secret, app: 'booth' } })).status).toBe(
        200,
      );
      const [admin] = (await c.json<PersonRow[]>('/people')).filter((p) => p.admin);
      expect(admin).toMatchObject({ name: 'Admin', decks: true, booth: 'run', pinnedAdmin: true });
      google.person = { sub: 'sub-a', email: 'admin@example.org', name: 'Ada' };
      const b = new Browser(placeOf(h).url);
      const there = await b.api(DECKS, '/auth/google/start?app=decks');
      expect((await b.open(google.agree(there.location!))).location).toBe(`${b.origin(DECKS)}/`);
      expect(people.person(admin!.id)).toMatchObject({ name: 'Ada', admin: true });
      expect(people.list().filter((p) => p.admin)).toHaveLength(1);
      // and an account Google gives the same address later is someone else
      google.person = { sub: 'sub-b', email: 'admin@example.org', name: 'Not Ada' };
      const there2 = await b.api(DECKS, '/auth/google/start?app=decks');
      await b.open(google.agree(there2.location!));
      expect(people.list().filter((p) => p.admin)).toHaveLength(2);
    });

    it('refuses what it cannot do, plainly, and logs only that a link was made', () => {
      expect(run('nobody@example.org').text).toContain('Nobody here has the address nobody@example.org');
      expect(run('maria').text).toContain('is not an email address');
      for (const args of [
        [],
        ['a@example.org', 'b@example.org'],
        ['a@example.org', '--app=x'],
        ['a@example.org', '-x'],
      ])
        expect(run(...args).text).toContain('Usage');
      expect(
        signinCommand({ ...cfg(), accounts: { on: false, adminEmails: [] } }, ['a@example.org']).text,
      ).toContain('no accounts');
      expect(signinCommand({ ...cfg(), dataDir: tempDir() }, ['a@example.org']).text).toContain('no library');
      const l = link('maria@example.org');
      const rows = placeOf(h).db.prepare(`SELECT * FROM access_log ORDER BY id DESC`).all() as {
        what: string;
      }[];
      expect(rows[0]!.what).toBe('signin_link_made');
      expect(JSON.stringify(rows)).not.toContain(l.secret);
      expect(JSON.stringify(placeOf(h).db.prepare(`SELECT * FROM signin_links`).all())).not.toContain(
        l.secret,
      );
    });

    it('someone who tries secrets is stopped, and the booth PIN goes on working from there', async () => {
      for (let i = 0; i < 12; i++) await use(`wrong-secret-${i}`);
      const r = await use('wrong-secret');
      expect([r.status, r.headers.get('retry-after') !== null]).toEqual([429, true]);
      await login(placeOf(h).url, OPERATE_PIN);
    });
  });

describe('signin beside other databases', () => {
  it('never runs a migration, and does not open a library for a newer ordo', async () => {
    const dir = tempDir();
    const file = join(dir, 'ordo.db');
    const db = new Database(file);
    migrate(
      db,
      MIGRATIONS.filter((m) => m.version < 20),
    );
    const cfg = { accounts, dataDir: dir, domain: 'church.example.org', port: 8080 };
    expect(signinCommand(cfg, ['admin@example.org']).text).toContain('from an older version');
    expect(db.pragma('user_version', { simple: true })).toBe(19);
    migrate(db);
    const ok = signinCommand(cfg, ['admin@example.org']);
    expect(ok.text).toContain('https://decks.church.example.org/#/signin/');
    expect(ok.text).toContain('https://church.example.org/decks/#/signin/');
    db.prepare(`INSERT OR REPLACE INTO meta (key, value) VALUES (?, '99')`).run(NEEDS_FORMAT);
    expect(signinCommand(cfg, ['admin@example.org'])).toMatchObject({ ok: false });
    db.close();
  });
});
