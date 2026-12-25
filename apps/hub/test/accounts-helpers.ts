/**
 * Shared by the accounts tests (design/33): a hub with accounts and without Google, in one process or two, and people on
 * it. A person here is a row and a session, as if they had signed in; signing in itself has its own tests.
 */
import { newId } from '@ordo/domain';
import { HEADER_APP, type BoothLevel, type OrdoApp, type SessionCap } from '@ordo/protocol';
import { Auth } from '../src/auth.ts';
import type { AccountsConfig, HubConfig } from '../src/config.ts';
import type { DB } from '../src/db.ts';
import { type Client, client, login, OPERATE_PIN, startHub, type TestHub } from './helpers.ts';
import { type TwoProcesses, twoProcesses } from './phones-helpers.ts';

export const ACCOUNTS_ON: AccountsConfig = { on: true, adminEmails: [] };

export const accountsHub = (o: Partial<HubConfig> = {}): Promise<TestHub> =>
  startHub({ accounts: ACCOUNTS_ON, ...o });
export const accountsTwoProcesses = (o: Partial<HubConfig> = {}): Promise<TwoProcesses> =>
  twoProcesses(0, { accounts: ACCOUNTS_ON, ...o });

export type PersonClient = Client & { id: string; name: string };

/** Where people live: the process that has the library, and the address clients talk to. */
export type Place = { db: DB; auth: Auth; url: string };
export const placeOf = (h: TestHub | TwoProcesses): Place =>
  'base' in h
    ? { db: h.lib.db, auth: new Auth(h.lib.db, h.lib.lib, h.lib.log, { accounts: true }), url: h.base }
    : { db: h.db, auth: h.auth, url: h.url };

/** Someone signed in, in one app (`app`: what their requests say). Without options: Decks only, no teams. */
export function addPerson(
  h: TestHub | TwoProcesses,
  o: {
    name?: string;
    decks?: boolean;
    booth?: BoothLevel;
    admin?: boolean;
    teams?: string[];
    app?: OrdoApp;
    cap?: SessionCap;
  } = {},
): PersonClient {
  const { db } = placeOf(h);
  const id = newId();
  const name = o.name ?? 'Maria';
  db.prepare(
    `INSERT INTO users (id, name, email, decks, booth, admin, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    name,
    `${name.toLowerCase()}@example.org`,
    o.decks === false ? 0 : 1,
    o.booth ?? 'none',
    o.admin ? 1 : 0,
    Date.now(),
  );
  for (const t of o.teams ?? [])
    db.prepare(`INSERT INTO team_members (team_id, user_id) VALUES (?, ?)`).run(t, id);
  return Object.assign(signIn(h, id, o.app ?? 'decks', o.cap), { id, name });
}

/** One more session of a person: another device, or the other app. */
export function signIn(
  h: TestHub | TwoProcesses,
  id: string,
  app: OrdoApp,
  cap: SessionCap = 'full',
): Client {
  const { auth, url } = placeOf(h);
  const { token } = auth.createPersonSession(id, { app, cap, keep: true, device: 'test' });
  return client(url, `ordo_session=${token}`, { [HEADER_APP]: app });
}

export function addTeam(h: TestHub | TwoProcesses, name = 'Youth'): string {
  const id = newId();
  placeOf(h)
    .db.prepare(`INSERT INTO teams (id, name, created_at) VALUES (?, ?, ?)`)
    .run(id, name, Date.now());
  return id;
}

/** A PIN session whose requests say which app they are from. */
export async function pinIn(h: TestHub | TwoProcesses, app: OrdoApp, pin = OPERATE_PIN): Promise<Client> {
  const { url } = placeOf(h);
  const c = await login(url, pin);
  return client(url, c.cookie, { [HEADER_APP]: app });
}
