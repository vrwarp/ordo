/**
 * `node main.js signin <address>` (design/34 §8.1): a one-time sign-in link, made in a shell on the hub's own computer. It is
 * for the day Google, or the only admin's account, does not work, and how the demo chooses a person. It cannot be asked for
 * over the network.
 *
 * The hub goes on running: this opens the same database for one short write, waits its turn, and changes nothing about it
 * (no migrations, no new file).
 */
import { join } from 'node:path';
import type { OrdoApp } from '@ordo/protocol';
import Database from 'better-sqlite3';
import { logAccess } from './accesslog.ts';
import type { HubConfig } from './config.ts';
import { type DB, refuseNewerDb } from './db.ts';
import { appPage } from './google.ts';
import { BY_SETTING, People } from './people.ts';

export const SIGNIN_USAGE = `  node main.js signin <address>
                               make a one-time link that signs this person in (the hub can be running)
                               add --app=decks or --app=booth for one app, --json for programs`;

/** The newest migration of the people's tables. */
const PEOPLE_VERSION = 21;

export function signinCommand(
  cfg: Pick<HubConfig, 'accounts' | 'dataDir' | 'domain' | 'port'>,
  args: string[],
  now = Date.now(),
): { ok: boolean; text: string } {
  const no = (text: string) => ({ ok: false, text });
  const flags = args.filter((a) => a.startsWith('--'));
  const [address, ...more] = args.filter((a) => !a.startsWith('--'));
  const only = flags.find((f) => f.startsWith('--app='))?.slice(6);
  const known = flags.every((f) => f === '--json' || f === '--app=decks' || f === '--app=booth');
  if (!address || more.length || !known) return no(`Usage:\n\n${SIGNIN_USAGE}`);
  if (!address.includes('@')) return no(`${address} is not an email address, such as name@example.org.`);
  if (!cfg.accounts.on)
    return no(
      'This hub has no accounts, only PINs. Accounts require ORDO_GOOGLE_CLIENT_ID and ORDO_GOOGLE_CLIENT_SECRET.',
    );
  let db: DB;
  try {
    db = new Database(join(cfg.dataDir, 'ordo.db'), { fileMustExist: true });
  } catch {
    return no(`There is no library in ${cfg.dataDir}. Start the hub once first, or set ORDO_DATA.`);
  }
  try {
    db.pragma('busy_timeout = 5000');
    refuseNewerDb(db);
    if ((db.pragma('user_version', { simple: true }) as number) < PEOPLE_VERSION)
      return no('This library is from an older version. Start the hub once first.');
    const people = new People(db, cfg.accounts);
    const { person, access, changed } = people.forLink(address, now);
    if (changed) logAccess(db, { what: 'person', about: `${person.name}: ${BY_SETTING}` });
    const apps: OrdoApp[] = [
      ...(access.decks ? (['decks'] as const) : []),
      ...(access.booth === 'none' ? [] : (['booth'] as const)),
    ].filter((a) => !only || a === only);
    if (!apps.length) return no(`${person.name} may not open ${only === 'booth' ? 'Booth' : 'Decks'}.`);
    const json = flags.includes('--json');
    const links = apps.slice(0, json ? 1 : 2).map((app) => {
      const { secret, expiresAt } = people.makeLink(person.id, now);
      const hash = `#/signin/${secret}`;
      // A shell does not know whether the role hosts are set up: the same link, on the bare domain.
      const bare = `${appPage(cfg, app, `${cfg.domain}:${cfg.port}`)}${hash}`;
      return { app, url: `${appPage(cfg, app)}${hash}`, bare, secret, expiresAt };
    });
    logAccess(db, { what: 'signin_link_made', about: `for ${person.name}, on the hub's computer` });
    if (json) {
      const { url, secret, expiresAt } = links[0]!;
      return {
        ok: true,
        text: JSON.stringify({ url, secret, expiresAt: new Date(expiresAt).toISOString() }),
      };
    }
    return {
      ok: true,
      text: [
        `Sign-in for ${person.name}. Open the link on the device to sign in.`,
        '',
        ...links.map((l) => `${l.app === 'booth' ? 'Booth' : 'Decks'}: ${l.url}`),
        '',
        'Without the host names op. and decks., the same links are:',
        ...links.map((l) => `${l.app === 'booth' ? 'Booth' : 'Decks'}: ${l.bare}`),
        '',
        `${links.length > 1 ? 'Each link works' : 'It works'} once, for ten minutes. Whoever opens it is signed in as ${person.name}.`,
      ].join('\n'),
    };
  } catch (e) {
    return no((e as Error).message);
  } finally {
    db.close();
  }
}
