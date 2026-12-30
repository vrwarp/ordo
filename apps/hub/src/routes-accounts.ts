/**
 * People, invitations, teams, sessions and signing in with Google (design/34 §3, §4.1, §4.3). Library process.
 *
 * A browser on its way to Google and back is always sent to a page of the app, with what happened in the fragment, which
 * no server sees: `/#/signin-error/<code>/<address?>`, `/#/join-as`. The secrets of links come the other way, posted by the
 * page. Nothing here logs a secret, a code or a session's id; who came and who was refused is in the access log.
 */
import {
  ACCOUNT_CODES,
  ACCOUNT_ROUTES as R,
  type AccessLogRow,
  type BoothPeople,
  API_PREFIX,
  COOKIE_GOOGLE,
  COOKIE_JOIN,
  COOKIE_SESSION,
  GoogleStartReq,
  type GoogleStartRes,
  type InvitationInfo,
  type InvitationMade,
  InvitationReq,
  type InvitationRow,
  type JoinInfo,
  MeReq,
  OrdoApp,
  PersonPatch,
  type PersonRow,
  SecretReq,
  SessionCap,
  type SessionRow,
  ShareTargetReq,
  type ShareTargetRes,
  type SigninError,
  SigninLinkReq,
  TeamPatch,
  TeamReq,
  type TeamRow,
} from '@ordo/protocol';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { mayBooth, mayDecks } from './access.ts';
import { type AccessLogEntry, logAccess } from './accesslog.ts';
import { KEPT_PERSON_MS, type Person, PERSON_COOKIE_MS, PERSON_MS } from './auth.ts';
import { forgetSession } from './booth.ts';
import { cookieName, sessionNames } from './cookies.ts';
import { forbidden, HttpError } from './errors.ts';
import {
  appOfHost,
  appOfState,
  appOrigin,
  appPage,
  atAppHost,
  fitsFlow,
  FLOW_MS,
  GoogleSignin,
  readFlow,
  SigninFailure,
  writeFlow,
} from './google.ts';
import type { Change } from './library.ts';
import { networkOf } from './net.ts';
import {
  accessWords,
  BY_SETTING,
  deviceName,
  type Entered,
  JOIN_MS,
  People,
  type PersonChanged,
  type SigninFor,
  type TeamActor,
  teamWords,
  type Who,
} from './people.ts';
import { Places } from './places.ts';
import { type LibraryApiCtx, routeFn } from './routeKit.ts';
import { pairingOf } from './pairing.ts';
import { Sharing } from './sharing.ts';
import { Trash } from './trash.ts';
import { validate } from './validate.ts';

/** The body of a request anyone may send: read before the hub knows who asks. */
const OPEN_BODY_LIMIT = 8 * 1024;
/** The cookies of a sign-in on its way go to the sign-in's own routes only. */
const AUTH_PATH = `${API_PREFIX}/auth`;

const LogQuery = z.object({
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
});

/**
 * Wrong secrets by address: ten in a quarter of an hour. Nobody guesses 256 bits; this tells a scanner to stop. Apart from the PIN's count, so that it can never lock the booth out, and in memory only.
 */
export class WrongSecrets {
  private seen = new Map<string, number[]>();
  private max: number;
  private windowMs: number;
  constructor(max = 10, windowMs = 15 * 60_000) {
    this.max = max;
    this.windowMs = windowMs;
  }
  private recent(ip: string, now: number): number[] {
    return (this.seen.get(ip) ?? []).filter((t) => now - t < this.windowMs);
  }
  /**
   * Runs `fn`, counting it when it throws a 404; once there were too many the answer to a wrong secret is a 429. A right
   * one is never refused: after a QR code was used up, everyone who scans it at a meeting tries it, from one address.
   */
  guard<T>(address: string, fn: () => T, now = Date.now()): T {
    try {
      return fn();
    } catch (e) {
      if (!(e instanceof HttpError && e.status === 404)) throw e;
      const ip = networkOf(address);
      const fails = this.recent(ip, now);
      if (fails.length < this.max) {
        if (this.seen.size > 5000) this.seen.clear();
        this.seen.set(ip, [...fails, now]);
        throw e;
      }
      const waitMs = fails[0]! + this.windowMs - now;
      const min = Math.max(1, Math.ceil(waitMs / 60_000));
      throw new HttpError(
        429,
        'locked_out',
        `Too many tries. Try again in ${min} minute${min === 1 ? '' : 's'}.`,
        { retryAfterS: Math.ceil(waitMs / 1000) },
      );
    }
  }
}

export function registerAccountRoutes(app: FastifyInstance, ctx: LibraryApiCtx): void {
  const { cfg, lib, auth, log } = ctx;
  const route = routeFn(app, { paced: true });
  const people = new People(lib.db, cfg.accounts, lib.access);
  const sharing = new Sharing(lib);
  const pairing = pairingOf(lib, sharing);
  const trash = new Trash(ctx);
  const google = cfg.accounts.google && new GoogleSignin(cfg, cfg.accounts.google);
  const wrong = new WrongSecrets();

  if (cfg.accounts.on) {
    people.pruneLog();
    if (!people.hasAdmin()) log.warn({}, noAdminLine(cfg.accounts.adminEmails.length > 0, !!google));
  }

  let rows = 0;
  const write = (e: AccessLogEntry) => {
    logAccess(lib.db, e);
    if (++rows % 500 === 0) people.pruneLog();
  };
  /** Someone signing in, or refused: not whoever was signed in here before. */
  const arrived = (req: FastifyRequest, who: Who | undefined, what: string, about: string) =>
    write({ ...(who ? { who } : {}), what, about, ip: req.ip });
  /** A change and its row in the access log, in one step. `about`: '' when nothing changed. */
  const change = <T>(req: FastifyRequest, what: string, about: (t: T) => string, fn: () => T): T =>
    lib.db
      .transaction(() => {
        const done = fn();
        const words = about(done);
        if (words) write({ by: req.principal, what, about: words, ip: req.ip });
        return done;
      })
      .immediate();
  const accountsOn = () => {
    if (!cfg.accounts.on)
      throw new HttpError(404, ACCOUNT_CODES.accountsOff, 'This hub has no accounts, only PINs.');
  };
  const params = (req: FastifyRequest) => req.params as Record<string, string>;
  const query = (req: FastifyRequest) => req.query as Record<string, unknown>;
  /** The person asking: `person` and `admin` routes have one (with accounts off `accountsOn` has answered). */
  const me = (req: FastifyRequest): Person & { sessionId: string } => {
    accountsOn();
    const p = req.principal;
    if (p?.kind !== 'session' || !p.person)
      throw new HttpError(403, ACCOUNT_CODES.needsAccount, 'Sign in with your own account for this.');
    return { ...p.person, sessionId: p.sessionId };
  };

  // ---------------- signing in ----------------
  const cookie = (req: FastifyRequest, path: string, maxAgeMs: number) => ({
    path,
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: req.protocol === 'https',
    maxAge: Math.floor(maxAgeMs / 1000),
  });
  const https = (req: FastifyRequest) => req.protocol === 'https';
  const named = (req: FastifyRequest, name: string) => cookieName(name, https(req));
  /** A name that starts with `__Host-` asks for the whole path. */
  const authPath = (req: FastifyRequest) => (https(req) ? '/' : AUTH_PATH);
  const forget = (req: FastifyRequest, reply: FastifyReply, name: string) =>
    reply.setCookie(named(req, name), '', cookie(req, authPath(req), 0));
  /** The app's page, with what happened in the fragment. */
  const toPage = (req: FastifyRequest, reply: FastifyReply, a: OrdoApp, fragment = '') =>
    reply
      .header('Cache-Control', 'no-store')
      .redirect(`${appPage(cfg, a, req.host)}${fragment && `#/${fragment}`}`, 302);
  const toError = (req: FastifyRequest, reply: FastifyReply, a: OrdoApp, code: SigninError, email?: string) =>
    toPage(req, reply, a, `signin-error/${code}${email ? `/${encodeURIComponent(email)}` : ''}`);

  /** Someone came in: told to the log and to their other sessions, and given a session, unless this app is not theirs. */
  const letIn = (req: FastifyRequest, reply: FastifyReply, e: Entered, to: SigninFor): void => {
    if (e.changed) {
      // The setting did it, not they.
      arrived(req, undefined, 'person', `${e.person.name}: ${BY_SETTING}`);
      lib.accessChanged({ reload: [e.person.id] });
    } else if (e.renamed) {
      // Everyone's copy of the library holds the old name beside what is theirs: the next one is read in full.
      lib.access.bump();
      lib.emit([]);
    }
    // Whoever invited them sees that what the invitation gave was not given.
    for (const i of e.unused ?? [])
      write({ what: 'invitation_withdrawn', about: `${invited(i)}; they came in another way`, ip: req.ip });
    if (e.added) write({ who: e.person, what: 'account_added', about: e.added, ip: req.ip });
    const device = deviceName(req.headers['user-agent']);
    const where = to.app === 'booth' ? 'Booth' : 'Decks';
    if (e.closed) {
      arrived(req, e.person, 'refused', `${where} is not open to them`);
      return;
    }
    arrived(req, e.person, e.how, `${where}, ${device}`);
    // Whoever was signed in here before, a PIN too, is not any more.
    for (const n of sessionNames(req.cookies)) auth.endSession(req.cookies[n]);
    if (https(req) && req.cookies[COOKIE_SESSION]) reply.clearCookie(COOKIE_SESSION, { path: '/' });
    const { token } = auth.createPersonSession(e.person.id, { ...to, device, https: https(req) });
    const ms = (to.keep ? KEPT_PERSON_MS : PERSON_MS) + PERSON_COOKIE_MS;
    reply.setCookie(named(req, COOKIE_SESSION), token, cookie(req, '/', ms));
    reply.header('Cache-Control', 'no-store');
  };
  const closedError = (e: Entered) =>
    new HttpError(
      403,
      e.closed!,
      e.closed === 'no_booth'
        ? 'This account may open Decks, not Booth.'
        : 'This account may open Booth, not Decks.',
    );

  route('GET', R.googleStart, 'public', 'view', 'none', async (req, reply) => {
    // A HEAD is a tool's: it starts nothing.
    if (req.method === 'HEAD') return reply.code(204).send();
    const q = query(req);
    const a = OrdoApp.safeParse(q.app).data ?? appOfHost(req.host);
    if (!google) return toError(req, reply, a, 'accounts_off');
    const cap = SessionCap.safeParse(q.cap).data ?? 'full';
    const keep = q.keep === '1';
    // The way back is to the name it starts at, where the cookie is: the app's own, or the bare domain, where someone
    // stays who began there. `hub.` and any other name are sent to the app's own first. Once: a proxy that hides the host name would send it round for ever.
    if (!atAppHost(cfg, a, req.host)) {
      if (q.hop !== undefined) {
        log.error(
          { host: req.host, app: a },
          'Google sign-in: this request does not carry the host name the browser used; set Host or X-Forwarded-Host in the reverse proxy',
        );
        return toError(req, reply, a, 'failed');
      }
      const again = new URLSearchParams({ app: a, ...(keep ? { keep: '1' } : {}), cap, hop: '1' });
      return reply
        .header('Cache-Control', 'no-store')
        .redirect(`${appOrigin(cfg, a, req.host)}${API_PREFIX}${R.googleStart}?${again}`, 302);
    }
    const { flow, url } = google.begin({ app: a, keep, cap }, req.host);
    return reply
      .setCookie(named(req, COOKIE_GOOGLE), writeFlow(flow), cookie(req, authPath(req), FLOW_MS))
      .header('Cache-Control', 'no-store')
      .redirect(url, 302);
  });

  route(
    'POST',
    R.googleStart,
    'public',
    'view',
    'none',
    async (req, reply): Promise<GoogleStartRes> => {
      const b = validate(GoogleStartReq, req.body);
      if (!google)
        throw new HttpError(404, ACCOUNT_CODES.accountsOff, 'This hub has no sign-in with Google.');
      if (!atAppHost(cfg, b.app, req.host)) {
        const { host } = new URL(appOrigin(cfg, b.app, req.host));
        throw new HttpError(409, ACCOUNT_CODES.otherHost, `Open ${host} for this.`, { host });
      }
      let secret = b.secret;
      if (b.again) {
        const j = readJoin(req.cookies[named(req, COOKIE_JOIN)]);
        wrong.guard(req.ip, () => people.joinInfo(j.token));
        secret = j.secret;
      } else if (secret !== undefined) {
        const s = secret;
        wrong.guard(req.ip, () => people.invitation(s));
      }
      const { flow, url } = google.begin(
        { app: b.app, keep: b.keep, cap: b.cap ?? 'full', ...(secret ? { secret } : {}) },
        req.host,
      );
      reply
        .setCookie(named(req, COOKIE_GOOGLE), writeFlow(flow), cookie(req, authPath(req), FLOW_MS))
        .header('Cache-Control', 'no-store');
      return { url };
    },
    { bodyLimit: OPEN_BODY_LIMIT },
  );

  route('GET', R.googleCallback, 'public', 'view', 'none', async (req, reply) => {
    if (req.method === 'HEAD') return reply.code(204).send();
    let flow = readFlow(req.cookies[named(req, COOKIE_GOOGLE)]);
    const a = flow?.app ?? appOfState(query(req).state) ?? appOfHost(req.host);
    if (!google) return toError(req, reply, a, 'accounts_off');
    // Once, whatever comes of it: the same address opened again finds no cookie. Kept when it is another sign-in's: of
    // two tabs the second one's, which is still at Google.
    if (!flow || fitsFlow(flow, query(req).state)) forget(req, reply, COOKIE_GOOGLE);
    // The page was opened twice, or gone back to: whoever got in the first time is in.
    if (!flow && req.principal?.kind === 'session' && req.principal.person) return toPage(req, reply, a);
    // The cookie is for one host name, so a browser never brings it to another.
    if (flow && !atAppHost(cfg, flow.app, req.host)) flow = undefined;
    try {
      const account = await google.finish(flow, query(req), req.host, req.ip);
      const got = people.enter(account, flow!);
      if ('join' in got) {
        reply.setCookie(
          named(req, COOKIE_JOIN),
          `${got.join}.${flow!.secret}`,
          cookie(req, authPath(req), JOIN_MS),
        );
        return toPage(req, reply, a, 'join-as');
      }
      letIn(req, reply, got, flow!);
      return got.closed ? toError(req, reply, a, got.closed, account.email) : toPage(req, reply, a);
    } catch (e) {
      const f = e instanceof SigninFailure ? e : new SigninFailure('failed', { detail: 'hub error' });
      if (!(e instanceof SigninFailure)) log.error({ err: (e as Error).message }, 'signing in failed');
      const words = { code: f.code, detail: f.detail, ip: req.ip };
      if (f.code === 'google_setup')
        log.error(
          words,
          `Google does not accept this hub's settings: check ORDO_GOOGLE_CLIENT_ID, ORDO_GOOGLE_CLIENT_SECRET and the return address ${appOrigin(cfg, a, req.host)}${API_PREFIX}${R.googleCallback}`,
        );
      else if (f.code === 'clock')
        log.error(words, "sign-in refused: this computer's clock is wrong by more than five minutes");
      else log.warn(words, 'sign-in with Google did not finish');
      if (f.email) arrived(req, f.person, 'refused', `${f.email}: ${f.code}`);
      return toError(req, reply, a, f.code, f.email);
    }
  });

  route(
    'POST',
    R.signinLink,
    'public',
    'view',
    'none',
    async (req, reply) => {
      accountsOn();
      const b = validate(SigninLinkReq, req.body);
      const e = wrong.guard(req.ip, () => people.useLink(b.secret, b.app));
      letIn(req, reply, e, { app: b.app, cap: b.cap ?? 'full', keep: b.keep });
      if (e.closed) throw closedError(e);
      return { person: e.person };
    },
    { bodyLimit: OPEN_BODY_LIMIT },
  );

  route(
    'POST',
    R.invitation,
    'public',
    'view',
    'none',
    async (req, reply): Promise<InvitationInfo> => {
      accountsOn();
      const { secret } = validate(SecretReq, req.body);
      reply.header('Cache-Control', 'no-store');
      return wrong.guard(req.ip, () => people.invitation(secret));
    },
    { bodyLimit: OPEN_BODY_LIMIT },
  );

  /** The join cookie: what the hub knows the waiting account by, and the invitation's secret, to go to Google again. */
  const readJoin = (v: string | undefined): { token?: string; secret?: string } => {
    const [token, secret] = (v ?? '').split('.');
    return { ...(token ? { token } : {}), ...(secret ? { secret } : {}) };
  };
  route('GET', R.join, 'public', 'view', 'none', async (req, reply): Promise<JoinInfo> => {
    accountsOn();
    reply.header('Cache-Control', 'no-store');
    return people.joinInfo(readJoin(req.cookies[named(req, COOKIE_JOIN)]).token);
  });
  route(
    'POST',
    R.join,
    'public',
    'view',
    'none',
    async (req, reply) => {
      accountsOn();
      let e: ReturnType<People['join']>;
      try {
        e = people.join(readJoin(req.cookies[named(req, COOKIE_JOIN)]).token);
      } catch (x) {
        if (!(x instanceof SigninFailure)) throw x;
        arrived(req, x.person, 'refused', `${x.email}: ${x.code}`);
        throw new HttpError(403, x.code, 'This account is suspended. Ask an admin.');
      }
      forget(req, reply, COOKIE_JOIN);
      letIn(req, reply, e, { app: e.app, cap: e.cap, keep: e.keep });
      if (e.closed) throw closedError(e);
      return { person: e.person };
    },
    { bodyLimit: OPEN_BODY_LIMIT },
  );

  // ---------------- people ----------------
  /** What a change to someone does to what they have open. */
  const tell = (c: PersonChanged) => {
    const { id } = c.person;
    if (c.out) {
      sharing.endLinksOf(id);
      pairing.endOf(id);
    }
    if (c.renamed) lib.access.bump();
    if (c.ended) lib.accessChanged({ end: { people: [id] } });
    else if (c.reload) lib.accessChanged({ reload: [id] });
  };
  route('GET', R.people, 'admin', 'full', 'none', async (): Promise<PersonRow[]> => {
    accountsOn();
    return people.list();
  });
  route('PUT', `${R.people}/:id`, 'admin', 'full', 'none', async (req): Promise<PersonRow> => {
    accountsOn();
    const id = params(req).id!;
    const patch = validate(PersonPatch, req.body);
    tell(
      change(
        req,
        'person',
        (c) => c.about,
        () => {
          const c = people.update(id, patch, me(req).id);
          if (c.reload) lib.access.notePeople([id]);
          return c;
        },
      ),
    );
    return people.person(id);
  });
  route('DELETE', `${R.people}/:id`, 'admin', 'full', 'none', async (req, reply) => {
    accountsOn();
    const id = params(req).id!;
    change(
      req,
      'person_removed',
      (p) => p.name,
      () => {
        const p = people.remove(id);
        sharing.endLinksOf(id);
        lib.band.personGone(id);
        pairing.endOf(id);
        return p;
      },
    );
    lib.accessChanged({ end: { people: [id] } });
    await trash.dropPerson(id);
    return reply.code(204).send();
  });
  // Someone who takes an account of their own away stays signed in where they do it.
  route('DELETE', `${R.people}/:id/accounts/:account`, 'admin', 'full', 'none', async (req, reply) => {
    const { sessionId } = me(req);
    const { id, account } = params(req);
    const { sessions } = change(
      req,
      'account_removed',
      (r) => `${r.person.name}: ${r.email}`,
      () => people.removeAccount(id!, account!, sessionId),
    );
    ended(sessions);
    return reply.code(204).send();
  });
  // The other half of GET /share-targets. In a body, for an address in a URL is written into every log on the way.
  route('POST', R.shareTargets, 'person', 'full', 'none', async (req): Promise<ShareTargetRes> => {
    accountsOn();
    if (!mayDecks(req.viewer) && !mayBooth(req.viewer)) throw forbidden();
    const person = people.byAddress(validate(ShareTargetReq, req.body).address);
    return person ? { person } : {};
  });
  route('PUT', R.me, 'person', 'light', 'none', async (req) => {
    const { id } = me(req);
    const { name } = validate(MeReq, req.body);
    const c = change(
      req,
      'person',
      (c) => c.about,
      () => people.update(id, { name }),
    );
    tell(c);
    return c.person;
  });

  // ---------------- invitations ----------------
  const invited = (i: InvitationRow) =>
    `${i.email ?? (i.kind === 'qr' ? 'a QR code' : 'a link')}: ${
      i.person ? `one more account for ${i.person.name}` : accessWords(i)
    }`;
  route('GET', R.invitations, 'admin', 'full', 'none', async (): Promise<InvitationRow[]> => {
    accountsOn();
    return people.invitations();
  });
  route('POST', R.invitations, 'admin', 'full', 'none', async (req, reply): Promise<InvitationMade> => {
    accountsOn();
    const by = me(req);
    const b = validate(InvitationReq, req.body);
    const made = change(req, 'invited', invited, () => people.invite(b, by));
    reply.code(201).header('Cache-Control', 'no-store');
    if (!made.secret) return made;
    // To the app it opens; Decks when it opens both.
    return {
      ...made,
      url: `${appPage(cfg, made.decks ? 'decks' : 'booth', req.host)}#/join/${made.secret}`,
    };
  });
  route('DELETE', `${R.invitations}/:id`, 'admin', 'full', 'none', async (req, reply) => {
    accountsOn();
    change(req, 'invitation_withdrawn', invited, () => people.withdraw(params(req).id!));
    return reply.code(204).send();
  });

  // ---------------- teams ----------------
  route('GET', R.teams, 'decks', 'view', 'none', async (req): Promise<TeamRow[]> => {
    accountsOn();
    const p = req.principal?.kind === 'session' ? req.principal.person : undefined;
    return people.teams({ ...(p ? { id: p.id } : {}), admin: p?.admin === true });
  });
  route('GET', `${R.teams}/booth`, 'decks', 'view', 'none', async (req): Promise<BoothPeople> => {
    accountsOn();
    if (!mayBooth(req.viewer)) throw forbidden('Only somebody with Booth can see who has it.');
    return { members: people.booth(), pin: !!lib.getInternal('_auth.pins') };
  });
  /** Whose teams change: written with it, so that they are told also when this process ends now. */
  const noted = <T extends { reload: string[] }>(t: T): T => {
    lib.access.notePeople(t.reload);
    return t;
  };
  const teamChanged = (reload: string[]) => {
    if (reload.length) lib.accessChanged({ reload });
  };
  /** Teams are for Decks: somebody with Booth alone has no use for one, and changes none. */
  const actor = (req: FastifyRequest): TeamActor => {
    const { id, admin, decks } = me(req);
    if (!decks) throw forbidden('Teams are for sharing in Decks, which you cannot open.');
    return { id, admin };
  };
  route('POST', R.teams, 'person', 'full', 'none', async (req, reply): Promise<TeamRow> => {
    const by = actor(req);
    const b = validate(TeamReq, req.body);
    const { team, reload } = change(
      req,
      'team_made',
      (t) => teamWords(t.team),
      () => noted(people.makeTeam(b, by)),
    );
    teamChanged(reload);
    reply.code(201);
    return team;
  });
  route('PUT', `${R.teams}/:id`, 'person', 'full', 'none', async (req): Promise<TeamRow> => {
    const by = actor(req);
    const b = validate(TeamPatch, req.body);
    const { team, reload } = change(
      req,
      'team',
      (t) => t.about,
      () => noted(people.changeTeam(params(req).id!, b, by)),
    );
    teamChanged(reload);
    return team;
  });
  route('POST', `${R.teams}/:id/leave`, 'person', 'light', 'none', async (req, reply) => {
    const { id, admin } = me(req);
    const { reload } = change(
      req,
      'team_left',
      (t) => (t.reload.length ? t.team.name : ''),
      () => noted(people.leaveTeam(params(req).id!, { id, admin })),
    );
    teamChanged(reload);
    return reply.code(204).send();
  });
  // Nobody else hears of it, nor the person's other pages: they ask at their next start.
  route('POST', `${R.teams}/:id/seen`, 'person', 'light', 'none', async (req, reply) => {
    people.teamSeen(params(req).id!, me(req).id);
    return reply.code(204).send();
  });
  route('DELETE', `${R.teams}/:id`, 'person', 'full', 'none', async (req, reply) => {
    const by = actor(req);
    const id = params(req).id!;
    const who = { viewer: req.viewer, principal: req.principal, ip: req.ip };
    const to = (req.query as Record<string, unknown>).to;
    people.mayRemoveTeam(id, by);
    const changes: Change[] = [];
    const { reload } = change(
      req,
      'team_removed',
      (t) => t.team.name,
      () => {
        if (typeof to === 'string' && to) new Places(lib).moveAll(who, id, to);
        changes.push(...trash.putTeam(who, id));
        return noted(people.removeTeam(id, by));
      },
    );
    if (changes.length) lib.emit(changes);
    // Also when nobody was in it: whoever shared something with it is told.
    lib.accessChanged({ reload });
    return reply.code(204).send();
  });

  // ---------------- sessions ----------------
  const ended = (sessions: string[]) => {
    if (sessions.length) lib.accessChanged({ end: { sessions } });
  };
  route('GET', R.sessions, 'person', 'view', 'none', async (req): Promise<SessionRow[]> => {
    const p = me(req);
    return people.sessions(p.id, p.sessionId);
  });
  /** Sign out everywhere, here too; `?others=1`: everywhere but here. */
  route('DELETE', R.sessions, 'person', 'view', 'none', async (req, reply) => {
    const p = me(req);
    const others = query(req).others === '1';
    const ids = change(
      req,
      'signed_out',
      () => (others ? 'everywhere else' : 'everywhere'),
      () => people.endSessions(p.id, others ? { keep: p.sessionId } : {}),
    );
    if (!others) forgetSession(req, reply);
    ended(ids);
    return reply.code(204).send();
  });
  route('DELETE', `${R.sessions}/:id`, 'person', 'view', 'none', async (req, reply) => {
    const p = me(req);
    const one = { id: params(req).id! };
    const ids = change(
      req,
      'signed_out',
      () => 'one device',
      () => people.endSessions(p.id, one),
    );
    if (ids.includes(p.sessionId)) forgetSession(req, reply);
    ended(ids);
    return reply.code(204).send();
  });
  route('GET', `${R.people}/:id/sessions`, 'admin', 'full', 'none', async (req): Promise<SessionRow[]> => {
    const p = me(req);
    return people.sessions(params(req).id!, p.sessionId);
  });
  for (const one of [false, true])
    route(
      'DELETE',
      `${R.people}/:id/sessions${one ? '/:session' : ''}`,
      'admin',
      'full',
      'none',
      async (req, reply) => {
        accountsOn();
        const { id, session } = params(req);
        const about = () => `${people.person(id!).name}: ${one ? 'one device' : 'everywhere'}`;
        ended(change(req, 'signed_out', about, () => people.endSessions(id!, one ? { id: session! } : {})));
        return reply.code(204).send();
      },
    );

  route('GET', R.accessLog, 'admin', 'full', 'none', async (req): Promise<AccessLogRow[]> => {
    accountsOn();
    const q = validate(LogQuery, req.query, 'query');
    return people.log(q.before, q.limit);
  });
}

/** The first start with accounts, or the day nobody is an admin: what to do, for whoever reads the log. */
export function noAdminLine(named: boolean, google: boolean): string {
  const start = 'Accounts are on but nobody is an admin yet, so nobody can invite anyone. ';
  if (!named)
    return `${start}Set ORDO_ADMIN_EMAILS to the address of your Google account and start the hub again.`;
  return google
    ? `${start}Open Decks and sign in with Google with an address named in ORDO_ADMIN_EMAILS.`
    : `${start}Run "node main.js signin <address>" on this computer with an address named in ORDO_ADMIN_EMAILS.`;
}
