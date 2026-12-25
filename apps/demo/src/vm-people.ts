/**
 * Who is signed in to the demo's hub (docs/design/34-accounts-and-access.md §8.1). Booth and Decks are one origin here, so
 * the VM host keeps a cookie jar for each, as a browser does for the two host names of a church's own hub: Booth starts as
 * the booth computer, Decks as Maria. A sample person signs in with a one-time link that only a shell in the machine can
 * make (`node main.js signin`), so the demo adds no way in to the hub.
 *
 * No DOM and no machine in here: the host gives a way to ask the hub, a way to run its command and a place to keep things.
 */
import { VM_BOOTH_NAME, VM_GUEST, VM_PEOPLE, type VmPerson } from './vm-config.ts';
import type { DemoApp } from './vm-wire.ts';

/** `booth`: signed in with the PIN; in Booth, as the booth computer. */
export type Who = 'booth' | VmPerson['id'];

export type HubAnswer = { status: number; json: Record<string, unknown> };
export type PeopleIo = {
  /** A request to the hub with this app's cookies. */
  ask(app: DemoApp, method: string, path: string, json?: unknown): Promise<HubAnswer>;
  /** `node main.js …` in the machine: what it printed. */
  command(args: string[]): Promise<string>;
  /** A person is being signed in, which takes the machine a moment. */
  onSignIn?(name: string): void;
  load(): string | null;
  save(state: string): void;
};

const SESSION = 'ordo_session';
const FIRST: Record<DemoApp, Who> = { booth: 'booth', decks: 'maria' };

type Jar = {
  cookies: Map<string, string>;
  who: Who;
  /** Signed out or locked by the visitor: stays so over a reload. */
  out: boolean;
  /** The sessions of the others who were here, so going back to one takes no new link. */
  kept: Map<Who, string>;
};
const empty = (app: DemoApp): Jar => ({ cookies: new Map(), who: FIRST[app], out: false, kept: new Map() });
const isWho = (v: unknown): v is Who => v === 'booth' || VM_PEOPLE.some((p) => p.id === v);

/** Who may be chosen in an app: everyone whose access opens it, and in Booth the booth computer itself. */
export function choicesFor(app: DemoApp): { id: Who; name: string; about: string }[] {
  const people = VM_PEOPLE.filter((p) => (app === 'decks' ? p.decks : p.booth !== 'none'));
  return [
    ...(app === 'booth'
      ? [{ id: 'booth' as const, name: 'The booth computer', about: `Opens with the PIN, ${VM_GUEST.pin}` }]
      : []),
    ...people.map(({ id, name, about }) => ({ id, name, about })),
  ];
}

export class DemoPeople {
  private readonly jars: Record<DemoApp, Jar> = { booth: empty('booth'), decks: empty('decks') };
  private readonly entering: Partial<Record<DemoApp, Promise<void>>> = {};
  private readonly io: PeopleIo;

  /** `fresh`: a machine as it was built knows none of the kept sessions. */
  constructor(io: PeopleIo, fresh: boolean) {
    this.io = io;
    if (!fresh) this.read();
  }

  private read(): void {
    try {
      const saved = JSON.parse(this.io.load() ?? '{}') as Partial<
        Record<
          DemoApp,
          { cookies?: [string, string][]; who?: unknown; out?: boolean; kept?: [Who, string][] }
        >
      >;
      for (const app of ['booth', 'decks'] as const) {
        const s = saved[app];
        if (!s || !isWho(s.who)) continue;
        this.jars[app] = {
          cookies: new Map(s.cookies),
          who: s.who,
          out: s.out === true,
          kept: new Map(s.kept),
        };
      }
    } catch {
      /* nothing readable kept: everyone signs in again */
    }
  }
  private write(): void {
    const plain = (j: Jar) => ({ cookies: [...j.cookies], who: j.who, out: j.out, kept: [...j.kept] });
    this.io.save(JSON.stringify({ booth: plain(this.jars.booth), decks: plain(this.jars.decks) }));
  }

  cookieHeader(app: DemoApp): string {
    return [...this.jars[app].cookies].map(([k, v]) => `${k}=${v}`).join('; ');
  }

  /** The `Set-Cookie` lines of an answer go into this app's jar. */
  takeCookies(app: DemoApp, headers: readonly (readonly [string, string])[], now = Date.now()): void {
    const { cookies } = this.jars[app];
    let changed = false;
    for (const [k, v] of headers) {
      if (k.toLowerCase() !== 'set-cookie') continue;
      const [pair = '', ...attrs] = v.split(';');
      const eq = pair.indexOf('=');
      if (eq <= 0) continue;
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      const gone = attrs.some((a) => {
        const at = a.indexOf('=');
        const key = (at < 0 ? a : a.slice(0, at)).trim().toLowerCase();
        const val = at < 0 ? '' : a.slice(at + 1).trim();
        return (key === 'max-age' && Number(val) <= 0) || (key === 'expires' && Date.parse(val) < now);
      });
      if (gone || value === '') cookies.delete(name);
      else cookies.set(name, value);
      changed = true;
    }
    if (changed) this.write();
  }

  /** What a visitor did in the page itself: signed out or locked, or typed a PIN or opened a link. */
  noticed(app: DemoApp, method: string, path: string, status: number): void {
    if (method !== 'POST' || status >= 300) return;
    const at = /^\/api\/v1\/auth\/(\w+)/.exec(path)?.[1];
    if (at === 'logout') this.jars[app].out = true;
    else if (at === 'pin' || at === 'booth' || at === 'link') {
      this.jars[app].out = false;
      if (at !== 'link') this.jars[app].who = 'booth';
    } else return;
    this.write();
  }

  who(app: DemoApp): { who: Who; out: boolean } {
    const { who, out } = this.jars[app];
    return { who, out };
  }

  /** Signs an app in as whoever it was, or starts as, unless the visitor signed out. Once for each load of the page. */
  ready(app: DemoApp): Promise<void> {
    const p = (this.entering[app] ??= this.enter(app));
    // A sign-in that failed is tried again by the next request.
    p.catch(() => {
      if (this.entering[app] === p) delete this.entering[app];
    });
    return p;
  }
  private async enter(app: DemoApp): Promise<void> {
    if (this.jars[app].out) return;
    if (await this.signedIn(app)) return;
    await this.signIn(app, this.jars[app].who);
  }
  private async signedIn(app: DemoApp): Promise<boolean> {
    if (!this.jars[app].cookies.has(SESSION)) return false;
    const { status, json } = await this.io.ask(app, 'GET', 'auth/me');
    return status === 200 && (!!json.role || !!json.person);
  }

  /** The visitor becomes someone else in this app. */
  async become(app: DemoApp, who: Who): Promise<void> {
    if (!choicesFor(app).some((c) => c.id === who)) throw new Error('Nobody of that name is in the demo');
    await this.ready(app).catch(() => undefined);
    const jar = this.jars[app];
    if (jar.who === who && !jar.out && (await this.signedIn(app))) return;
    const before = { who: jar.who, out: jar.out, session: jar.cookies.get(SESSION) };
    if (before.session && !before.out && before.who !== who) jar.kept.set(before.who, before.session);
    const kept = jar.kept.get(who);
    jar.kept.delete(who);
    if (kept) jar.cookies.set(SESSION, kept);
    else jar.cookies.delete(SESSION);
    try {
      if (!(await this.signedIn(app))) await this.signIn(app, who);
    } catch (e) {
      // Stay who they were.
      if (before.session) jar.cookies.set(SESSION, before.session);
      else jar.cookies.delete(SESSION);
      throw e;
    }
    jar.who = who;
    jar.out = false;
    this.write();
  }

  private async signIn(app: DemoApp, who: Who): Promise<void> {
    // A session that ended is no use, and signing in must not be taken for the one before going on.
    this.jars[app].cookies.delete(SESSION);
    if (who === 'booth') return this.openBooth(app);
    const p = VM_PEOPLE.find((x) => x.id === who)!;
    this.io.onSignIn?.(p.name);
    const made = await this.io.command(['signin', p.email, `--app=${app}`, '--json']);
    const { secret } = JSON.parse(made) as { secret: string };
    const r = await this.io.ask(app, 'POST', 'auth/link', { secret, app, keep: true });
    if (r.status >= 300) throw new Error(`signing in to the demo hub as ${p.name}: HTTP ${r.status}`);
  }

  /** The PIN, and "This is the booth computer" the first time. */
  private async openBooth(app: DemoApp): Promise<void> {
    const s = await this.io.ask(app, 'POST', 'auth/pin', { pin: VM_GUEST.pin, remember: true });
    if (s.status !== 200) throw new Error(`signing in to the demo hub: HTTP ${s.status}`);
    if (app !== 'booth') return;
    const me = await this.io.ask(app, 'GET', 'auth/me');
    if (!me.json.accounts || me.json.boothComputer) return;
    const b = await this.io.ask(app, 'POST', 'booth-computers', { name: VM_BOOTH_NAME });
    if (b.status >= 300) throw new Error(`setting up the demo's booth computer: HTTP ${b.status}`);
  }
}
