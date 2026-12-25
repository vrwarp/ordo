/**
 * The demo's sample people (design/33 §8.1; apps/demo/src/vm-people.ts) against the real hub: Booth starts as the booth
 * computer and Decks as Maria, each with cookies of its own, a visitor can be someone else and go back, and what they did
 * holds over a reload. The machine's shell is played by calling the hub's `signin` command here.
 */
import { afterEach, beforeEach, expect, it } from 'vitest';
import { VM_BOOTH_NAME, VM_GUEST, VM_PEOPLE } from '../../demo/src/vm-config.ts';
import { choicesFor, DemoPeople } from '../../demo/src/vm-people.ts';
import type { DemoApp } from '../../demo/src/vm-wire.ts';
import { signinCommand } from '../src/signin.ts';
import { accountsHub, addPerson } from './accounts-helpers.ts';
import type { TestHub } from './helpers.ts';

let hub: TestHub;
let kept: string | null;
let commands: string[][];
let slowed: string[];

/** The host's part, as in vm-host.ts: cookies go into the jar of the app that asked. */
function visitor(fresh = false) {
  const people: DemoPeople = new DemoPeople(
    {
      ask,
      command: async (args) => {
        commands.push(args);
        const r = signinCommand(hub.cfg, args.slice(1));
        if (!r.ok) throw new Error(r.text);
        return r.text;
      },
      onSignIn: (name) => slowed.push(name),
      load: () => kept,
      save: (s) => {
        kept = s;
      },
    },
    fresh,
  );
  async function ask(app: DemoApp, method: string, path: string, json?: unknown) {
    const r = await fetch(`${hub.url}/api/v1/${path}`, {
      method,
      headers: {
        'x-ordo': '1',
        'x-ordo-app': app,
        cookie: people.cookieHeader(app),
        ...(json === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: json === undefined ? undefined : JSON.stringify(json),
    });
    people.takeCookies(
      app,
      r.headers.getSetCookie().map((c): [string, string] => ['set-cookie', c]),
    );
    people.noticed(app, method, `/api/v1/${path}`, r.status);
    const text = await r.text();
    return { status: r.status, json: (text ? JSON.parse(text) : {}) as Record<string, unknown> };
  }
  const me = async (app: DemoApp) => (await ask(app, 'GET', 'auth/me')).json;
  const name = async (app: DemoApp) => ((await me(app)).person as { name: string } | undefined)?.name;
  return { people, ask, me, name };
}

beforeEach(async () => {
  kept = null;
  commands = [];
  slowed = [];
  hub = await accountsHub({ devPin: VM_GUEST.pin });
  await hub.auth.setPins(VM_GUEST.pin, '018642');
  for (const p of VM_PEOPLE) addPerson(hub, { name: p.name, decks: p.decks, booth: p.booth, admin: p.admin });
});
afterEach(() => hub.cleanup());

it('starts Booth as the booth computer and Decks as Maria', async () => {
  const v = visitor(true);
  await v.people.ready('booth');
  await v.people.ready('decks');
  const booth = await v.me('booth');
  expect(booth.role).toBe('operate');
  expect(booth.person).toBeUndefined();
  expect((booth.boothComputer as { name: string }).name).toBe(VM_BOOTH_NAME);
  const decks = await v.me('decks');
  expect((decks.person as { name: string }).name).toBe('Maria');
  expect(decks.boothComputer).toBeUndefined();
  expect(commands).toEqual([['signin', 'maria@example.org', '--app=decks', '--json']]);
  expect(slowed).toEqual(['Maria']);
});

it('keeps who it was over a reload, with no new link', async () => {
  await visitor(true).people.ready('decks');
  const again = visitor();
  await again.people.ready('decks');
  expect(await again.name('decks')).toBe('Maria');
  expect(commands).toHaveLength(1);
  // A machine as it was built knows none of those sessions.
  await visitor(true).people.ready('decks');
  expect(commands).toHaveLength(2);
});

it('lets a visitor be someone else, and go back at once', async () => {
  const v = visitor(true);
  await v.people.ready('decks');
  await v.people.become('decks', 'ben');
  expect(await v.name('decks')).toBe('Ben');
  await v.people.become('decks', 'maria');
  expect(await v.name('decks')).toBe('Maria');
  await v.people.become('decks', 'ben');
  expect(await v.name('decks')).toBe('Ben');
  expect(commands).toHaveLength(2);
  // Booth goes on as it was.
  await v.people.ready('booth');
  await v.people.become('booth', 'ruth');
  expect(await v.name('booth')).toBe('Ruth');
  await v.people.become('booth', 'booth');
  expect((await v.me('booth')).role).toBe('operate');
  expect(await v.name('booth')).toBeUndefined();
  expect(hub.db.prepare(`SELECT COUNT(*) AS n FROM booth_computers`).get()).toEqual({ n: 1 });
});

it('stays signed out and locked over a reload, until somebody is chosen', async () => {
  const v = visitor(true);
  await v.people.ready('decks');
  await v.people.ready('booth');
  await v.ask('decks', 'POST', 'auth/logout');
  await v.ask('booth', 'POST', 'auth/logout');
  const again = visitor();
  await again.people.ready('decks');
  await again.people.ready('booth');
  expect((await again.me('decks')).person).toBeUndefined();
  const locked = await again.me('booth');
  expect(locked.role ?? null).toBeNull();
  expect((locked.boothComputer as { name: string }).name).toBe(VM_BOOTH_NAME);
  await again.people.become('decks', 'maria');
  expect(await again.name('decks')).toBe('Maria');
  // The PIN on the page opens the booth computer again.
  await again.ask('booth', 'POST', 'auth/pin', { pin: VM_GUEST.pin });
  expect(again.people.who('booth')).toEqual({ who: 'booth', out: false });
});

it('signs in again when a session ended', async () => {
  const v = visitor(true);
  await v.people.ready('decks');
  hub.db.prepare(`DELETE FROM user_sessions`).run();
  const again = visitor();
  await again.people.ready('decks');
  expect(await again.name('decks')).toBe('Maria');
});

it('offers in each app only who may open it, and stays who it was when a sign-in fails', async () => {
  expect(choicesFor('decks').map((c) => c.id)).toEqual(['maria', 'ben', 'ruth']);
  expect(choicesFor('booth').map((c) => c.id)).toEqual(['booth', 'ben', 'ruth']);
  const v = visitor(true);
  await v.people.ready('decks');
  await expect(v.people.become('booth', 'maria')).rejects.toThrow();
  hub.db.prepare(`UPDATE users SET state = 'suspended' WHERE name = 'Ben'`).run();
  await expect(v.people.become('decks', 'ben')).rejects.toThrow(/suspended/);
  expect(await v.name('decks')).toBe('Maria');
  expect(v.people.who('decks')).toEqual({ who: 'maria', out: false });
});
