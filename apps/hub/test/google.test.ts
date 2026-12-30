/**
 * Signing in with Google (design/34 §3.1, §3.2) against a pretend Google: the way there and back, every refusal and
 * failure ending on a page of the app, and who gets in. The unhappy ways first.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AuthMeRes, PersonRow, SessionRow, ShareTargetRes } from '@ordo/protocol';
import { GoogleSignin, readFlow, SigninFailure, writeFlow } from '../src/google.ts';
import { redactUrl } from '../src/log.ts';
import { People } from '../src/people.ts';
import { addPerson, addTeam, pinIn, placeOf, signIn as signInAgain } from './accounts-helpers.ts';
import { Browser, type Page } from './browser-helpers.ts';
import { type Client, sleep, startHub, type TestHub } from './helpers.ts';
import { refusal, type TwoProcesses, twoProcesses } from './phones-helpers.ts';
import { PretendGoogle, startPretendGoogle } from './pretend-google.ts';
import { sha256 } from '../src/secrets.ts';

const OP = 'op.localhost';
const DECKS = 'decks.localhost';
const START = '/auth/google/start';

/** From the button to coming back, as far as it goes. */
async function signIn(b: Browser, g: PretendGoogle, app: 'decks' | 'booth' = 'decks', q = ''): Promise<Page> {
  const there = await b.api(app === 'decks' ? DECKS : OP, `${START}?app=${app}${q}`);
  expect(there.status).toBe(302);
  return b.open(g.agree(there.location!));
}
const log = (h: TestHub | TwoProcesses) =>
  placeOf(h).db.prepare(`SELECT who_name AS who, what, about, ip FROM access_log ORDER BY id DESC`).all() as {
    who: string | null;
    what: string;
    about: string;
    ip: string;
  }[];

for (const mode of ['one process', 'two processes'] as const)
  describe(`sign-in with Google: ${mode}`, () => {
    const google = new PretendGoogle();
    let h: TestHub | TwoProcesses;
    let b: Browser;
    let people: People;
    beforeAll(async () => {
      const cfg = {
        accounts: google.accounts(['Admin.One+church@gmail.com']),
        fetch: google.fetch,
        logLevel: 'trace',
      };
      h = mode === 'one process' ? await startHub(cfg) : await twoProcesses(0, cfg);
      people = new People(placeOf(h).db, cfg.accounts);
    });
    afterAll(async () => ('base' in h ? h.close() : h.cleanup()));
    beforeEach(() => {
      b = new Browser(placeOf(h).url);
      google.person = { sub: 'sub-maria', email: 'maria@example.org', name: 'Maria' };
    });
    afterEach(() => {
      Object.assign(google, { denies: false, claims: {}, trouble: {} });
    });
    const nobodyIsIn = async (host = DECKS) => {
      expect((await b.api(host, '/sessions')).status).toBe(401);
      expect(b.cookies(host).has('ordo_session')).toBe(false);
    };

    it('someone nobody invited is told their exact address, and it is logged', async () => {
      google.person = { sub: 'sub-x', email: 'Some.One+x@example.org', name: 'X' };
      const back = await signIn(b, google);
      expect(back.status).toBe(302);
      expect(back.location).toBe(
        `${b.origin(DECKS)}/#/signin-error/refused/${encodeURIComponent('Some.One+x@example.org')}`,
      );
      await nobodyIsIn();
      expect(log(h)[0]).toMatchObject({
        who: null,
        what: 'refused',
        about: 'Some.One+x@example.org: refused',
        ip: '127.0.0.1',
      });
      expect(people.list().some((p) => p.name === 'X')).toBe(false);
    });

    it('asks Google for no more than who it is, with state, nonce and PKCE, and always which account', async () => {
      const there = await b.api(DECKS, `${START}?app=decks&keep=1`);
      const u = new URL(there.location!);
      const q = Object.fromEntries(u.searchParams);
      expect(q).toMatchObject({
        client_id: google.clientId,
        redirect_uri: `${b.origin(DECKS)}/api/v1/auth/google/callback`,
        response_type: 'code',
        scope: 'openid email profile',
        code_challenge_method: 'S256',
        prompt: 'select_account',
      });
      const c = b.cookies(DECKS).get('ordo_google')!;
      expect(c.attrs).toMatch(/Path=\/api\/v1\/auth; HttpOnly; SameSite=Lax/);
      expect(c.attrs).toContain('Max-Age=600');
      const flow = readFlow(c.value)!;
      expect(flow.state).toBe(q.state);
      expect(flow.nonce).toBe(q.nonce);
      expect(there.location).not.toContain(flow.verifier);
      expect(there.headers['cache-control']).toBe('no-store');
    });

    it.each([
      ['a wrong state', (u: URL) => u.searchParams.set('state', 'x'.repeat(43))],
      ['no state', (u: URL) => u.searchParams.delete('state')],
      ['two states', (u: URL) => u.searchParams.append('state', 'y')],
    ])('%s: start again', async (_n, change) => {
      const there = await b.api(DECKS, `${START}?app=decks`);
      const u = new URL(google.agree(there.location!));
      change(u);
      const n = google.asked.length;
      expect((await b.open(u.href)).fragment).toBe('signin-error/expired');
      // Google is not asked about a code that is nobody's here
      expect(google.asked).toHaveLength(n);
      await nobodyIsIn();
    });

    it('without the cookie, with one that ran out, or with nonsense in it: start again', async () => {
      const there = await b.api(DECKS, `${START}?app=decks`);
      const back = google.agree(there.location!);
      const flow = readFlow(b.cookies(DECKS).get('ordo_google')!.value)!;
      const late = writeFlow({ ...flow, at: Date.now() - 11 * 60_000 });
      const ahead = writeFlow({ ...flow, at: Date.now() + 60 * 60_000 });
      const more = Buffer.from(JSON.stringify({ ...flow, admin: true })).toString('base64url');
      for (const cookie of ['', 'ordo_google=xx', ...[late, ahead, more].map((v) => `ordo_google=${v}`)]) {
        const p = await b.open(back, { cookie });
        expect(p.fragment, cookie.slice(0, 20)).toBe('signin-error/expired');
        expect(p.location).toContain(b.origin(DECKS));
      }
    });

    it('a code used a second time opens nothing, also with its cookie kept', async () => {
      people.invite(
        { kind: 'address', email: 'maria@example.org', decks: true, booth: 'none', admin: false, teams: [] },
        undefined,
      );
      const there = await b.api(DECKS, `${START}?app=decks`);
      const back = google.agree(there.location!);
      const kept = b.cookies(DECKS).get('ordo_google')!.value;
      expect((await b.open(back)).location).toBe(`${b.origin(DECKS)}/`);
      expect(b.cookies(DECKS).has('ordo_google')).toBe(false);
      const thief = new Browser(placeOf(h).url);
      expect((await thief.open(back, { cookie: `ordo_google=${kept}` })).fragment).toBe(
        'signin-error/expired',
      );
      expect(thief.cookies(DECKS).has('ordo_session')).toBe(false);
      // the page opened twice, by whoever is in already: no error, they are in
      expect((await b.open(back)).location).toBe(`${b.origin(DECKS)}/`);
    });

    it.each([
      ['another nonce', { nonce: 'n'.repeat(43) }, 'failed'],
      ['no nonce', { nonce: undefined }, 'failed'],
      ['another audience', { aud: 'someone-else' }, 'failed'],
      [
        'ours among others, made for another',
        { aud: ['pretend-client.apps.example.org', 'x'], azp: 'x' },
        'failed',
      ],
      ['another issuer', { iss: 'https://accounts.example.org' }, 'failed'],
      ['no address', { email: undefined }, 'failed'],
      ['no id', { sub: undefined }, 'failed'],
      ['over since an hour', { exp: Date.now() / 1000 - 3600, iat: Date.now() / 1000 - 7200 }, 'clock'],
      ['made in an hour', { iat: Date.now() / 1000 + 3600 }, 'clock'],
      [
        'an address not verified',
        { email_verified: false },
        `unverified/${encodeURIComponent('maria@example.org')}`,
      ],
      [
        'an address that says it is, as text',
        { email_verified: 'true' },
        `unverified/${encodeURIComponent('maria@example.org')}`,
      ],
    ])('a token with %s is not taken', async (_n, claims, code) => {
      google.claims = claims;
      expect((await signIn(b, google)).fragment).toBe(`signin-error/${code}`);
      await nobodyIsIn();
    });

    it('takes the other issuer Google documents, and a clock a few minutes wrong', async () => {
      google.person = { sub: 'sub-admin', email: 'adminone@googlemail.com', name: 'Ada' };
      google.claims = {
        iss: 'accounts.google.com',
        exp: Date.now() / 1000 - 200,
        iat: Date.now() / 1000 - 3800,
      };
      expect((await signIn(b, google)).location).toBe(`${b.origin(DECKS)}/`);
      google.claims = { iat: Date.now() / 1000 + 200 };
      expect((await signIn(b, google)).location).toBe(`${b.origin(DECKS)}/`);
    });

    it('"Cancel" at Google, Google down, and answers that make no sense', async () => {
      google.denies = true;
      expect((await signIn(b, google)).fragment).toBe('signin-error/cancelled');
      google.denies = false;
      google.trouble = { down: true };
      expect((await signIn(b, google)).fragment).toBe('signin-error/google_down');
      for (const [status, body, code] of [
        [503, 'Service Unavailable', 'google_down'],
        [429, '{}', 'google_down'],
        [200, '<html>hello</html>', 'failed'],
        [200, 'null', 'failed'],
        [200, '{"id_token":7}', 'failed'],
        [200, '{"id_token":"a.b.c"}', 'failed'],
        [200, '{"id_token":""}', 'failed'],
        [302, '', 'failed'],
        [400, '{"error":"redirect_uri_mismatch"}', 'google_setup'],
        [401, '{"error":"invalid_client"}', 'google_setup'],
        [400, '{"error":"invalid_grant"}', 'expired'],
      ] as const) {
        google.trouble = { answer: { status, body } };
        expect((await signIn(b, google)).fragment, `${status} ${body}`).toBe(`signin-error/${code}`);
      }
      await nobodyIsIn();
    });

    it('starts at the app’s own host name from any name but the bare domain, and never goes round for ever', async () => {
      for (const host of ['hub.localhost', '127.0.0.1', DECKS]) {
        const first = await b.api(host, `${START}?app=booth&keep=1&cap=light`);
        expect(first.location).toBe(
          `${b.origin(OP)}/api/v1/auth/google/start?app=booth&keep=1&cap=light&hop=1`,
        );
        expect(b.cookies(host).has('ordo_google'), host).toBe(false);
      }
      const second = await b.api(OP, `${START}?app=booth&keep=1&cap=light&hop=1`);
      expect(new URL(second.location!).searchParams.get('redirect_uri')).toBe(
        `${b.origin(OP)}/api/v1/auth/google/callback`,
      );
      // a proxy that hides the host name
      expect((await b.api('127.0.0.1', `${START}?app=booth&hop=1`)).fragment).toBe('signin-error/failed');
    });

    describe('on the bare domain, for a hub without role hosts', () => {
      const BARE = 'localhost';
      const callback = () => `${b.origin(BARE)}/api/v1/auth/google/callback`;
      const page = { decks: '/decks/', booth: '/' } as const;
      const ada = { sub: 'sub-admin', email: 'adminone@gmail.com', name: 'Ada' };
      beforeEach(() => {
        // Google knows no other address
        google.returnAddresses = [callback()];
      });
      afterEach(() => {
        delete google.returnAddresses;
      });

      it.each(['decks', 'booth'] as const)('%s: there and back without leaving it', async (app) => {
        google.person = ada;
        const there = await b.api(BARE, `${START}?app=${app}&keep=1`);
        expect(new URL(there.location!).searchParams.get('redirect_uri')).toBe(callback());
        const back = google.agree(there.location!);
        expect((await b.open(back)).location).toBe(`${b.origin(BARE)}${page[app]}`);
        expect(google.asked.at(-1)!.get('redirect_uri')).toBe(callback());
        // one session, for both apps
        expect((await b.api(BARE, '/auth/me')).json<AuthMeRes>().person?.name).toBe('Ada');
        expect(b.cookies(OP).size + b.cookies(DECKS).size).toBe(0);
        // opened a second time, its cookie gone: still the page of the same app
        expect((await b.open(back)).location).toBe(`${b.origin(BARE)}${page[app]}`);
        expect((await new Browser(placeOf(h).url).open(back)).location).toBe(
          `${b.origin(BARE)}${page[app]}#/signin-error/expired`,
        );
      });

      it('a refusal ends on the page of the app', async () => {
        google.person = { sub: 'sub-bare', email: 'bare@example.org', name: 'X' };
        const there = await b.api(BARE, `${START}?app=decks`);
        expect((await b.open(google.agree(there.location!))).location).toBe(
          `${b.origin(BARE)}/decks/#/signin-error/refused/${encodeURIComponent('bare@example.org')}`,
        );
        await nobodyIsIn(BARE);
      });

      it('an invitation made there opens and is joined there', async () => {
        google.person = ada;
        await b.open(google.agree((await b.api(BARE, `${START}?app=booth`)).location!));
        const invite = { kind: 'link', decks: true, booth: 'none', admin: false, teams: [] };
        const { url } = (await b.api(BARE, '/invitations', { json: invite })).json<{ url: string }>();
        expect(url.startsWith(`${b.origin(BARE)}/decks/#/join/`)).toBe(true);
        google.person = { sub: `sub-nan-${mode}`, email: 'nan@example.org', name: 'Nan' };
        const nan = new Browser(placeOf(h).url);
        const secret = url.split('/').at(-1);
        const start = await nan.api(BARE, START, { json: { app: 'decks', keep: true, secret } });
        const p = await nan.open(google.agree(start.json<{ url: string }>().url));
        expect(p.location).toBe(`${b.origin(BARE)}/decks/#/join-as`);
        expect((await nan.api(BARE, '/auth/join', { method: 'POST' })).status).toBe(200);
        expect((await nan.api(BARE, '/auth/me')).json<AuthMeRes>().person?.name).toBe('Nan');
      });
    });

    it('coming back at another host name opens nothing there', async () => {
      google.person = { sub: 'sub-admin', email: 'adminone@gmail.com', name: 'Ada' };
      const there = await b.api(DECKS, `${START}?app=decks`);
      const back = new URL(google.agree(there.location!));
      const cookie = `ordo_google=${b.cookies(DECKS).get('ordo_google')!.value}`;
      back.hostname = OP;
      const p = await b.open(back.href, { cookie });
      expect(p.fragment).toBe('signin-error/expired');
      expect(b.cookies(OP).has('ordo_session')).toBe(false);
    });

    it('a HEAD of either address starts and uses up nothing', async () => {
      const there = await b.api(DECKS, `${START}?app=decks`);
      const back = google.agree(there.location!);
      const n = google.asked.length;
      expect((await b.open(back, { method: 'HEAD' })).status).toBe(204);
      expect(
        (await b.api(DECKS, `${START}?app=decks`, { method: 'HEAD' })).headers['set-cookie'],
      ).toBeUndefined();
      expect(google.asked).toHaveLength(n);
      expect(b.cookies(DECKS).has('ordo_google')).toBe(true);
    });

    it('an address of ORDO_ADMIN_EMAILS is an admin with everything, and again after someone took it away', async () => {
      google.person = { sub: 'sub-admin', email: 'admin.one@gmail.com', name: 'Ada' };
      expect((await signIn(b, google, 'booth', '&keep=1')).location).toBe(`${b.origin(OP)}/`);
      const ada = people.list().find((p) => p.email === 'admin.one@gmail.com')!;
      expect(ada).toMatchObject({ name: 'Ada', decks: true, booth: 'run', admin: true, pinnedAdmin: true });
      // nobody invited her
      expect(
        log(h)
          .filter((r) => r.who === 'Ada')
          .at(-1),
      ).toMatchObject({ what: 'first_sign_in' });
      const c = b.cookies(OP).get('ordo_session')!;
      expect(c.attrs).toContain(`Max-Age=${91 * 86400}`);
      expect(c.attrs).toMatch(/Path=\/; HttpOnly; SameSite=Lax/);
      const [s] = (await b.api(OP, '/sessions')).json<SessionRow[]>();
      expect(s).toMatchObject({ device: 'Chrome on Windows', app: 'booth', here: true });
      expect(Date.parse(s!.until) - Date.parse(s!.signedIn)).toBe(90 * 86400_000);
      expect((await b.api(OP, '/auth/me')).json<AuthMeRes>().role).toBe('operate');

      addPerson(h, { name: 'Ruth', admin: true });
      people.update(ada.id, { admin: false, state: 'suspended' });
      expect((await b.api(OP, '/sessions')).status).toBe(401);
      expect((await signIn(b, google, 'booth')).location).toBe(`${b.origin(OP)}/`);
      expect(people.person(ada.id)).toMatchObject({ admin: true, state: 'active' });
      expect(log(h).slice(0, 2)).toMatchObject([
        { what: 'sign_in' },
        { who: null, what: 'person', about: 'Ada: admin, named in ORDO_ADMIN_EMAILS' },
      ]);
      expect(b.cookies(OP).get('ordo_session')!.attrs).toContain(`Max-Age=${36 * 3600}`);
    });

    it('an invited address gets in once, with its access and teams; Gmail spells it any way', async () => {
      const youth = addTeam(h, `Youth ${mode}`);
      people.invite(
        {
          kind: 'address',
          email: 'ben.b@gmail.com',
          decks: true,
          booth: 'prepare',
          admin: false,
          teams: [youth],
        },
        undefined,
      );
      google.person = { sub: 'sub-ben', email: 'BenB+slides@googlemail.com', name: '  Ben\u202e \n B ' };
      expect((await signIn(b, google)).location).toBe(`${b.origin(DECKS)}/`);
      const ben = people.list().find((p) => p.name === 'Ben B')!;
      expect(ben).toMatchObject({ decks: true, booth: 'prepare', admin: false, teams: [youth] });
      expect(log(h)[0]).toMatchObject({ who: 'Ben B', what: 'join', about: 'Decks, Chrome on Windows' });
      // used: another account that spells the same is nobody
      google.person = { sub: 'sub-other', email: 'benb@gmail.com', name: 'Not Ben' };
      expect((await signIn(new Browser(placeOf(h).url), google)).fragment).toMatch(/^signin-error\/refused/);
    });

    it('elsewhere dots are other people, and one that ran out invites nobody', async () => {
      people.invite(
        {
          kind: 'address',
          email: 'j.smith@example.org',
          decks: true,
          booth: 'none',
          admin: false,
          teams: [],
        },
        undefined,
      );
      google.person = { sub: 'sub-js', email: 'jsmith@example.org', name: 'J' };
      expect((await signIn(b, google)).fragment).toMatch(/^signin-error\/refused/);
      people.invite(
        { kind: 'address', email: 'old@example.org', decks: true, booth: 'none', admin: false, teams: [] },
        undefined,
        Date.now() - 91 * 86400_000,
      );
      google.person = { sub: 'sub-old', email: 'old@example.org', name: 'Old' };
      expect((await signIn(b, google)).fragment).toMatch(/^signin-error\/refused/);
    });

    it('someone is found by Google’s id: a new address and name are taken over, a name set here stays', async () => {
      people.invite(
        { kind: 'address', email: 'eva@example.org', decks: true, booth: 'none', admin: false, teams: [] },
        undefined,
      );
      google.person = { sub: 'sub-eva', email: 'eva@example.org', name: 'Eva' };
      await signIn(b, google);
      const id = people.list().find((p) => p.name === 'Eva')!.id;
      google.person = { sub: 'sub-eva', email: 'eva.new@example.org', name: 'Eva New' };
      await signIn(b, google);
      expect(people.person(id)).toMatchObject({ name: 'Eva New', email: 'eva.new@example.org' });
      people.update(id, { name: 'Eva K' });
      await signIn(b, google);
      expect(people.person(id)).toMatchObject({ name: 'Eva K' });
      // the old address in someone else's hands opens nothing
      google.person = { sub: 'sub-thief', email: 'eva@example.org', name: 'Eva' };
      expect((await signIn(b, google)).fragment).toMatch(/^signin-error\/refused/);
    });

    it('an invitation for an address ends when a known account changes to it: gone, nobody comes back by it', async () => {
      const none = { decks: true, booth: 'none' as const, admin: false, teams: [] as string[] };
      people.invite({ kind: 'address', email: 'old@example.org', ...none }, undefined);
      google.person = { sub: 'sub-moves', email: 'old@example.org', name: 'Mo' };
      await signIn(b, google);
      const { id } = people.list().find((p) => p.name === 'Mo')!;
      people.invite({ kind: 'address', email: 'new@example.org', ...none, booth: 'run' }, undefined);
      google.person.email = 'new@example.org';
      await signIn(b, google);
      expect(people.invitations().some((i) => i.email === 'new@example.org')).toBe(false);
      expect(log(h)[1]).toMatchObject({
        what: 'invitation_withdrawn',
        about: 'new@example.org: Decks, Booth: run; they came in another way',
      });
      google.person.email = 'old@example.org';
      await signIn(b, google);
      people.remove(id);
      google.person.email = 'new@example.org';
      expect((await signIn(new Browser(placeOf(h).url), google)).fragment).toMatch(/^signin-error\/refused/);
    });

    it('someone suspended has a refusal of their own, and an app that is not theirs is said', async () => {
      people.invite(
        { kind: 'address', email: 'pia@example.org', decks: true, booth: 'none', admin: false, teams: [] },
        undefined,
      );
      google.person = { sub: 'sub-pia', email: 'pia@example.org', name: 'Pia' };
      const address = encodeURIComponent('pia@example.org');
      expect((await signIn(b, google, 'booth')).fragment).toBe(`signin-error/no_booth/${address}`);
      await nobodyIsIn(OP);
      // the invitation counted: Decks knows her
      expect((await signIn(b, google)).location).toBe(`${b.origin(DECKS)}/`);
      const { id } = people.list().find((p) => p.name === 'Pia')!;
      people.update(id, { state: 'suspended' });
      expect((await signIn(b, google)).fragment).toBe(`signin-error/suspended/${address}`);
      expect(log(h)[0]).toMatchObject({ who: 'Pia', what: 'refused', about: 'pia@example.org: suspended' });
      people.update(id, { state: 'active', decks: false, booth: 'run' });
      expect((await signIn(b, google)).fragment).toBe(`signin-error/no_decks/${address}`);
      expect((await signIn(b, google, 'booth')).location).toBe(`${b.origin(OP)}/`);
    });

    it('a sign-in ends whoever was signed in here before', async () => {
      google.person = { sub: 'sub-admin', email: 'admin.one@gmail.com', name: 'Ada' };
      await signIn(b, google);
      const first = b.cookies(DECKS).get('ordo_session')!.value;
      expect((await b.api(DECKS, '/sessions', { cookie: `ordo_session=${first}` })).status).toBe(200);
      await signIn(b, google);
      expect((await b.api(DECKS, '/sessions', { cookie: `ordo_session=${first}` })).status).toBe(401);
      expect((await b.api(DECKS, '/auth/logout', { method: 'POST' })).status).toBe(204);
      await nobodyIsIn();
    });

    // ---- invitation links ----
    const byLink = async (secret: string, more: Record<string, unknown> = {}) => {
      const r = await b.api(DECKS, START, { json: { app: 'decks', keep: true, secret, ...more } });
      expect(r.status, r.text).toBe(200);
      const { url } = r.json<{ url: string }>();
      expect(url).not.toContain(secret);
      return b.open(google.agree(url));
    };

    it('an invitation link asks "Join as …?" first, and works once', async () => {
      const ruth = addPerson(h, { name: 'Ruth', admin: true });
      const { secret } = people.invite(
        { kind: 'link', decks: true, booth: 'none', admin: false, teams: [] },
        ruth,
      );
      const info = await b.api(DECKS, '/auth/invitation', { json: { secret } });
      expect(info.json()).toMatchObject({ by: 'Ruth', decks: true, booth: 'none' });
      google.person = { sub: 'sub-zoe', email: 'zoe@example.org', name: 'Zoe' };
      expect((await byLink(secret!)).fragment).toBe('join-as');
      await nobodyIsIn();
      const join = b.cookies(DECKS).get('ordo_join')!;
      expect(join.attrs).toMatch(/Path=\/api\/v1\/auth; HttpOnly; SameSite=Lax/);
      expect((await b.api(DECKS, '/auth/join')).json()).toMatchObject({
        email: 'zoe@example.org',
        name: 'Zoe',
        by: 'Ruth',
      });

      // not this account: back to Google with the same invitation, whose secret the page no longer has
      const again = await b.api(DECKS, START, { json: { app: 'decks', keep: true, again: true } });
      google.person = { sub: 'sub-zoe2', email: 'zoe.k@example.org', name: 'Zoe K' };
      expect((await b.open(google.agree(again.json<{ url: string }>().url))).fragment).toBe('join-as');
      const two = new Browser(placeOf(h).url);
      const early = b.cookies(DECKS).get('ordo_join')!.value;
      expect((await b.api(DECKS, '/auth/join', { method: 'POST' })).status).toBe(200);
      expect(b.cookies(DECKS).has('ordo_join')).toBe(false);
      expect((await b.api(DECKS, '/sessions')).json<SessionRow[]>()).toHaveLength(1);
      expect(b.cookies(DECKS).get('ordo_session')!.attrs).toContain(`Max-Age=${91 * 86400}`);
      const zoes = people.list().filter((p) => p.name.startsWith('Zoe'));
      expect(zoes).toEqual([
        expect.objectContaining({ email: 'zoe.k@example.org', decks: true, booth: 'none', admin: false }),
      ]);

      // used up: for the link, and for whoever waited with it
      expect((await two.api(DECKS, '/auth/invitation', { json: { secret } })).status).toBe(404);
      for (const cookie of [`ordo_join=${early}`, `ordo_join=${join.value}`, 'ordo_join=x.y', ''])
        expect((await two.api(DECKS, '/auth/join', { method: 'POST', cookie })).status).toBe(404);
    });

    it('two sign-ins in two tabs: the second gets in, and its cookie is used up', async () => {
      addPerson(h, { name: 'Tab' });
      const ruth = addPerson(h, { name: 'Ruth', admin: true });
      people.invite(
        { kind: 'address', email: 'tab2@example.org', decks: true, booth: 'none', admin: false, teams: [] },
        ruth,
      );
      google.person = { sub: 'sub-tab', email: 'tab2@example.org', name: 'Tab' };
      const start = async () => google.agree((await b.api(DECKS, `${START}?app=decks`)).location!);
      const [first, second] = [await start(), await start()];
      expect((await b.open(first)).fragment).toBe('signin-error/expired');
      expect(b.cookies(DECKS).has('ordo_google')).toBe(true);
      expect((await b.open(second)).fragment).toBeUndefined();
      expect((await b.api(DECKS, '/sessions')).status).toBe(200);
      expect(b.cookies(DECKS).has('ordo_google')).toBe(false);
      b.cookies(DECKS).delete('ordo_session');
      expect((await b.open(second)).fragment).toBe('signin-error/expired');
    });

    for (const end of ['removed', 'suspended'] as const)
      it(`an invitation by address ends when the address joins another way: ${end}, nobody comes back`, async () => {
        const ruth = addPerson(h, { name: 'Ruth', admin: true });
        const none = { decks: true, booth: 'none' as const, admin: false, teams: [] as string[] };
        const { secret } = people.invite({ kind: 'link', ...none }, ruth);
        const email = `bob.${end}@example.org`;
        google.person = { sub: `sub-${end}`, email, name: 'Bob' };
        expect((await byLink(secret!)).fragment).toBe('join-as');
        // Meanwhile somebody invites him by address, with more.
        people.invite({ kind: 'address', email, ...none, booth: 'run' }, ruth);
        expect((await b.api(DECKS, '/auth/join', { method: 'POST' })).status).toBe(200);
        expect(people.invitations().filter((i) => i.email?.includes(end))).toEqual([]);
        expect(log(h)[0]).toMatchObject({ what: 'join' });
        expect(log(h).find((r) => r.what === 'invitation_withdrawn')?.about).toBe(
          `${email}: Decks, Booth: run; they came in another way`,
        );

        // A second account of his was invited, and its address: both end with him.
        const bob = people.list().find((p) => p.email === email)!;
        const second = `${end}.two@example.org`;
        people.invite({ kind: 'address', email: second, ...none, person: bob.id }, ruth);
        google.person = { sub: `sub-${end}-2`, email: second, name: 'Bob' };
        b = new Browser(placeOf(h).url);
        expect((await signIn(b, google)).fragment).toBeUndefined();
        // As one from before this rule: an open invitation for an address of someone who is here.
        placeOf(h)
          .db.prepare(
            `INSERT INTO invitations (id, kind, email, email_key, decks, booth, admin, teams, created_at, expires_at)
             VALUES (?, 'address', ?, ?, 1, 'run', 0, '[]', 1, ?)`,
          )
          .run(`old-${end}`, email, email, Date.now() + 1e6);
        if (end === 'removed') people.remove(bob.id);
        else people.update(bob.id, { state: 'suspended' });
        expect(people.invitations().filter((i) => i.email?.includes(end))).toEqual([]);
        google.person = { sub: `sub-${end}`, email, name: 'Bob' };
        expect((await signIn(new Browser(placeOf(h).url), google)).fragment).toMatch(
          end === 'removed' ? /^signin-error\/refused/ : /^signin-error\/suspended/,
        );
      });

    it('two people with one link: the second is told it ended, on the page', async () => {
      const { secret } = people.invite(
        { kind: 'qr', decks: true, booth: 'none', admin: false, teams: [] },
        undefined,
      );
      const start = await b.api(DECKS, START, { json: { app: 'decks', keep: false, secret } });
      const url = start.json<{ url: string }>().url;
      const other = new Browser(placeOf(h).url);
      const theirs = await other.api(DECKS, START, { json: { app: 'decks', secret } });
      google.person = { sub: 'sub-one', email: 'one@example.org', name: 'One' };
      await b.open(google.agree(url));
      expect((await b.api(DECKS, '/auth/join', { method: 'POST' })).status).toBe(200);
      google.person = { sub: 'sub-two', email: 'two@example.org', name: 'Two' };
      expect((await other.open(google.agree(theirs.json<{ url: string }>().url))).fragment).toBe(
        `signin-error/invitation_ended/${encodeURIComponent('two@example.org')}`,
      );
    });

    it('someone who is here already just signs in, and the link is left for another', async () => {
      google.person = { sub: 'sub-admin', email: 'admin.one@gmail.com', name: 'Ada' };
      const made = people.invite(
        { kind: 'link', decks: true, booth: 'none', admin: false, teams: [] },
        undefined,
      );
      expect((await byLink(made.secret!)).location).toBe(`${b.origin(DECKS)}/`);
      expect(people.invitations().some((i) => i.id === made.id)).toBe(true);
    });

    it('a second Google account for someone who is here: one person, whose access and name stay', async () => {
      const kim = addPerson(h, { name: 'Kim', booth: 'run' });
      const made = people.invite(
        {
          kind: 'address',
          email: 'kim.two@example.org',
          decks: false,
          booth: 'none',
          admin: true,
          teams: [],
          person: kim.id,
        },
        undefined,
      );
      expect(made).toMatchObject({ person: { id: kim.id, name: 'Kim' }, booth: 'run', admin: false });
      placeOf(h)
        .db.prepare(`INSERT INTO identities VALUES ('sub-kim1', ?, 'kim@example.org', 0, 0)`)
        .run(kim.id);
      google.person = { sub: 'sub-kim2', email: 'kim.two@example.org', name: 'Kimberly' };
      expect((await signIn(b, google)).location).toBe(`${b.origin(DECKS)}/`);
      expect(people.person(kim.id)).toMatchObject({
        name: 'Kim',
        // others go on seeing the address they know
        email: 'kim@example.org',
        accounts: [{ email: 'kim@example.org' }, { email: 'kim.two@example.org' }],
        booth: 'run',
        admin: false,
      });
      expect(people.list().filter((p) => /Kim/.test(p.name))).toHaveLength(1);
      expect(log(h).slice(0, 2)).toMatchObject([
        { who: 'Kim', what: 'sign_in' },
        { who: 'Kim', what: 'account_added', about: 'kim.two@example.org' },
      ]);
    });

    it('one of two Google accounts is taken away: it opens nothing any more, and the last one stays', async () => {
      const ruth = addPerson(h, { name: 'Ruth', admin: true });
      const maria = addPerson(h, { name: 'Maria F' });
      const tom = addPerson(h, { name: `Tom ${mode[0]}` });
      const { db } = placeOf(h);
      const add = db.prepare(`INSERT INTO identities VALUES (?, ?, ?, ?, 0)`);
      add.run('sub-tom-work', tom.id, 'tom@example.org', 1);
      add.run('sub-tom-home', tom.id, 'tom.home@gmail.com', 2);
      db.prepare(`UPDATE users SET email = 'tom@example.org' WHERE id = ?`).run(tom.id);
      const row = async () => (await ruth.json<PersonRow[]>('/people')).find((p) => p.id === tom.id)!;
      const [work, home] = (await row()).accounts;
      expect([work!.email, home!.email]).toEqual(['tom@example.org', 'tom.home@gmail.com']);
      expect(JSON.stringify(await row())).not.toContain('sub-tom');

      // Whoever knows either address finds him by it, and is told no other.
      const find = async (address: string, c: Client = maria) =>
        c.json<ShareTargetRes>('/share-targets', { method: 'POST', json: { address } });
      const known = { person: { id: tom.id, name: tom.name, email: 'tom@example.org' } };
      expect(await find('TOM@example.org')).toEqual(known);
      expect(await find('tomhome@gmail.com')).toEqual(known);
      expect(await find('tom.home')).toEqual({});
      expect(await find('nobody@example.org')).toEqual({});
      expect(await (await maria.fetch('/share-targets')).text()).not.toContain('home');
      const pin = await pinIn(h, 'decks');
      const ask = { method: 'POST', json: { address: 'tom@example.org' } };
      expect((await pin.fetch('/share-targets', ask)).status).toBe(403);

      const remove = (c: Client, id: string, who = tom.id) =>
        c.fetch(`/people/${who}/accounts/${id}`, { method: 'DELETE' });
      expect((await remove(maria, work!.id)).status).toBe(403);
      expect((await remove(ruth, 'nothing')).status).toBe(404);
      expect((await remove(ruth, work!.id, maria.id)).status).toBe(404);
      expect((await tom.fetch('/sessions')).status).toBe(200);
      expect((await remove(ruth, work!.id)).status).toBe(204);
      // A session does not say which account opened it.
      expect((await tom.fetch('/sessions')).status).toBe(401);
      expect(log(h)[0]).toMatchObject({
        who: 'Ruth',
        what: 'account_removed',
        about: `${tom.name}: tom@example.org`,
      });
      expect(await row()).toMatchObject({ email: 'tom.home@gmail.com', accounts: [{ id: home!.id }] });
      const last = await remove(ruth, home!.id);
      expect([last.status, (await refusal(last)).code]).toEqual([409, 'last_account']);

      google.person = { sub: 'sub-tom-work', email: 'tom@example.org', name: 'Tom' };
      expect((await signIn(b, google)).fragment).toMatch(/^signin-error\/refused/);
      google.person = { sub: 'sub-tom-home', email: 'tom.home@gmail.com', name: 'Tom' };
      expect((await signIn(b, google)).location).toBe(`${b.origin(DECKS)}/`);

      // One's own: signed out everywhere but where one does it.
      add.run('sub-ruth-a', ruth.id, 'ruth.a@example.org', 1);
      add.run('sub-ruth-b', ruth.id, 'ruth.b@example.org', 2);
      const elsewhere = signInAgain(h, ruth.id, 'booth');
      const own = (await ruth.json<PersonRow[]>('/people')).find((p) => p.id === ruth.id)!.accounts;
      expect((await remove(ruth, own[1]!.id, ruth.id)).status).toBe(204);
      expect((await ruth.fetch('/people')).status).toBe(200);
      expect((await elsewhere.fetch('/sessions')).status).toBe(401);
    });

    it('a second account for someone suspended opens nothing, and is not used up by trying', async () => {
      const kim = addPerson(h, { name: 'Kim S' });
      people.update(kim.id, { state: 'suspended' });
      const { id, secret } = people.invite(
        { kind: 'link', decks: true, booth: 'none', admin: false, teams: [], person: kim.id },
        undefined,
      );
      google.person = { sub: 'sub-kims', email: 'kim.s@example.org', name: 'Kim' };
      expect((await byLink(secret!)).fragment).toBe('join-as');
      const r = await b.api(DECKS, '/auth/join', { method: 'POST' });
      expect([r.status, r.json<{ error: { code: string } }>().error.code]).toEqual([403, 'suspended']);
      await nobodyIsIn();
      expect(log(h)[0]).toMatchObject({ who: 'Kim S', what: 'refused' });
      people.update(kim.id, { state: 'active' });
      expect(people.invitations().some((i) => i.id === id)).toBe(true);
      expect((await b.api(DECKS, '/auth/join', { method: 'POST' })).status).toBe(200);
    });

    it('an invitation page at another host name is told where to go', async () => {
      const { secret } = people.invite(
        { kind: 'link', decks: true, booth: 'run', admin: false, teams: [] },
        undefined,
      );
      const r = await b.api('hub.localhost', START, { json: { app: 'booth', keep: true, secret } });
      expect(r.status).toBe(409);
      expect(r.json()).toMatchObject({ error: { code: 'other_host', host: new URL(b.origin(OP)).host } });
      expect((await b.api(OP, START, { json: { app: 'booth', secret: 'never-was-one' } })).status).toBe(404);
    });

    // (the library process of a test keeps its log to itself)
    it.runIf(mode === 'one process')('nothing secret is in the log', async () => {
      google.person = { sub: 'sub-admin', email: 'admin.one@gmail.com', name: 'Ada' };
      const used: { value: string }[] = [];
      await b.api(DECKS, `${START}?app=decks`);
      used.push(...b.cookies(DECKS).values());
      await signIn(b, google);
      const [s] = (await b.api(DECKS, '/sessions')).json<SessionRow[]>();
      used.push(...b.cookies(DECKS).values());
      expect(used).toHaveLength(2);
      await b.api(DECKS, `/sessions/${s!.id}`, { method: 'DELETE' });
      const text = (h as TestHub).ring.snapshot().join('\n');
      expect(text).toContain('sign-in with Google did not finish');
      // the way back was logged, without what it brought
      expect(text).toContain('/auth/google/callback?state=[redacted]&code=[redacted]');
      for (const form of google.asked)
        for (const k of ['code', 'client_secret', 'code_verifier'])
          if (form.get(k)) expect(text).not.toContain(form.get(k)!);
      for (const c of used) {
        expect(text).not.toContain(c.value);
        expect(text).not.toContain(sha256(c.value));
      }
    });
  });

describe('sign-in with Google: the library away', () => {
  it('a browser on its way back gets the app’s page, not an error of the API', async () => {
    const google = new PretendGoogle();
    const two = await twoProcesses(0, { accounts: google.accounts(), fetch: google.fetch });
    const b = new Browser(two.base);
    const there = await b.api(DECKS, `${START}?app=decks`);
    two.live.setLibrary(undefined, 'down');
    const back = await b.open(google.agree(there.location!));
    expect([back.status, back.location]).toEqual([302, '/#/signin-error/restarting']);
    // everything else still says it as before
    expect((await b.api(DECKS, '/auth/join')).status).toBe(503);
    await two.close();
  });
});

describe('sign-in with Google: off', () => {
  it('without accounts, and with accounts but no Google', async () => {
    for (const accounts of [undefined, { on: true, adminEmails: [] }]) {
      const h = await startHub(accounts ? { accounts } : {});
      const b = new Browser(h.url);
      for (const p of [START, '/auth/google/callback?code=x&state=y'])
        expect((await b.api(OP, p)).location).toBe(`${b.origin(OP)}/#/signin-error/accounts_off`);
      expect((await b.api(OP, START, { json: { app: 'booth' } })).json()).toMatchObject({
        error: { code: 'accounts_off' },
      });
      await h.cleanup();
    }
  });
});

describe('the exchange with Google', () => {
  const google = new PretendGoogle();
  const cfg = { domain: 'church.example.org', port: 8080, fetch: google.fetch };
  const conf = google.accounts().google!;
  const HOST = 'decks.church.example.org';
  const failure = async (p: Promise<unknown>) => {
    const e = await p.then(
      () => undefined,
      (x: unknown) => x,
    );
    expect(e).toBeInstanceOf(SigninFailure);
    return e as SigninFailure;
  };
  const come = (s: GoogleSignin) => {
    const { flow, url } = s.begin({ app: 'decks', keep: false, cap: 'full' }, HOST);
    return { flow, url, q: Object.fromEntries(new URL(google.agree(url)).searchParams) };
  };

  it('gives up on a slow Google, and on one that never answers', async () => {
    const s = new GoogleSignin(cfg, conf, 40);
    google.trouble = { slowMs: 5000 };
    const { flow, q } = come(s);
    expect(await failure(s.finish(flow, q, HOST))).toMatchObject({ code: 'google_down', detail: 'timeout' });
    const never = new GoogleSignin({ ...cfg, fetch: () => new Promise(() => undefined) }, conf, 40);
    expect(await failure(never.finish(flow, q, HOST))).toMatchObject({ code: 'google_down' });
    google.trouble = {};
  });

  it('asks Google for a few at a time only, lets some wait, and refuses the rest at once', async () => {
    let asking = 0;
    let most = 0;
    const slow: typeof google.fetch = async () => {
      most = Math.max(most, ++asking);
      await sleep(150);
      asking--;
      return new Response('{}');
    };
    const hang = new GoogleSignin({ ...cfg, fetch: slow }, conf, 200);
    const { flow, q } = come(hang);
    const from = (n: number) => failure(hang.finish(flow, q, HOST, `198.51.100.${n % 10}`));
    const before = performance.now();
    const all = Array.from({ length: 40 }, (_, n) => from(n));
    expect(await Promise.race(all)).toMatchObject({ detail: 'too_many_at_once' });
    expect(performance.now() - before).toBeLessThan(100);
    const said = (await Promise.all(all)).map((e) => e.detail);
    expect(said.filter((d) => d === 'too_many_at_once')).toHaveLength(8);
    expect(most).toBe(8);
    // and again after those are done
    expect(await from(1)).toMatchObject({ detail: 'no id token' });
  });

  it('one address cannot stop everyone else, and many people behind one address get in', async () => {
    google.trouble = { slowMs: 100 };
    const s = new GoogleSignin(cfg, conf);
    // Somebody with a cookie of theirs and made-up codes, on 16 connections, without a pause.
    const bad = come(s);
    let flood = true;
    const loops = Array.from({ length: 16 }, async (_, i) => {
      while (flood) {
        await failure(s.finish(bad.flow, { ...bad.q, code: 'x' }, HOST, `2001:db8:1:1::${i}`));
        await sleep(1);
      }
    });
    try {
      await sleep(250);
      const come20 = Array.from({ length: 20 }, (_, i) => {
        const { flow, q } = come(s);
        return s.finish(flow, q, HOST, `203.0.113.${i}`);
      });
      expect((await Promise.all(come20)).map((a) => a.sub)).toHaveLength(20);
    } finally {
      flood = false;
      await Promise.all(loops);
    }
    const together = Array.from({ length: 10 }, () => {
      const { flow, q } = come(s);
      return s.finish(flow, q, HOST, '203.0.113.7');
    });
    expect(await Promise.all(together)).toHaveLength(10);
    google.trouble = {};
  });

  it('who finds no place in three seconds is told to try again', async () => {
    const hang = new GoogleSignin({ ...cfg, fetch: () => new Promise(() => undefined) }, conf, 3400);
    const { flow, q } = come(hang);
    const seven = Array.from({ length: 7 }, () => failure(hang.finish(flow, q, HOST, '198.51.100.1')));
    expect((await Promise.all(seven)).map((e) => e.detail)).toEqual([
      ...Array(6).fill('timeout'),
      'too_many_at_once',
    ]);
  });

  it('a room behind one address gets in while Google is slow', async () => {
    google.trouble = { slowMs: 300 };
    const s = new GoogleSignin(cfg, conf);
    const room = Array.from({ length: 20 }, async (_, i) => {
      await sleep(i * 60);
      const { flow, q } = come(s);
      return s.finish(flow, q, HOST, '203.0.113.7');
    });
    expect(await Promise.all(room)).toHaveLength(20);
    google.trouble = {};
  });

  for (const [who, places, address] of [
    // One home or rented server: a /56 holds 256 of these networks.
    ['the networks of one IPv6 connection', 2, (i: number) => `2001:db8:5:${(i % 16).toString(16)}::1`],
    ['many addresses', 4, (i: number) => `198.51.100.${i % 16}`],
  ] as const)
    it(`a flood of made-up codes from ${who} leaves places for everyone else`, async () => {
      google.trouble = { slowMs: 100 };
      let asking = 0;
      let most = 0;
      const counting: typeof google.fetch = async (url, init) => {
        const made = new URLSearchParams(String(init?.body)).get('code') === 'x' ? 1 : 0;
        asking += made;
        most = Math.max(most, asking);
        return google.fetch(url, init).finally(() => (asking -= made));
      };
      const s = new GoogleSignin({ ...cfg, fetch: counting }, conf);
      const bad = come(s);
      let flood = true;
      const loops = Array.from({ length: 48 }, async (_, i) => {
        while (flood) {
          await failure(s.finish(bad.flow, { ...bad.q, code: 'x' }, HOST, address(i)));
          await sleep(1);
        }
      });
      try {
        await sleep(1000);
        most = asking;
        // As many at once as half of the places and of the queue hold.
        const sixteen = Array.from({ length: 16 }, (_, i) => {
          const { flow, q } = come(s);
          return s.finish(flow, q, HOST, `203.0.113.${i}`);
        });
        expect(await Promise.all(sixteen)).toHaveLength(16);
        expect(most).toBe(places);
      } finally {
        flood = false;
        await Promise.all(loops);
        google.trouble = {};
      }
    });

  it('the return address is the venue’s, by https and without a port, whatever the request says', () => {
    const s = new GoogleSignin(cfg, conf);
    for (const host of [HOST, 'evil.example.net:99999', ''])
      expect(
        new URL(s.begin({ app: 'booth', keep: false, cap: 'full' }, host).url).searchParams.get(
          'redirect_uri',
        ),
      ).toBe('https://op.church.example.org/api/v1/auth/google/callback');
  });

  it('a verifier of another browser does not get the token', async () => {
    const s = new GoogleSignin(cfg, conf);
    const { flow, q } = come(s);
    const { flow: other } = come(s);
    expect(await failure(s.finish({ ...flow, verifier: other.verifier }, q, HOST))).toMatchObject({
      code: 'expired',
    });
  });

  it('is the same over a real connection', async () => {
    const real = await startPretendGoogle();
    const s = new GoogleSignin(
      { ...cfg, fetch: globalThis.fetch as unknown as typeof google.fetch },
      real.accounts().google!,
      2000,
    );
    const { flow, url } = s.begin({ app: 'decks', keep: false, cap: 'full' }, HOST);
    const page = await fetch(url, { redirect: 'manual' });
    const q = Object.fromEntries(new URL(page.headers.get('location')!).searchParams);
    expect(await s.finish(flow, q, HOST)).toEqual({
      sub: 'sub-maria',
      email: 'maria@example.org',
      name: 'Maria',
    });
    real.trouble = { down: true };
    expect(await failure(s.finish(flow, q, HOST))).toMatchObject({ code: 'google_down' });
    await real.close();
    expect(await failure(s.finish(flow, q, HOST))).toMatchObject({
      code: 'google_down',
      detail: 'ECONNREFUSED',
    });
  });
});

describe('redactUrl', () => {
  it('hides codes, state and anything that names itself a secret, and nothing else', () => {
    expect(redactUrl('/api/v1/auth/google/callback?state=a1&code=4%2Fb2&scope=email#x')).toBe(
      '/api/v1/auth/google/callback?state=[redacted]&code=[redacted]&scope=email#x',
    );
    for (const k of [
      'token',
      'pin',
      'PIN',
      'secret',
      'client_secret',
      'id_token',
      'code_verifier',
      'nonce',
      '%63ode',
      'invite',
    ])
      expect(redactUrl(`/x?a=1&${k}=hush&b=2`), k).toBe(`/x?a=1&${k}=[redacted]&b=2`);
    expect(redactUrl('/x?since=5&app=decks&error=access_denied&bad%=q')).toBe(
      '/x?since=5&app=decks&error=access_denied&bad%=[redacted]',
    );
  });
});
